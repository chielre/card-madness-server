import { BLANK_CARD_TEXT_MAX_LENGTH } from './cards.js'
import { LOBBY_CODE_LENGTH } from './limits.js'
import { DEFAULT_LOBBY_SETTINGS, LOBBY_SETTINGS_LIMITS, LOBBY_SETTINGS_OPTIONS } from './lobbySettings.js'
import { MAX_PLAYER_NAME_LENGTH } from './player.js'
import { devFlag, isDevStage } from '../utils/env.js'

export const clientRules = () => ({
    settings: {
        defaults: DEFAULT_LOBBY_SETTINGS,
        options: LOBBY_SETTINGS_OPTIONS,
    },
    limits: {
        nameMaxLength: MAX_PLAYER_NAME_LENGTH,
        passwordMaxLength: LOBBY_SETTINGS_LIMITS.passwordMaxLength,
        lobbyCodeLength: LOBBY_CODE_LENGTH,
        blankCardTextMaxLength: BLANK_CARD_TEXT_MAX_LENGTH,
    },
})

export const devFeatures = () => ({
    skipName: devFlag('DEV_SKIP_NAME'),
    phaseButtons: devFlag('DEV_PHASE_BUTTONS'),
    spawnBots: isDevStage(),
})
