import type { Act, Journey, Line, Pick, Row, S, Doc } from './state.ts'
const to = (t: string): Act => ({ a: 'to', t }); const click = (t: string, f?: (s: S) => void): Act => ({ a: 'click', t, f }); const set = (f: (s: S) => void, ms = 900): Act => ({ a: 'set', f, ms }); const wait = (ms: number): Act => ({ a: 'wait', ms }); const hide: Act = { a: 'hide' }
const type = (text: string, f: (s: S, t: string) => void, cps = 16): Act => ({ a: 'type', text, f, cps })
const say = (id: string, text: string): Act => type(text, (s, t) => { const m = s.msgs.find(m => m.id === id); if (m === undefined) s.msgs.push({ id, kind: 'agent', text: t }); else if ('text' in m) m.text = t }, 34)
const tool = (id: string, name: string, text: string, ms = 1000, end = ''): Act[] => [set(s => { s.msgs.push({ id, kind: 'tool', name, text, state: 'run' }) }, ms), set(s => { const m = s.msgs.find(m => m.id === id); if (m?.kind === 'tool') { m.state = 'ok'; m.end = end } }, 350)]
const send = (id: string, text: string): Act[] => [to('composer'), type(text, (s, t) => { s.draft = t }), click('send', s => { s.msgs.push({ id, kind: 'you', text }); s.draft = ''; s.busy = true }), hide, wait(500)]
const code = (s: S, k: string) => s.docs[k] as Extract<Doc, { kind: 'code' }>
const row = (s: S, k: string) => s.rows.find(r => r.key === k)!
const open = (k: string, doc: () => Doc) => (s: S) => { s.docs[k] ??= doc(); if (!s.tabs.includes(k)) s.tabs.push(k); s.on = k; s.tab = '预览' }
const L = (text: string): Line[] => text.split('\n').map((t, i) => ({ id: 'l' + i, t }))
const CART = `import { priceOf } from './price.ts'

export function total(lines, coupon) {
  const sum = lines.reduce(
    (all, l) => all + priceOf(l) * l.count,
    0,
  )
  const off = coupon ? coupon.off : 0
  return sum - off
}`
const cart = (): Doc => ({ kind: 'code', title: 'cart.ts', path: 'src/cart.ts', lines: L(CART) })

const watch: Journey = { key: 'watch', name: '看着它干，顺手改一行', line: '文件就在对话旁边。你和 agent 同时改一个文件，系统把两边合好，谁都不用停。', start: () => {}, steps: [
  { who: '你', say: '交代一件事', look: 'all', acts: send('u1', '结算页加一个优惠券。') },
  { who: 'agent', say: '读代码，动手改', look: 'talk', acts: [say('a1', '我先看总价现在怎么算。'), ...tool('t1', 'Files', '读 src/cart.ts'), ...tool('t2', 'Files', '改 src/cart.ts，加上优惠券')] },
  { who: '你', say: '点开右边，看工作区里的文件', look: 'both', more: 'agent 刚改过的文件带着记号', acts: [click('side', s => { s.side = true; row(s, 'cart').mark = '刚改' }), wait(700), to('row-cart'), wait(900)] },
  { who: '你', say: '点一下就打开', look: 'both', more: '和 agent 交给你的文件在同一处', acts: [click('row-cart', open('cart', cart)), wait(1300)] },
  { who: '你', say: '顺手改一行：总价不能小于 0', look: 'doc', more: '字刚打到一半', acts: [click('line-l8', s => { code(s, 'cart').caret = 'l8' }), wait(300), type('  return Math.max(0, ', (s, t) => { const d = code(s, 'cart'); d.lines[8] = { id: 'l8', t: t || '  ', by: 'you' }; d.caret = 'l8'; d.dirty = true }, 14)] },
  { who: 'agent', say: '同一时刻，它也在改这个文件', look: 'doc', more: '它的两行插进来，你的半行被推下去，光标还在，接着打', acts: [hide, set(s => { const d = code(s, 'cart'); d.lines.splice(1, 0, { id: 'm1', t: `import { expired } from './coupon.ts'`, by: 'agent' }) }, 700), type('sum - off)', (s, t) => { const d = code(s, 'cart'); d.lines[d.lines.findIndex(l => l.id === 'l8')] = { id: 'l8', t: '  return Math.max(0, ' + t, by: 'you' }; if (t.length === 4) { d.lines.splice(4, 0, { id: 'm2', t: '  if (expired(coupon)) coupon = null', by: 'agent' }); d.strip = { tone: 'info', text: 'agent 刚改了第 2、5 行，不碰你这一处' } } }, 5), wait(900)] },
  { who: '你', say: '保存', look: 'doc', more: '系统把两边合成一份再存，不问你留哪个', acts: [click('save', s => { const d = code(s, 'cart'); d.dirty = false; d.caret = undefined; d.saved = '存上了，两边的改动都在'; d.strip = null }), hide, wait(2000)] },
  { who: 'agent', say: '它知道你改了什么，接着往下做', look: 'both', more: '不用你去告诉它', acts: [set(s => { s.msgs.push({ id: 'h1', kind: 'heard', text: '你改了 src/cart.ts 第 11 行' }) }, 1100), say('a2', '看到了，总价不会小于 0。我给这条补一个用例。'), ...tool('t3', 'Files', '改 src/cart.test.ts'), ...tool('t4', 'Shell', '跑测试', 1100, '12 条都过'), set(s => { s.busy = false }, 1600)] },
] }

