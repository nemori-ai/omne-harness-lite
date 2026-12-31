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
