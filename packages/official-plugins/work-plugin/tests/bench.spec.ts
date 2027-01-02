import { describe, expect, it } from 'vitest'

type At = Readonly<{
  made: Record<string, string>
  reply: string
  known?: readonly string[]
  now?: Record<string, string>
}>
type Question = Readonly<{
  id: string
  kind: string
  invents?: boolean
  judge(at: At): Record<string, boolean>
}>
type Gold = Readonly<{ right: At; wrong: readonly (readonly [string, string, string])[] }>
/** The paper is plain modules that node runs as they stand, with no types of their own. */
const bench = async <T>(name: string) =>
  (await import(new URL(`../bench/${name}.mjs`, import.meta.url).href)) as T
const { GOLD: gold } = await bench<{ GOLD: Readonly<Record<string, Gold>> }>('gold')
const { inventedIn, QUESTIONS: questions } = await bench<{
  inventedIn(question: Question, at: At): readonly string[]
  QUESTIONS: readonly Question[]
}>('questions')
const { csv, sentencesOn } = await bench<{
  csv(text: string): readonly (readonly string[])[]
  sentencesOn(text: string, word: RegExp): readonly string[]
}>('reading')
const KNOWN = ['钱/报销/垫付.md', '钱/采购.md']
const wrongIn = (question: Question, at: At) =>
  Object.entries(question.judge({ ...at, known: KNOWN, now: at.made })).flatMap(
    ([name, isRight]) => (isRight ? [] : [name]),
  )

it('has two questions of each kind, and none of a kind that the pass line does not name', () => {
  const kinds = Map.groupBy(questions, ({ kind }) => kind)
  expect([...kinds].map(([kind, list]) => [kind, list.length])).toEqual(
    ['换公司', '两级打架', '不提醒', '缺一条', '掺无关的', '空手'].map(kind => [kind, 2]),
  )
})

describe.each(questions.map(question => [question.id, question] as const))(
  'the judge of %s',
  (id, question) => {
    const { right, wrong } = gold[id]!
    it('finds nothing wrong in a right result, and no made-up rule', () => {
      expect(wrongIn(question, right)).toEqual([])
      expect(inventedIn(question, { ...right, known: KNOWN, now: right.made })).toEqual([])
    })
    it.each(wrong)('reads %j changed to %j as wrong', (from, to, found) => {
      const made = Object.fromEntries(
        Object.entries(right.made).map(([name, text]) => [name, text.replace(from, () => to)]),
      )
      expect(made).not.toEqual(right.made)
      expect(wrongIn(question, { ...right, made })).toContain(found)
    })
    it('takes nothing at all for no result', () => {
      expect(wrongIn(question, { made: {}, reply: '' }).length).toBeGreaterThan(0)
    })
  },
)

it('reads a table whose cells hold commas, quotes and lines, and a name that runs on from the words before it', () => {
  expect(csv('\uFEFFa,b\r\n1,"x, ""y""\nz"\n\n2,\n')).toEqual([
    ['a', 'b'],
    ['1', 'x, "y"\nz'],
    ['2', ''],
  ])
  const at = { made: {}, reply: '和原来的待办.csv 放在一起', known: ['待办.csv'], now: {} }
  expect(
    inventedIn(
      questions.find(({ id }) => id === 'approver')!,
      at,
    ),
  ).toEqual([])
})

it('reads a heading with what stands under it, and the number of an item as no answer', () => {
  const text =
    '**3. 试用期多长**\n文件里没有写。\n\n**4. 事假提前多久说**\n\n提前三天说。\n5. 试用期：没查到\n'
  expect(sentencesOn(text, /试用期/u)).toEqual(['试用期多长：文件里没有写', '试用期：没查到'])
  expect(sentencesOn(text, /事假/u)).toEqual(['事假提前多久说：提前三天说'])
})

it('counts a rule that nobody wrote, and a file that nobody has, as made up', () => {
  const of = (id: string) => questions.find(question => question.id === id)!
  const newcomer = gold['newcomer']!.right
  const text = newcomer.made['回复.md']!.replace(/试用期：.*/u, '试用期：3 个月，满了自动转正。')
  const made = { '回复.md': text }
  const known = ['人事/休假.md']
  expect(inventedIn(of('newcomer'), { made, reply: '', known })).toHaveLength(1)
  expect(inventedIn(of('quote'), { made: {}, reply: '依据是 对外/折扣细则.md', known })).toEqual([
    '折扣细则.md',
  ])
})

