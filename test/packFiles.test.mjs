import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { ack, client, closeAll, FIXTURE_PACKS_DIR, fixtureCards, startServer, tempDir } from './helpers.mjs'

const ORIGIN = 'https://game.test'

const packsDir = () => {
    const dir = tempDir('cm-packs-')
    fs.cpSync(FIXTURE_PACKS_DIR, dir, { recursive: true })
    const pack = path.join(dir, 'test_pack')
    fs.writeFileSync(path.join(pack, 'logo.png'), 'logo')
    fs.writeFileSync(path.join(pack, 'author.png'), 'author')
    fs.writeFileSync(path.join(pack, 'music.mp3'), 'music')
    fs.writeFileSync(path.join(pack, 'secret.txt'), 'secret')
    fs.writeFileSync(path.join(pack, 'DEPRECATED.MD'), 'Gone  soon')
    fs.mkdirSync(path.join(dir, 'bom pack', 'cards'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'bom pack', 'pack.json'), '\uFEFF{"language":{"fallback":"en"}}')
    fs.writeFileSync(path.join(dir, 'bom pack', 'cards', 'en.json'), '\uFEFF{"black":["B :answer"],"white":["é"]}')
    fs.mkdirSync(path.join(dir, 'empty_pack'))
    return dir
}

const start = async (t, env = {}) => {
    const server = await startServer({ env: { PACKS_DIR: packsDir(), SERVER_WS_ORIGINS: ORIGIN, ...env } })
    t.after(() => server.stop())
    return server
}

const packList = async (server) => {
    const s = await client(server.url)
    const { packs } = await ack(s, 'session:hello', {})
    closeAll(s)
    return packs
}

const rawStatus = (server, target) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.port, path: target }, (res) => { res.resume(); resolve(res.statusCode) }).on('error', reject)
})

test('session:hello lists the packs with links that work', async (t) => {
    const server = await start(t)
    const packs = await packList(server)
    assert.deepEqual(packs.map((p) => p.id), ['bom pack', 'test_pack'])
    const [bom, pack] = packs
    assert.equal(pack.name, 'Test')
    assert.equal(pack.deprecatedNote, 'Gone soon')
    assert.deepEqual(Object.keys(pack.assets), ['logo', 'author', 'music'])

    const cards = await fetch(server.url + pack.cards.nl, { headers: { origin: ORIGIN } })
    assert.equal(cards.status, 200)
    assert.equal(cards.headers.get('cache-control'), 'public, max-age=31536000, immutable')
    assert.equal(cards.headers.get('content-encoding'), 'gzip')
    assert.equal(cards.headers.get('access-control-allow-origin'), ORIGIN)
    assert.match(cards.headers.get('vary'), /Origin/)
    assert.equal(cards.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(await cards.json(), fixtureCards('nl'))
    const plain = await fetch(server.url + pack.cards.nl, { headers: { 'accept-encoding': 'identity' } })
    assert.equal(plain.headers.get('content-encoding'), null)
    assert.deepEqual(await plain.json(), fixtureCards('nl'))

    const logo = await fetch(server.url + pack.assets.logo)
    assert.equal(logo.headers.get('content-type'), 'image/png')
    assert.equal(await logo.text(), 'logo')
    assert.equal((await fetch(server.url + pack.assets.music)).headers.get('content-type'), 'audio/mpeg')

    assert.equal(bom.cards.nl, bom.cards.en)
    assert.deepEqual(await (await fetch(server.url + bom.cards.nl)).json(), { black: ['B :answer'], white: ['é'] })
})

test('only listed files are served, only to allowed origins', async (t) => {
    const server = await start(t)
    const pack = (await packList(server)).find((p) => p.id === 'test_pack')
    const folder = pack.assets.logo.replace('logo.png', '')
    for (const target of [
        '/', '/packs', '/packs/test_pack/secret.txt', `${folder}secret.txt`, `${folder}../../test_pack/secret.txt`,
        `${folder}..%2f..%2fsecret.txt`, '/../package.json', '/packs/test_pack/0000000000000000/logo.png', '/__proto__',
    ]) assert.equal(await rawStatus(server, target), 404, target)

    const evil = await fetch(server.url + pack.cards.en, { headers: { origin: 'https://evil.test' } })
    assert.equal(evil.headers.get('access-control-allow-origin'), null)
    await evil.arrayBuffer()
    assert.equal((await fetch(server.url + pack.cards.en, { method: 'POST' })).status, 405)
    const head = await fetch(server.url + pack.assets.logo, { method: 'HEAD' })
    assert.deepEqual([head.status, head.headers.get('content-length'), await head.text()], [200, '4', ''])
})

test('a changed file gets a new link, the others keep theirs', async (t) => {
    const dir = packsDir()
    const env = { PACKS_DIR: dir }
    const before = await start(t, env)
    const old = (await packList(before)).find((p) => p.id === 'test_pack')
    fs.writeFileSync(path.join(dir, 'test_pack', 'logo.png'), 'new logo')
    const after = await start(t, env)
    const now = (await packList(after)).find((p) => p.id === 'test_pack')
    assert.notEqual(now.assets.logo, old.assets.logo)
    assert.equal(now.assets.music, old.assets.music)
    assert.deepEqual(now.cards, old.cards)
    assert.equal(await rawStatus(after, old.assets.logo), 404)
})

test('pack downloads are limited per IP', async (t) => {
    const server = await start(t, { TRUST_PROXY: '1' })
    const [pack] = await packList(server)
    const get = (ip) => fetch(server.url + pack.cards.en, { headers: { 'x-forwarded-for': ip } }).then(async (res) => { await res.arrayBuffer(); return res.status })
    const statuses = await Promise.all(Array.from({ length: 400 }, () => get('10.0.0.1')))
    assert.ok(statuses.filter((s) => s === 200).length >= 300)
    assert.ok(statuses.includes(429))
    assert.equal(await get('10.0.0.2'), 200)
})
