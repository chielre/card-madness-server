import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { SUPPORTED_LANGUAGES } from '../config/cards.js'
import { PACKS_DIR } from '../config/paths.js'
import type { ClientPack, PackMeta } from '../types/Pack.js'
import { getPackCards } from './cards.js'
import { getPacks } from './packs.js'

export type PackFile = { type: string, body: Buffer, gzip?: Buffer }

const ASSETS = {
    background: { name: 'background.png', type: 'image/png' },
    logo: { name: 'logo.png', type: 'image/png' },
    partner: { name: 'partner.png', type: 'image/png' },
    author: { name: 'author.png', type: 'image/png' },
    music: { name: 'music.mp3', type: 'audio/mpeg' },
}
const DEPRECATED_NOTE_MAX_WORDS = 500

const readFile = (file: string) => {
    try {
        return fs.readFileSync(file)
    } catch {
        return null
    }
}

const deprecatedNote = (dir: string) => {
    const name = fs.readdirSync(dir).find((file) => file.startsWith('DEPRECATED.'))
    if (!name) return null
    const words = (readFile(path.join(dir, name))?.toString('utf8') ?? '').trim().split(/\s+/).filter(Boolean)
    const note = words.slice(0, DEPRECATED_NOTE_MAX_WORDS).join(' ')
    return words.length > DEPRECATED_NOTE_MAX_WORDS ? `${note}...` : note
}

export const buildPackFiles = () => {
    const files = new Map<string, PackFile>()

    // The hash in the link changes with the content, so browsers may keep a file forever.
    const publish = (packId: string, name: string, file: PackFile) => {
        const hash = createHash('sha256').update(file.body).digest('hex').slice(0, 16)
        const url = `/packs/${encodeURIComponent(packId)}/${hash}/${name}`
        files.set(url, file)
        return url
    }

    const describe = (meta: PackMeta): ClientPack | null => {
        const cards: ClientPack['cards'] = {}
        let czarQuestionCount = 0
        for (const language of SUPPORTED_LANGUAGES) {
            const packCards = getPackCards(meta.id, language)
            if (!packCards) continue
            czarQuestionCount = Math.max(czarQuestionCount, packCards.czar_questions?.length ?? 0)
            const body = Buffer.from(JSON.stringify(packCards))
            cards[language] = publish(meta.id, 'cards.json', { type: 'application/json; charset=utf-8', body, gzip: gzipSync(body) })
        }
        if (!Object.keys(cards).length) return null

        const dir = path.join(PACKS_DIR, meta.id)
        const assets: ClientPack['assets'] = {}
        for (const [key, { name, type }] of Object.entries(ASSETS)) {
            const body = readFile(path.join(dir, name))
            if (body) assets[key] = publish(meta.id, name, { type, body })
        }

        const { id, name, author, description, translations, nsfw, extension, language, background, gradient_from, gradient_to } = meta
        return {
            id, name, author, description, translations, nsfw, extension, language, background, gradient_from, gradient_to,
            deprecatedNote: deprecatedNote(dir), assets, cards, czarQuestionCount,
        }
    }

    const packs = getPacks().map(describe).filter((pack): pack is ClientPack => !!pack)
    return { packs, files }
}

let built: ReturnType<typeof buildPackFiles> | null = null

export const getPackFiles = () => built ??= buildPackFiles()
