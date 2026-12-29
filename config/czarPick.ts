import { envInt } from '../utils/env.js'

const PER_SET_MS = 90
const PER_CARD_MS = 80

/** The clients turn the cards over, grind them and deal them out; the czar can pick after it. 0 turns the wait off. */
export const czarPickLeadInMs = (sets: number, cards: number) => {
    const base = envInt('CZAR_PICK_LEADIN_MS', 7800)
    return base && base + sets * PER_SET_MS + cards * PER_CARD_MS
}
