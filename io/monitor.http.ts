import { createHash, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { BlockList, isIPv6 } from 'node:net'
import path from 'node:path'
import {
    METRICS_RANGES,
    METRICS_SAMPLE_MS,
    METRICS_SAVE_MS,
    MONITOR_AUTH_RATE,
    MONITOR_PASSWORD_MIN_LENGTH,
    monitorConfig,
    type MetricsRange,
} from '../config/monitor.js'
import { enableMetrics, loadMetrics, metrics, saveMetrics } from '../services/metricsService.js'
import type { Games } from '../types/Room.js'
import { requestIp } from '../utils/clientIp.js'
import { PROJECT_ROOT } from '../utils/paths.js'
import { safe } from '../utils/safe.js'
import { createSystemStats } from '../utils/systemStats.js'
import { createKeyedBuckets } from '../utils/tokenBucket.js'

const PAGES = {
    '/': { name: 'index.html', type: 'text/html; charset=utf-8' },
    '/app.js': { name: 'app.js', type: 'text/javascript; charset=utf-8' },
    '/style.css': { name: 'style.css', type: 'text/css; charset=utf-8' },
}
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'via']

export const createAllowList = (raw: string) => {
    const entries = raw.split(',').map((part) => part.trim()).filter(Boolean)
    if (!entries.length) throw new Error('no networks given')
    const list = new BlockList()
    for (const entry of entries) {
        const [address, prefix] = entry.split('/')
        const family = isIPv6(address) ? 'ipv6' : 'ipv4'
        list.addSubnet(address, Number(prefix ?? (family === 'ipv6' ? 128 : 32)), family)
    }
    return (address = '') => {
        const ip = address.replace(/^::ffff:(?=\d+\.)/, '')
        return !!ip && list.check(ip, isIPv6(ip) ? 'ipv6' : 'ipv4')
    }
}

const digest = (value: string) => createHash('sha256').update(value).digest()

const passwordOf = (req: IncomingMessage) => {
    const [scheme, value] = (req.headers.authorization ?? '').split(' ')
    if (scheme.toLowerCase() !== 'basic' || !value) return null
    const decoded = Buffer.from(value, 'base64').toString('utf8')
    return decoded.slice(decoded.indexOf(':') + 1)
}

export const trackTraffic = ({ httpServer, isAllowedOrigin }) => {
    const refuseOrigin = (req: IncomingMessage) => {
        const { origin } = req.headers
        if (!origin || isAllowedOrigin(origin)) return false
        metrics()?.refused(`Origin ${origin}`, requestIp(req.socket.remoteAddress, req.headers))
        return true
    }

    httpServer.prependListener('request', (req: IncomingMessage, res: ServerResponse) => {
        const ip = requestIp(req.socket.remoteAddress, req.headers)
        refuseOrigin(req)
        res.once('close', () => {
            const bytes = req.method === 'HEAD' ? 0 : Number(res.getHeader('content-length')) || 0
            metrics()?.http({ url: req.url ?? '', status: res.statusCode, bytes, ip })
        })
    })
    httpServer.prependListener('upgrade', refuseOrigin)
}

const lobbyView = (game) => ({
    id: game.lobbyId,
    phase: game.phase,
    players: game.players.filter((p) => !p.isBot).length,
    bots: game.players.filter((p) => p.isBot).length,
    maxPlayers: game.settings.maxPlayers,
    round: game.gameRound,
    roundCount: game.settings.roundCount,
    visibility: game.settings.visibility,
    createdAt: game.createdAt,
})

export const startMonitor = ({ io, httpServer, games, isAllowedOrigin }: {
    io: any, httpServer: any, games: Games, isAllowedOrigin: (origin: string | undefined) => boolean
}) => {
    const { enabled, host, port, password, allow, file } = monitorConfig()
    if (!enabled) return null
    if (password.length < MONITOR_PASSWORD_MIN_LENGTH) {
        console.error(`[monitor] not started: MONITOR_PASSWORD needs at least ${MONITOR_PASSWORD_MIN_LENGTH} characters`)
        return null
    }

    let isAllowedAddress: ReturnType<typeof createAllowList>
    try {
        isAllowedAddress = createAllowList(allow)
    } catch (err) {
        console.error(`[monitor] not started: MONITOR_ALLOW needs networks like 192.168.1.0/24 (${err.message})`)
        return null
    }
    const pages = new Map(Object.entries(PAGES).map(([url, { name, type }]) =>
        [url, { type, body: fs.readFileSync(path.join(PROJECT_ROOT, 'monitor', name)) }]))
    const expected = digest(password)
    const attempts = createKeyedBuckets(MONITOR_AUTH_RATE)

    const collected = enableMetrics()
    loadMetrics(collected, file)
    trackTraffic({ httpServer, isAllowedOrigin })

    const systemStats = createSystemStats()
    let system = systemStats.read()
    const counts = () => {
        const lobbies = [...games.values()]
        return {
            sockets: io.of('/').sockets.size,
            lobbies: lobbies.length,
            players: lobbies.reduce((sum, game) => sum + game.players.filter((p) => !p.isBot).length, 0),
        }
    }
    const sample = () => {
        system = systemStats.read()
        collected.sample({ ...counts(), ...system })
    }
    collected.sample({ ...counts(), ...system })
    const sampleTimer = setInterval(safe('monitor-sample', sample), METRICS_SAMPLE_MS)
    const saveTimer = setInterval(safe('metrics-save', () => saveMetrics(collected, file)), METRICS_SAVE_MS)

    const handle = (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('X-Frame-Options', 'DENY')
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        const refuse = (status: number, headers = {}) => { res.writeHead(status, headers).end() }

        // A proxy means the public side can reach this port: refuse, whatever the address says.
        if (PROXY_HEADERS.some((name) => name in req.headers)) return refuse(403)
        const address = req.socket.remoteAddress ?? ''
        if (!isAllowedAddress(address)) return refuse(403)

        const given = passwordOf(req)
        if (given !== null && !attempts.take(address)) return refuse(429, { 'Retry-After': '10' })
        if (given === null || !timingSafeEqual(digest(given), expected)) {
            return refuse(401, { 'WWW-Authenticate': 'Basic realm="Card Madness monitor", charset="UTF-8"' })
        }
        attempts.refund(address)

        if (req.method !== 'GET') return refuse(405, { Allow: 'GET' })
        const url = new URL(req.url ?? '/', 'http://monitor')
        if (url.pathname === '/api/stats') {
            const range = url.searchParams.get('range') ?? '1h'
            if (!Object.hasOwn(METRICS_RANGES, range)) return refuse(400)
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
            return res.end(JSON.stringify({
                ...collected.report(range as MetricsRange),
                now: Date.now(),
                live: counts(),
                system,
                lobbies: [...games.values()].map(lobbyView).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50),
            }))
        }
        const page = pages.get(url.pathname)
        if (!page) return refuse(404)
        res.writeHead(200, { 'Content-Type': page.type })
        res.end(page.body)
    }

    const server = createServer((req, res) => {
        try {
            handle(req, res)
        } catch (err) {
            console.error('[monitor]', err)
            if (!res.headersSent) res.writeHead(500)
            res.end()
        }
    })
    server.on('error', (err) => console.error('[monitor] not reachable', err))
    server.listen(port, host, () => console.log(`Monitor on http://${host}:${port}`))

    return {
        stop: () => {
            clearInterval(sampleTimer)
            clearInterval(saveTimer)
            systemStats.stop()
            server.close()
            server.closeAllConnections()
            saveMetrics(collected, file)
        },
    }
}
