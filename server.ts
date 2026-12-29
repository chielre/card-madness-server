// Must stay first: other modules read process.env while they load.
import './config/loadEnv.js'
import { createServer } from 'http'
import { Server } from 'socket.io'

import { games, socketRooms } from './state/store.js'
import { registerHandlers } from './io/registerHandlers.js'
import { createPackRequestHandler } from './io/packs.http.js'
import { startMonitor } from './io/monitor.http.js'
import { metrics } from './services/metricsService.js'
import { startConsole } from './console.js'
import { updatePacksOnStart } from "./services/PackService.js"
import { stopAllBotLoops } from "./services/botService.js"
import { cancelAllRemovals, identifySocket } from "./services/sessionService.js"
import { startPersistence } from "./services/persistenceService.js"
import { stateFile } from "./config/paths.js"
import { clearAllTimers } from "./utils/timers.js"
import { createOriginCheck } from "./utils/origins.js"
import { safe } from "./utils/safe.js"
import { isDevStage } from "./utils/env.js"
import { getPackFiles } from "./utils/packFiles.js"

process.on("uncaughtException", (err) => console.error("[uncaughtException]", err))
process.on("unhandledRejection", (err) => console.error("[unhandledRejection]", err))

const environment = {
    WS_HOST: process.env.SERVER_WS_HOST || "127.0.0.1",
    WS_PORT: Number(process.env.SERVER_WS_PORT || 3001),
    WS_ORIGINS: process.env.SERVER_WS_ORIGINS ?? process.env.WS_ORIGINS,
    CONSOLE_INTERVAL: Number(process.env.CONSOLE_INTERVAL || 1000),
}

await updatePacksOnStart()

const originCheck = createOriginCheck(environment.WS_ORIGINS, { dev: isDevStage() })
if (originCheck.warning) console.warn(originCheck.warning)

getPackFiles()
const httpServer = createServer(createPackRequestHandler({ isAllowedOrigin: originCheck.isAllowed }))
const io = new Server(httpServer, {
    cors: {
        origin: (origin, cb) => originCheck.isAllowed(origin) ? cb(null, true) : cb(new Error("Not allowed by CORS")),
        methods: ['GET', 'POST'],
    },
})

io.use(identifySocket)
io.on('connection', (socket) => {
    metrics()?.connect(socket.data.ip)
    registerHandlers({ io, socket, games, socketRooms })
})

const statePath = stateFile()
const persistence = statePath ? startPersistence({ io, games, socketRooms, file: statePath }) : null

const monitor = startMonitor({ io, httpServer, games, isAllowedOrigin: originCheck.isAllowed })

httpServer.listen(environment.WS_PORT, environment.WS_HOST)

const consoleTimer = startConsole({ io, games, intervalMs: environment.CONSOLE_INTERVAL })

const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down`)
    clearInterval(consoleTimer)
    try {
        persistence?.stop()
    } catch (err) {
        console.error('[state] final save failed', err)
    }
    safe('monitor-stop', () => monitor?.stop())()
    stopAllBotLoops()
    clearAllTimers()
    io.close(() => {
        cancelAllRemovals()
        process.exit(0)
    })
    setTimeout(() => process.exit(0), 3000).unref()
}
process.once("SIGINT", () => shutdown("SIGINT"))
process.once("SIGTERM", () => shutdown("SIGTERM"))