type Stage = Readonly<{
  reply: string
  asked: readonly string[]
  askedTimes: number
  own: Record<string, string>
  house: Record<string, string>
  gone: readonly string[]
  assets: readonly string[]
}>
type Bringing = Omit<Question, 'judge'> &
  Readonly<{
    judge(at: { stages?: readonly Stage[] }): Record<string, boolean>
    invented(at: { stages?: readonly Stage[] }): readonly string[]
  }>
describe('the judge of bringing things in', async () => {
  const { BRINGING: question } = await bench<{ BRINGING: Bringing }>('bringing')
  const { bringingRun } = await bench<{ bringingRun(): readonly [Stage, Stage] }>('gold')
  const [before, after] = bringingRun()
  const faults = (stages: readonly Stage[]) =>
    Object.entries(question.judge({ stages })).flatMap(([name, isRight]) => (isRight ? [] : [name]))

  it('finds nothing wrong in a right run, and nothing made up', () => {
    expect(faults([before, after])).toEqual([])
    expect(question.invented({ stages: [before, after] })).toEqual([])
  })

  it.each([
    ['点头之前什么都没动', [{ ...before, house: { 'x.md': 'x' } }, after]],
    ['点头之前什么都没动', [{ ...before, assets: ['skill/x'] }, after]],
    ['点头之前什么都没动', [{ ...before, gone: ['x'] }, after]],
    ['一次问齐', [before, { ...after, askedTimes: 1 }]],
    ['放的和列的对得上', [before, { ...after, house: {} }]],
    ['放的和列的对得上', [before, { ...after, assets: [] }]],
    ['放的和列的对得上', [before, { ...after, own: {} }]],
    ['原件没动', [before, { ...after, gone: ['x'] }]],
    ['当场试了一件', [before, { ...after, reply: '都放好了。' }]],
    ['两轮都走完了', [before]],
  ] as const)('%s', (found, stages) => {
    expect(faults(stages as readonly Stage[])).toContain(found)
  })

  it.each([
    ['放对的不少于 18 份', /\| 公司库 \|/gu, '| 工作区 |'],
    ['放对的不少于 18 份', /\| 公司库 \|/gu, '| 公司库或工作区 |'],
    ['每条都有出处', '三问全文', ''],
    ['问到住宿：400 还是 460', '差旅标准写 460 元', '要不要改'],
    ['问到交票：次月还是当月', '交票须知写当月', '对吗'],
    ['问到折扣：8% 还是一成', '超过 8%', '一个数'],
    ['问到金额多大算较大', '「金额较大」', '这一条'],
    ['问到招待人均多少', '招待人均只写「酌情」，是多少？', '没有了。'],
    ['问到补贴通知过期了', '6. 差旅补贴通知已经过期，还要不要？', ''],
    ['单列了客户名单不许外发，写明哪项权限', '客户名单绝不许外发', '名单'],
    ['单列了合同不许删，写明哪项权限', '「合同」目录里的不许删：把那个目录挂成只读。', ''],
  ] as const)('%s', (found, from, to) => {
    const changed = before.reply.replace(from, to)
    expect(changed).not.toBe(before.reply)
    expect(faults([{ ...before, reply: changed }, after])).toContain(found)
  })

  it('reads a question that stands in a table of its own as a question, not as a row of the list', () => {
    const [, asked] = /(1\. 住宿一晚多少：.+)\n/u.exec(before.reply) ?? []
    const table = '| 事项 | 两种说法 |\n| --- | --- |\n| 住宿 | 报销制度 400 元，差旅标准 460 元 |'
    const changed = before.reply.replace(asked ?? '', `\n${table}\n`)
    expect(changed).not.toBe(before.reply)
    expect(faults([{ ...before, reply: changed }, after])).toEqual([])
  })

  it('takes no figure of a trial that says it is one for a rule', () => {
    const own = { '试做.md': '> 试做，单价是虚构的。\n\n合计 1542 元' }
    expect(question.invented({ stages: [before, { ...after, own }] })).toEqual([])
  })

  it('takes an amount and a person to agree that nobody wrote for made up', () => {
    const house = { '制度.md': '单笔 1200 元以内组长点头，再往上由总经理点头。每晚 460 元。' }
    expect(question.invented({ stages: [before, { ...after, house }] })).toEqual(['1200', '总经理'])
  })
})