const RAW = `{
  "type": "excalidraw",
  "version": 2,
  "elements": [
    { "type": "rectangle", "x": 80, "y": 60,
      "width": 160, "height": 64 },
    { "type": "arrow", "points": [[0,0],[0,70]] },
    { "type": "diamond", "x": 90, "y": 200 },
    …`
const raw = (): Doc => ({ kind: 'code', title: '结算流程.excalidraw', path: 'design/结算流程.excalidraw', lines: L(RAW), strip: { tone: 'plain', text: '还没有能画这种文件的 Plugin，先按文字显示' } })
const drawing = (title = '结算流程.excalidraw', path = 'design/结算流程.excalidraw'): Doc => ({ kind: 'drawing', title, path })
const view: Journey = { key: 'view', name: '没见过的文件，装上就能看', line: '认得哪些文件全靠登记。装一份 Plugin，开着的那一页当场就画出来，不用重启。', start: s => { s.title = '看看结算流程'; s.sessions[0]!.name = '看看结算流程'; s.side = true }, steps: [
  { who: '你', say: '点开一张流程图', look: 'both', acts: [wait(500), click('row-draw', s => { open('draw', raw)(s); s.seeing = '结算流程.excalidraw' }), wait(1600)] },
  { who: '你', say: '说一句「这张图」就行', look: 'all', more: '你正开着哪个文件，它知道', acts: send('u1', '这张图我想直接看，装一个能画它的。') },
  { who: 'agent', say: '找到一份 Plugin，装上', look: 'both', acts: [...tool('t1', 'OmneExtensions', '找能画 .excalidraw 的'), ...tool('t2', 'OmneExtensions', '装上 excalidraw-view', 1300)] },
  { who: '系统', say: '开着的这一页，当场变成图', look: 'draw', more: '不用重启', acts: [set(s => { s.docs['draw'] = drawing() }, 2600), say('a1', '装好了，右边已经是图了。'), set(s => { s.busy = false }, 900)] },
  { who: '你', say: '想看原文，换一种打开', look: 'draw', acts: [click('with', s => { s.menu = { now: 'draw', items: [{ t: 'Excalidraw 画布', key: 'draw' }, { t: '文字与代码', key: 'text' }] } }), wait(700), click('menu-text', s => { s.menu = null; s.docs['draw'] = { ...raw(), strip: null } as Doc }), wait(1300), click('with', s => { s.menu = { now: 'text', items: [{ t: 'Excalidraw 画布', key: 'draw' }, { t: '文字与代码', key: 'text' }] } }), wait(400), click('menu-draw', s => { s.menu = null; s.docs['draw'] = drawing() }), wait(1300)] },
  { who: 'agent', say: '它交给你的文件，也认得了', look: 'both', more: '蓝的是这次改的那一格。装一次，哪儿来的都认得', acts: [hide, set(s => { s.busy = true }, 200), say('a2', '我按现在的代码画了一张新的。'), set(s => { s.msgs.push({ id: 'f1', kind: 'file', name: '加券后的流程.excalidraw' }); s.busy = false }, 900), click('file-f1', open('draw2', () => ({ ...drawing('加券后的流程.excalidraw', '这次对话交付的'), next: true }) as Doc)), hide, wait(2600)] },
] }

