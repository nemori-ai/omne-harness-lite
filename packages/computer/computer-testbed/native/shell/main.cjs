// The test window as a web page in its own shell: the same things to act on, each saying what reached it.
const { app, BrowserWindow } = require('electron')
const { appendFileSync, existsSync, mkdirSync } = require('node:fs')
const { dirname, join } = require('node:path')

const given = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? otherwise : process.argv[at + 1]
}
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

const PLACES = {
  scroll: [20, 20, 180, 110],
  drag: [240, 20, 200, 26],
  select: [20, 150, 420, 40],
  hover: [20, 220, 100, 60],
  click: [240, 220, 120, 32],
}
const at = name => {
  const [x, y, width, height] = PLACES[name]
  return `style="position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px;margin:0"`
}
const TRIAL = `<body style="margin:0;font:13px system-ui"><div id=scroll ${at('scroll')}><div style="overflow:auto;height:100%"><div style="height:2000px"></div></div></div>
<input id=drag type=range min=0 max=100 value=5 ${at('drag')}><p id=select ${at('select')}>The quick brown fox jumps over the lazy dog</p>
<div id=hover ${at('hover')}>hover</div><button id=click ${at('click')}>Press</button><script>
const say = what => console.log(JSON.stringify({ kind: 'effect', what }))
document.querySelector('#scroll > div').onscroll = () => say('scroll')
drag.oninput = () => say('drag'); hover.onmousemove = () => say('hover'); click.onclick = () => say('click')
document.onselectionchange = () => String(getSelection()) && say('select')
</script>`
const WORK = `<textarea id=t autofocus style="width:95%;height:200px"></textarea><script>
onkeydown = e => console.log(JSON.stringify({ kind: 'key', chars: e.key }))
onblur = () => console.log(JSON.stringify({ kind: 'lost', part: 'keyboard' })); t.focus()
</script>`

const open = (page, x) => {
  const window = new BrowserWindow({
    x,
    y: 300,
    width: 460,
    height: 348,
    show: false,
    title: 'Testbed shell',
  })
  window.webContents.on('console-message', event => {
    if (!event.message.startsWith('{')) return
    const { kind, ...more } = JSON.parse(event.message)
    say(kind, more)
  })
  window.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(`<meta charset=utf-8>${page}`)}`,
  )
  return new Promise(done => window.once('ready-to-show', () => done(window)))
}
const numberOf = window => Number(window.getMediaSourceId().split(':')[1])

app.whenReady().then(async () => {
  const trial = await open(TRIAL, 760)
  trial.showInactive()
  if (given('work') === 'yes') {
    const work = await open(WORK, 200)
    work.show()
    app.focus({ steal: true })
  }
  setTimeout(() => {
    const bar = trial.getBounds().height - trial.getContentBounds().height
    const places = Object.fromEntries(
      Object.entries(PLACES).map(([name, [x, y, width, height]]) => [
        name,
        [x, y + bar, width, height],
      ]),
    )
    say('places', { places, window: numberOf(trial) })
    say('ready', { pid: process.pid, window: numberOf(trial), key: given('work') === 'yes' })
  }, 1500)
  setTimeout(() => app.exit(0), Number(given('seconds', 120)) * 1000)
})
