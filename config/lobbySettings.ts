export const LOBBY_VISIBILITIES = ['public', 'password', 'private'] as const
export type LobbyVisibility = typeof LOBBY_VISIBILITIES[number]

/** When the players vote on who becomes czar: never, at the start, every time everyone has been czar, or before every turn */
export const CZAR_SELECTION_MODES = ['off', 'once', 'round', 'always'] as const
export type CzarSelectionMode = typeof CZAR_SELECTION_MODES[number]

export const LOBBY_SETTINGS_LIMITS = {
    roundTimeMinMs: 40_000,
    roundTimeMaxMs: 120_000,
    czarPickTimeMinMs: 40_000,
    czarPickTimeMaxMs: 120_000,
    roundCountMin: 1,
    roundCountMax: 8,
    czarRatingTimeMinMs: 10_000,
    czarRatingTimeMaxMs: 120_000,
    selectionLockTimeMinMs: 2_000,
    selectionLockTimeMaxMs: 20_000,
    maxPlayersMin: 3,
    maxPlayersMax: 15,
    blankCardsPerPlayerMin: 1,
    blankCardsPerPlayerMax: 5,
    czarVoteTimeMinMs: 10_000,
    czarVoteTimeMaxMs: 120_000,
    passwordMaxLength: 64,
} as const

export const DEFAULT_LOBBY_SETTINGS = {
    keepLobbyOpen: true,
    roundTimeMs: 60_000,
    czarPickTimeMs: 60_000,
    roundCount: 2,
    cardSwapEnabled: true,
    czarRatingEnabled: true,
    czarRatingTimeMs: 30_000,
    selectionLockTimeMs: 10_000,
    visibility: 'private' as LobbyVisibility,
    maxPlayers: 10,
    blankCardsEnabled: false,
    blankCardsPerPlayer: 2,
    czarSelectionMode: 'off' as CzarSelectionMode,
    czarVoteTimeMs: 30_000,
}

const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i)

export const LOBBY_SETTINGS_OPTIONS = {
    roundTimeMs: [40_000, 60_000, 120_000],
    czarPickTimeMs: [40_000, 60_000, 120_000],
    roundCount: range(LOBBY_SETTINGS_LIMITS.roundCountMin, LOBBY_SETTINGS_LIMITS.roundCountMax),
    czarRatingTimeMs: [10_000, 30_000, 60_000, 120_000],
    selectionLockTimeMs: [3_000, 5_000, 10_000, 15_000],
    maxPlayers: range(LOBBY_SETTINGS_LIMITS.maxPlayersMin, LOBBY_SETTINGS_LIMITS.maxPlayersMax),
    visibility: LOBBY_VISIBILITIES,
    blankCardsPerPlayer: range(LOBBY_SETTINGS_LIMITS.blankCardsPerPlayerMin, LOBBY_SETTINGS_LIMITS.blankCardsPerPlayerMax),
    czarSelectionMode: CZAR_SELECTION_MODES,
    czarVoteTimeMs: [15_000, 30_000, 60_000],
}

type LobbySettingsInput = {
    keepLobbyOpen?: boolean
    roundTimeMs?: number
    czarPickTimeMs?: number
    roundCount?: number
    cardSwapEnabled?: boolean
    czarRatingEnabled?: boolean
    czarRatingTimeMs?: number
    selectionLockTimeMs?: number
    visibility?: unknown
    maxPlayers?: number
    blankCardsEnabled?: boolean
    blankCardsPerPlayer?: number
    czarSelectionMode?: unknown
    czarVoteTimeMs?: number
} | null | undefined

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

const toBoolean = (value, fallback) =>
    typeof value === 'boolean' ? value : fallback

const toNumber = (value, fallback) => {
    const next = Number(value)
    return Number.isFinite(next) ? next : fallback
}

const toVisibility = (value): LobbyVisibility =>
    LOBBY_VISIBILITIES.includes(value) ? value : DEFAULT_LOBBY_SETTINGS.visibility