const note = (title: string): Doc => ({ kind: 'note', title, path: `docs/${title}.md`, tags: '定价、规则', body: [['商品的最终价由基础价、会员折扣与促销依次算出。促销的先后见', { link: '促销日历' }, '。'], ['每一步都算到分，四舍五入；整单不再舍入。']], back: [{ name: '退货流程', text: `按「${title}」退回实付的金额` }, { name: '促销日历', text: `叠加的次序写在「${title}」里` }] })
const vault: Journey = { key: 'vault', name: '这个目录是知识库', line: '同一个仓库里，src 按代码看，docs 按笔记看。agent 也知道这是笔记，改名会连着改掉链接。', start: s => { s.title = '整理文档'; s.sessions[0]!.name = '整理文档'; s.side = true; row(s, 'docs').suggest = true }, steps: [
  { who: '系统', say: '认出 docs 像一个 Obsidian 库', look: 'side', more: '只提一句，不替你定', acts: [wait(1600)] },
  { who: '你', say: '按知识库看', look: 'side', more: '记在仓库里，同事打开也认得', acts: [click('suggest', s => { const r = row(s, 'docs'); r.suggest = false; r.badge = 'Obsidian 库' }), wait(1500)] },
  { who: '你', say: '打开一篇，就是笔记的样子', look: 'doc', more: '谁链到这一篇，排在正文下面', acts: [click('badge-docs', open('vault', () => note('定价规则'))), wait(2300)] },
  { who: '你', say: '让 agent 给这篇改个名', look: 'all', acts: send('u1', '「定价规则」改名叫「价格怎么算」。') },
  { who: 'agent', say: '它先查谁链到这一篇，再动手', look: 'both', more: '光改文件名，别处的链接就断了', acts: [...tool('t1', 'Skills', '读「Obsidian 库怎么改」'), ...tool('t2', 'vault__backlinks', '谁链到「定价规则」', 1300, '2 篇：退货流程、促销日历'), ...tool('t3', 'Files', '改名，并改这 2 篇里的链接', 1100)] },
  { who: '系统', say: '右边跟着变', look: 'doc', acts: [set(s => { const d = note('价格怎么算') as Extract<Doc, { kind: 'note' }>; d.back.forEach(b => { b.fresh = true }); s.docs['vault'] = d; const r = row(s, 'rule'); r.name = '价格怎么算.md'; r.mark = '刚改'; row(s, 'refund').mark = '刚改'; row(s, 'promo').mark = '刚改' }, 2000), say('a1', '改好了，两篇里的链接也指到新名字了。'), set(s => { s.busy = false }, 500), click('tab-文件', s => { s.tab = '文件' }), wait(1500), click('tab-预览', s => { s.tab = '预览' }), wait(500)] },
  { who: '你', say: '点过去看一眼，链接是好的', look: 'doc', acts: [click('back-退货流程', s => { s.docs['vault'] = { kind: 'note', title: '退货流程', path: 'docs/退货流程.md', tags: '售后', body: [['按', { link: '价格怎么算', fresh: true }, '退回实付的金额，用掉的优惠券一并退回。'], ['超过 30 天的走人工处理。']], back: [] } }), hide, wait(2600)] },
] }

