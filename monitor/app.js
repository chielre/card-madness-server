const REFRESH_MS = 5000
const $ = (id) => document.getElementById(id)
const PERIODS = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days' }
const PHASES = {
    lobby: 'Waiting room', starting: 'Starting', intro: 'Intro', board: 'Picking cards',
    czar: 'Czar picks', 'czar-result': 'Round result', results: 'Final results',
}
const VISIBILITY = { private: 'Private', public: 'Public', password: 'Password' }
const LOG_TYPES = { limited: '⏱ Rate limited', refused: '⛔ Origin refused', error: '⚠ Error' }

const decimals = (digits) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: digits })
const whole = decimals(0)
const one = decimals(1)
const int = (n) => whole.format(n)
const percent = (n) => `${int(n)}%`
const ms = (n) => `${one.format(n)} ms`
const bytes = (n) => {
    const units = ['B', 'kB', 'MB', 'GB', 'TB']
    let i = 0
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++ }
    return `${one.format(n)} ${units[i]}`
}
const duration = (value) => {
    const minutes = Math.floor(value / 60000)
    if (minutes < 60) return `${minutes} min`
    const hours = Math.floor(minutes / 60)
    return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`
}
const clock = (at, options = { hour: '2-digit', minute: '2-digit' }) => new Date(at).toLocaleString('en-GB', options)
const moment = (at) => clock(at, { weekday: 'short', hour: '2-digit', minute: '2-digit' })

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props)
    node.append(...children)
    return node
}
const svg = (tag, attrs = {}, text = '') => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
    node.textContent = text
    return node
}

const tiles = (id, entries) => $(id).replaceChildren(...entries.map(([label, value, note]) =>
    el('div', {}, el('dt', {}, label), el('dd', {}, value, ...(note ? [el('small', {}, note)] : [])))))

const table = (id, empty, columns, rows) => {
    if (!rows.length) return $(id).replaceChildren(el('p', { className: 'empty' }, empty))
    const cell = (tag, numeric, text) => el(tag, { className: numeric ? 'num' : '' }, text)
    $(id).replaceChildren(el('table', {},
        el('thead', {}, el('tr', {}, ...columns.map(([label, , numeric]) => cell('th', numeric, label)))),
        el('tbody', {}, ...rows.map((row) => el('tr', {}, ...columns.map(([, read, numeric]) => cell('td', numeric, String(read(row))))))),
    ))
}

const CHARTS = [
    { title: 'Connected sockets (peak)', field: 'sockets', format: int },
    { title: 'Players in a lobby (peak)', field: 'players', format: int },
    { title: 'HTTP requests', field: 'http', format: int },
    { title: 'Game events', field: 'events', format: int },
    { title: 'CPU (peak)', field: 'cpu', format: percent, max: 100 },
    { title: 'Memory (peak)', field: 'memory', format: percent, max: 100 },
    { title: 'Temperature (peak)', field: 'temperature', format: (n) => `${int(n)} °C`, max: 90, optional: true },
]

const niceMax = (value) => {
    if (value <= 4) return 4
    const size = 10 ** Math.floor(Math.log10(value))
    return [1, 2, 4, 5, 10].map((n) => n * size).find((n) => n >= value)
}

const HEIGHT = 150
const PAD = { top: 8, right: 8, bottom: 20, left: 44 }

const drawChart = (chart, data) => {
    const { root, field, format, max } = chart
    const width = Math.max(200, root.clientWidth)
    root.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`)
    const { points } = data
    const top = max ?? niceMax(Math.max(0, ...points.map((p) => p[field] ?? 0)))
    const x = (i) => PAD.left + (i / Math.max(1, points.length - 1)) * (width - PAD.left - PAD.right)
    const y = (value) => HEIGHT - PAD.bottom - (Math.min(value, top) / top) * (HEIGHT - PAD.top - PAD.bottom)
    const nodes = []
    for (const value of [0, top / 2, top]) {
        nodes.push(svg('line', { class: 'grid', x1: PAD.left, x2: width - PAD.right, y1: y(value), y2: y(value) }))
        nodes.push(svg('text', { class: 'axis', x: PAD.left - 6, y: y(value) + 4, 'text-anchor': 'end' }, format(value)))
    }
    const label = data.range === '7d' ? (at) => clock(at, { weekday: 'short', day: 'numeric' }) : clock
    const last = points.length - 1
    for (const [i, anchor] of [[0, 'start'], [Math.round(last / 2), 'middle'], [last, 'end']]) {
        nodes.push(svg('text', { class: 'axis', x: x(i), y: HEIGHT - 4, 'text-anchor': anchor }, label(points[i].at)))
    }

    // The server was off where a point has no value: leave a gap there.
    const runs = []
    points.forEach((point, i) => {
        if (point[field] === undefined) return
        if (points[i - 1]?.[field] === undefined) runs.push([])
        runs.at(-1).push([x(i), y(point[field])])
    })
    for (const run of runs) {
        const path = run.map((p) => p.join(' ')).join('L')
        if (run.length === 1) {
            nodes.push(svg('circle', { class: 'dot', cx: run[0][0], cy: run[0][1], r: 4 }))
            continue
        }
        nodes.push(svg('path', { class: 'area', d: `M${path}L${run.at(-1)[0]} ${y(0)}L${run[0][0]} ${y(0)}Z` }))
        nodes.push(svg('path', { class: 'curve', d: `M${path}` }))
    }
    chart.hover = svg('g')
    root.replaceChildren(...nodes, chart.hover)
    Object.assign(chart, { x, y, points, width })
    if (chart.index !== null) showPoint(chart, chart.index)
}

