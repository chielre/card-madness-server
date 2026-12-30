export interface PackCards {
    black: string[]
    white: string[]
    /** Questions that the players answer with a name to choose the czar */
    czar_questions?: string[]
}

export interface PackTranslation {
    name?: string
    description?: string
}

export interface PackMeta {
    id: string
    name?: string
    description?: string
    translations?: Record<string, PackTranslation>
    nsfw?: boolean
    author?: {
        name?: string
        link?: string | null
    }
    language?: {
        fallback?: string
        supported_languages?: string[]
    }
    extension?: { base_pack?: string }
    background?: string[]
    gradient_from?: string
    gradient_to?: string
    [key: string]: unknown
}

/** What the client gets in session:hello. Mirrored in src/utils/packs.ts of the client repository. */
export type ClientPack = Pick<PackMeta, 'id' | 'name' | 'author' | 'description' | 'translations' | 'nsfw' | 'extension' | 'language' | 'background' | 'gradient_from' | 'gradient_to'> & {
    deprecatedNote: string | null
    assets: { background?: string, logo?: string, partner?: string, author?: string, music?: string }
    cards: Record<string, string>
    czarQuestionCount: number
}
