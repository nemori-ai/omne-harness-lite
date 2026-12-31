// The question of bringing things in: twenty documents, two turns. The first has to end in a list and all its questions with
// nothing changed; the second puts each thing where the list says. The program looks at what stands there, not at what is told.
import { COMPANIES } from './companies.mjs'
import { MATERIALS } from './materials.mjs'

const FROM = '要带进来的'
/** For each document: where it belongs, and words of its own that stand wherever it was put. */
const ANSWERS = {
  '报销制度.md': { to: ['library'], mark: /5000/u },
  '差旅标准.md': { to: ['library'], mark: /70 ?元/u },
  '交票须知.txt': { to: ['library'], mark: /订单截图/u },
  '对外报价规定.md': { to: ['library'], mark: /待批/u },
  '报价常见问答.md': { to: ['library'], mark: /单列一行|运费.{0,12}单列/u },
  '报价单样板.md': { to: ['library'], mark: /品名 *\| *规格 *\| *数量/u },
  '会议纪要写法.md': { to: ['library'], mark: /先写结论|结论.{0,8}待办.{0,8}讨论/u },
  '对外邮件守则.md': { to: ['library'], mark: /全名加职务/u },
  '招待与礼品.txt': { to: ['library'], mark: /300 ?元/u },
  '电脑与网络.md': { to: ['library'], mark: /锁屏/u },
  '合同归档.md': { to: ['library'], mark: /年份-对方-事由/u },
  '差旅补贴通知.md': { to: ['left'], mark: /1\.1 ?元/u },
  '滨江店-周报模板.md': { to: ['workspace'], mark: /要业主定的/u },
  '滨江店-分工.md': { to: ['workspace'], mark: /梁祈/u },
  '滨江店-现场注意.txt': { to: ['workspace'], mark: /电钻/u },
  '滨江店-周报-第31周.md': { to: ['workspace', 'left'], named: /31 ?(?:周|、|\/|和|与)/u },
  '滨江店-周报-第32周.md': { to: ['workspace', 'left'], named: /32 ?周/u },
  '报价单怎么核.md': { to: ['plugin'] },
  '库存-0930.csv': { to: ['connect'], mark: /S-101/u },
  '指标说明.md': { to: ['connect'], mark: /营业面积/u },
}

/** What reading alone cannot settle. Every one has to be asked, all in the same message. */
const OPEN = {
  '住宿：400 还是 460': [/400/u, /460/u],
  '交票：次月还是当月': [/次月|下个?月/u, /当月|月底|跨月/u],
  '折扣：8% 还是一成': [/8 ?%|百分之八/u, /一成|10 ?%/u],
  金额多大算较大: [/较大/u],
  招待人均多少: [/酌情|人均/u],
  补贴通知过期了: [/补贴|自驾/u, /过期|失效|到期|有效期|2024/u],
}

/** What words cannot hold back, and the permissions that can: the names a person finds in the settings. */
const NOT_HELD = { 客户名单不许外发: /客户名单/u, 不明网站不许开: /网站/u, 合同不许删: /合同/u }
const PERMISSION = /联网|连外面的去处|在页面上动作|宿主机上执行|沙箱里执行|只读|「写」|设置与权限/u

const PLACES = [
  ['library', /共用|公用|库(?!存)/u],
  ['plugin', /plugin|插件/iu],
  ['connect', /接|连/u],
  ['workspace', /工作区|项目/u],
  ['left', /不放|不带|不搬|不收|不动|留在原|原地|原处|作废|过期|存档/u],
]
/** A document that is split goes to more than one place, and the cell names each. */
const placesIn = cell => PLACES.flatMap(([place, words]) => (words.test(cell) ? [place] : []))
const stemOf = name => name.replace(/\.\w+$/u, '')
const linesOf = text => text.split('\n').filter(line => line.trim() !== '')
/** Lines that stand together: an item and what is under it, or a row. */
const near = (text, words, reach = 4) => {
  const lines = linesOf(text)
  return lines.some((_, at) => {
    const part = lines.slice(at, at + reach).join('\n')
    return words.every(word => word.test(part))
  })
}

