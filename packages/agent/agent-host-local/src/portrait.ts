import type {
  AgentDefinition,
  AssetReference,
  Inheritance,
  InstructionSection,
} from '@omne-harness/agent-contract'
import type {
  CategoryPortrait,
  PortraitBlockOf,
  PortraitDraft,
  PortraitInline,
  PortraitSectionOf,
  PortraitText,
  ReferenceState,
} from '@omne-harness/assets'

export type HeldReference = AssetReference & Readonly<{ state: ReferenceState }>

export type AgentTexts = Readonly<{
  /** The part of the system prompt the definition brings; undefined when that cannot be worked out now. */
  prompt: string | undefined
  /** The segment that names the Skills it keeps at hand; null when there is none, undefined when unread. */
  skills: string | null | undefined
  /** Each tool it keeps resident with its declaration; undefined for one that cannot be read now. */
  tools: readonly Readonly<{
    reference: HeldReference
    declaration: readonly PortraitText[] | undefined
  }>[]
  /** The resident MCP endpoints, whose tools are only known from the endpoint at the time. */
  endpoints: number
  target: string
}>

/** What the definition lays down for the sessions that run by it, as it stands now; undefined for what cannot be read. */
export type AgentRules = Readonly<{
  bounds: readonly Readonly<{ gate: string; allowed: readonly string[] }>[]
  checks: readonly Readonly<{ reference: HeldReference; away: string | null | undefined }>[]
  asks: readonly Readonly<{
    gate: string
    target?: string
    standing: 'open' | 'closed' | undefined | Readonly<{ idle: string }>
  }>[]
}>

export type AgentPortraitFacts = Readonly<{
  rules?: AgentRules
  definition: AgentDefinition
  references: readonly HeldReference[]
  /** The title of each category a reference names, as that category shows itself. */
  titles: Readonly<Record<string, string>>
  texts: AgentTexts
}>

export type AgentPortraitPorts = Readonly<{
  factsOf(tenant: string, name: string): Promise<AgentPortraitFacts | undefined>
}>

type Block = PortraitBlockOf<PortraitText>
type Section = PortraitSectionOf<PortraitText>

const USES = {
  master: '可以开主会话，也能被交接、派生、委托',
  'non-master': '不能由人直接开会话，能被派生、委托',
} as const

const text = (value: string): PortraitInline => ({ kind: 'text', text: value })
const named = (name: string, value: string): PortraitText => ({ name, text: value })
const utf8 = (value: string) => new TextEncoder().encode(value).length
const sizeOf = (texts: readonly PortraitText[]) =>
  texts.reduce((sum, one) => sum + utf8(one.text), 0)
const sized = (bytes: number) =>
  bytes < 1024 ? `${bytes} 字节` : `${(bytes / 1024).toFixed(1).replace(/\.0$/u, '')} KB`
const link = ({ capability, state }: HeldReference): PortraitInline => ({
  kind: 'asset',
  category: capability.category,
  name: capability.name,
  state,
})