const showPoint = (chart, index) => {
    const i = Math.max(0, Math.min(chart.points.length - 1, index))
    chart.index = i
    const point = chart.points[i]
    const value = point[chart.field]
    const cx = chart.x(i)
    chart.hover.replaceChildren(svg('line', { class: 'cross', x1: cx, x2: cx, y1: PAD.top, y2: HEIGHT - PAD.bottom }))
    if (value !== undefined) chart.hover.append(svg('circle', { class: 'dot', cx, cy: chart.y(value), r: 4 }))
    const tooltip = $('tooltip')
    tooltip.replaceChildren(el('strong', {}, value === undefined ? 'No data' : chart.format(value)), el('span', {}, moment(point.at)))
    tooltip.hidden = false
    const box = chart.root.getBoundingClientRect()
    const left = box.left + (cx / chart.width) * box.width
    const flip = left + tooltip.offsetWidth + 20 > innerWidth
    tooltip.style.left = `${flip ? left - tooltip.offsetWidth - 10 : left + 10}px`
    tooltip.style.top = `${box.top + 8}px`
}

const hidePoint = (chart) => {
    chart.index = null
    chart.hover?.replaceChildren()
    $('tooltip').hidden = true
}

for (const chart of CHARTS) {
    chart.index = null
    chart.root = svg('svg', { tabindex: 0, role: 'img', 'aria-label': `${chart.title}. Use the arrow keys to read the values.` })
    chart.card = el('section', { className: 'card' }, el('h3', {}, chart.title), chart.root)
    chart.root.addEventListener('pointermove', (event) => {
        if (!chart.points) return
        const box = chart.root.getBoundingClientRect()
        const at = ((event.clientX - box.left) / box.width) * chart.width
        const share = (at - PAD.left) / (chart.width - PAD.left - PAD.right)
        showPoint(chart, Math.round(share * (chart.points.length - 1)))
    })
    chart.root.addEventListener('pointerleave', () => hidePoint(chart))
    chart.root.addEventListener('blur', () => hidePoint(chart))
    chart.root.addEventListener('keydown', (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
        if (!step || !chart.points) return
        event.preventDefault()
        showPoint(chart, (chart.index ?? chart.points.length - 1) + step)
    })
    $('charts').append(chart.card)
}

let range = '1h'
let latest = null
let request = 0

