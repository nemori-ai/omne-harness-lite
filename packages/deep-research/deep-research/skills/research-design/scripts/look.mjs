// Takes pictures of a page as its readers see it: node look.mjs <page.html> <folder> [<browser>]
// Writes desktop.png (1280 wide), phone.png (390 wide) and names what is wider than the screen, and labels of drawings that are too small or lie on each other.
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
const drawings=[...d.querySelectorAll('svg')].filter(e=>!e.parentElement.closest('svg')).map(e=>[e,e.getAttribute('aria-label')||'a drawing']);const put=[];
for(const img of d.querySelectorAll('img')){const m=/^data:image\\/svg\\+xml;base64,(.*)$/.exec(img.currentSrc||img.src);if(!m||img.clientWidth===0)continue;
const svg=new DOMParser().parseFromString(new TextDecoder().decode(Uint8Array.from(atob(m[1]),c=>c.charCodeAt(0))),'image/svg+xml').documentElement;if(svg.localName!=='svg')continue;
const box=d.createElement('div');box.style.cssText='position:absolute;left:0;top:0;visibility:hidden;width:'+img.clientWidth+'px';svg.setAttribute('width',img.clientWidth);svg.setAttribute('height',img.clientHeight);box.append(d.importNode(svg,true));d.body.append(box);put.push(box);drawings.push([box.firstChild,img.alt||'a drawing'])}
let small=0;const over=[];
for(const [svg,name] of drawings){const labels=[...svg.querySelectorAll('text')].map(e=>[e.textContent.trim().replace(/\\s+/g,' '),e.getBoundingClientRect()]).filter(([t,b])=>t&&b.height>0&&b.width>0);
small+=labels.filter(([,b])=>b.height<11).length;
labels.forEach(([t,x],i)=>labels.slice(i+1).forEach(([u,y])=>{const w=Math.min(x.right,y.right)-Math.max(x.left,y.left),h=Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top);
if(w>2&&h>0.35*Math.min(x.height,y.height))over.push(name.slice(0,24)+': "'+t.slice(0,16)+'" and "'+u.slice(0,16)+'"')}));
for(const line of svg.querySelectorAll('line')){if(!(parseFloat(f.contentWindow.getComputedStyle(line).strokeWidth)>=2))continue;const l=line.getBoundingClientRect();
for(const [t,b] of labels){const w=Math.min(l.right,b.right)-Math.max(l.left,b.left),y=(l.top+l.bottom)/2;if(l.height<3&&w>0.3*b.width&&y>b.top+0.25*b.height&&y<b.bottom-0.25*b.height)over.push(name.slice(0,24)+': "'+t.slice(0,16)+'" and a line')}}}
put.forEach(e=>e.remove());
document.title='LOOK '+JSON.stringify({height:d.documentElement.scrollHeight,wide,small,over:over.slice(0,8)})}`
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
    over = [],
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
  for (const pair of over) console.log(`- labels lie on each other in ${pair}`)
}
