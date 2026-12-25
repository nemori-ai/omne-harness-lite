export type Line = { id: string; t: string; by?: 'agent' | 'you'; n?: number }
export type Row = { key: string; depth: number; name: string; dir?: boolean; mark?: string; badge?: string; suggest?: boolean; draft?: boolean; gone?: boolean; root?: boolean; ro?: boolean }
export type Msg =
  | { id: string; kind: 'you' | 'agent' | 'heard' | 'here'; text: string }
  | { id: string; kind: 'tool'; name: string; text: string; state: 'run' | 'ok' | 'bad'; end?: string }
  | { id: string; kind: 'file'; name: string }
  | { id: string; kind: 'crew' }
export type Doc =
  | { kind: 'code'; title: string; path: string; lines: Line[]; caret?: string; sel?: string[]; dirty?: boolean; saved?: string; strip?: { tone: 'plain' | 'info'; text: string } | null }
  | { kind: 'drawing'; title: string; path: string; next?: boolean }
  | { kind: 'note'; title: string; path: string; tags: string; body: (string | { link: string; fresh?: boolean })[][]; back: { name: string; text: string; fresh?: boolean }[] }
  | { kind: 'diff'; title: string; path: string; rows: { s: ' ' | '+' | '-'; t: string }[] }
export type Lane = { name: string; to: number; word: string; tone: 'run' | 'redo' | 'in' | 'back'; log: string; ups: number[]; downs: number[]; hits: number[] }
export type Merge = { id: string; who: string; what: string; undone?: boolean; fresh?: boolean }
export type Ws = { key: string; name: string; ro?: boolean }
export type Pick = { q: string; at: string; foot?: string; groups: { h: string; items: { key: string; t: string; sub?: string; kind?: 'file' | 'dir' | 'ws' | 'add'; off?: boolean }[] }[] }
export type Clash = { file: string; sides: { who: string; t: string }[]; done?: string }
export type S = {
  ws: Ws[]; pick: Pick | null; wsMenu: string; seeing: string; note: string; drag: string; clash: Clash | null
  title: string; sessions: { name: string; sub: string; on?: boolean }[]; msgs: Msg[]; busy: boolean; draft: string
  side: boolean; tab: '文件' | '预览'; view: '全部' | '改动'; where: string; rows: Row[]; docs: Record<string, Doc>; tabs: string[]; on: string
  menu: { items: { t: string; key: string }[]; now: string } | null; crew: boolean; lanes: Lane[]; main: number; merges: Merge[]; dur: number
}
export const base = (): S => ({
  ws: [{ key: 'shop', name: 'shop' }], pick: null, wsMenu: '', seeing: '', note: '', drag: '', clash: null, title: '结算页加优惠券', busy: false, draft: '', msgs: [], side: false, tab: '文件', view: '全部', where: 'shop', docs: {}, tabs: [], on: '', menu: null, crew: false, lanes: [], main: 0, merges: [], dur: 600,
  sessions: [{ name: '结算页加优惠券', sub: '刚刚', on: true }, { name: '整理一下退货流程', sub: '昨天' }, { name: '看看为什么首页慢', sub: '周一' }],
  rows: [
    { key: 'src', depth: 0, name: 'src', dir: true }, { key: 'cart', depth: 1, name: 'cart.ts' }, { key: 'price', depth: 1, name: 'price.ts' }, { key: 'test', depth: 1, name: 'cart.test.ts' },
    { key: 'docs', depth: 0, name: 'docs', dir: true }, { key: 'rule', depth: 1, name: '定价规则.md' }, { key: 'refund', depth: 1, name: '退货流程.md' }, { key: 'promo', depth: 1, name: '促销日历.md' },
    { key: 'design', depth: 0, name: 'design', dir: true }, { key: 'draw', depth: 1, name: '结算流程.excalidraw' }, { key: 'pkg', depth: 0, name: 'package.json' },
  ],
})
export type Act =
  | { a: 'to'; t: string } | { a: 'click'; t: string; f?: (s: S) => void } | { a: 'set'; f: (s: S) => void; ms?: number }
  | { a: 'type'; f: (s: S, text: string) => void; text: string; cps?: number } | { a: 'wait'; ms: number } | { a: 'hide' }
export type Look = 'all' | 'talk' | 'side' | 'both' | 'doc' | 'draw' | 'lanes' | 'type'
export type Step = { who: '你' | 'agent' | '系统'; say: string; more?: string; look?: Look; acts: Act[] }
export type Journey = { key: string; name: string; line: string; start: (s: S) => void; steps: Step[] }
