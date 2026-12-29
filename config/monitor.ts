import { envPath } from '../utils/paths.js'
import { envFlag } from '../utils/env.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export const MONITOR_PASSWORD_MIN_LENGTH = 12
export const MONITOR_AUTH_RATE = { perSecond: 0.1, burst: 10 }

export const METRICS_VERSION = 1
export const METRICS_SAMPLE_MS = 5000
export const METRICS_SAVE_MS = 5 * MINUTE
export const METRICS_RETENTION_MS = 7 * 24 * HOUR
export const METRICS_BUCKET_MS = MINUTE
export const METRICS_SLOT_MS = 10 * MINUTE
export const METRICS_CLIENT_MAX_AGE_MS = 24 * HOUR
export const METRICS_MAX_VISITORS = 50_000
export const METRICS_MAX_CLIENTS = 1000
export const METRICS_MAX_PATHS_PER_SLOT = 50
export const METRICS_MAX_LOG = 100

export const METRICS_RANGES = {
    '1h': { rangeMs: HOUR, stepMs: MINUTE },
    '24h': { rangeMs: 24 * HOUR, stepMs: 20 * MINUTE },
    '7d': { rangeMs: METRICS_RETENTION_MS, stepMs: 2 * HOUR },
} as const

export type MetricsRange = keyof typeof METRICS_RANGES

export const monitorConfig = () => ({
    enabled: envFlag('MONITOR_ENABLED'),
    host: process.env.MONITOR_HOST?.trim() || '127.0.0.1',
    port: Number(process.env.MONITOR_PORT || 3002),
    password: process.env.MONITOR_PASSWORD ?? '',
    allow: process.env.MONITOR_ALLOW ?? '',
    file: envPath('METRICS_FILE', 'data/metrics.json'),
})
