import { describe, expect, it } from 'vitest'
import { readPortrait, type PortraitDraft } from '@omne-harness/assets'
import type { AgentDefinition } from '@omne-harness/agent-contract'
import { agentPortrait, drawAgentPortrait, type AgentPortraitFacts } from '../src/portrait.ts'

const definition: AgentDefinition = {
  category: 'AgentDefinition',
  name: 'coding',
  type: 'master',
  summary: 'A coding agent.',
  attributes: [],
  instructions: [
    { id: 'role', text: '# Role\n\nYou write code.' },
    { id: 'tools', text: 'Use the tools.' },
  ],
  references: [
    { capability: { category: 'tool', name: 'Shell' }, resident: true },
    { capability: { category: 'Skill', name: 'review' }, resident: true },
    { capability: { category: 'mcp', name: 'docs' }, resident: true },
    { capability: { category: 'tool', name: 'Web' } },
  ],
}

const held = { kind: 'held' } as const
const facts: AgentPortraitFacts = {
  definition,
  references: [
    { capability: { category: 'tool', name: 'Shell' }, resident: true, state: held },
    {
      capability: { category: 'Skill', name: 'review' },
      resident: true,
      state: { kind: 'disabled' },
    },
    { capability: { category: 'mcp', name: 'docs' }, resident: true, state: held },
    { capability: { category: 'tool', name: 'Web' }, state: { kind: 'absent' } },
  ],
  titles: { tool: '工具', Skill: '技能', mcp: 'MCP' },
  texts: {
    prompt: '# Role\n\nYou write code.\nUse the tools.\nSkills you keep:\n- review',
    skills: 'Skills you keep:\n- review',
    tools: [
      {
        reference: { capability: { category: 'tool', name: 'Shell' }, resident: true, state: held },
        declaration: [
          { name: 'name', text: 'Shell' },
          { name: 'description', text: 'Runs a command.' },
        ],
      },
    ],
    endpoints: 1,
    target: '{"agent":"coding","type":"master"}',
  },
}

const sectionOf = (portrait: PortraitDraft, id: string) => {
  const found = portrait.sections.find(section => section.id === id)
  if (found === undefined) throw new Error(`no section ${id}`)
  return found
}
const blockOf = <K extends string>(portrait: PortraitDraft, id: string, kind: K) => {
  const found = sectionOf(portrait, id).blocks.find(block => block.kind === kind)
  if (found === undefined) throw new Error(`no ${kind} in ${id}`)
  return found as Extract<typeof found, { kind: K }>
}

