import { RATE_LIMITS } from '../config/limits.js'
import { metrics } from '../services/metricsService.js'
import { createTokenBucket } from '../utils/tokenBucket.js'

export type Ack = (response: unknown) => void
export type Handler = (payload: Record<string, any>, reply: Ack) => unknown

export const createSocketOn = (socket) => {
    const buckets = {
        default: createTokenBucket(RATE_LIMITS.default),
        cursor: createTokenBucket(RATE_LIMITS.cursor),
    }

    return (event: string, handler: Handler, { bucket = 'default', silent = false }: { bucket?: keyof typeof buckets, silent?: boolean } = {}) => {
        socket.on(event, async (...args: unknown[]) => {
            const last = args[args.length - 1]
            const ack = typeof last === 'function' ? last as Ack : null
            const reply: Ack = (response) => { ack?.(response) }
            const raw = args[0]
            const payload = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, any> : {}

            if (!buckets[bucket].take()) {
                metrics()?.limitedEvent(event, socket.data.ip)
                if (!silent) reply({ error: 'rate_limited' })
                return
            }
            const startedAt = performance.now()
            try {
                await handler(payload, reply)
                metrics()?.event(event, performance.now() - startedAt)
            } catch (err) {
                metrics()?.event(event, performance.now() - startedAt, err)
                console.error(`[${event}]`, err)
                reply({ error: 'internal_error' })
            }
        })
    }
}

export type SocketOn = ReturnType<typeof createSocketOn>
