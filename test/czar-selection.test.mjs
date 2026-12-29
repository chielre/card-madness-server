import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { FIXTURE_PACKS_DIR, ack, closeAll, eventsOf, lastOf, sleep, startServer, startTwoPlayerGame, tempDir, waitFor } from './helpers.mjs'

const packsDir = tempDir('cm-czar-packs-')
fs.cpSync(FIXTURE_PACKS_DIR, packsDir, { recursive: true })
fs.cpSync(path.join(packsDir, 'test_pack'), path.join(packsDir, 'no_questions'), { recursive: true })
for (const lang of ['en', 'nl']) {
    const file = path.join(packsDir, 'test_pack', 'cards', `${lang}.json`)
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), czar_questions: ['Q0?', 'Q1?', 'Q2?', 'Q3?', 'Q4?'] }))
}
process.env.PACKS_DIR = packsDir
const env = { PACKS_DIR: packsDir, CZAR_SELECTION_LEADIN_MS: '300', CZAR_SELECTION_TIE_MS: '200', CZAR_SELECTION_RESULT_MS: '200' }

let gs, normalize, server
before(async () => {
    gs = await import('../dist/services/gameService.js')
    normalize = (await import('../dist/config/lobbySettings.js')).normalizeLobbySettings
    server = await startServer({ env })
})
after(() => server.stop())

const setup = (mode, { names = ['A', 'B', 'C'], packs = ['test_pack'], roundCount = 2 } = {}) => {
    const games = new Map()
    const { game } = gs.createGame({ games, hostId: names[0], hostName: names[0], language: 'en', settings: { czarSelectionMode: mode, roundCount } })
    for (const id of names.slice(1)) gs.joinGame({ games, lobbyId: game.lobbyId, player: { id, name: id } })
    game.selectedPacks = packs
    gs.prepareGame({ games, lobbyId: game.lobbyId })
    const ref = { games, lobbyId: game.lobbyId }
    const vote = (votes) => {
        assert.ok(!gs.askCzarQuestion(ref).error)
        game.phase = 'czar-selection'
        for (const [playerId, targetId] of Object.entries(votes)) assert.equal(gs.recordCzarVote({ ...ref, playerId, targetId }).error, undefined)
        return gs.resolveCzarVote(ref)
    }
    return { game, ref, vote, ids: () => game.czarSelection.ranking.map((r) => r.playerId) }
}

const playGame = (mode, winners, options) => {
    const { game, ref, vote } = setup(mode, options)
    const turns = []
    for (;;) {
        const voted = gs.needsCzarSelection(game)
        if (voted) vote({ A: winners[0], B: winners[0], C: winners.shift() })
        const plan = gs.planNextTurn(ref)
        if (plan.done) return turns
        turns.push((voted ? '*' : '') + plan.czarId)
        game.currentRound = plan.turn
    }
}

test('the most votes win, the rest follows by votes', () => {
    const { game, vote, ids } = setup('once', { names: ['A', 'B', 'C', 'D', 'E', 'F'] })
    assert.equal(vote({ A: 'C', B: 'C', C: 'C', D: 'E', E: 'E', F: 'A' }).tie, false)
    assert.deepEqual(ids().slice(0, 3), ['C', 'E', 'A'])
    assert.deepEqual(new Set(ids()), new Set(['A', 'B', 'C', 'D', 'E', 'F']))
    assert.equal(game.czarSelection.drawn, false)
})

test('a shared second place is random and needs no new question', () => {
    const seconds = new Set()
    for (let i = 0; i < 60; i += 1) {
        const { vote, ids } = setup('once', { names: ['A', 'B', 'C', 'D'] })
        assert.equal(vote({ A: 'A', B: 'A', C: 'B', D: 'C' }).tie, false)
        assert.equal(ids()[0], 'A')
        assert.equal(ids()[3], 'D')
        seconds.add(ids()[1])
    }
    assert.deepEqual(seconds, new Set(['B', 'C']))
})

