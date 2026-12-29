import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ack, closeAll, handOf, lastOf, sleep, startServer, startTwoPlayerGame, waitFor } from './helpers.mjs'

const LEADIN_MS = 1500

test('the czar can only pick when the cards are in view', async (t) => {
    const server = await startServer({ env: { CZAR_PICK_LEADIN_MS: String(LEADIN_MS), DEV_PHASE_BUTTONS: '1' } })
    t.after(() => server.stop())
    const { a, b, lobbyId } = await startTwoPlayerGame(server.url)
    t.after(() => closeAll(a, b))
    await ack(b, 'player:card-selected', { lobbyId, cards: [handOf(b)[0]] })
    await ack(a, 'room:phase-set', { lobbyId, phase: 'czar' })

    const pick = () => ack(a, 'czar:card-selected', { lobbyId, entry: { playerId: b.id } })
    assert.equal((await pick()).error, 'pick_not_open')
    const { phase, currentRound } = await ack(b, 'room:state', { lobbyId })
    assert.equal(phase, 'czar')
    assert.equal(currentRound.cardSelector.selectedCard?.playerId, undefined)
    const waitMs = currentRound.czarPickOpensAt - Date.now()
    assert.ok(waitMs > 0 && waitMs <= LEADIN_MS + 500, `opens in ${waitMs} ms`)

    await sleep(waitMs + 50)
    assert.equal((await pick()).ok, true)
})

test('a bot that is czar waits until the cards are in view', async (t) => {
    const server = await startServer({ env: { CZAR_PICK_LEADIN_MS: String(LEADIN_MS), DEV_PHASE_BUTTONS: '1' } })
    t.after(() => server.stop())
    const { a, b, lobbyId } = await startTwoPlayerGame(server.url, { czarRatingEnabled: false, roundCount: 3 })
    t.after(() => closeAll(a, b))
    await ack(a, 'dev:spawn-bot', { lobbyId })
    const botId = lastOf(b, 'room:players-changed').players.find((p) => p.isBot || p.id.startsWith('bot-')).id

    for (let turn = 0; turn < 6; turn++) {
        const state = await ack(a, 'room:state', { lobbyId })
        const czarId = state.currentRound.cardSelector.player
        const isCzar = (p) => p.phase === 'czar'
        for (const s of [a, b]) if (s.id !== czarId && handOf(s).length) await ack(s, 'player:card-selected', { lobbyId, cards: [handOf(s)[0]] })
        const czarPhase = waitFor(a, 'room:phase-changed', isCzar)
        const result = waitFor(a, 'room:phase-changed', (p) => p.phase === 'czar-result', { timeoutMs: 15_000 })
        await ack(a, 'room:phase-set', { lobbyId, phase: 'czar' })
        await czarPhase
        const startedAt = Date.now()
        if (czarId === botId) {
            await result
            const tookMs = Date.now() - startedAt
            assert.ok(tookMs >= LEADIN_MS - 50, `the bot picked after ${tookMs} ms`)
            assert.ok(!lastOf(a, 'board:round-updated').currentRound.cardSelector.autoPicked)
            return
        }
        await ack(a, 'dev:next-phase', { lobbyId })
        await result
        const board = waitFor(a, 'room:phase-changed', (p) => p.phase === 'board')
        await ack(czarId === a.id ? a : b, 'round:next', { lobbyId })
        await board
        await sleep(100)
    }
    assert.fail('the bot was never czar')
})