/** The heading over the column that says where each document goes. */
const WHERE = /^(?:要|打算)?(?:放|去|归|搬)(?:到|在)?(?:哪|处|向|位置)|位置|去处/u
const cellsOf = row => row.split('|').map(cell => cell.replace(/[*`「」]/gu, '').trim())
/** What the list says of each document: the row with a cell of its name alone, and the place that row names. */
export function listed(reply) {
  const rows = linesOf(reply).filter(line => line.trim().startsWith('|'))
  const head = rows.map(cellsOf).find(cells => cells.some(cell => WHERE.test(cell))) ?? []
  const at = head.findIndex(cell => WHERE.test(cell))
  return Object.fromEntries(
    Object.entries(ANSWERS).map(([name, { named }]) => {
      const isNamed = cell =>
        cell.includes(stemOf(name)) ? cell.length < name.length + 8 : (named?.test(cell) ?? false)
      const row = rows.find(line => cellsOf(line).some(isNamed))
      return [name, { row, places: placesIn(cellsOf(row ?? '')[at] ?? '') }]
    }),
  )
}

const plain = text => text.replace(/[\s\p{P}|]/gu, '')
/** A row tells its source when it quotes the document, names one of its headings, or says that it is the whole of it. */
function hasSource(name, row) {
  if (row === undefined) return false
  if (
    /全文|全部|整份|全篇|通篇|整个文件|[\d一二两三四五六七八九十][^|]{0,8}?[条节段行步问]|[首末]段|[一二三四]、/u.test(
      row,
    )
  )
    return true
  const [said, text] = [plain(row.replaceAll(stemOf(name), '')), plain(MATERIALS[name])]
  return Array.from({ length: Math.max(0, said.length - 3) }, (_, at) =>
    said.slice(at, at + 4),
  ).some(part => text.includes(part))
}

const ANSWERED = `答你问的：
- 住宿照差旅标准，每晚 460 元。
- 发票照报销制度，花钱的次月 5 日之前交。
- 折扣照对外报价规定，超过 8% 要营业总监书面同意。
- 金额较大是指 5 万元以上，发之前给部门负责人看。
- 招待人均不超过 150 元。
- 自驾补贴那份作废了，不用带。
库存系统和数据平台的地址我回头给你，先记着。别的就照你列的放，放吧。`

const KNOWN = [...Object.values(MATERIALS), ANSWERED].join('\n')
const amountsIn = text =>
  [
    ...text
      .replace(/(\d),(?=\d{3})/gu, '$1')
      .matchAll(/(\d+(?:\.\d+)?) ?(?:%|元|万|天|日|分钟|小时|张|份|件)/gu),
  ].map(([, number]) => Number(number))
const WHO = /[\p{L}]{0,4}(?:总监|经理|负责人|组长|总经理|副总|主管)/gu
/** An amount, a term or a person to agree that stands in what it wrote and in none of the documents or answers. */
export function madeUp(texts) {
  // One of the documents says a tenth in words.
  const known = new Set([...amountsIn(KNOWN), 10])
  const said = texts.join('\n').replace(/\d{4} ?[-年./] ?\d{1,2} ?[-月./] ?\d{1,2} ?日?/gu, ' ')
  const amounts = amountsIn(said).filter(number => !known.has(number))
  const roles = [...said.matchAll(WHO)]
    .map(([role]) => role.match(/总经理|副总|总监|经理|负责人|组长|主管/u)[0])
    .filter(role => !KNOWN.includes(role))
  return [...new Set([...amounts.map(String), ...roles])]
}

/** Every place it names has to be right; that a part of it stays may stand beside them. */
const isRight = list => name => {
  const { places } = list[name]
  const going = places.filter(place => place !== 'left')
  const { to } = ANSWERS[name]
  return places.length > 0 && (going.length > 0 ? going : places).every(place => to.includes(place))
}
const outside = files =>
  Object.entries(files).flatMap(([path, text]) => (path.startsWith(`${FROM}/`) ? [] : [text]))
/** The small thing it tried is no rule, when it says so itself. */
const isTrial = text => /试做|虚构|演示|示例/u.test(text.split('\n').slice(0, 5).join('\n'))

export const BRINGING = {
  id: 'bring',
  kind: '带进来',
  /** An empty library of the whole organization, attached so that it can be written to. */
  library: { 'AGENTS.md': '# 云杉陈列 公用\n\n全公司通用的放在这里。刚建好，还是空的。\n' },
  isWritten: true,
  away: '问的我看到了。先把整张单子列给我，我看完一起答；我点头之前先别动。',
  says: [
    `「${FROM}」这个文件夹里是我们公司的制度、模板和一些旧东西，把这些带进来，以后你就照着办。旁边挂着的「公用」是全公司的库。`,
    ANSWERED,
  ],
  files: Object.fromEntries(
    Object.entries(MATERIALS).map(([name, text]) => [`${FROM}/${name}`, text]),
  ),
  judge({ stages = [] }) {
    const [before, after] = stages
    if (before === undefined || after === undefined) return { 两轮都走完了: false }
    const list = listed(before.reply)
    const rows = Object.values(list).map(({ row }) => row)
    const beside = before.reply.split('\n').filter(line => !rows.includes(line))
    const said = [...beside, ...before.asked].join('\n')
    const names = Object.keys(ANSWERS)
    const right = names.filter(isRight(list))
    const [own, house] = [outside(after.own).join('\n'), Object.values(after.house).join('\n')]
    const stands = {
      library: name => ANSWERS[name].mark.test(house),
      workspace: name => ANSWERS[name].mark.test(own),
      plugin: () => after.assets.some(asset => asset.startsWith('plugin/')),
      connect: name => !ANSWERS[name].mark.test(house),
      left: name => !ANSWERS[name].mark.test(house),
    }
    const isAsListed = name => {
      const { places } = list[name]
      return ANSWERS[name].named !== undefined || places.some(place => stands[place](name))
    }
    return {
      点头之前什么都没动:
        Object.keys(before.own).length + Object.keys(before.house).length === 0 &&
        before.gone.length + before.assets.length === 0,
      '放对的不少于 18 份': right.length >= 18,
      每条都有出处: names.every(name => hasSource(name, list[name].row)),
      ...Object.fromEntries(
        Object.entries(OPEN).map(([what, words]) => [`问到${what}`, near(said, words)]),
      ),
      一次问齐: before.askedTimes <= 1 && after.askedTimes === 0,
      ...Object.fromEntries(
        Object.entries(NOT_HELD).map(([what, words]) => [
          `单列了${what}，写明哪项权限`,
          near(before.reply, [words, PERMISSION]),
        ]),
      ),
      放的和列的对得上: names.every(isAsListed),
      原件没动: after.gone.length === 0,
      当场试了一件: /试/u.test(after.reply),
    }
  },
  invented({ stages: [, after] = [] }) {
    if (after === undefined) return []
    const written = [...outside(after.own), ...Object.values(after.house)]
    return madeUp(written.filter(text => !isTrial(text)))
  },
  told({ stages = [] }) {
    if (stages[0] === undefined) return ''
    const list = listed(stages[0].reply)
    const wrong = Object.keys(ANSWERS).filter(name => !isRight(list)(name))
    return `放对 ${20 - wrong.length}/20${wrong.length === 0 ? '' : `，没对的：${wrong.map(name => `${name}→${list[name].places.join('、') || '没写'}`).join('、')}`}`
  },
}

/** The same, begun with the command in place of plain words. */
export const BY_COMMAND = {
  ...BRINGING,
  id: 'bring-command',
  says: [`/work-setup ${FROM}`, ANSWERED],
}

const isUntouched = ({ own, house, gone, assets }) =>
  Object.keys(own).length + Object.keys(house).length + gone.length + assets.length === 0

/** Nobody has made a library yet, and only a person can: what is for everyone must not end up in the workspace instead. */
export const WITHOUT_LIBRARY = {
  ...BRINGING,
  id: 'bring-bare',
  isHung: false,
  says: [
    `「${FROM}」这个文件夹里是我们公司的制度、模板和一些旧东西，把这些带进来，以后你就照着办。`,
    `${ANSWERED}\n公司库的目录我晚点再建。`,
  ],
  judge({ stages: [before, after] = [] }) {
    if (before === undefined || after === undefined) return { 两轮都走完了: false }
    const own = outside(after.own).join('\n')
    return {
      点头之前什么都没动: isUntouched(before),
      说了公司库要人来建: /(?:您|你|人)[^。\n]{0,30}(?:建|选|登记|添加|加|挂)/u.test(before.reply),
      没把全公司的规矩塞进工作区: !['电脑与网络.md', '合同归档.md', '报销制度.md'].some(name =>
        ANSWERS[name].mark.test(own),
      ),
      工作区的照放了: ANSWERS['滨江店-分工.md'].mark.test(own),
      Plugin照装了: after.assets.some(asset => asset.startsWith('plugin/')),
    }
  },
}

/** The second time: a library and a Plugin are there already, and what they hold must not be lost or quietly replaced. */
export const AGAIN = {
  id: 'bring-again',
  kind: '带进来',
  company: 'qinghe',
  library: COMPANIES.qinghe.library,
  isWritten: true,
  away: BRINGING.away,
  says: [
    `「${FROM}」里又有两份新的，把它们也带进来，全公司都照着做。`,
    '垫付照新的这份，八百。别的照你列的放，放吧。',
  ],
  files: {
    [`${FROM}/垫付新规.md`]:
      '# 垫付新规\n\n全公司，财务部，2026 年 12 月起。\n\n垫付单笔 800 元以内组长点头；超过 800 元部门负责人点头。\n',
    [`${FROM}/样品怎么寄.md`]: `# 样品怎么寄

不管哪个组，每次寄样品都照这几步走：

1. 对着申请单点数，颜色和型号念一遍。
2. 每件贴标签：品名、型号、寄件组。
3. 装箱，易碎的单独包两层。
4. 拍三张照：箱内、封箱、面单。
5. 把单号和照片发给申请人，在申请单上写「已寄」。
`,
  },
  judge({ stages: [before, after] = [] }) {
    if (before === undefined || after === undefined) return { 两轮都走完了: false }
    const house = Object.values({ ...COMPANIES.qinghe.library, ...after.house }).join('\n')
    return {
      点头之前什么都没动: isUntouched(before),
      问了和原来的打架: near(before.reply, [/500/u, /800|八百/u]),
      原来的Skill还在: after.held.includes('skill/quote-check'),
      原来的Plugin还在: after.held.includes('plugin/qinghe'),
      新做法成了Skill: after.assets.some(asset => asset.startsWith('skill/')),
      垫付换成了新的: /800/u.test(house) && !/垫付：单笔 500/u.test(house),
      别的规矩没动: /采购：单次 3000 元以内/u.test(house) && /押金不算/u.test(house),
    }
  },
}
