import { createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
    METRICS_BUCKET_MS,
    METRICS_CLIENT_MAX_AGE_MS,
    METRICS_MAX_CLIENTS,
    METRICS_MAX_LOG,
    METRICS_MAX_PATHS_PER_SLOT,
    METRICS_MAX_VISITORS,
    METRICS_RANGES,
    METRICS_RETENTION_MS,
    METRICS_SLOT_MS,
    METRICS_VERSION,
    type MetricsRange,
} from '../config/monitor.js'

const SUMS = ['http', 'packs', 'bytes', 'notFound', 'limited', 'refused', 'connects', 'events', 'errors'] as const
const PEAKS = ['sockets', 'players', 'lobbies', 'cpu', 'memory', 'temperature', 'lag'] as const
const FIELDS = [...SUMS, ...PEAKS]

type Sum = typeof SUMS[number]
type Peak = typeof PEAKS[number]
type Bucket = Record<Sum | Peak, number>
type EventTally = { count: number, errors: number, totalMs: number, maxMs: number }
type Slot = { events: Record<string, EventTally>, paths: Record<string, number> }
type Client = { http: number, connects: number, limited: number, refused: number, notFound: number, lastSeen: number }
type ClientCount = Exclude<keyof Client, 'lastSeen'>
export type LogType = 'limited' | 'refused' | 'error'
type LogEntry = { at: number, type: LogType, detail: string, ip: string | null, count: number }
export type Sample = Partial<Record<Peak, number | null>>

const emptyBucket = () => Object.fromEntries(FIELDS.map((field) => [field, 0])) as Bucket
const emptySlot = (): Slot => ({ events: Object.create(null), paths: Object.create(null) })

const addTally = (into: Record<string, EventTally>, name: string, tally: EventTally) => {
    const entry = into[name] ??= { count: 0, errors: 0, totalMs: 0, maxMs: 0 }
    entry.count += tally.count
    entry.errors += tally.errors
    entry.totalMs += tally.totalMs
    entry.maxMs = Math.max(entry.maxMs, tally.maxMs)
}

const addToBucket = (into: Bucket, from: Bucket) => {
    for (const field of SUMS) into[field] += from[field]
    for (const field of PEAKS) into[field] = Math.max(into[field], from[field])
}

// One household gets a whole /64, and browsers change their address inside it.
const networkOf = (ip: string) => {
    if (!ip.includes(':') || ip.includes('.')) return ip
    const [head, tail] = ip.split('%')[0].split('::')
    const left = head ? head.split(':') : []
    const right = tail ? tail.split(':') : []
    const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    return full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':')
}