test('a shared first place gives 3 new questions, then the server draws one of the tied players', () => {
    const winners = new Set()
    for (let i = 0; i < 60; i += 1) {
        const { game, vote, ids } = setup('once')
        const questions = new Set()
        const tied = () => {
            const res = vote({ A: 'A', B: 'B' })
            questions.add(game.czarSelection.question.question_id)
            return res.tie
        }
        assert.deepEqual([tied(), tied(), tied(), tied()], [true, true, true, false])
        assert.equal(questions.size, 4)
        assert.equal(game.czarSelection.attempt, 4)
        assert.equal(game.czarSelection.drawn, true)
        winners.add(ids()[0])
    }
    assert.deepEqual(winners, new Set(['A', 'B']))
})

test('a new question after a tie can still give a winner; without any vote the server draws at once', () => {
    const { game, vote, ids } = setup('once')
    assert.equal(vote({ A: 'A', B: 'B' }).tie, true)
    assert.equal(vote({ A: 'B', B: 'B' }).tie, false)
    assert.equal(ids()[0], 'B')
    assert.equal(game.czarSelection.drawn, false)

    const silent = setup('once')
    assert.equal(silent.vote({}).tie, false)
    assert.equal(silent.game.czarSelection.drawn, true)
})

test('modes: when there is a vote and who becomes czar', () => {
    assert.deepEqual(playGame('off', []), ['A', 'B', 'C', 'A', 'B', 'C'])

    const once = playGame('once', ['C'])
    assert.equal(once[0], '*C')
    assert.deepEqual(once.slice(3), ['C', ...once.slice(1, 3)])
    assert.equal(new Set(once.slice(0, 3)).size, 3)

    const round = playGame('round', ['C', 'B'])
    assert.equal(round[0], '*C')
    assert.equal(round[3], '*B')
    assert.deepEqual(new Set(round.slice(3).map((id) => id.replace('*', ''))), new Set(['A', 'B', 'C']))
    assert.equal(round.filter((id) => id.startsWith('*')).length, 2)

    assert.deepEqual(playGame('always', ['B', 'B', 'A', 'C', 'C', 'B']), ['*B', '*B', '*A', '*C', '*C', '*B'])
})

test('packs without questions: no vote, the normal order', () => {
    assert.deepEqual(playGame('always', [], { packs: ['no_questions'], roundCount: 1 }), ['A', 'B', 'C'])
})

test('vote rules, and the votes of and for a leaver disappear', () => {
    const { game, ref } = setup('once')
    gs.askCzarQuestion(ref)
    assert.equal(gs.recordCzarVote({ ...ref, playerId: 'A', targetId: 'B' }).error, 'invalid_phase')
    game.phase = 'czar-selection'
    assert.equal(gs.recordCzarVote({ ...ref, playerId: 'X', targetId: 'B' }).error, 'player_not_found')
    assert.equal(gs.recordCzarVote({ ...ref, playerId: 'A', targetId: 'X' }).error, 'invalid_player')
    assert.ok(gs.recordCzarVote({ ...ref, playerId: 'A', targetId: 'B' }).game)
    assert.equal(gs.recordCzarVote({ ...ref, playerId: 'A', targetId: 'A' }).error, 'already_voted')
    gs.recordCzarVote({ ...ref, playerId: 'C', targetId: 'C' })
    gs.leaveGame({ ...ref, playerId: 'B' })
    assert.deepEqual(game.czarSelection.votes, { C: 'C' })
    gs.resolveCzarVote(ref)
    assert.equal(gs.recordCzarVote({ ...ref, playerId: 'A', targetId: 'C' }).error, 'voting_closed')
})

test('settings are normalized', () => {
    assert.equal(normalize({ czarSelectionMode: 'always' }).czarSelectionMode, 'always')
    assert.equal(normalize({ czarSelectionMode: 'constructor' }).czarSelectionMode, 'off')
    assert.equal(normalize({ czarVoteTimeMs: 1 }).czarVoteTimeMs, 10_000)
})

const statuses = (s) => eventsOf(s, 'czar:selection-updated').map((p) => p.selection.status)
const startSelection = (url, settings = {}) =>
    startTwoPlayerGame(url, { czarSelectionMode: 'once', ...settings }, 'czar:selection-updated')

