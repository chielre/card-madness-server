import type { IncomingMessage, ServerResponse } from 'node:http'
import { RATE_LIMITS } from '../config/limits.js'
import { requestIp } from '../utils/clientIp.js'
import { getPackFiles } from '../utils/packFiles.js'
import { createKeyedBuckets } from '../utils/tokenBucket.js'

export const createPackRequestHandler = ({ isAllowedOrigin }: { isAllowedOrigin: (origin: string | undefined) => boolean }) => {
    const buckets = createKeyedBuckets(RATE_LIMITS.packFile)

    return (req: IncomingMessage, res: ServerResponse) => {
        const { origin } = req.headers
        res.setHeader('Vary', 'Origin, Accept-Encoding')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        if (origin && isAllowedOrigin(origin)) res.setHeader('Access-Control-Allow-Origin', origin)

        const refuse = (status: number, headers = {}) => {
            res.writeHead(status, { 'Cache-Control': 'no-store', ...headers }).end()
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(405, { Allow: 'GET, HEAD' })
        if (!buckets.take(requestIp(req.socket.remoteAddress, req.headers))) return refuse(429, { 'Retry-After': '1' })
        const file = getPackFiles().files.get((req.url ?? '').split('?')[0])
        if (!file) return refuse(404)

        const useGzip = !!file.gzip && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
        const body = useGzip ? file.gzip : file.body
        res.writeHead(200, {
            'Content-Type': file.type,
            'Content-Length': body.length,
            'Cache-Control': 'public, max-age=31536000, immutable',
            ...(useGzip ? { 'Content-Encoding': 'gzip' } : {}),
        })
        res.end(req.method === 'HEAD' ? undefined : body)
    }
}
