import { readFileSync, writeFileSync } from 'node:fs'; import { join } from 'node:path'
const [dir, out] = process.argv.slice(2); const js = readFileSync(join(dir, 'demo.js'), 'utf8'); let css = readFileSync(join(dir, 'demo.css'), 'utf8')
const note = '仿真演示，界面与内容是模拟的，功能还在设计中'
const used = new Set([...js, ...note, ...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))].map(c => c.codePointAt(0)))
let kept = 0, dropped = 0
css = css.replace(/@font-face\s*\{[^}]*\}/g, face => {
  const range = /unicode-range:([^;}]*)/.exec(face)?.[1]
  const hit = !range || range.split(',').some(r => { const [a, b] = r.trim().slice(2).split('-').map(x => parseInt(x.replace(/\?/g, '0'), 16)); const z = b ?? (r.includes('?') ? parseInt(r.trim().slice(2).replace(/\?/g, 'F'), 16) : a); for (const c of used) if (c >= a && c <= z) return true; return false })
  if (!hit) { dropped++; return '' }
  kept++; return face.replace(/url\("?(\.\/fonts\/[^")]+)"?\)/g, (_, f) => `url("data:font/woff2;base64,${readFileSync(join(dir, f)).toString('base64')}")`)
})
css += '.sim{position:fixed;right:14px;bottom:10px;font-size:13px;color:#6b6a64;pointer-events:none}@media (max-width:1100px){#root{height:calc(100% - 26px)}.sim{left:0;right:0;bottom:5px;text-align:center}}'
if (/url\("?\.?\//.test(css)) throw new Error('有没内联的地址')
writeFileSync(out, `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>工作区旅程演示</title><style>${css.replaceAll('</style', '<\\/style')}</style></head><body><div id="root"></div><div class="sim">${note}</div><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`)
console.log(`字体留 ${kept} 份，去掉 ${dropped} 份`)
