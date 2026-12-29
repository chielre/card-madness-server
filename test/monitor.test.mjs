import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { ack, client, closeAll, sleep, startServer, tempDir } from './helpers.mjs'
import { createAllowList } from '../dist/io/monitor.http.js'
import { createMetrics } from '../dist/services/metricsService.js'

const PASSWORD = 'correct horse: battery'
const ORIGIN = 'https://game.test'

const freePort = () => new Promise((resolve) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = srv.address()
        srv.close(() => resolve(port))
    })
})

const start = async (t, env = {}) => {
    const monitorPort = await freePort()
    const server = await startServer({ env: {
        SERVER_WS_ORIGINS: ORIGIN,
        TRUST_PROXY: '1',
        MONITOR_ENABLED: '1',
        MONITOR_HOST: '127.0.0.1',
        MONITOR_PORT: String(monitorPort),
        MONITOR_PASSWORD: PASSWORD,
        MONITOR_ALLOW: '127.0.0.1',
        METRICS_FILE: path.join(tempDir('cm-metrics-'), 'metrics.json'),
        ...env,
    } })
    t.after(() => server.stop())
    return { server, monitorPort }
}

const get = (port, target, { password, method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const auth = password === undefined ? {} : { Authorization: `Basic ${Buffer.from(`chiel:${password}`).toString('base64')}` }
    http.request({ host: '127.0.0.1', port, path: target, method, headers: { ...auth, ...headers } }, (res) => {
        let body = ''
        res.on('data', (chunk) => { body += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    }).on('error', reject).end()
})

const stats = async (port, range = '1h') => JSON.parse((await get(port, `/api/stats?range=${range}`, { password: PASSWORD })).body)

test('monitor needs the password on every path', async (t) => {
    const { monitorPort } = await start(t)
    for (const target of ['/', '/app.js', '/style.css', '/api/stats', '/nope']) {
        assert.equal((await get(monitorPort, target)).status, 401, target)
    }
    assert.equal((await get(monitorPort, '/', { password: 'wrong' })).status, 401)
    const page = await get(monitorPort, '/', { password: PASSWORD })
    assert.equal(page.status, 200)
    assert.match(page.headers['content-security-policy'], /default-src 'none'/)
    assert.equal((await get(monitorPort, '/nope', { password: PASSWORD })).status, 404)
    assert.equal((await get(monitorPort, '/', { password: PASSWORD, method: 'POST' })).status, 405)
    assert.equal((await get(monitorPort, '/api/stats?range=toString', { password: PASSWORD })).status, 400)
})

test('monitor refuses requests that came through a proxy', async (t) => {
    const { monitorPort } = await start(t)
    const res = await get(monitorPort, '/', { password: PASSWORD, headers: { 'X-Forwarded-For': '192.168.1.5' } })
    assert.equal(res.status, 403)
})

test('monitor refuses addresses outside the allowed networks', async (t) => {
    const { monitorPort } = await start(t, { MONITOR_ALLOW: '10.1.0.0/16' })
    assert.equal((await get(monitorPort, '/', { password: PASSWORD })).status, 403)
})

test('monitor slows down password guessing', async (t) => {
    const { monitorPort } = await start(t)
    const codes = []
    for (let i = 0; i < 12; i++) codes.push((await get(monitorPort, '/', { password: `guess${i}` })).status)
    assert.equal(codes[0], 401)
    assert.equal(codes.at(-1), 429)
    assert.equal((await get(monitorPort, '/', { password: PASSWORD })).status, 429)
})

test('monitor stays off without a good password, the game keeps working', async (t) => {
    const { server, monitorPort } = await start(t, { MONITOR_PASSWORD: 'short' })
    await assert.rejects(get(monitorPort, '/'))
    assert.match(server.stderr, /MONITOR_PASSWORD/)
    const s = await client(server.url)
    assert.equal((await ack(s, 'session:hello', {})).ok, true)
    closeAll(s)
})

test('monitor stays off without a valid allow list, the game keeps working', async (t) => {
    await Promise.all(['', 'home', '192.168.1.0/99'].map(async (allow) => {
        const { server, monitorPort } = await start(t, { MONITOR_ALLOW: allow })
        await assert.rejects(get(monitorPort, '/'), allow)
        assert.match(server.stderr, /MONITOR_ALLOW/, allow)
    }))
})

test('a monitor port that is taken does not stop the game', async (t) => {
    const blocker = net.createServer()
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve))
    t.after(() => blocker.close())
    const { server } = await start(t, { MONITOR_PORT: String(blocker.address().port) })
    const s = await client(server.url)
    assert.equal((await ack(s, 'session:hello', {})).ok, true)
    closeAll(s)
})

test('the public port never serves the monitor', async (t) => {
    const { server } = await start(t)
    for (const target of ['/', '/app.js', '/api/stats']) {
        assert.equal((await get(server.port, target, { password: PASSWORD })).status, 404, target)
    }
})