describe('the portrait of an agent definition', () => {
  const portrait = drawAgentPortrait(facts)

  it('leads with its summary, and stands by what it can be used for and what each round carries', () => {
    expect(portrait.lead).toEqual({
      caption: '给模型的说明',
      text: { name: 'summary', text: 'A coding agent.' },
    })
    expect(portrait.standing).toEqual([
      { kind: 'text', text: '可以开主会话，也能被交接、派生、委托' },
      { kind: 'text', text: '每一轮带着 84 字节' },
    ])
    expect(
      drawAgentPortrait({ ...facts, definition: { ...definition, type: 'non-master' } })
        .standing[0],
    ).toEqual({
      kind: 'text',
      text: '不能由人直接开会话，能被派生、委托',
    })
  })

  it('says what an agent takes in of the official layer, and that it keeps nothing at hand only when that is so', () => {
    const said = (inherit?: AgentDefinition['inherit']) => {
      const bare = { ...definition, references: [], ...(inherit && { inherit }) }
      const drawn = drawAgentPortrait({ ...facts, definition: bare, references: [] })
      return blockOf(drawn, 'recipe', 'facts').facts.map(({ name, value }) => [
        name,
        value.map(part => (part.kind === 'text' ? part.text : part.kind)).join(''),
      ])
    }
    const nothing = ['常驻的能力', '没有']
    expect(said()).toEqual([nothing])
    expect(said({ from: 'official', categories: ['tool', 'skill'], resident: true })).toEqual([
      ['另外常驻', '官方的全部工具与技能'],
    ])
    expect(said({ from: 'official', categories: ['skill'] })).toEqual([
      ['另外带着', '官方的全部技能'],
      nothing,
    ])
  })

  it('carries the texts it is given as they are, and is a portrait the assets entry reads', () => {
    expect(blockOf(portrait, 'agent', 'footprint').texts).toEqual([
      { name: '系统提示词', text: facts.texts.prompt },
    ])
    expect(blockOf(portrait, 'seen', 'footprint').texts).toEqual([
      { name: 'Agents targets', text: facts.texts.target },
    ])
    expect(readPortrait(JSON.parse(JSON.stringify(portrait)))).toBeDefined()
  })

  it('shares each round between the instructions, the Skills segment and the tool declarations', () => {
    expect(blockOf(portrait, 'round', 'share').parts).toEqual([
      { name: '指令', bytes: 38 },
      { name: '常驻技能那一段', bytes: 25 },
      { name: '常驻工具的声明', bytes: 20 },
    ])
    expect(blockOf(portrait, 'round', 'note').text).toContain('1 个 MCP 接入点')
  })

  it('lists its recipe: each instruction section, then what it keeps resident by category and what it only names', () => {
    const rows = blockOf(portrait, 'recipe', 'rows')
    expect(rows.rows.map(row => row.cells[1])).toEqual([
      [{ kind: 'text', text: 'Role' }],
      [{ kind: 'text', text: 'Use the tools.' }],
    ])
    expect(rows.rows[0]?.detail).toEqual([
      { kind: 'code', text: { name: 'role', text: '# Role\n\nYou write code.' } },
    ])
    expect(blockOf(portrait, 'recipe', 'facts').facts).toEqual([
      {
        name: '常驻的工具',
        value: [{ kind: 'asset', category: 'tool', name: 'Shell', state: held }],
      },
      {
        name: '常驻的技能',
        value: [{ kind: 'asset', category: 'Skill', name: 'review', state: { kind: 'disabled' } }],
      },
      { name: '常驻的MCP', value: [{ kind: 'asset', category: 'mcp', name: 'docs', state: held }] },
      {
        name: '引用了但不常驻',
        value: [{ kind: 'asset', category: 'tool', name: 'Web', state: { kind: 'absent' } }],
      },
    ])
  })

  it('draws a bar for each resident tool, by the size of its declaration, named as a link', () => {
    expect(blockOf(portrait, 'agent', 'bars').bars).toEqual([
      { label: [{ kind: 'asset', category: 'tool', name: 'Shell', state: held }], bytes: 20 },
    ])
  })

  it('puts the largest declaration first', () => {
    const files = {
      reference: { capability: { category: 'tool', name: 'Files' }, resident: true, state: held },
      declaration: [{ name: 'description', text: 'Reads, writes and edits files.' }],
    }
    const both = drawAgentPortrait({
      ...facts,
      texts: { ...facts.texts, tools: [...facts.texts.tools, files] },
    })
    expect(
      blockOf(both, 'agent', 'bars').bars.map(
        bar => bar.label[0]?.kind === 'asset' && bar.label[0].name,
      ),
    ).toEqual(['Files', 'Shell'])
  })

  it('says what it cannot read now instead of leaving it out', () => {
    const unread = drawAgentPortrait({
      ...facts,
      texts: {
        ...facts.texts,
        prompt: undefined,
        skills: undefined,
        tools: [{ ...facts.texts.tools[0]!, declaration: undefined }],
        endpoints: 0,
      },
    })
    expect(sectionOf(unread, 'round').blocks.filter(block => block.kind === 'gap')).toHaveLength(2)
    expect(blockOf(unread, 'round', 'share').parts).toEqual([{ name: '指令', bytes: 38 }])
    expect(blockOf(unread, 'agent', 'gap').says).toContain('系统提示词')
    expect(unread.standing).toHaveLength(1)
  })

  it('a definition that brings nothing each round says so, with no empty texts and no size', () => {
    const bare = drawAgentPortrait({
      ...facts,
      definition: { ...definition, instructions: [], references: [] },
      references: [],
      texts: { ...facts.texts, prompt: '', skills: null, tools: [], endpoints: 0 },
    })
    expect(bare.standing).toEqual([{ kind: 'text', text: '可以开主会话，也能被交接、派生、委托' }])
    expect(sectionOf(bare, 'agent').blocks).toEqual([{ kind: 'note', text: '每一轮不带东西。' }])
    expect(sectionOf(bare, 'round').blocks).toEqual([{ kind: 'note', text: '每一轮不带东西。' }])
  })

  it('answers unavailable when the definition cannot be read', async () => {
    const capability = { category: 'AgentDefinition', name: 'coding' } as never
    expect(
      await agentPortrait({ factsOf: async () => undefined }).of({ tenant: 't', capability }),
    ).toMatchObject({ kind: 'unavailable' })
    expect(
      await agentPortrait({ factsOf: async () => facts }).of({ tenant: 't', capability }),
    ).toMatchObject({ kind: 'drawn' })
  })
})

