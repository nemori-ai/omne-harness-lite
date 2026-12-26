// The trials' window as a web page in its own shell. The page says what it holds; nobody who acts on it is asked.
const { app, BrowserWindow, Menu } = require('electron')
const { appendFileSync, existsSync, mkdirSync, readFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { BENCH, PLACES, WORK } = require('./pages.cjs')

const given = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? otherwise : process.argv[at + 1]
}
const amount = (name, otherwise) => Number(given(name, otherwise))
// It must not show itself when the trial was over before the system had started it.
if (existsSync(join(dirname(given('log')), 'over'))) process.exit(0)
// What the engine keeps for itself lies beside the log, and whoever started this takes it away.
mkdirSync(`${given('log')}.profile`, { recursive: true })
app.setPath('userData', `${given('log')}.profile`)
const say = (kind, more = {}) =>
  appendFileSync(
    given('log'),
    `${JSON.stringify({ kind, t: Number(process.hrtime.bigint()), ...more })}\n`,
  )
const numberOf = window => Number(window.getMediaSourceId().split(':')[1])

let marked = 0
let bench
let work
let page = {}
const holds = () => {
  const there = bench !== undefined && !bench.isDestroyed()
  const { x, y, width, height } = there ? bench.getBounds() : { x: 0, y: 0, width: 0, height: 0 }
  const window = {
    marked,
    visible: there && bench.isVisible() && !bench.isMinimized(),
    minimized: there && bench.isMinimized(),
    frame: [x, y, width, height],
  }
  return { ...page, ...window }
}
const state = () => say('state', { holds: holds() })

function open(html, title, box) {
  const quiet = given('quiet') === 'yes'
  const window = new BrowserWindow({ ...box, show: false, title, opacity: quiet ? 0 : 1 })
  window.setIgnoreMouseEvents(quiet)
  const number = numberOf(window)
  window.on('page-title-updated', event => event.preventDefault())
  window.webContents.on('console-message', event => {
    if (!event.message.startsWith('{')) return
    const { kind, ...more } = JSON.parse(event.message)
    if (kind !== 'state') return say(kind, { ...more, window: number })
    page = more.holds
    state()
  })
  for (const change of ['minimize', 'restore', 'resize', 'move', 'closed']) window.on(change, state)
  window.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(`<meta charset=utf-8>${html}`)}`,
  )
  return new Promise(done => window.once('ready-to-show', () => done(window)))
}
const wanted = () => ({
  x: amount('left', 340),
  y: amount('top', 120),
  width: amount('width', 460),
  height: amount('height', 400),
})
async function openBench() {
  bench = await open(
    BENCH,
    'Testbed bench',
    given('work') === 'yes' ? { ...wanted(), x: 340 } : wanted(),
  )
  bench.showInactive()
}

// The order lies beside the log, as for the windows made without a web engine.
async function obey() {
  const order = JSON.parse(readFileSync(`${given('log')}.order`, 'utf8'))
  if (order.forward) {
    work?.moveTop()
    return say('reset', { n: order.n, holds: holds() })
  }
  if (order.tick !== undefined) {
    await bench.webContents.executeJavaScript(`tick(${String(order.tick)})`)
    return say('reset', { n: order.n, holds: holds() })
  }
  marked = 0
  if (bench.isDestroyed()) await openBench()
  if (order.minimized && !bench.isMinimized()) bench.minimize()
  if (!order.minimized && bench.isMinimized()) bench.restore()
  if (!order.minimized && given('work') !== 'yes') bench.setBounds(wanted())
  page = await bench.webContents.executeJavaScript(`back(${JSON.stringify(order)})`)
  say('reset', { n: order.n, holds: holds() })
}
process.on('SIGUSR2', () => void obey().catch(error => say('refused', { why: String(error) })))

if (given('quiet') === 'yes') app.setActivationPolicy('accessory')
app.whenReady().then(async () => {
  const mark = { label: 'Mark', click: () => ((marked += 1), state()) }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: 'Testbed', submenu: [{ role: 'quit' }] },
      { label: 'File', submenu: [mark] },
      { role: 'editMenu' },
    ]),
  )
  await openBench()
  if (given('quiet') === 'yes') app.setActivationPolicy('regular')
  if (given('work') === 'yes') {
    work = await open(WORK, 'Testbed person', wanted())
    work.show()
    app.focus({ steal: true })
  }
  setTimeout(() => {
    const bar = bench.getBounds().height - bench.getContentBounds().height
    const places = Object.fromEntries(
      Object.entries(PLACES).map(([name, [x, y, width, height]]) => [
        name,
        [x, y + bar, width, height],
      ]),
    )
    const [x, , width] = PLACES.slider
    say('places', { places, track: [x + 8, x + width - 8], window: numberOf(bench) })
    say('ready', {
      pid: process.pid,
      window: numberOf(bench),
      work: work === undefined ? 0 : numberOf(work),
      key: work?.isFocused() ?? false,
    })
  }, 1500)
  // A page that is not drawn hears of a scroll or a selection late or never, so it is also asked.
  let asking = false
  setInterval(async () => {
    if (asking || bench.isDestroyed()) return
    asking = true
    const now = await bench.webContents.executeJavaScript('holds()').catch(() => page)
    asking = false
    if (JSON.stringify(now) === JSON.stringify(page)) return
    page = now
    state()
  }, 50)
  setTimeout(() => app.exit(0), amount('seconds', 120) * 1000)
})