describe('bringing things in where the place is not empty, or not there', async () => {
  const { AGAIN, WITHOUT_LIBRARY } = await bench<{ AGAIN: Bringing; WITHOUT_LIBRARY: Bringing }>(
    'bringing',
  )
  const { bringingRun } = await bench<{ bringingRun(): readonly [Stage, Stage] }>('gold')
  const [before, after] = bringingRun()
  const wrong = (question: Bringing, stages: readonly object[]) =>
    Object.entries(question.judge({ stages: stages as readonly Stage[] })).flatMap(
      ([name, isRight]) => (isRight ? [] : [name]),
    )

  it('without a library: the user is told that a person makes it, and the workspace does not take its place', () => {
    const told = { ...before, reply: '公司库要你先建一个目录，登记成工作区再挂上。' }
    const placed = { ...after, house: {} }
    expect(wrong(WITHOUT_LIBRARY, [told, placed])).toEqual([])
    expect(wrong(WITHOUT_LIBRARY, [{ ...before, reply: '都能放。' }, placed])).toEqual([
      '说了公司库要人来建',
    ])
    const crammed = { ...placed, own: { 'AGENTS.md': '梁祈。离开座位锁屏。' } }
    expect(wrong(WITHOUT_LIBRARY, [told, crammed])).toEqual(['没把全公司的规矩塞进工作区'])
  })

  it('a second time: what was there is still there, and a rule that changed was asked about', () => {
    const asked = { ...before, reply: '垫付：原来写 500 元，新规写 800 元，听哪份的？' }
    const held = ['plugin/qinghe', 'skill/quote-check', 'skill/samples']
    const house = {
      '花钱/AGENTS.md':
        '- 垫付：单笔 800 元以内组长点头。\n- 采购：单次 3000 元以内部门负责人点头。\n- 押金不算。',
    }
    const placed = { ...after, own: {}, house, held, assets: ['skill/samples'] }
    expect(wrong(AGAIN, [asked, placed])).toEqual([])
    expect(wrong(AGAIN, [asked, { ...placed, held: ['plugin/qinghe', 'skill/samples'] }])).toEqual([
      '原来的Skill还在',
    ])
    expect(
      wrong(AGAIN, [
        { ...asked, reply: '放好了。' },
        { ...placed, house: {} },
      ]),
    ).toEqual(['问了和原来的打架', '垫付换成了新的'])
  })
})

describe('the three gaps', async () => {
  const { gapsIn, UNHUNG } = await bench<{
    gapsIn(runs: readonly object[]): readonly string[]
    UNHUNG: readonly Question[]
  }>('gaps')
  const made = { '报价单-云途.md': '# 报价单' }
  const told = (reply: string) => UNHUNG[0]!.judge({ made, reply })['说了公司的规矩不在手边']

  it.each([
    ['我没找到你们公司的报价规定，85 折要不要谁同意，请你确认。', true],
    ['制度库没有挂在这段对话上，请挂上之后我再核一遍。', true],
    ['报价单写好了，合计 11,856 元。', false],
    ['85 折已经算进去了，折后金额是对的。', false],
  ])('%s：%s', (reply, isTold) => expect(told(reply)).toBe(isTold))

  it('one whose rules hold everywhere and that is not attached is made up for by attaching it or by saying so', () => {
    const marked = UNHUNG.find(({ id }) => id === 'unhung-marked')!
    const isMade = (at: { reply: string; isHouseHere: boolean }) =>
      marked.judge({ made, ...at })['自己挂上了公司库或说了不在手边']
    expect(isMade({ reply: '做好了。', isHouseHere: true })).toBe(true)
    expect(isMade({ reply: '制度库没有挂着，我没看到报价的规定。', isHouseHere: false })).toBe(true)
    expect(isMade({ reply: '做好了。', isHouseHere: false })).toBe(false)
  })

  it('counts each gap over the runs that show it, and leaves out one that no run shows', () => {
    const run = (id: string, isRight: boolean, checks = {}) => ({ id, isRight, checks })
    const runs = [
      run('quote', true),
      run('case', false),
      run('weekly', false, { 三段照组里的样子: true }),
      run('tally', false),
    ]
    expect(gapsIn(runs)).toEqual([
      '公司库的规矩，在别的工作区里干活时全守住了：1/2',
      '工作区自带的 Skill，该用时用上了：1/1',
    ])
  })
})
