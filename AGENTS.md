# AGENTS.md

Guidance for AI coding agents working in this repository. Read this before making changes.

## What this is

The game server of **Card Madness**, a browser-based multiplayer card game in the style of *Cards Against Humanity*. Node.js + TypeScript, Socket.IO. It holds all game state and drives the game flow.

The Vue client lives in [`chielre/card-madness`](https://github.com/chielre/card-madness). A change to a socket event, a lobby setting, points or timing almost always needs a change there too. Clone both next to each other.

The card packs live in [`chielre/card-madness-packs`](https://github.com/chielre/card-madness-packs) and are **CC BY-NC-SA 4.0 — non-commercial**; this code is **MIT**. `packs/` is git-ignored: never commit pack content or paste card text into source.

## Layout

```
.
├── server.ts            # entry: creates io server, console
├── io/*.handlers.ts     # socket event handlers by domain, wired in registerHandlers.ts
├── services/            # gameService (core rules), phaseFlowService, phaseService, PackService, botService, socketRoomService
├── state/store.ts       # in-memory Maps: games, socketRooms, timers
├── config/              # lobbySettings, phaseDurations, points, player defaults
├── types/               # Room, Player, Cards, Pack, Timers
├── utils/               # cards, packs, timers, selectionLockTimers
├── console.ts           # live terminal dashboard (chalk + log-update)
├── scripts/             # install-packs.mjs, packs-lib.mjs
├── monitor/             # static page of the monitor dashboard (no build step)
├── test/                # node:test suites + fixture packs
├── packs/               # DOWNLOADED card content — git-ignored
└── .env / .env.example  # server config
```

## Build & run

Node 20 and npm, from the repo root:
```bash
npm install
npm run install-packs   # download the community packs
npm run start           # npm install + tsc, then node dist/server.js
npm test                # build + all tests (~30 s); SLOW=1 adds the bot games
npx tsc --noEmit -p .   # type-check
```

All settings are in [.env.example](.env.example); update it when you add one. The events are in `io/*.handlers.ts` (client → server) and `io/emitters.ts` + `services/` (server → client).

## Architecture

**The server is the single source of truth; the client is a mirror + a renderer.** All game state lives in `state/store.ts` as in-memory `Map`s keyed by the 5-digit lobby code (no database — `persistenceService.ts` saves them to a JSON file every 2 s, so running games survive a restart). **Rules and scoring go on the server, animation and presentation go on the client.**

### Hard rule: the server decides, the UI informs and listens

This applies to the code **and** to `.env`. Defaults, limits, options, point values, scoring, phase order and every debug flag that changes the game live here. The client gets them in `session:hello` (`config/clientRules.ts`: `rules` and `dev`) and in the state snapshot, and has no copy of its own. Never trust the client to follow a rule: check it in the handler or service too. Outside development a host can only set the phases `starting` and `lobby`, without a duration.

### Server architecture

The server is layered by responsibility — respect the layering when adding code:

- **`io/*.handlers.ts` — socket entry points.** One file per domain (`room`, `player`, `packs`, `round`, `dev`), all wired in `registerHandlers.ts` (called once per connection). A handler's job is thin: validate the payload, call a service, then `emit` results and/or reply through the ack callback `cb`. Don't put game rules here.
- **`services/` — the brains.**
  - `gameService.ts` — (mostly) pure state mutations on a lobby: create/join/leave, deal cards, select/unselect/lock cards, `selectCzarCard`, `swapPlayerCard`, the czar-rating tally, and `setPhase` (the **phase transition validator** — the legal-transition map lives here). Functions return `{ error }` or `{ game, ... }`; they mutate the `Map` and don't emit.
  - `phaseService.ts` — `transitionPhase()` is the **single gate** that changes phase: it calls `setPhase`, emits `room:phase-changed`, and runs phase side effects (start the round timer on `board`, reset the lobby on `lobby`). Always change phase through this, never by mutating `game.phase` directly.
  - `phaseFlowService.ts` — the **round orchestrator**: it sequences phases and schedules the per-phase timers (`handleStartIntroFlow`, `handleGameFlow`, `startNextTurn`, `startRoundFlow`, `startCzarPhase`, `startResultsPhase`). This is where "what happens next, and when" lives. `startNextTurn` is the single entry for advancing the engine — it calls `planNextTurn` (in `gameService`) to pick the next czar or end the game, then runs the turn.
  - `czarRatingService.ts`, `socketRoomService.ts`, `PackService.ts`, `botService.ts` — feature/utility services.
  - `sessionService.ts` — **player identity**: a player id is derived from the secret session token of the browser tab, not from `socket.id`. A dropped player keeps the seat for 30 s and gets it back on reconnect. In handlers use `playerId` from the context, never `socket.id`.
- **`utils/timers.ts` — server-authoritative timers.** `phaseTimer()` and `roundTimer()` are keyed by lobby; `schedule()` returns `{ durationMs, expiresAt }` and fires `room:phase-timeout` / `board:round-timeout` plus an `onTimeout` callback. The server owns time; the client only *displays* countdowns synced to `expiresAt`, measured with `serverNow()` (client: `src/utils/serverClock.ts`), never `Date.now()`. `selectionLockTimers.ts` handles the per-player board-selection lock.
- **`config/`** — tunables: `points.ts` (all point values), `lobbySettings.ts` (defaults + limits + `normalizeLobbySettings` clamp), `phaseDurations.ts` (default phase lengths). **Settings and point values are never hardcoded in logic — they come from here.**

### Game phases (the lifecycle)

`lobby → starting → intro → (czar-selection) → board → czar → czar-result → (czar-selection | board | results) → lobby`

| Phase | What happens | Driven by |
|-------|--------------|-----------|
| `lobby` | Players join, host edits settings/packs, everyone readies up. | `room`/`player` handlers |
| `starting` | All ready + ≥2 players → game prepares (`prepareGame` deals hands). | `handleStartIntroFlow` |
| `intro` | Intro animation plays (with `DEV_SKIP_INTRO` the game goes from `starting` straight to `board`). | phase timer → `handleGameFlow` |
| `czar-selection` | Only with the setting `czarSelectionMode` (`once`, `round`, `always`) and packs that have `czar_questions`: everyone answers a question with the name of a player. A shared first place gives a new question, at most `CZAR_SELECTION_MAX_RETRIES` times, then the server draws. A first question has an introduction (`CZAR_SELECTION_INTRO_MS`) until `lotteryStartsAt`; the vote time starts at `votingOpensAt`, after the lottery animation (`CZAR_SELECTION_LEADIN_MS`). | `czarSelectionService` (`czar:selection-vote`) |
| `board` | Players drag a white card into the play slot; a 10s **selection lock** locks each pick. Round timer counts down. | `startRoundFlow`, selection-lock timers |
| `czar` | Card selector (czar) reviews shuffled answers and picks the winner. A pick (also by a bot) before `round.czarPickOpensAt` is refused with `pick_not_open`: the clients still show the cards being turned, ground and dealt (`config/czarPick.ts`, `CZAR_PICK_LEADIN_MS`). | `startCzarPhase` |
| `czar-result` | Reveal animation → (optional) audience rating → scoreboard → czar clicks "next round". | `round.handlers` (`czar:card-selected`, `round:next`) + `czarRatingService` |
| `results` | Final standings; host returns everyone to `lobby`. | `startResultsPhase` |

The czar advances rounds manually from `czar-result` (`round:next`), which either starts the next `board` round or ends the game at `results`. Timeouts auto-advance (e.g. czar runs out of time → a card is auto-picked).

**Turns vs. game rounds.** Each `board → czar → czar-result` cycle is one **turn** (a single czar). `settings.roundCount` counts **game rounds**, where one game round = every player has been czar exactly once. The engine (`gameService.planNextTurn`) snapshots a `czarQueue` of player ids at the start of each game round and shifts one off per turn; when the queue empties it increments `game.gameRound` and rebuilds the queue (or ends the game once `gameRound` reaches `roundCount`). So total turns = `roundCount × players`. `game.currentRound` is the running **turn index** (key into `game.rounds`, created lazily per turn); `game.gameRound` is the displayed round (`Ronde X / roundCount`, emitted as `gameRound` on `board:round-*` + the join/state snapshots). Players who join mid-game are excluded from the current game round's `czarQueue` (they only become czar from the next game round) but still play cards from the next turn via `eligibleFromRound`.

### Kept in sync with the client

- `config/clientRules.ts` ↔ the types in `src/types/serverRules.ts`; `types/Room.ts` `LobbySettings` ↔ `src/types/lobbySettings.ts` (types only, no values)
- `utils/cards.ts` (`:answer` / `:name` templating) ↔ `src/utils/cards.ts`
- `types/Pack.ts` `ClientPack` ↔ `ServerPack` in `src/utils/packs.ts` (the pack list in `session:hello`)
- `config/czarPick.ts` ↔ the length of the grind (`StoneBoard.vue`) and the deal (`RevealCards.vue`) in the client
- `config/phaseDurations.ts` and `REVEAL_LEADIN_MS` in `czarRatingService.ts` ↔ the animations in the client's `Results.vue` and intro
- Points: during `czar-result` the server does **not** broadcast `room:players-changed`; the client animates `round.scores` (`{ playerId, from, to }`, made in `gameService`). A new way to score has to update `scores`.
- Socket events: run `npm run check:contract` in the client repo.

### Pack files over HTTP

The client has no packs of its own. At start `utils/packFiles.ts` reads the installed packs into memory and gives every file a link with a hash of its content: `/packs/<id>/<hash>/<file>`. `session:hello` sends the pack list with those links; `io/packs.http.ts` serves them on the same port as Socket.IO (cached for a year, gzip for the cards, CORS for `SERVER_WS_ORIGINS`, rate limit per IP). Only links in that list exist, anything else is a 404: never build a file path from the URL. New or changed packs need a server restart. A proxy in front of the server must forward `/packs/` too.

### Monitor

With `MONITOR_ENABLED=1`, `io/monitor.http.ts` starts a second, read-only HTTP listener on `MONITOR_PORT` for the home network. `services/metricsService.ts` counts traffic and `on(...)` events and saves them to `data/metrics.json`; `metrics()` is null when the monitor is off. **Never serve the monitor or its data on the game port**: that port is public. The monitor refuses proxied requests, addresses outside `MONITOR_ALLOW` and requests without the password. Never save plain IP addresses or send player names to it.

The password of a lobby is never a setting: it travels next to `settings`, and only a scrypt hash is kept on the `Room`.

## Adding a feature

1. **Config** — add point values to `config/points.ts` and/or settings (with limits + normalize) to `config/lobbySettings.ts`, plus `types/Room.ts` and the client's `src/types/lobbySettings.ts`.
2. **Server rule** — implement the state change in `gameService.ts` (pure mutation returning `{ error } | { ... }`). Add new round/lobby state to the types in `types/`.
3. **Orchestration** — if it involves timing or phase flow, wire it in `phaseFlowService.ts` (or a dedicated service) using `phaseTimer`/`roundTimer`; change phases only via `phaseService.transitionPhase`.
4. **Socket entry** — add a handler in the matching `io/*.handlers.ts`, following the `domain:action` naming. Decide ack vs. broadcast.
5. **Client** — follow the checklist in the client's AGENTS.md.
6. **Verify** — add a test in `test/` and run `npm test`.

## Conventions

- Code, identifiers and comments in **English**; as few comments as possible.
- ESM: imports use `.js` extensions even though sources are `.ts`, e.g. `import { games } from '../state/store.js'`.
- 4 spaces indentation.
- Lobby codes are 5-digit strings; treat lobby ids as strings throughout.
