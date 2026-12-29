import fs from 'node:fs'
import os from 'node:os'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { PROJECT_ROOT } from './paths.js'

const cpuTimes = () => os.cpus().reduce((sum, { times }) => {
    const total = Object.values(times).reduce((a, b) => a + b, 0)
    return { idle: sum.idle + times.idle, total: sum.total + total }
}, { idle: 0, total: 0 })

const temperature = () => {
    try {
        return Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 1000
    } catch {
        return null
    }
}

const disk = () => {
    try {
        const { bsize, blocks, bavail } = fs.statfsSync(PROJECT_ROOT)
        return { total: bsize * blocks, free: bsize * bavail }
    } catch {
        return null
    }
}

export const createSystemStats = () => {
    let last = cpuTimes()
    const delay = monitorEventLoopDelay({ resolution: 20 })
    delay.enable()

    return {
        read: () => {
            const next = cpuTimes()
            const total = next.total - last.total
            const cpu = total > 0 ? 100 * (1 - (next.idle - last.idle) / total) : 0
            last = next
            const lag = delay.count ? Math.max(0, delay.percentile(99) / 1e6 - 20) : 0
            delay.reset()
            return {
                cpu,
                lag,
                memory: 100 * (1 - os.freemem() / os.totalmem()),
                memoryTotal: os.totalmem(),
                processMemory: process.memoryUsage.rss(),
                temperature: temperature(),
                disk: disk(),
            }
        },
        stop: () => delay.disable(),
    }
}
