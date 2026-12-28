// Takes pictures of a page as its readers see it: node look.mjs <page.html> <folder> [<browser>]
// Writes desktop.png (1280 wide), phone.png (390 wide) and names what is wider than the screen.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [page, folder, given] = process.argv.slice(2)
if (page === undefined || folder === undefined) {
  console.error('usage: node look.mjs <page.html> <folder> [<browser>]')
  process.exit(2)
}
const NAMES = ['google-chrome', 'chromium', 'chromium-browser', 'chrome', 'msedge']
const MAC = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const works = name => spawnSync(name, ['--version'], { encoding: 'utf8' }).status === 0
const browser = [given, process.env.CHROME, ...NAMES, ...(existsSync(MAC) ? [MAC] : [])].find(
  name => name !== undefined && works(name),
)
if (browser === undefined) {
  console.error('no browser found; give the path of a Chromium browser as the third argument')
  process.exit(3)
}
mkdirSync(folder, { recursive: true })
const address = pathToFileURL(resolve(page)).href
const run = args =>
  spawnSync(
    browser,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      '--allow-file-access-from-files',
      ...args,
    ],
    { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
  )
const PROBE = `const f=document.querySelector('iframe');f.onload=()=>{const d=f.contentDocument,w=f.clientWidth;f.style.height=d.documentElement.scrollHeight+'px';
const inside=e=>{for(let p=e.parentElement;p;p=p.parentElement){const o=f.contentWindow.getComputedStyle(p).overflowX;if(o==='auto'||o==='scroll'||o==='hidden')return true}return false};
const wide=[...d.body.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>w+1&&!inside(e)).slice(0,6).map(e=>e.tagName.toLowerCase()+(e.className&&typeof e.className==='string'?'.'+e.className.split(' ')[0]:''));
const small=[...d.querySelectorAll('svg text')].filter(e=>{const b=e.getBoundingClientRect();return b.height>0&&b.height<11}).length;
document.title='LOOK '+JSON.stringify({height:d.documentElement.scrollHeight,wide,small})}`
for (const [name, width] of [
  ['desktop', 1280],
  ['phone', 390],
]) {
  const frame = resolve(folder, `.${name}.html`)
  writeFileSync(
    frame,
    `<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe src="${address}" style="width:${width}px;height:1000px;border:0;display:block"></iframe><script>${PROBE}</script>`,
  )
  const seen = run(['--virtual-time-budget=4000', '--dump-dom', pathToFileURL(frame).href])
  const said = /LOOK (\{.*?\})<\/title>/.exec(seen.stdout ?? '')?.[1]
  const {
    height = 4000,
    wide = [],
    small = 0,
  } = said === undefined ? {} : JSON.parse(said.replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
  const tall = Math.min(height, 16_000)
  run([
    `--window-size=${Math.max(width, 500)},${tall}`,
    '--virtual-time-budget=4000',
    `--screenshot=${resolve(folder, `${name}.png`)}`,
    pathToFileURL(frame).href,
  ])
  const first = join(folder, `${name}-top.png`)
  run([
    `--window-size=${Math.max(width, 500)},${width === 390 ? 844 : 800}`,
    '--virtual-time-budget=4000',
    `--screenshot=${resolve(first)}`,
    pathToFileURL(frame).href,
  ])
  console.log(
    `${name}: ${width} wide, ${height} high; ${first} is the first screen, ${name}.png the whole page`,
  )
  if (wide.length > 0) console.log(`- wider than the screen: ${wide.join(', ')}`)
  if (small > 0) console.log(`- ${small} labels in drawings are too small to read`)
}
