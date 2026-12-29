const envInt = (name: string, fallback: number) => {
    const raw = process.env[name]?.trim()
    const value = Number(raw)
    return raw && Number.isInteger(value) && value >= 0 ? value : fallback
}

/** How many new questions follow when the first place is shared, before the server draws a czar */
export const czarSelectionMaxRetries = () => envInt('CZAR_SELECTION_MAX_RETRIES', 3)

/** The clients draw the question with a lottery animation; the vote time starts after it */
export const czarSelectionLeadInMs = () => envInt('CZAR_SELECTION_LEADIN_MS', 5000)

export const czarSelectionTieMs = () => envInt('CZAR_SELECTION_TIE_MS', 5000)
export const czarSelectionResultMs = () => envInt('CZAR_SELECTION_RESULT_MS', 6500)