test('monitor counts traffic, visitors, refusals and lobbies', async (t) => {
    const { server, monitorPort } = await start(t)
    const before = await stats(monitorPort)
    const from = (ip) => ({ extraHeaders: { 'X-Forwarded-For': ip } })
    const a = await client(server.url, from('203.0.113.1'))
    const b = await client(server.url, from('203.0.113.2'))
    const { lobbyId } = await ack(a, 'room:create', { hostName: 'Secret name', language: 'en' })
    await get(server.port, '/wp-login.php?x=1', { headers: { 'X-Forwarded-For': '203.0.113.1' } })
    await assert.rejects(client(server.url, { extraHeaders: { Origin: 'https://evil.test' } }))
    await sleep(100)

    const { totals, events, paths, clients, log, live, lobbies, points } = await stats(monitorPort)
    assert.equal(totals.connects - before.totals.connects, 2)
    assert.equal(totals.visitors, 2)
    assert.equal(totals.notFound, 1)
    assert.equal(totals.refused, 1)
    assert.equal(events.find((e) => e.name === 'room:create').count, 1)
    assert.deepEqual(paths, [{ name: '/wp-login.php', count: 1 }])
    assert.deepEqual(clients.map((c) => c.ip).sort(), ['203.0.113.1', '203.0.113.2'])
    assert.match(log[0].detail, /evil\.test/)
    assert.equal(live.sockets, 2)
    assert.equal(lobbies[0].id, lobbyId)
    assert.ok(!JSON.stringify(lobbies).includes('Secret name'))
    assert.ok(points.length >= 50)
    closeAll(a, b)
})

test('allow list covers the given networks only', () => {
    const allowed = createAllowList('127.0.0.1, 10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1,fc00::/7')
    for (const ip of ['127.0.0.1', '192.168.1.20', '10.8.0.2', '172.31.0.1', '::ffff:192.168.1.20', '::1', 'fd00::1']) assert.equal(allowed(ip), true, ip)
    for (const ip of ['8.8.8.8', '172.32.0.1', '::ffff:8.8.8.8', '2001:db8::1', '', undefined]) assert.equal(allowed(ip), false, String(ip))
})

test('metrics survive a restart, without IP addresses in the file', () => {
    let time = Date.UTC(2026, 0, 10, 12, 5)
    const now = () => time
    const first = createMetrics({ now })
    first.http({ url: '/packs/a', status: 200, bytes: 500, ip: '203.0.113.9' })
    first.event('__proto__', 4)
    first.event('room:join', 10, new Error('boom'))
    first.sample({ sockets: 3 })
    const saved = first.serialize()
    assert.ok(!saved.includes('203.0.113.9'))

    const second = createMetrics({ now })
    second.restore(saved)
    second.http({ url: '/packs/a', status: 200, bytes: 500, ip: '203.0.113.9' })
    const report = second.report('1h')
    assert.equal(report.totals.http, 2)
    assert.equal(report.totals.bytes, 1000)
    assert.equal(report.totals.sockets, 3)
    assert.equal(report.totals.visitors, 1)
    assert.equal(report.events.find((e) => e.name === 'room:join').errors, 1)

    time += 2 * 3600_000
    assert.equal(second.report('1h').totals.http, 0)
    assert.equal(second.report('24h').totals.http, 2)
    time += 8 * 24 * 3600_000
    second.sample({})
    assert.equal(second.report('7d').totals.http, 0)
    assert.equal(JSON.parse(second.serialize()).visitors.length, 0)
})

test('every range has aligned points that add up to the totals', () => {
    let time = Date.UTC(2026, 0, 10, 0, 0)
    const m = createMetrics({ now: () => time })
    for (let i = 0; i < 7 * 24 * 6; i++) {
        m.http({ url: '/', status: 404, bytes: 0, ip: null })
        time += 600_000 + 1000
    }
    for (const range of ['1h', '24h', '7d']) {
        const { points, totals, paths } = m.report(range)
        assert.equal(points.reduce((sum, p) => sum + (p.http ?? 0), 0), totals.http, range)
        assert.equal(paths[0].count, totals.http, range)
    }
})

test('a new minute starts with the last sample instead of zero', () => {
    let time = Date.UTC(2026, 0, 10, 12, 5)
    const m = createMetrics({ now: () => time })
    m.sample({ memory: 40, sockets: 2 })
    time += 60_000
    m.http({ url: '/', status: 200, bytes: 0, ip: null })
    const last = m.report('1h').points.at(-1)
    assert.equal(last.memory, 40)
    assert.equal(last.sockets, 2)
    assert.equal(last.http, 1)
})

test('IPv6 addresses of one network count as one visitor', () => {
    const m = createMetrics()
    for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:aaaa::5', '2001:0db8:0001:0002::9']) m.connect(ip)
    m.connect('2001:db8:1:3::1')
    assert.equal(m.report('1h').totals.visitors, 2)
})

test('the metrics file is saved on shutdown', { skip: process.platform === 'win32' && 'no SIGTERM on Windows' }, async (t) => {
    const file = path.join(tempDir('cm-metrics-'), 'metrics.json')
    const { server } = await start(t, { METRICS_FILE: file })
    await server.stop()
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 1)
})
