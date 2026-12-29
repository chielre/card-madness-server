import { ensureBotLoop, spawnBotPlayer } from '../services/botService.js'
import { skipToNextPhase } from '../services/phaseFlowService.js'
import { devFlag, isDevStage } from '../utils/env.js'
import { emitPlayersUpdated } from './emitters.js'
import { INVALID, isLobbyId } from './validate.js'
import type { HandlerCtx } from './registerHandlers.js'

export const registerDevHandlers = ({ io, playerId, on, games }: HandlerCtx) => {
    on('dev:spawn-bot', ({ lobbyId, name }, reply) => {
        if (!isDevStage()) return reply({ error: 'not_allowed' })
        if (!isLobbyId(lobbyId) || (name !== undefined && typeof name !== 'string')) return reply(INVALID)
        const game = games.get(lobbyId)
        if (!game) return reply({ error: 'not_found' })
        if (game.host !== playerId) return reply({ error: 'not_host' })

        const res = spawnBotPlayer({ games, lobbyId, name: name?.trim() })
        if ('error' in res) return reply(res)
        emitPlayersUpdated(io, res.game)
        ensureBotLoop({ io, games, lobbyId })
        reply({ ok: true, player: res.player })
    })

    on('dev:next-phase', ({ lobbyId }, reply) => {
        if (!devFlag('DEV_PHASE_BUTTONS')) return reply({ error: 'not_allowed' })
        if (!isLobbyId(lobbyId)) return reply(INVALID)
        const game = games.get(lobbyId)
        if (!game) return reply({ error: 'not_found' })
        if (game.host !== playerId) return reply({ error: 'not_host' })

        const res = skipToNextPhase({ io, games, lobbyId })
        if (res && 'error' in res) return reply({ error: res.error })
        reply({ ok: true, phase: game.phase })
    })
}
