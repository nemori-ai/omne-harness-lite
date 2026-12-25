// 抛弃式原型：约定的归属与画法的选择，各是一个纯函数。随机性质测试，带负对照。
type Decl = Readonly<Record<string, string | null>>
const segs = (p: string) => p.split('/').filter(s => s !== '' && s !== '.')
export function declared(shared: Decl, local: Decl): Map<string, string> {
  const out = new Map<string, string>()
  for (const source of [shared, local]) for (const [path, name] of Object.entries(source)) {
    const key = segs(path).join('/')
    if (name === null) out.delete(key); else out.set(key, name)
  }
  return out
}
export function conventionOf(decls: ReadonlyMap<string, string>, path: string) {
  const s = segs(path)
  for (let n = s.length; n >= 0; n--) { const at = s.slice(0, n).join('/'); const name = decls.get(at); if (name !== undefined) return { at, name } }
  return { at: null, name: 'code' }
}
/** 从最具体到最不具体：完整文件名、最长的扩展名到最短的、媒体类型、媒体类型的一族。 */
export function keysOf(name: string, mediaType: string | null): string[] {
  const low = name.toLowerCase(), parts = low.split('.'), out = [`name:${low}`]
  for (let i = 1; i < parts.length; i++) if (parts.slice(i).join('.') !== '') out.push(`.${parts.slice(i).join('.')}`)
  if (mediaType !== null && mediaType !== 'application/octet-stream') { out.push(`type:${mediaType}`); const f = mediaType.split('/')[0]; out.push(`type:${f}/*`) }
  return out
}
export type Placed = Readonly<{ key: string; id: string; official: boolean }>
export function candidates(placed: readonly Placed[], name: string, mediaType: string | null): Placed[] {
  const seen = new Set<string>(), out: Placed[] = []
  for (const key of keysOf(name, mediaType))
    for (const p of placed.filter(q => q.key === key).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)))
      if (!seen.has(p.id)) { seen.add(p.id); out.push(p) }
  return out
}
export type Choice = Readonly<{ kind: 'open'; id: string } | { kind: 'ask'; ids: string[] } | { kind: 'none' }>
/** 记住的选择还在就用它；没有就看最具体的那一档：有官方的用官方，只有一个用那一个，否则让人选。 */
export function choose(found: readonly Placed[], remembered: string | null): Choice {
  if (found.length === 0) return { kind: 'none' }
  if (remembered !== null && found.some(p => p.id === remembered)) return { kind: 'open', id: remembered }
  const top = found.filter(p => p.key === found[0]!.key), own = top.find(p => p.official)
  if (own !== undefined) return { kind: 'open', id: own.id }
  return top.length === 1 ? { kind: 'open', id: top[0]!.id } : { kind: 'ask', ids: top.map(p => p.id) }
}
let seed = 7; const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n }
const pick = <T,>(a: readonly T[]) => a[rnd(a.length)]!, shuffle = <T,>(a: readonly T[]) => [...a].map(v => [rnd(1e6), v] as const).sort((x, y) => x[0] - y[0]).map(x => x[1])
const PATHS = ['', 'docs', 'docs/a', 'docs/a/b', 'src', './docs/', 'docs//a'], NAMES = ['code', 'vault', 'drive']
const KEYS = ['.md', '.excalidraw', '.excalidraw.md', 'name:makefile', 'type:image/png', 'type:image/*', 'type:text/*'], FILES = ['x.md', 'x.excalidraw.md', 'Makefile', 'x.png', 'x.EXCALIDRAW', '无后缀', '.env']
const TYPES = [null, 'image/png', 'text/plain', 'application/octet-stream']
let checks = 0; const must = (ok: boolean, what: string) => { checks++; if (!ok) throw new Error(what) }
export function run(pickOf = choose) {
  for (let i = 0; i < 20000; i++) {
    const mk = () => Object.fromEntries(Array.from({ length: rnd(4) }, () => [pick(PATHS), rnd(6) === 0 ? null : pick(NAMES)]))
    const s = mk(), l = mk(), d = declared(s, l), p = pick(PATHS) + '/x'
    const got = conventionOf(d, p)
    must(JSON.stringify(got) === JSON.stringify(conventionOf(new Map(shuffle([...d])), p)), '约定：与次序无关')
    must(got.at === null || got.at === '' || (segs(p).join('/') + '/').startsWith(got.at + '/'), '约定：只归自己的上级')
    must(![...d.keys()].some(k => (got.at === null || k.length > got.at.length) && (k === '' || (segs(p).join('/') + '/').startsWith(k + '/'))), '约定：归最近的上级')
    const placed = Array.from({ length: rnd(6) }, () => ({ key: pick(KEYS), id: pick(['a', 'b', 'c', 'official']), official: false })).map(q => ({ ...q, official: q.id === 'official' }))
    const f = pick(FILES), t = pick(TYPES), kept = pick([null, 'a', 'b', 'gone']), c = candidates(placed, f, t), a = pickOf(c, kept)
    must(JSON.stringify(a) === JSON.stringify(pickOf(candidates(shuffle(placed), f, t), kept)), '画法：与装的先后无关')
    must((a.kind === 'none') === (c.length === 0), '画法：有候选就一定打得开或问')
    must(a.kind !== 'open' || c.some(q => q.id === a.id), '画法：打开的一定是候选')
    const top = c.filter(q => q.key === c[0]?.key), known = kept !== null && c.some(q => q.id === kept)
    must(known || top.length < 2 || top.some(q => q.official) || a.kind === 'ask', '画法：几个外来的并列时问人，不猜')
    must(known || !top.some(q => q.official) || (a.kind === 'open' && a.id === 'official'), '画法：没选过时用官方的')
    must(!(kept !== null && c.some(q => q.id === kept)) || (a.kind === 'open' && a.id === kept), '画法：人的选择压过一切')
  }
  return checks
}
console.log('性质成立，核了', run(), '次')
const bad: [string, typeof choose][] = [
  ['不看人的选择', c => choose(c, null)],
  ['先到先得', (c, r) => (r !== null && c.some(p => p.id === r)) || c.length < 2 ? choose(c, r) : { kind: 'open', id: c[0]!.id }],
  ['没有就当没有', (c, r) => { const a = choose(c, r); return a.kind === 'ask' ? { kind: 'none' } : a }],
]
for (const [name, pickOf] of bad) try { run(pickOf); console.log('负对照没变红：', name) } catch (e) { console.log('负对照变红：', name, '→', (e as Error).message) }
console.log(keysOf('报告.excalidraw.md', 'text/plain').join('  '))
