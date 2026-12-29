const TRUTHY = new Set(["1", "true", "yes", "on"])

export const envFlag = (name: string) => TRUTHY.has(String(process.env[name] ?? "").trim().toLowerCase())

export const envInt = (name: string, fallback: number) => {
    const raw = process.env[name]?.trim()
    const value = Number(raw)
    return raw && Number.isInteger(value) && value >= 0 ? value : fallback
}

export const isDevStage = () => process.env.STAGE === "development"

export const devFlag = (name: string) => isDevStage() && envFlag(name)
