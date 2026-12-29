import { envInt } from '../utils/env.js'

/** How many new questions follow when the first place is shared, before the server draws a czar */
export const czarSelectionMaxRetries = () => envInt('CZAR_SELECTION_MAX_RETRIES', 3)

/** The clients introduce the vote before the first question */
export const czarSelectionIntroMs = () => envInt('CZAR_SELECTION_INTRO_MS', 3200)

/** The clients draw the question with a lottery animation; the vote time starts after it */
export const czarSelectionLeadInMs = () => envInt('CZAR_SELECTION_LEADIN_MS', 5000)

export const czarSelectionTieMs = () => envInt('CZAR_SELECTION_TIE_MS', 5000)
export const czarSelectionResultMs = () => envInt('CZAR_SELECTION_RESULT_MS', 6500)