const toCzarSelectionMode = (value): CzarSelectionMode =>
    CZAR_SELECTION_MODES.includes(value) ? value : DEFAULT_LOBBY_SETTINGS.czarSelectionMode

const normalizeMs = (value, fallback, min, max) =>
    clamp(Math.round(toNumber(value, fallback)), min, max)

export const normalizeLobbySettings = (settings?: LobbySettingsInput) => ({
    keepLobbyOpen: toBoolean(settings?.keepLobbyOpen, DEFAULT_LOBBY_SETTINGS.keepLobbyOpen),
    roundTimeMs: normalizeMs(
        settings?.roundTimeMs,
        DEFAULT_LOBBY_SETTINGS.roundTimeMs,
        LOBBY_SETTINGS_LIMITS.roundTimeMinMs,
        LOBBY_SETTINGS_LIMITS.roundTimeMaxMs
    ),
    czarPickTimeMs: normalizeMs(
        settings?.czarPickTimeMs,
        DEFAULT_LOBBY_SETTINGS.czarPickTimeMs,
        LOBBY_SETTINGS_LIMITS.czarPickTimeMinMs,
        LOBBY_SETTINGS_LIMITS.czarPickTimeMaxMs
    ),
    roundCount: normalizeMs(
        settings?.roundCount,
        DEFAULT_LOBBY_SETTINGS.roundCount,
        LOBBY_SETTINGS_LIMITS.roundCountMin,
        LOBBY_SETTINGS_LIMITS.roundCountMax
    ),
    cardSwapEnabled: toBoolean(settings?.cardSwapEnabled, DEFAULT_LOBBY_SETTINGS.cardSwapEnabled),
    czarRatingEnabled: toBoolean(settings?.czarRatingEnabled, DEFAULT_LOBBY_SETTINGS.czarRatingEnabled),
    czarRatingTimeMs: normalizeMs(
        settings?.czarRatingTimeMs,
        DEFAULT_LOBBY_SETTINGS.czarRatingTimeMs,
        LOBBY_SETTINGS_LIMITS.czarRatingTimeMinMs,
        LOBBY_SETTINGS_LIMITS.czarRatingTimeMaxMs
    ),
    selectionLockTimeMs: normalizeMs(
        settings?.selectionLockTimeMs,
        DEFAULT_LOBBY_SETTINGS.selectionLockTimeMs,
        LOBBY_SETTINGS_LIMITS.selectionLockTimeMinMs,
        LOBBY_SETTINGS_LIMITS.selectionLockTimeMaxMs
    ),
    visibility: toVisibility(settings?.visibility),
    maxPlayers: normalizeMs(
        settings?.maxPlayers,
        DEFAULT_LOBBY_SETTINGS.maxPlayers,
        LOBBY_SETTINGS_LIMITS.maxPlayersMin,
        LOBBY_SETTINGS_LIMITS.maxPlayersMax
    ),
    blankCardsEnabled: toBoolean(settings?.blankCardsEnabled, DEFAULT_LOBBY_SETTINGS.blankCardsEnabled),
    blankCardsPerPlayer: normalizeMs(
        settings?.blankCardsPerPlayer,
        DEFAULT_LOBBY_SETTINGS.blankCardsPerPlayer,
        LOBBY_SETTINGS_LIMITS.blankCardsPerPlayerMin,
        LOBBY_SETTINGS_LIMITS.blankCardsPerPlayerMax
    ),
    czarSelectionMode: toCzarSelectionMode(settings?.czarSelectionMode),
    czarVoteTimeMs: normalizeMs(
        settings?.czarVoteTimeMs,
        DEFAULT_LOBBY_SETTINGS.czarVoteTimeMs,
        LOBBY_SETTINGS_LIMITS.czarVoteTimeMinMs,
        LOBBY_SETTINGS_LIMITS.czarVoteTimeMaxMs
    ),
})