test('over the socket: secret vote, tie, new question, winner becomes czar', async () => {
    const { a, b, lobbyId } = await startSelection(server.url)
    const first = lastOf(a, 'czar:selection-updated').selection
    assert.equal(first.maxAttempts, 4)
    const timer = lastOf(a, 'room:phase-timer')
    assert.equal(timer.phase, 'czar-selection')
    const voteTimeMs = timer.expiresAt - first.votingOpensAt
    assert.ok(Math.abs(voteTimeMs - (timer.durationMs - 300)) < 100, `the vote time starts after the lead-in: ${voteTimeMs}`)

    assert.deepEqual(await ack(a, 'czar:selection-vote', { lobbyId, playerId: a.id }), { ok: true })
    await sleep(50)
    const open = lastOf(b, 'czar:selection-updated').selection
    assert.deepEqual(open.votedIds, [a.id])
    assert.equal(open.votes, undefined)
    assert.equal((await ack(a, 'room:state', { lobbyId })).czarSelection.myVote, a.id)
    assert.equal((await ack(b, 'room:state', { lobbyId })).czarSelection.myVote, undefined)

    const second = waitFor(b, 'czar:selection-updated', (p) => p.selection.attempt === 2)
    await ack(b, 'czar:selection-vote', { lobbyId, playerId: b.id })
    assert.notEqual((await second).selection.question.question_id, first.question.question_id)

    const board = waitFor(a, 'board:round-started')
    await ack(a, 'czar:selection-vote', { lobbyId, playerId: b.id })
    await ack(b, 'czar:selection-vote', { lobbyId, playerId: b.id })
    assert.equal((await board).currentRound.cardSelector.player, b.id)
    assert.deepEqual(statuses(a), ['voting', 'voting', 'tie', 'voting', 'voting', 'decided'])
    assert.equal((await ack(a, 'room:state', { lobbyId })).czarSelection, null)
    closeAll(a, b)
})

test('leaving during the vote with 2 players goes back to the lobby', async () => {
    const { a, b, lobbyId } = await startSelection(server.url)
    const lobby = waitFor(a, 'room:phase-changed', (p) => p.phase === 'lobby')
    await ack(b, 'room:leave', { lobbyId })
    await lobby
    assert.equal((await ack(a, 'room:state', { lobbyId })).czarSelection, null)
    closeAll(a, b)
})

test('the vote ends when the time is up, and a restart of the server keeps it going', async (t) => {
    const stateFile = path.join(tempDir('cm-czar-state-'), 'lobbies.json')
    const one = await startServer({ env: { ...env, STATE_FILE: stateFile } })
    t.after(() => one.stop())
    const { a, b } = await startSelection(one.url, { czarVoteTimeMs: 10_000 })
    await sleep(2500)
    closeAll(a, b)
    await one.stop()
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')).lobbies[0]
    assert.equal(saved.game.phase, 'czar-selection')

    const two = await startServer({ env: { ...env, STATE_FILE: stateFile } })
    t.after(() => two.stop())
    const deadline = Date.now() + 15_000
    let phase
    while (Date.now() < deadline && phase !== 'board') {
        await sleep(1000)
        phase = JSON.parse(fs.readFileSync(stateFile, 'utf8')).lobbies[0]?.game.phase
    }
    assert.equal(phase, 'board')
})

test('only the first question has an introduction, and the lottery and the vote come after it', () => {
    process.env.CZAR_SELECTION_INTRO_MS = '3000'
    process.env.CZAR_SELECTION_LEADIN_MS = '5000'
    try {
        const { game, ref } = setup('once')
        const ask = () => {
            const askedAt = Date.now()
            gs.askCzarQuestion(ref)
            const { lotteryStartsAt, votingOpensAt } = game.czarSelection
            assert.equal(votingOpensAt - lotteryStartsAt, 5000)
            return lotteryStartsAt - askedAt
        }
        assert.ok(ask() >= 3000)
        game.czarSelection.status = 'tie'
        assert.ok(ask() < 1000)
    } finally {
        delete process.env.CZAR_SELECTION_INTRO_MS
        delete process.env.CZAR_SELECTION_LEADIN_MS
    }
})
