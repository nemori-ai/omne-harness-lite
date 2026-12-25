// The same with the engine of a browser in it. What it was told is in `shell.log` beside it.
const { appendFileSync } = require('node:fs')
const { dirname, join, resolve } = require('node:path')
const { app, BrowserWindow, dialog, ipcMain } = require('electron')

const beside = resolve(dirname(process.execPath), '../../..')
const says = text => appendFileSync(join(beside, 'shell.log'), `${text}\n`)
app.setPath('userData', join(beside, 'shell-profile'))

const page = `<title>Trial Shell</title>
<input aria-label="Line" id="line"><textarea aria-label="Area" id="area"></textarea>
<button id="ask">Ask</button><button id="new">New</button><button id="menu">Menu</button>
<div style="height:3000px">long</div>
<script>
const { ipcRenderer } = require('electron')
const says = text => ipcRenderer.send('says', text)
const name = Math.random().toString(36).slice(2, 6)
const by = id => document.getElementById(id)
for (const id of ['ask', 'new']) by(id).onclick = () => ipcRenderer.send(id)
by('menu').oncontextmenu = () => says('menu')
by('line').onchange = () => says('line ' + by('line').value)
by('area').oninput = () => says('area ' + by('area').value)
onscroll = () => { if (scrollY > 50) says('scrolled') }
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
