import { work } from '@omne-harness/work-plugin/cordis'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Head = Readonly<{
  type: string
  summary: string
  notInCalls?: readonly string[]
  inherit: { from: string; categories: readonly string[]; resident: boolean }
  references: readonly Readonly<{
    category: string
    name: string
    resident?: boolean
    optional?: boolean
  }>[]
}>

const file = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
function agent(name: string) {
  const [, head = '', ...text] = file(`agents/${name}/AGENT.md`).split('---\n')
  return { head: JSON.parse(head) as Head, text: text.join('---\n') }
}
const toolsOf = ({ head }: ReturnType<typeof agent>) =>
  head.references.filter(({ category }) => category === 'tool')

it('is the Plugin of the agent work, with the one that does a part and the command', () => {
  expect(work.manifest).toMatchObject({ schema: 1, name: 'work' })
  expect(work.manifest.server?.members.map(({ point, key }) => `${point}/${key}`)).toEqual([
    'agent.definitions/work',
    'agent.definitions/work-hand',
    'slash-command.prompts/work',
  ])
})

describe('work', () => {
  it('keeps at hand all that the tenant brings, and marks optional exactly the tools that other Plugins bring', () => {
    const { head } = agent('work')
    expect(head.inherit).toEqual({
      from: 'tenant',
      categories: ['tool', 'skill', 'mcp'],
      resident: true,
    })
    const optional = head.references.filter(each => each.optional === true)
    expect(optional.map(({ name }) => name)).toEqual(['LongRun', 'IM'])
    expect(toolsOf(agent('work')).every(({ resident }) => resident === true)).toBe(true)
  })

  it('names tools in one part only, and there one that may be missing only where it is in the list', () => {
    const parts = agent('work').text.split(/^# /mu).slice(1)
    const names = toolsOf(agent('work')).map(({ name }) => name)
    const naming = parts.filter(part => names.some(name => part.includes(`\`${name}\``)))
    expect(naming.map(part => part.split('\n')[0])).toEqual(['What is at hand'])
    for (const name of ['LongRun', 'IM']) {
      const lines = agent('work')
        .text.split('\n')
        .filter(line => line.includes(name))
      expect(lines, name).toHaveLength(1)
      expect(lines[0], name).toContain(`where \`${name}\` is in your list`)
    }
  })
})

it('work-hand is only handed work, and reaches no tool that hands work on or finds other tools (WK-2)', () => {
  const hand = agent('work-hand')
  expect(hand.head.type).toBe('non-master')
  expect(hand.head.inherit.categories).not.toContain('tool')
  const own = toolsOf(hand).map(({ name }) => name)
  // A program that Code runs calls any tool by its name, whatever the definition names.
  for (const name of [
    'Agents',
    'DynamicWorkflow',
    'Tools',
    'Code',
    'Jobs',
    'Schedules',
    'Sessions',
  ])
    expect(own).not.toContain(name)
})

/** Words of one trade, one post, or one organization. What stands in this Plugin holds for any of them (WK-1). */
const OF_ONE_TRADE = [
  /\b(?:reimburse|invoice|expense|payroll|audit|tax|ledger|procure|purchas|tender|quotation)\w*/iu,
  /\b(?:sales|marketing|retail|storefront|customer|company|companies|patient|clinic|hospital|student|teacher|school)\w*\b/iu,
  /\b(?:lawyer|attorney|legal|litigation|recruit\w*|candidates?|HR|CEO|CFO|directors?|managers?|accountants?|engineers?)\b/u,
  /\b(?:Inc|Ltd|LLC|GmbH|Corp)\b/u,
  /报销|发票|薪资|工资|审计|税|采购|投标|报价|销售|门店|客户|患者|医院|学生|律师|法务|招聘|总监|经理|会计|财务|公司/u,
]
const foreign = (text: string) =>
  OF_ONE_TRADE.flatMap(words => [...text.matchAll(new RegExp(words, `${words.flags}g`))]).map(
    ([word]) => word,
  )

describe('the words the Plugin brings', () => {
  it.each(['agents/work/AGENT.md', 'agents/work-hand/AGENT.md', 'prompts/work/PROMPT.md'])(
    '%s holds in any organization',
    path => expect(foreign(file(path))).toEqual([]),
  )

  it('the list finds a word of one trade where there is one', () => {
    expect(foreign('先看报销的规矩。')).toEqual(['报销'])
    expect(foreign('Ask the sales director about the invoice.')).toEqual([
      'invoice',
      'sales',
      'director',
    ])
  })
})
