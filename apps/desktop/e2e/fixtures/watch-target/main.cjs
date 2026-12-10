// Two windows of another application for the observation port to be pointed at: `front`, `close <name>`,
// `move <name> <x> <y>` and `quit` come on stdin. With OMNE_WATCH_BACKDROP=x,y,width,height a plain window lies behind them.
const { app, BrowserWindow, screen } = require('electron')

const COLOURS = { a: '#f3ead7', b: '#1f2430' }
const INKS = { a: '#1f2430', b: '#f3ead7' }
const windows = new Map()

const pageOf = name =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<title>靶 ${name}</title><body style="margin:0;display:grid;place-items:center;height:100vh;` +
      `background:${COLOURS[name]};color:${INKS[name]};font:600 96px system-ui">${name.toUpperCase()}</body>`,
  )}`

function told() {
  const bounds = {}
  for (const [name, window] of windows) bounds[name] = window.getBounds()
  process.stdout.write(`${JSON.stringify({ windows: bounds })}\n`)
}

async function backdrop() {
  const [x, y, width, height] = (process.env.OMNE_WATCH_BACKDROP ?? '').split(',').map(Number)
  if (![x, y, width, height].every(Number.isFinite)) return
  const window = new BrowserWindow({ x, y, width, height, title: '桌面', frame: false })
  await window.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent('<title>桌面</title><body style="margin:0;background:#8d8a80">')}`,
  )
}

app.whenReady().then(async () => {
  await backdrop()
  const [left, top] = (process.env.OMNE_WATCH_BACKDROP ?? '').split(',').map(Number)
  const area = Number.isFinite(top) ? { x: left, y: top } : screen.getPrimaryDisplay().workArea
  const spots = { a: { x: area.x + 60, y: area.y + 60 }, b: { x: area.x + 520, y: area.y + 110 } }
  for (const [name, at] of Object.entries(spots)) {
    const window = new BrowserWindow({ ...at, width: 420, height: 300, title: `靶 ${name}` })
    window.on('closed', () => windows.delete(name))
    windows.set(name, window)
    await window.loadURL(pageOf(name))
  }
  told()
})

app.on('window-all-closed', () => {})

process.stdin.setEncoding('utf8')
process.stdin.on('data', text => {
  for (const line of text.split('\n').map(each => each.trim())) {
    if (line === 'quit') app.quit()
    else if (line === 'front') {
      for (const window of windows.values()) window.moveTop()
      app.focus({ steal: true })
      told()
    } else if (line.startsWith('close ')) windows.get(line.slice(6))?.close()
    else if (line.startsWith('move ')) {
      const [, name, x, y] = line.split(' ')
      windows.get(name)?.setPosition(Number(x), Number(y), true)
      told()
    }
  }
})
