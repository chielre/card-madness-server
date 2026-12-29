import type { BlackCard, CardSelector, PlayerSelectedCardEntry } from './Cards.js'
import type { RoomPlayer } from './Player.js'
import type { CzarSelectionMode, LobbyVisibility } from '../config/lobbySettings.js'

export type Phase =
    | 'lobby'
    | 'starting'
    | 'intro'
    | 'czar-selection'
    | 'board'
    | 'czar'
    | 'czar-result'
    | 'results'

export interface CzarRatingState {
    active: boolean
    votes: Record<string, 'up' | 'down'>
    up: number
    down: number
    resolved: boolean
    result?: 'win' | 'lose' | 'tie'
    bonus?: number
    durationMs?: number
    expiresAt?: number
}

export interface RoundScore {
    playerId: string
    from: number
    to: number
}

export interface RoundState {
    cardSelector: CardSelector
    blackCard: BlackCard | null
    playerSelectedCards: PlayerSelectedCardEntry[]
    /** The czar can pick from this moment, when every client shows the cards */
    czarPickOpensAt?: number
    czarRating?: CzarRatingState
    /** Points of every player before and after this turn, card swaps included */
    scores?: RoundScore[]
}

export interface CzarSelectionState {
    question: { pack: string, question_id: number }
    /** 1 for the first question, one higher for every new question after a tie */
    attempt: number
    status: 'voting' | 'tie' | 'decided'
    /** The end of the introduction; only a first question has one */
    lotteryStartsAt: number
    votingOpensAt: number
    /** Voter id -> id of the player voted for */
    votes: Record<string, string>
    ranking: { playerId: string, votes: number }[]
    /** The first place was shared, so the server drew the czar */
    drawn: boolean
}

export interface LobbySettings {
    keepLobbyOpen: boolean
    roundTimeMs: number
    czarPickTimeMs: number
    roundCount: number
    cardSwapEnabled: boolean
    czarRatingEnabled: boolean
    czarRatingTimeMs: number
    selectionLockTimeMs: number
    visibility: LobbyVisibility
    maxPlayers: number
    blankCardsEnabled: boolean
    blankCardsPerPlayer: number
    czarSelectionMode: CzarSelectionMode
    czarVoteTimeMs: number
}

export interface Room {
    lobbyId: string
    host: string
    players: RoomPlayer[]
    language: string
    phase: Phase
    currentRound: number
    /** Current game round (1..settings.roundCount): one game round = everyone has been czar once */
    gameRound: number
    /** Player ids still waiting to be czar in the current game round (snapshot, mid-game joiners excluded) */
    czarQueue: string[]
    rounds: Record<number, RoundState>
    selectedPacks: string[]
    settings: LobbySettings
    passwordHash: string | null
    createdAt: number
    bannedIds: string[]
    nextBlankCardId?: number
    czarSelection?: CzarSelectionState | null
    /** Player ids in the order of the last czar vote */
    czarOrder?: string[]
    usedCzarQuestions?: string[]
}

export type Games = Map<string, Room>
