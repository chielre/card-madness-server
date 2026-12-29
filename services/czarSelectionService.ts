import { askCzarQuestion, hasEveryoneVotedForCzar, recordCzarVote, resolveCzarVote } from './gameService.js'
import { schedulePhaseTimer, startTurn } from './phaseFlowService.js'
import { transitionPhase } from './phaseService.js'
import { czarSelectionLeadInMs, czarSelectionResultMs, czarSelectionTieMs } from '../config/czarSelection.js'
import { emitCzarSelection } from '../io/emitters.js'
import type { Games } from '../types/Room.js'

type Ctx = { io: any, games: Games, lobbyId: string }

const scheduleNextStep = (ctx: Ctx, durationMs: number) =>
    schedulePhaseTimer({
        io: ctx.io,
        lobbyId: ctx.lobbyId,
        phase: 'czar-selection',
        durationMs,
        onTimeout: () => continueCzarSelection(ctx),
    })

export const startCzarSelection = (ctx: Ctx) => {
    const { io, games, lobbyId } = ctx
    const res = askCzarQuestion({ games, lobbyId })
    if ('error' in res) return startTurn(ctx)

    const { game } = res
    if (game.phase !== 'czar-selection') {
        const moved = transitionPhase({ games, io, lobbyId, to: 'czar-selection' })
        if ('error' in moved) return moved
    }
    emitCzarSelection(io, game)
    scheduleNextStep(ctx, czarSelectionLeadInMs() + game.settings.czarVoteTimeMs)
    return { game }
}

const finishCzarVote = (ctx: Ctx) => {
    const res = resolveCzarVote({ games: ctx.games, lobbyId: ctx.lobbyId })
    if ('error' in res) return res
    emitCzarSelection(ctx.io, res.game)
    scheduleNextStep(ctx, res.tie ? czarSelectionTieMs() : czarSelectionResultMs())
    return res
}

export const continueCzarSelection = (ctx: Ctx) => {
    const game = ctx.games.get(ctx.lobbyId)
    if (game?.phase !== 'czar-selection') return { error: 'invalid_phase' }
    switch (game.czarSelection?.status) {
        case 'voting': return finishCzarVote(ctx)
        case 'tie': return startCzarSelection(ctx)
        default: return startTurn(ctx)
    }
}

export const resumeCzarSelection = ({ durationMs, ...ctx }: Ctx & { durationMs: number }) =>
    scheduleNextStep(ctx, durationMs)

export const finishCzarVoteIfComplete = (ctx: Ctx) => {
    const game = ctx.games.get(ctx.lobbyId)
    if (!game?.czarSelection) return
    if (hasEveryoneVotedForCzar(game)) finishCzarVote(ctx)
    else emitCzarSelection(ctx.io, game)
}

export const submitCzarVote = ({ playerId, targetId, ...ctx }: Ctx & { playerId: string, targetId: string }) => {
    const res = recordCzarVote({ games: ctx.games, lobbyId: ctx.lobbyId, playerId, targetId })
    if ('error' in res) return res
    finishCzarVoteIfComplete(ctx)
    return { ok: true }
}
