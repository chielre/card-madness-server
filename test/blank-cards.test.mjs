import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { FIXTURE_PACKS_DIR, ack, closeAll, handOf, lastOf, startServer, startTwoPlayerGame, waitFor } from './helpers.mjs'

process.env.PACKS_DIR = FIXTURE_PACKS_DIR

let gs, server
before(async () => {
    gs = await import('../dist/services/gameService.js')
    server = await startServer()
})
after(() => server.stop())

const isUnfilled = (c) => c.blank && c.text === undefined
const blankOf = (player) => player.white_cards.find(isUnfilled)

const boardGame = (settings = { blankCardsEnabled: true, blankCardsPerPlayer: 2 }) => {
    const games = new Map()
    const { game } = gs.createGame({ games, hostId: 'A', hostName: 'A', language: 'en', settings })
    gs.joinGame({ games, lobbyId: game.lobbyId, player: { id: 'B', name: 'B' } })
    game.selectedPacks = ['test_pack']
    assert.ok(!('error' in gs.prepareGame({ games, lobbyId: game.lobbyId })))
    game.phase = 'board'
    gs.setRound({ games, lobbyId: game.lobbyId, to: 1, czarId: 'A' })
    const b = game.players[1]
    return { games, game, b, ref: { games, lobbyId: game.lobbyId, playerId: 'B' } }
}

test('blank cards are only dealt when the host turned them on', () => {
    assert.ok(boardGame({}).game.players.every((p) => p.white_cards.length === 5 && !p.white_cards.some((c) => c.blank)))
    const { game } = boardGame()
    assert.ok(game.players.every((p) => p.white_cards.length === 5 && p.white_cards.filter((c) => c.blank).length === 1))
    assert.notEqual(blankOf(game.players[0]).card_id, blankOf(game.players[1]).card_id)
})

test('a player gets the next blank after filling one, up to the limit of the host', () => {
    const { games, game, b, ref } = boardGame()
    const playNextTurn = () => {
        const blank = blankOf(b)
        if (blank) gs.fillBlankCard({ ...ref, card: blank, text: 'mine' })
        const card = b.white_cards.find((c) => c.blank) ?? b.white_cards[0]
        assert.ok(gs.selectPlayerCard({ ...ref, cards: [card] }).game)
        gs.finalizeRound({ games, lobbyId: game.lobbyId })
        game.rounds[1].playerSelectedCards = []
        return !!card.blank
    }
    assert.deepEqual([playNextTurn(), playNextTurn(), playNextTurn()], [true, true, false])
    assert.equal(b.white_cards.length, 5)
})

test('an unfilled blank cannot be played, also not by the server when time is up', () => {
    const { games, game, b, ref } = boardGame()
    assert.equal(gs.selectPlayerCard({ ...ref, cards: [blankOf(b)] }).error, 'card_not_filled')
    for (let i = 0; i < 100; i += 1) {
        game.rounds[1].playerSelectedCards = []
        gs.autoSelectMissingPlayerCards({ games, lobbyId: game.lobbyId })
        assert.ok(!isUnfilled(game.rounds[1].playerSelectedCards[0].cards[0]))
    }
})

test('fillBlankCard cleans and checks the text and works once', () => {
    const { b, ref } = boardGame()
    const card = { ...blankOf(b) }
    const fill = (text, target = card) => gs.fillBlankCard({ ...ref, card: target, text }).error
    assert.equal(fill('x', b.white_cards.find((c) => !c.blank)), 'card_not_blank')
    assert.equal(fill('x', { pack: '@blank', card_id: 999 }), 'card_not_found')
    assert.equal(fill(' \n\u200b '), 'text_required')
    assert.equal(fill('x'.repeat(81)), 'text_too_long')
    assert.equal(fill('  my\n own  :name '), undefined)
    assert.equal(b.white_cards.find((c) => c.blank).text, 'my own :name')
    assert.equal(fill('other'), 'already_filled')
})

test('over the socket: fill, play, take back, not editable, hidden from others until the czar phase', async () => {
    const { a, b, lobbyId } = await startTwoPlayerGame(server.url, { blankCardsEnabled: true, blankCardsPerPlayer: 1 })
    const [czar, player] = lastOf(a, 'board:round-started').currentRound.cardSelector.player === a.id ? [a, b] : [b, a]
    const blank = handOf(player).find((c) => c.blank)

    assert.equal((await ack(player, 'player:card-fill', { lobbyId, card: blank })).error, 'invalid_payload')
    assert.equal((await ack(czar, 'player:card-fill', { lobbyId, card: blank, text: 'stolen' })).error, 'card_not_found')
    assert.equal((await ack(player, 'player:card-selected', { lobbyId, cards: [blank] })).error, 'card_not_filled')
    assert.deepEqual(await ack(player, 'player:card-fill', { lobbyId, card: blank, text: 'secret text' }), { ok: true })
    assert.equal(handOf(player).find((c) => c.blank).text, 'secret text')

    assert.deepEqual(await ack(player, 'player:card-selected', { lobbyId, cards: [blank] }), { ok: true })
    assert.deepEqual(await ack(player, 'player:card-unselected', { lobbyId }), { ok: true })
    assert.equal((await ack(player, 'player:card-fill', { lobbyId, card: blank, text: 'changed' })).error, 'already_filled')
    assert.ok(!JSON.stringify(czar.log).includes('secret text'))

    const czarPhase = waitFor(czar, 'board:round-updated', (p) => p.currentRound?.playerSelectedCards?.[0]?.cards?.length > 0)
    await ack(player, 'player:card-selected', { lobbyId, cards: [blank] })
    assert.equal((await czarPhase).currentRound.playerSelectedCards[0].cards[0].text, 'secret text')
    closeAll(a, b)
})