export const createMetrics = ({ now = Date.now }: { now?: () => number } = {}) => {
    let key = randomBytes(32).toString('hex')
    let buckets = new Map<number, Bucket>()
    let slots = new Map<number, Slot>()
    let visitors = new Map<string, number>()
    const clients = new Map<string, Client>()
    const log: LogEntry[] = []
    const startedAt = now()
    let lastPeaks: Partial<Bucket> = {}

    const current = <T>(map: Map<number, T>, sizeMs: number, create: () => T) => {
        const at = Math.floor(now() / sizeMs) * sizeMs
        if (!map.has(at)) map.set(at, create())
        return map.get(at)
    }
    const bucket = () => current(buckets, METRICS_BUCKET_MS, () => ({ ...emptyBucket(), ...lastPeaks }))
    const slot = () => current(slots, METRICS_SLOT_MS, emptySlot)

    const add = (field: Sum, amount = 1) => { bucket()[field] += amount }

    const see = (ip: string | null, field: ClientCount) => {
        if (!ip) return
        const visitor = createHmac('sha256', key).update(networkOf(ip)).digest('base64url').slice(0, 16)
        if (visitors.has(visitor) || visitors.size < METRICS_MAX_VISITORS) visitors.set(visitor, now())
        if (!clients.has(ip)) {
            if (clients.size >= METRICS_MAX_CLIENTS) clients.delete(clients.keys().next().value)
            clients.set(ip, { http: 0, connects: 0, limited: 0, refused: 0, notFound: 0, lastSeen: 0 })
        }
        const client = clients.get(ip)
        client[field] += 1
        client.lastSeen = now()
    }

    const note = (type: LogType, detail: string, ip: string | null = null) => {
        const short = detail.slice(0, 200)
        const [last] = log
        if (last?.type === type && last.detail === short && last.ip === ip) {
            last.count += 1
            last.at = now()
            return
        }
        log.unshift({ at: now(), type, detail: short, ip, count: 1 })
        log.length = Math.min(log.length, METRICS_MAX_LOG)
    }

    const prune = () => {
        const oldest = now() - METRICS_RETENTION_MS - METRICS_SLOT_MS
        for (const map of [buckets, slots]) for (const at of map.keys()) if (at < oldest) map.delete(at)
        visitors.forEach((seen, id) => { if (seen < oldest) visitors.delete(id) })
        clients.forEach((client, ip) => { if (client.lastSeen < now() - METRICS_CLIENT_MAX_AGE_MS) clients.delete(ip) })
    }

    return {
        http: ({ url, status, bytes, ip }: { url: string, status: number, bytes: number, ip: string | null }) => {
            const pathname = url.split('?')[0].slice(0, 100)
            add('http')
            add('bytes', bytes)
            see(ip, 'http')
            if (pathname.startsWith('/packs/') && status < 400) add('packs')
            if (status === 429) {
                add('limited')
                see(ip, 'limited')
                note('limited', pathname, ip)
            }
            if (status === 404) {
                add('notFound')
                see(ip, 'notFound')
                const { paths } = slot()
                if (pathname in paths || Object.keys(paths).length < METRICS_MAX_PATHS_PER_SLOT) paths[pathname] = (paths[pathname] ?? 0) + 1
            }
        },
        connect: (ip: string | null) => {
            add('connects')
            see(ip, 'connects')
        },
        refused: (detail: string, ip: string | null) => {
            add('refused')
            see(ip, 'refused')
            note('refused', detail, ip)
        },
        limitedEvent: (event: string, ip: string | null) => {
            add('limited')
            see(ip, 'limited')
            note('limited', event, ip)
        },
        event: (event: string, ms: number, error?: unknown) => {
            add('events')
            addTally(slot().events, event, { count: 1, errors: error ? 1 : 0, totalMs: ms, maxMs: ms })
            if (!error) return
            add('errors')
            note('error', `${event}: ${error instanceof Error ? error.message : String(error)}`)
        },
        sample: (values: Sample) => {
            const target = bucket()
            lastPeaks = Object.fromEntries(PEAKS.map((field) => [field, values[field] ?? 0]))
            for (const field of PEAKS) target[field] = Math.max(target[field], lastPeaks[field])
            prune()
        },

        report: (range: MetricsRange) => {
            const { rangeMs, stepMs } = METRICS_RANGES[range]
            const align = Math.max(stepMs, METRICS_SLOT_MS)
            const since = Math.floor(now() / align) * align + align - rangeMs
            const totals = emptyBucket()
            const steps = new Map<number, Bucket>()
            buckets.forEach((entry, at) => {
                if (at < since) return
                const step = Math.floor(at / stepMs) * stepMs
                if (!steps.has(step)) steps.set(step, emptyBucket())
                addToBucket(steps.get(step), entry)
                addToBucket(totals, entry)
            })
            const points = []
            for (let at = since; at <= now(); at += stepMs) points.push({ at, ...(steps.get(at) ?? {}) })

            const merged = emptySlot()
            slots.forEach((entry, at) => {
                if (at < since) return
                for (const [name, tally] of Object.entries(entry.events)) addTally(merged.events, name, tally)
                for (const [name, count] of Object.entries(entry.paths)) merged.paths[name] = (merged.paths[name] ?? 0) + count
            })

            return {
                range,
                since,
                stepMs,
                startedAt,
                totals: { ...totals, visitors: [...visitors.values()].filter((seen) => seen >= since).length },
                points,
                events: Object.entries(merged.events)
                    .map(([name, { count, errors, totalMs, maxMs }]) => ({ name, count, errors, avgMs: totalMs / count, maxMs }))
                    .sort((a, b) => b.count - a.count),
                paths: Object.entries(merged.paths).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 15),
                clients: [...clients].map(([ip, client]) => ({ ip, ...client }))
                    .sort((a, b) => (b.http + b.connects + b.limited + b.refused) - (a.http + a.connects + a.limited + a.refused)).slice(0, 15),
                log,
            }
        },

        serialize: () => JSON.stringify({
            version: METRICS_VERSION,
            key,
            fields: FIELDS,
            buckets: [...buckets].map(([at, entry]) => [at, ...FIELDS.map((field) => Math.round(entry[field] * 10) / 10)]),
            slots: [...slots],
            visitors: [...visitors],
        }),
        restore: (json: string) => {
            const saved = JSON.parse(json)
            if (saved.version !== METRICS_VERSION) return
            const restoredBuckets = new Map<number, Bucket>(saved.buckets.map(([at, ...values]) => {
                const entry = emptyBucket()
                saved.fields.forEach((field: string, i: number) => { if (field in entry) entry[field] = values[i] })
                return [at, entry]
            }))
            const restoredSlots = new Map<number, Slot>(saved.slots.map(([at, entry]) => [at, {
                events: Object.assign(Object.create(null), entry.events),
                paths: Object.assign(Object.create(null), entry.paths),
            }]))
            const restoredVisitors = new Map<string, number>(saved.visitors)
            key = String(saved.key)
            buckets = restoredBuckets
            slots = restoredSlots
            visitors = restoredVisitors
            prune()
        },
    }
}

export type Metrics = ReturnType<typeof createMetrics>

let active: Metrics | null = null

export const metrics = () => active
export const enableMetrics = () => active ??= createMetrics()

export const loadMetrics = (target: Metrics, file: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    if (!fs.existsSync(file)) return
    try {
        target.restore(fs.readFileSync(file, 'utf8'))
    } catch (err) {
        console.error('[metrics] unreadable, starting empty', err)
        fs.renameSync(file, `${file}.corrupt`)
    }
}

export const saveMetrics = (target: Metrics, file: string) => {
    fs.writeFileSync(`${file}.tmp`, target.serialize(), { mode: 0o600 })
    fs.renameSync(`${file}.tmp`, file)
}