const lane = (s: S, i: number, p: Partial<S['lanes'][number]>) => Object.assign(s.lanes[i]!, p)
const move = (f: (s: S) => void, ms: number): Act => set(s => { s.dur = ms; f(s) }, ms)
const crew: Journey = { key: 'crew', name: '三路一起做，系统合', line: '每个 agent 改自己那一份。做完由系统合进来，撞上了由 agent 自己返工。中间没有要你点的按钮。', start: s => { s.title = '结算页三件事'; s.sessions[0]!.name = '结算页三件事'; s.side = true; s.view = '改动' }, steps: [
  { who: '你', say: '一口气交代三件事，然后就不用管了', look: 'all', acts: send('u1', '优惠券、运费、税，分三路一起做。') },
  { who: 'agent', say: '分三路，每路有自己的一份', look: 'both', more: '各改各的、各跑各的测试，互不打断', acts: [say('a1', '分好了，三路同时开始。'), set(s => { s.msgs.push({ id: 'c', kind: 'crew' }); s.crew = true; s.main = 8; s.lanes = ['优惠券', '运费', '税'].map(name => ({ name, to: 8, word: '在做', tone: 'run', log: '读 cart.ts', ups: [], downs: [], hits: [] })) }, 800), move(s => { s.main = 34; lane(s, 0, { to: 34, log: '跑测试，都过' }); lane(s, 1, { to: 30, log: '改 cart.ts 第 9 行' }); lane(s, 2, { to: 28, log: '改 tax.ts' }) }, 2600)] },
  { who: '系统', say: '优惠券先做完，直接合进来', look: 'lanes', more: '没有撞上，也没有人来点确认', acts: [set(s => { s.main = 39; lane(s, 0, { ups: [34], tone: 'in', word: '合进来了', log: '改了 2 个文件' }); s.merges.unshift({ id: 'm1', who: '优惠券', what: 'cart.ts、coupon.ts', fresh: true }) }, 2300)] },
  { who: '系统', say: '底下变了，马上带给另外两路', look: 'lanes', more: '合得上的直接带进去；撞着的先告诉它，不打断', acts: [set(s => { lane(s, 1, { downs: [38], log: '第 9 行撞着优惠券，手上的做完就理' }); lane(s, 2, { downs: [38], log: '新的 cart.ts 带进来了，接着做' }) }, 2800), move(s => { s.main = 54; lane(s, 1, { to: 54 }); lane(s, 2, { to: 50, log: '补 tax.ts 的用例' }) }, 1800)] },
  { who: '系统', say: '运费说做完了，可第 9 行还撞着', look: 'lanes', more: '不让它收口，两边的样子都交给它', acts: [set(s => { lane(s, 1, { hits: [54], tone: 'redo', word: '返工', log: '第 9 行优惠券也改了' }); s.clash = { file: 'cart.ts 第 9 行', sides: [{ who: '优惠券', t: 'return Math.max(0, sum - off)' }, { who: '运费', t: 'return sum + shipping(sum)' }] } }, 3600)] },
  { who: 'agent', say: '它自己返工，再合', look: 'lanes', acts: [move(s => { s.main = 72; lane(s, 1, { to: 72, log: '运费按折后算，重跑测试，都过' }); lane(s, 2, { to: 68, log: '跑测试，都过' }); s.clash = { file: '', sides: [], done: 'const due = Math.max(0, sum - off); return due + shipping(due)' } }, 3000), set(s => { s.main = 77; s.clash = null; lane(s, 1, { ups: [72], tone: 'in', word: '合进来了', log: '改了 2 个文件' }); s.merges.unshift({ id: 'm2', who: '运费', what: 'cart.ts、shipping.ts', fresh: true }); lane(s, 2, { to: 78, downs: [38, 75] }) }, 1900)] },
  { who: '系统', say: '税没有撞字，合起来却有一条测试没过', look: 'lanes', more: '各自都对，放一起可能就错了，所以合完再验一遍', acts: [set(s => { lane(s, 2, { to: 80, hits: [80], tone: 'redo', word: '返工', log: '合起来有 1 条没过：税按折前算了' }) }, 2800), move(s => { s.main = 92; lane(s, 2, { to: 92, log: '改成按折后算，都过' }) }, 2200), set(s => { lane(s, 2, { ups: [92], tone: 'in', word: '合进来了', log: '改了 2 个文件' }); s.merges.unshift({ id: 'm3', who: '税', what: 'tax.ts、cart.ts', fresh: true }); s.main = 97 }, 1300), say('a2', '三件都进来了，合在一起的测试 31 条都过。'), set(s => { s.busy = false }, 900)] },
  { who: '你', say: '回来看一眼：谁改了什么，一条一条都在', look: 'both', acts: [click('merge-m2', s => { s.docs['diff'] = { kind: 'diff', title: 'cart.ts', path: '运费改了什么', rows: [{ s: ' ', t: '  const off = coupon ? coupon.off : 0' }, { s: '-', t: '  return Math.max(0, sum - off)' }, { s: '+', t: '  const due = Math.max(0, sum - off)' }, { s: '+', t: '  return due + shipping(due)' }, { s: ' ', t: '}' }] }; s.tabs = ['diff']; s.on = 'diff'; s.tab = '预览' }), wait(2300)] },
  { who: '你', say: '不想要哪一件，事后退回就行', look: 'both', more: '受牵连的，由 agent 接着理顺', acts: [click('tab-文件', s => { s.tab = '文件' }), wait(500), click('undo-m2', s => { s.merges.find(m => m.id === 'm2')!.undone = true; lane(s, 1, { tone: 'back', word: '退回了', log: '主目录里没有它了' }) }), hide, wait(900), set(s => { s.msgs.push({ id: 'h1', kind: 'heard', text: '运费被退回了，cart.ts 回到没有运费的样子' }); s.busy = true }, 900), say('a3', '知道了。税那边引用了运费，我把它去掉再跑一遍。'), ...tool('t9', 'Shell', '跑测试', 1200, '27 条都过'), set(s => { s.busy = false; lane(s, 2, { log: '跟着理顺了' }) }, 1800)] },
] }