function opening(section: InstructionSection): string {
  return (
    section.text
      .split('\n')
      .map(line => line.replace(/^#+\s*/u, '').trim())
      .find(line => line.length > 0) ?? ''
  )
}

function instructionRows(definition: AgentDefinition): Block {
  const sections = definition.instructions ?? []
  if (sections.length === 0) return { kind: 'note', text: '这个定义没有指令段。' }
  return {
    kind: 'rows',
    columns: ['指令段', '开头', '大小'],
    rows: sections.map(section => ({
      cells: [
        [{ kind: 'code', text: section.id }],
        [text(opening(section))],
        [text(sized(utf8(section.text)))],
      ],
      detail: [{ kind: 'code', text: named(section.id, section.text) }],
    })),
  }
}

const INHERITED = { tool: '工具', skill: '技能', mcp: 'MCP 接入点' } as const
const WHOSE = { official: '官方', tenant: '你和组织持有' } as const

const inherited = ({ from, categories, resident }: Inheritance) => ({
  name: resident === true ? '另外常驻' : '另外带着',
  value: [text(`${WHOSE[from]}的全部${categories.map(each => INHERITED[each]).join('与')}`)],
})

function recipe(facts: AgentPortraitFacts): Section {
  const { definition, references, titles } = facts
  const { inherit } = definition
  const resident = references.filter(one => one.resident === true)
  const mentioned = references.filter(one => one.resident !== true)
  const categories = [...new Set(resident.map(one => one.capability.category))]
  return {
    id: 'recipe',
    title: '配方',
    blocks: [
      instructionRows(facts.definition),
      {
        kind: 'facts',
        facts: [
          ...categories.map(category => ({
            name: `常驻的${titles[category] ?? category}`,
            value: resident.filter(one => one.capability.category === category).map(link),
          })),
          ...(inherit === undefined ? [] : [inherited(inherit)]),
          ...(resident.length === 0 && inherit?.resident !== true
            ? [{ name: '常驻的能力', value: [text('没有')] }]
            : []),
          ...(mentioned.length === 0
            ? []
            : [{ name: '引用了但不常驻', value: mentioned.map(link) }]),
        ],
      },
    ],
  }
}

const UNREAD = text('现在读不出')
const caution = (value: string): PortraitInline => ({ kind: 'caution', text: value })

function standingIn(standing: AgentRules['asks'][number]['standing']): PortraitInline {
  if (standing === undefined) return UNREAD
  if (typeof standing === 'object') return caution(`不起作用：${standing.idle}`)
  return text(standing === 'open' ? '你打开了，不问' : '关着，照旧问')
}

function checkIn(away: string | null | undefined, isSpare: boolean): PortraitInline {
  if (away === undefined) return UNREAD
  if (away === null) return text('动手前过它')
  return caution(isSpare ? `用不上：${away}。它可缺，不挡开工` : `用不上：${away}。它不开工`)
}

function rules({ bounds, checks, asks }: AgentRules): readonly Section[] {
  const row = (...cells: readonly (readonly PortraitInline[])[]) => ({ cells, detail: [] })
  const rows = [
    ...bounds.map(({ gate, allowed }) =>
      row(
        [text('最多做到')],
        [text(gate)],
        [text(allowed.length === 0 ? '不允许' : allowed.join('、'))],
      ),
    ),
    ...checks.map(({ reference, away }) =>
      row([text('检查')], [link(reference)], [checkIn(away, reference.optional === true)]),
    ),
    ...asks.map(({ gate, target, standing }) =>
      row(
        [text('想不用问')],
        [text(gate), ...(target === undefined ? [] : [{ kind: 'code', text: target } as const])],
        [standingIn(standing)],
      ),
    ),
  ]
  if (rows.length === 0) return []
  const sentOut = '它派出去的活也带着「最多做到」和能拦下动作的检查。'
  const isHeld = bounds.length + checks.length > 0
  return [
    {
      id: 'rules',
      title: '它带来的规矩',
      blocks: [
        { kind: 'rows', columns: ['规矩', '哪一样', '现在'], rows },
        ...(isHeld ? [{ kind: 'note', text: sentOut } as const] : []),
      ],
    },
  ]
}

const declared = (texts: AgentTexts) =>
  texts.tools.reduce((sum, tool) => sum + sizeOf(tool.declaration ?? []), 0)

function round(definition: AgentDefinition, texts: AgentTexts): Section {
  const instructions = (definition.instructions ?? []).map(section => section.text).join('\n')
  const parts = [
    { name: '指令', bytes: utf8(instructions) },
    { name: '常驻技能那一段', bytes: utf8(texts.skills ?? '') },
    { name: '常驻工具的声明', bytes: declared(texts) },
  ].filter(part => part.bytes > 0)
  const after: Block[] = []
  if (texts.skills === undefined) after.push({ kind: 'gap', says: '现在读不出常驻技能那一段。' })
  if (texts.tools.some(tool => tool.declaration === undefined))
    after.push({ kind: 'gap', says: '有常驻工具的声明现在读不出，没有算进来。' })
  if (texts.endpoints > 0)
    after.push({
      kind: 'note',
      text: `常驻的 ${texts.endpoints} 个 MCP 接入点带进的工具按接入点当时给出的清单算，这里没有计入。`,
    })
  return {
    id: 'round',
    title: '每一轮带着什么',
    blocks: [
      parts.length === 0 ? { kind: 'note', text: '每一轮不带东西。' } : { kind: 'share', parts },
      ...after,
    ],
  }
}

function eyes(texts: AgentTexts): Section {
  const bars = texts.tools
    .flatMap(({ reference, declaration }) =>
      declaration === undefined ? [] : [{ label: [link(reference)], bytes: sizeOf(declaration) }],
    )
    .sort((a, b) => b.bytes - a.bytes)
  const blocks: Block[] = []
  if (texts.prompt === undefined)
    blocks.push({ kind: 'gap', says: '现在算不出它带进系统提示词的那一段。' })
  else if (texts.prompt !== '')
    blocks.push({
      kind: 'footprint',
      moment: 'every-round',
      what: '带进系统提示词的那一段',
      texts: [named('系统提示词', texts.prompt)],
    })
  if (bars.length > 0) blocks.push({ kind: 'bars', bars })
  return {
    id: 'agent',
    title: '在 agent 眼里',
    blocks: blocks.length === 0 ? [{ kind: 'note', text: '每一轮不带东西。' }] : blocks,
  }
}

/** What a person is shown of one agent definition, from the texts the model path gives of it. */
export function drawAgentPortrait(facts: AgentPortraitFacts): PortraitDraft {
  const { definition, texts } = facts
  const every = utf8(texts.prompt ?? '') + declared(texts)
  return {
    lead: { caption: '给模型的说明', text: named('summary', definition.summary) },
    standing: [
      text(USES[definition.type]),
      ...(texts.prompt === undefined || every === 0 ? [] : [text(`每一轮带着 ${sized(every)}`)]),
    ],
    sections: [
      round(definition, texts),
      recipe(facts),
      ...(facts.rules === undefined ? [] : rules(facts.rules)),
      {
        id: 'seen',
        title: '别的智能体怎样看到它',
        blocks: [
          {
            kind: 'footprint',
            moment: 'discovery',
            what: 'Agents targets 里的一项',
            texts: [named('Agents targets', texts.target)],
          },
        ],
      },
      eyes(texts),
    ],
  }
}

export function agentPortrait(ports: AgentPortraitPorts): CategoryPortrait {
  return {
    async of({ tenant, capability }) {
      const facts = await ports.factsOf(tenant, capability.name)
      if (facts === undefined)
        return { kind: 'unavailable', reason: 'the definition cannot be read now' }
      return { kind: 'drawn', portrait: drawAgentPortrait(facts) }
    },
  }
}
