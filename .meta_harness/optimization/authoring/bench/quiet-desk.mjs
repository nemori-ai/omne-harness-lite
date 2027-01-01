// Copies the test build of the desktop app into one whose windows nobody at this machine notices: they are drawn and
// read as always, and are seen through, take no click, no key and no place in the Dock. The build itself is the same.
// usage: node quiet-desk.mjs <the build: apps/desktop/dist/test> <the copy, beside it>   -> the copy is run.mjs --desktop
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const [build, copy] = process.argv.slice(2).map(path => resolve(path))
if (build === undefined || copy === undefined || dirname(build) !== dirname(copy)) {
  console.error('usage: node quiet-desk.mjs <apps/desktop/dist/test> <a copy beside it>')
  process.exit(2)
}
if (existsSync(copy)) {
  console.error(`quiet-desk.mjs: ${copy} is there already`)
  process.exit(2)
}
cpSync(build, copy, { recursive: true })
const manifest = JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8'))
writeFileSync(
  join(copy, 'quiet.js'),
  `import { app, BrowserWindow } from 'electron'
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.focus = () => undefined
const { showInactive } = BrowserWindow.prototype
BrowserWindow.prototype.show = function () {
  return showInactive.call(this)
}
BrowserWindow.prototype.focus = () => undefined
app.on('browser-window-created', (_event, window) => {
  window.setOpacity(0)
  window.setIgnoreMouseEvents(true)
  window.setFocusable(false)
})
`,
)
writeFileSync(join(copy, 'start.js'), `import './quiet.js'\nimport './${manifest.main}'\n`)
writeFileSync(
  join(copy, 'package.json'),
  `${JSON.stringify({ ...manifest, main: 'start.js' }, null, 2)}\n`,
)