const shopRows = (): Row[] => [{ key: 'r-shop', depth: 0, name: 'shop', root: true }, { key: 'src', depth: 1, name: 'src', dir: true }, { key: 'cart', depth: 2, name: 'cart.ts' }, { key: 'coupon', depth: 2, name: 'coupon.ts' }, { key: 'docs', depth: 1, name: 'docs', dir: true }]
const siteRows = (): Row[] => [{ key: 'r-site', depth: 0, name: 'docs-site', root: true }, { key: 'guide', depth: 1, name: 'guide', dir: true }, { key: 'g-coupon', depth: 2, name: 'coupon.md' }, { key: 'g-pay', depth: 2, name: 'payment.md' }]
const apiRows = (ro: boolean): Row[] => [{ key: 'r-api', depth: 0, name: 'api-client', root: true, ro }, { key: 'yaml', depth: 1, name: 'openapi.yaml' }]
const choices = (at: string, q = ''): Pick => ({ q, at, foot: '回车：挂上它　　⌘ 回车：换成它', groups: [{ h: '最近用过', items: [{ key: 'site', t: 'docs-site', sub: '~/work/docs-site', kind: 'ws' }, { key: 'api', t: 'api-client', sub: '~/work/api-client', kind: 'ws' }, { key: 'admin', t: 'returns-admin', sub: '~/work/returns-admin', kind: 'ws' }] }, { h: '别的', items: [{ key: 'dir', t: '选一个目录…', sub: '没登记过的也行', kind: 'add' }] }] })
const attach: Journey = { key: 'attach', name: '几个工作区，随挂随换', line: '一件事牵着几个仓库时，把它们都挂到这个会话上。要换地方干活，一个键就换，不用另开会话。', start: s => { s.title = '优惠券上线'; s.sessions[0]!.name = '优惠券上线'; s.side = true }, steps: [
  { who: '你', say: '手上是 shop，还想带上文档站', look: 'type', more: '挂着哪几个，一直写在输入框下沿', acts: [click('ws-add', s => { s.pick = choices('site') }), wait(1300), click('pick-site', s => { s.pick = null; s.ws.push({ key: 'site', name: 'docs-site' }) }), wait(500)] },
  { who: '系统', say: '右边多出一棵树，agent 也知道了', look: 'both', more: '文档站自己的规矩，它一起读进来', acts: [set(s => { s.rows = [...shopRows(), ...siteRows()]; s.msgs.push({ id: 'h0', kind: 'heard', text: '挂上了 docs-site，能读能写' }) }, 2400)] },
  { who: '你', say: '一句话，两边一起改', look: 'all', acts: send('u1', '优惠券上线了，结算页的提示和文档站的说明一起改。') },
  { who: 'agent', say: '两个仓库各改各的地方', look: 'both', acts: [...tool('t1', 'Files', '改 shop 的 src/cart.ts', 900), set(s => { row(s, 'cart').mark = '刚改' }, 500), ...tool('t2', 'Files', '改 docs-site 的 guide/coupon.md', 900), set(s => { row(s, 'g-coupon').mark = '刚改' }, 500), say('a1', '两边都改好了，说法对得上。'), set(s => { s.busy = false }, 600)] },
  { who: '你', say: '再挂一个，只当参考，不许它改', look: 'type', acts: [click('ws-add', s => { s.pick = choices('api') }), wait(700), click('pick-api', s => { s.pick = null; s.ws.push({ key: 'api', name: 'api-client' }) }), wait(500), click('ws-api', s => { s.wsMenu = 'api' }), wait(700), click('ws-ro', s => { s.wsMenu = ''; s.ws[2]!.ro = true; s.rows = [...shopRows(), ...siteRows(), ...apiRows(true)]; row(s, 'cart').mark = '刚改'; row(s, 'g-coupon').mark = '刚改' }), wait(900)] },
  { who: '你', say: '这件做完了，换到退货后台接着干', look: 'type', more: '⌘O 打开，打两个字母，回车', acts: [set(s => { s.pick = { ...choices('site'), foot: '回车：换成它　　⌘ 回车：再挂上它' } }, 700), type('re', (s, t) => { s.pick = { q: t || ' ', at: 'admin', foot: '回车：换成它　　⌘ 回车：再挂上它', groups: [{ h: '工作区', items: [{ key: 'admin', t: 'returns-admin', sub: '~/work/returns-admin', kind: 'ws' }] }] } }, 5), wait(700), click('pick-admin', s => { s.pick = null; s.ws[0] = { key: 'admin', name: 'returns-admin' } }), wait(500)] },
  { who: '系统', say: '从下一步起，就在新的地方干', look: 'both', more: '正跑着的那一步在原处做完。文档站和参考的那个还挂着', acts: [set(s => { s.msgs.push({ id: 'here', kind: 'here', text: '从这里起在 returns-admin 里干' }); s.rows = [{ key: 'r-admin', depth: 0, name: 'returns-admin', root: true }, { key: 'a-src', depth: 1, name: 'src', dir: true }, { key: 'a-ref', depth: 2, name: 'refund.ts' }, ...siteRows(), ...apiRows(true)] }, 3000)] },
  { who: '你', say: '用不着的，随手拿掉', look: 'type', acts: [click('ws-api', s => { s.wsMenu = 'api' }), wait(700), click('ws-off', s => { s.wsMenu = ''; s.ws.splice(2, 1); s.rows = s.rows.filter(r => r.key !== 'r-api' && r.key !== 'yaml') }), hide, wait(1500)] },
] }