describe('what a definition lays down', () => {
  const check = (name: string, more: object = {}) => ({
    capability: { category: 'loop-extension', name },
    state: held,
    ...more,
  })
  const rowsOf = (rules: NonNullable<AgentPortraitFacts['rules']>) => {
    const { rows } = blockOf(drawAgentPortrait({ ...facts, rules }), 'rules', 'rows')
    return rows.map(({ cells }) =>
      cells.map(cell =>
        cell
          .map(each => (each.kind === 'asset' ? each.name : 'text' in each ? each.text : ''))
          .join(' '),
      ),
    )
  }

  it('is not there where it lays down nothing', () => {
    expect(drawAgentPortrait(facts).sections.some(({ id }) => id === 'rules')).toBe(false)
    const nothing = { bounds: [], checks: [], asks: [] }
    const drawn = drawAgentPortrait({ ...facts, rules: nothing })
    expect(drawn.sections.some(({ id }) => id === 'rules')).toBe(false)
  })

  it('says of each bound, each check and each request how it stands now', () => {
    expect(
      rowsOf({
        bounds: [
          { gate: 'Shell：执行', allowed: ['不允许', '询问'] },
          { gate: 'Web：联网', allowed: [] },
        ],
        checks: [
          { reference: check('gate'), away: null },
          { reference: check('gone'), away: '你没有这件检查' },
          { reference: check('spare', { optional: true }), away: '它被禁用了' },
          { reference: check('unread'), away: undefined },
        ],
        asks: [
          { gate: 'Files：读', standing: 'open' },
          { gate: 'Shell：执行', target: 'git push', standing: 'closed' },
          { gate: 'Files：写', standing: { idle: '现在没有这道关口' } },
          { gate: 'Files：找', standing: undefined },
        ],
      }),
    ).toEqual([
      ['最多做到', 'Shell：执行', '不允许、询问'],
      ['最多做到', 'Web：联网', '不允许'],
      ['检查', 'gate', '动手前过它'],
      ['检查', 'gone', '用不上：你没有这件检查。它不开工'],
      ['检查', 'spare', '用不上：它被禁用了。它可缺，不挡开工'],
      ['检查', 'unread', '现在读不出'],
      ['想不用问', 'Files：读', '你打开了，不问'],
      ['想不用问', 'Shell：执行 git push', '关着，照旧问'],
      ['想不用问', 'Files：写', '不起作用：现在没有这道关口'],
      ['想不用问', 'Files：找', '现在读不出'],
    ])
  })
})
