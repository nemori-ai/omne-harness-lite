// 自己扫一遍全库：每个双链指得到指不到；不用产品里的那一套
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
const all = d => readdirSync(d).flatMap(n => { const at = join(d, n); return n.startsWith('.') ? [] : statSync(at).isDirectory() ? all(at) : [at] })
export function broken(root) { const files = all(root).filter(f => f.endsWith('.md')); const names = new Map(); for (const f of files) { const t = readFileSync(f, 'utf8'); names.set(basename(f, '.md'), f); names.set(relative(root, f).replace(/\.md$/u, ''), f); for (const [, list] of t.matchAll(/^aliases:\s*\[(.*)\]/gmu)) for (const a of list.split(',')) names.set(a.trim(), f) }
  const bad = []; for (const f of files) for (const [, to] of readFileSync(f, 'utf8').matchAll(/\[\[([^\]|#]*)[^\]]*\]\]/gu)) if (to !== '' && !names.has(to.trim())) bad.push([relative(root, f), to]); return bad }