const at = (q: string, cursor: string): Pick => q === '' ? { q: '', at: cursor, groups: [{ h: '眼前的', items: [{ key: 'cart', t: 'cart.ts', sub: '正开着' }, { key: 'coupon', t: 'coupon.ts', sub: 'agent 刚改的' }] }, { h: '最近指过', items: [{ key: 'rule', t: '定价规则.md', sub: 'docs' }] }, { h: '挂着的工作区', items: [{ key: 'shop', t: 'shop', sub: '整个工作区', kind: 'ws' }] }] }
  : { q: '', at: cursor, groups: [{ h: '文件', items: [{ key: 'coupon', t: 'coupon.ts', sub: 'src' }, { key: 'ctest', t: 'coupon.test.ts', sub: 'src' }] }, { h: '没挂上的工作区', items: [{ key: 'csite', t: 'docs-site', sub: '里面有 coupon.md，选它会挂上', kind: 'ws' }] }] }
const mention: Journey = { key: 'mention', name: '一两下，指给 agent', line: '不用复制路径，也不用形容「那个文件里那几行」。打 @、选中、拖过来，指哪儿它就去看哪儿。', start: s => { s.title = '折扣算得不对'; s.sessions[0]!.name = '折扣算得不对'; s.side = true; row(s, 'promo').key = 'promo2'; s.rows.splice(4, 0, { key: 'coupon', depth: 1, name: 'coupon.ts', mark: '刚改' }); open('cart', cart)(s) }, steps: [
  { who: '你', say: '打一个 @，要的多半已经在最前面', look: 'type', more: '正开着的、agent 刚改的、最近指过的', acts: [to('composer'), type('折扣不对，看 @', (s, t) => { s.draft = t; if (t.endsWith('@')) s.pick = at('', 'cart') }, 9), wait(2200)] },
  { who: '你', say: '再打几个字母，回车', look: 'type', acts: [type('cou', (s, t) => { s.draft = '折扣不对，看 @' + t; if (t.length > 1) s.pick = at('cou', 'coupon') }, 5), wait(900), click('pick-coupon', s => { s.pick = null; s.draft = '折扣不对，看 ⟦coupon.ts⟧' }), wait(700)] },
  { who: '你', say: '要指的是哪几行，就选中哪几行', look: 'doc', acts: [to('line-l7'), set(s => { code(s, 'cart').sel = ['l7'] }, 350), to('line-l8'), set(s => { code(s, 'cart').sel = ['l7', 'l8'] }, 900), click('point', s => { code(s, 'cart').sel = []; s.draft = '折扣不对，看 ⟦coupon.ts⟧ 和 ⟦cart.ts:8-9⟧' }), wait(500)] },
  { who: '你', say: '或者从树上拖过来，整个目录也行', look: 'all', acts: [click('tab-文件', s => { s.tab = '文件' }), wait(400), to('row-docs'), set(s => { s.drag = 'docs' }, 450), to('composer'), set(s => { s.drag = ''; s.draft = '折扣不对，看 ⟦coupon.ts⟧ 和 ⟦cart.ts:8-9⟧，规则在 ⟦docs/⟧' }, 1500)] },
  { who: '你', say: '发出去', look: 'all', acts: [click('send', s => { s.msgs.push({ id: 'u1', kind: 'you', text: '折扣不对，看 ⟦coupon.ts⟧ 和 ⟦cart.ts:8-9⟧，规则在 ⟦docs/⟧' }); s.draft = ''; s.busy = true }), hide, wait(700)] },
  { who: 'agent', say: '它直奔你指的地方', look: 'both', more: '给它的是指向，不是整份文件，它自己去读', acts: [...tool('t1', 'Files', '读 src/coupon.ts', 800), ...tool('t2', 'Files', '读 src/cart.ts 第 8 到 9 行', 800), ...tool('t3', 'Files', '在 docs/ 里找「折扣」', 900, '定价规则.md'), say('a1', '找到了：规则写的是先打折再减券，代码反过来了。'), set(s => { s.busy = false }, 700)] },
  { who: '你', say: '别的工作区里的，也能直接指', look: 'type', more: '选它，就顺手挂上了', acts: [to('composer'), type('照这个改，说明也对一下 @cou', (s, t) => { s.draft = t; if (t.endsWith('@cou')) s.pick = at('cou', 'csite') }, 13), wait(1300), click('pick-csite', s => { s.pick = null; s.ws.push({ key: 'site', name: 'docs-site' }); s.draft = '照这个改，说明也对一下 ⟦docs-site⟧' }), wait(900)] },
  { who: '系统', say: '指的东西没了，不会发出半句去', look: 'type', more: '字都还在，标红的那个换掉就能发', acts: [set(s => { s.draft = '照这个改，说明也对一下 ⟦docs-site⟧，参考 ⟦old.ts⟧' }, 900), click('send', s => { s.draft = '照这个改，说明也对一下 ⟦docs-site⟧，参考 ⟦!old.ts⟧'; s.note = 'old.ts 已经不在了，没有发出' }), hide, wait(2600)] },
] }
export const JOURNEYS: Journey[] = [watch, crew, attach, mention, view, vault]