const render = (data) => {
    latest = data
    const { live, totals, system } = data
    $('period').textContent = PERIODS[data.range]
    tiles('live', [
        ['Connected', int(live.sockets)],
        ['Players in lobby', int(live.players)],
        ['Lobbies', int(live.lobbies)],
        ['CPU', percent(system.cpu), system.temperature === null ? '' : `${int(system.temperature)} °C`],
        ['Memory', percent(system.memory), `game server ${bytes(system.processMemory)}`],
        ['Disk free', system.disk ? bytes(system.disk.free) : '–', system.disk ? `of ${bytes(system.disk.total)}` : ''],
        ['Uptime', duration(data.now - data.startedAt)],
    ])
    tiles('totals', [
        ['Unique visitors', int(totals.visitors)],
        ['Connections', int(totals.connects)],
        ['HTTP requests', int(totals.http), `${bytes(totals.bytes)} sent`],
        ['Game events', int(totals.events)],
        ['Errors', int(totals.errors)],
        ['Rate limited', int(totals.limited)],
        ['Origins refused', int(totals.refused)],
        ['Not found (404)', int(totals.notFound)],
    ])
    for (const chart of CHARTS) {
        chart.card.hidden = !!chart.optional && !totals[chart.field]
        if (!chart.card.hidden) drawChart(chart, data)
    }
    table('lobbies', 'No lobbies right now.', [
        ['Code', (l) => l.id],
        ['Phase', (l) => PHASES[l.phase] ?? l.phase],
        ['Access', (l) => VISIBILITY[l.visibility] ?? l.visibility],
        ['Players', (l) => `${l.players}/${l.maxPlayers}${l.bots ? ` + ${l.bots} bot${l.bots === 1 ? '' : 's'}` : ''}`, true],
        ['Round', (l) => l.phase === 'lobby' ? '–' : `${l.round}/${l.roundCount}`, true],
        ['Age', (l) => duration(data.now - l.createdAt), true],
    ], data.lobbies)
    table('log', 'Nothing logged.', [
        ['Time', (l) => moment(l.at)],
        ['Type', (l) => LOG_TYPES[l.type]],
        ['Details', (l) => l.detail],
        ['IP address', (l) => l.ip ?? '–'],
        ['Count', (l) => int(l.count), true],
    ], data.log)
    table('events', 'No game events in this period.', [
        ['Event', (e) => e.name],
        ['Count', (e) => int(e.count), true],
        ['Average', (e) => ms(e.avgMs), true],
        ['Slowest', (e) => ms(e.maxMs), true],
        ['Errors', (e) => int(e.errors), true],
    ], data.events)
    table('clients', 'No IP addresses seen.', [
        ['Address', (c) => c.ip],
        ['HTTP', (c) => int(c.http), true],
        ['Connections', (c) => int(c.connects), true],
        ['Rate limited', (c) => int(c.limited), true],
        ['404', (c) => int(c.notFound), true],
    ], data.clients)
    table('paths', 'No unknown paths in this period.', [
        ['Path', (p) => p.name],
        ['Count', (p) => int(p.count), true],
    ], data.paths)
    table('points', '', [
        ['Time', (p) => moment(p.at)],
        ...CHARTS.filter((chart) => !chart.card.hidden).map(({ title, field, format }) =>
            [title, (p) => p[field] === undefined ? '–' : format(p[field]), true]),
    ], [...data.points].reverse())
}

const status = (text, offline = false) => {
    $('status').textContent = text
    $('status').classList.toggle('offline', offline)
}

const refresh = async () => {
    const id = ++request
    try {
        const response = await fetch(new URL(`/api/stats?range=${range}`, location.origin), { signal: AbortSignal.timeout(10_000) })
        if (!response.ok) throw new Error(String(response.status))
        const data = await response.json()
        if (id !== request) return
        render(data)
        $('main').classList.remove('stale')
        status(`Updated at ${clock(data.now, { timeStyle: 'medium' })}`)
    } catch {
        if (id !== request) return
        $('main').classList.add('stale')
        status('No connection to the server', true)
    }
}

for (const button of document.querySelectorAll('[data-range]')) {
    button.addEventListener('click', () => {
        range = button.dataset.range
        document.querySelectorAll('[data-range]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
        $('main').classList.add('stale')
        refresh()
    })
}

addEventListener('resize', () => { if (latest) CHARTS.forEach((chart) => { if (!chart.card.hidden) drawChart(chart, latest) }) })
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
setInterval(() => { if (!document.hidden) refresh() }, REFRESH_MS)
refresh()
