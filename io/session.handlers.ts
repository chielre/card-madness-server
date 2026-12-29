import { getPackVersions } from '../utils/packVersions.js'
import { clientRules, devFeatures } from '../config/clientRules.js'
import type { HandlerCtx } from './registerHandlers.js'

export const registerSessionHandlers = ({ on, playerId, socketRooms }: HandlerCtx) => {
    on('session:hello', (_payload, reply) => {
        reply({
            ok: true,
            playerId,
            serverTime: Date.now(),
            lobbyId: [...(socketRooms.get(playerId) ?? [])][0] ?? null,
            packs: getPackVersions(),
            rules: clientRules(),
            dev: devFeatures(),
        })
    })
}
