// The same with the engine of a browser in it. What it was told is in `shell.log` beside it.
const { appendFileSync } = require('node:fs')
const { dirname, join, resolve } = require('node:path')
const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron')

const beside = resolve(dirname(process.execPath), '../../..')
const says = text => appendFileSync(join(beside, 'shell.log'), `${text}\n`)
app.setPath('userData', join(beside, 'shell-profile'))

const page = `<title>Trial Shell</title>
<input aria-label="Line" id="line"><textarea aria-label="Area" id="area"></textarea>
<button id="ask">Ask</button><button id="new">New</button><button id="menu">Menu</button>
<select id="few" aria-label="Few"><option>one<option>two<option>three<option>tall<option>top rated<option>top priced</select>
<style>#row button { visibility: hidden } #row:hover button { visibility: visible }</style>
<div id="row" style="width:260px;padding:4px">A row <button id="keep">Keep</button></div>
<div id="rich" contenteditable role="textbox" aria-label="Rich" style="width:300px;padding:4px">plain words</div>
<span id="knob" style="display:inline-block;width:40px;background:#88f">knob</span>
<span id="card" draggable="true" style="display:inline-block;width:60px;margin-left:80px;background:#8f8">card</span>
<span id="shelf" style="display:inline-block;width:90px;margin-left:80px;background:#fc8">shelf</span>
<span id="heavy" draggable="true" style="display:inline-block;width:60px;margin-left:40px;background:#8f8">heavy</span>
<div style="height:3000px">long</div>
<script>
const { ipcRenderer } = require('electron')
const says = text => ipcRenderer.send('says', text)
const name = Math.random().toString(36).slice(2, 6)
const by = id => document.getElementById(id)
for (const id of ['ask', 'new']) by(id).onclick = () => ipcRenderer.send(id)
by('menu').oncontextmenu = event => { event.preventDefault(); says('menu'); ipcRenderer.send('menu', event.clientX, event.clientY) }
by('row').onmouseenter = () => says('over')
by('row').onmouseleave = () => says('off')
by('keep').onclick = () => says('keep')
by('rich').oninput = () => says('rich ' + by('rich').innerHTML)
// An engine of pages asks the mouse itself whether a button is down, and hears no: whatever goes by that lets go at once.
by('knob').onmousedown = down => {
  const onUp = up => { removeEventListener('mouseup', onUp); says('knob ' + Math.round((up.clientX - down.clientX) / 10) * 10) }
  addEventListener('mouseup', onUp)
}
by('card').ondragstart = event => { event.dataTransfer.setData('text/plain', 'card'); says('drag') }
// It takes a while to be lifted, and every other time longer than anybody waits.
let slowness = 1_800
by('heavy').ondragstart = event => {
  event.dataTransfer.setData('text/plain', 'heavy')
  says('drag')
  slowness = 2_400 - slowness
  for (const from = performance.now(); performance.now() - from < slowness;);
}
for (const id of ['card', 'heavy']) by(id).ondragend = event => says('drag ends ' + event.dataTransfer.dropEffect)
by('shelf').ondragover = event => event.preventDefault()
by('shelf').ondragenter = () => says('over shelf')
by('shelf').ondrop = event => { event.preventDefault(); says('dropped ' + event.dataTransfer.getData('text/plain')) }
by('few').onchange = () => says('few ' + by('few').value)
by('few').onkeydown = event => { if (event.key === ' ') says('space') }
// Where the middle of each is, from the upper left corner of the window: told at first, and again when they have moved.
const tells = () => {
  // The engine may have measured the page and not yet its window.
  if (outerHeight < innerHeight) return void setTimeout(tells, 50)
  const bar = outerHeight - innerHeight
  const middle = id => { const { x, y, width, height } = by(id).getBoundingClientRect(); return [x + width / 2, bar + y + height / 2] }
  says(JSON.stringify(Object.fromEntries(['menu', 'few', 'line', 'area', 'ask', 'row', 'keep', 'knob', 'card', 'heavy', 'shelf'].map(id => [id, middle(id)]))))
}
onload = tells
let moved
onscroll = () => { if (scrollY > 50) says('scrolled'); clearTimeout(moved); moved = setTimeout(tells, 100) }
// Made very small for a moment, it scrolls to what has the keyboard, and stays there.
onresize = () => { if (innerHeight > 300) scrollTo(0, 0); onscroll() }
by('line').onchange = () => says('line ' + by('line').value)
by('area').oninput = () => says('area ' + by('area').value)
// What is looked for by name comes up over the page, and goes as soon as the window has the keyboard no more.
const shuts = why => { const box = by('finds'); if (box) { box.remove(); says('finds ' + why) } }
onkeydown = event => {
  if (event.key !== 'p' || !event.metaKey) return
  event.preventDefault()
  shuts('again')
  const box = document.createElement('input')
  Object.assign(box, { id: 'finds', ariaLabel: 'Finds', style: 'position:fixed;top:40px;left:200px' })
  box.onkeydown = ({ key }) => { if (key === 'Enter') shuts('found ' + box.value) }
  // Busy as it is pressed: letters are taken in then before what it was asked meanwhile.
  box.onmousedown = () => { for (const from = performance.now(); performance.now() - from < 150;); }
  document.body.append(box)
  box.focus()
  if (!document.hasFocus()) return shuts('left')
  says('finds up')
}
onblur = () => { shuts('left'); says('rests') }
document.addEventListener('visibilitychange', () => says((document.hidden ? 'covered ' : 'seen ') + name))
</script>`
const open = () =>
  new BrowserWindow({
    width: 640,
    height: 480,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  }).loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)

const at = window => Object.values(window.getBounds()).join(' ')
ipcMain.on('says', (event, text) => {
  const own = BrowserWindow.fromWebContents(event.sender)
  const others = BrowserWindow.getAllWindows().filter(one => one !== own)
  // Which of its own could be over it, for one that says that it is covered.
  const where =
    /^(covered|seen) /.test(text) && own ? ` at ${at(own)} beside ${others.map(at).join(', ')}` : ''
  says(text + where)
})
ipcMain.on('menu', (event, x, y) => {
  const items = ['Mark', 'Stamp', 'Third'].map(label => ({
    label,
    click: () => says(`marked ${label}`),
  }))
  Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(event.sender), x, y })
})
ipcMain.on('new', () => {
  void open()
  says('new')
})
ipcMain.on('ask', async () => {
  const { response } = await dialog.showMessageBox({ message: 'Go on?', buttons: ['Yes', 'No'] })
  says(`ask ${String(response)}`)
})
void app.whenReady().then(() => {
  void open()
  says('up')
})
