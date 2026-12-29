import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ack, client, closeAll, eventsOf, startServer, waitFor } from './helpers.mjs'

const DEV = { DEV_SKIP_INTRO: '1', DEV_SKIP_NAME: '1', DEV_PHASE_BUTTONS: '1' }

test('session:hello tells the client the rules', async (t) => {
    const server = await startServer()
    t.after(() => server.stop())
    const s = await client(server.url)
    const { rules, dev } = await ack(s, 'session:hello', {})
    assert.deepEqual(rules.limits, { nameMaxLength: 25, passwordMaxLength: 64, lobbyCodeLength: 5, blankCardTextMaxLength: 80 })
    const { settings } = await ack(s, 'room:create', { hostName: 'A' })
    assert.deepEqual(rules.settings.defaults, settings)
    for (const [key, values] of Object.entries(rules.settings.options)) {
        assert.ok(values.includes(settings[key]), `default ${key} is an option`)
    }
    assert.deepEqual(dev, { skipName: false, phaseButtons: false, spawnBots: true })
    s.close()
})

test('DEV_ flags do nothing in production', async (t) => {
    const server = await startServer({ env: { ...DEV, STAGE: 'production' } })
    t.after(() => server.stop())
    const s = await client(server.url)
    const { dev } = await ack(s, 'session:hello', {})
    assert.deepEqual(dev, { skipName: false, phaseButtons: false, spawnBots: false })
    s.close()
})

test('DEV_ flags in development', async (t) => {
    const server = await startServer({ env: DEV })
    t.after(() => server.stop())
    const a = await client(server.url)
    const b = await client(server.url)
    const { lobbyId } = await ack(a, 'room:create', { hostName: '' })
    const { players } = await ack(b, 'room:join', { lobbyId, name: '' })
    assert.deepEqual(players.map((p) => p.name), ['Player 1', 'Player 2'])

    assert.equal((await ack(b, 'dev:next-phase', { lobbyId })).error, 'not_host')
    const seen = []
    const started = waitFor(b, 'board:round-started')
    for (let i = 0; i < 6; i++) seen.push((await ack(a, 'dev:next-phase', { lobbyId })).phase)
    await started
    assert.deepEqual(seen, ['starting', 'board', 'czar', 'czar-result', 'board', 'czar'])
    assert.ok(!eventsOf(b, 'room:phase-changed').some((p) => p.phase === 'intro'))
    closeAll(a, b)
})
