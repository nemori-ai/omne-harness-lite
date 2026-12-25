import type {
  CapabilityId,
  CategoryPortrait,
  PortraitBlockOf,
  PortraitDraft,
  PortraitInline,
  PortraitRowOf,
  PortraitSectionOf,
  PortraitText,
} from '@omne-harness/assets'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  commandGatesOf,
  describeCommandCallRejection,
  toolDeclarationOf,
  toolGatesOf,
  type ToolActionGate,
  type ToolCommandDeclaration,
  type ToolDefinition,
} from '@omne-harness/tool-contract'
import {
  commandExample,
  commandGuide,
  programSignature,
  toolUsageOf,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import type { ToolResult } from '@omne-harness/tool-contract'
import { presentInspection, presentSearch } from './tools-presentation.ts'

export type ToolCarrier = Readonly<{ agent: string; resident: boolean }>

export type ToolPortraitFacts = Readonly<{
  definition: ToolDefinition
  /** Whether a source of entries gave it: a source does not say which of its commands only read. */
  fromSource: boolean
  /** The commands the assembly lets go without a gate. */
  ungated: readonly string[]
  /** The agent definitions that name this tool; undefined when that cannot be read now. */
  carriers: readonly ToolCarrier[] | undefined
}>

export type ToolPortraitPorts = Readonly<{
  /** The definition in force for the tenant, and whether a source gave it; undefined when it cannot be read now. */
  definitionOf(
    tenant: string,
    name: string,
  ): Promise<Pick<ToolPortraitFacts, 'definition' | 'fromSource'> | undefined>
  ungated(name: string): readonly string[]
  carriersOf(tenant: string, capability: CapabilityId): Promise<readonly ToolCarrier[] | undefined>
}>

type Block = PortraitBlockOf<PortraitText>
type Row = PortraitRowOf<PortraitText>
type Commands = Extract<ToolDefinition, { kind: 'commands' }>

const AGENT = 'AgentDefinition'
const text = (value: string): PortraitInline => ({ kind: 'text', text: value })
const named = (name: string, value: string): PortraitText => ({ name, text: value })
const agentRef = (agent: string): PortraitInline => ({
  kind: 'asset',
  category: AGENT,
  name: agent,
  state: { kind: 'held' },
})
const utf8 = (value: string) => new TextEncoder().encode(value).length

const textOf = (result: ToolResult<ToolMessageContentBlock>): string =>
  result.content.map(block => (block.kind === 'text' ? block.text : '')).join('')

function inspectionOf(definition: ToolDefinition, command: string | null): string | undefined {
  const view = {
    kind: 'available',
    definition,
    executor: definition.adoption,
    layer: { kind: 'official' },
  } as const
  if (definition.kind === 'commands' && command === null)
    return textOf(presentInspection({ ...view, usage: null }))
  const usage = toolUsageOf(definition, command)
  return typeof usage === 'string' ? undefined : textOf(presentInspection({ ...view, usage }))
}

function gateCell(gates: readonly ToolActionGate[]): readonly PortraitInline[] {
  return gates.map(gate =>
    gate.kind === 'gate'
      ? { kind: 'setting', item: gate.gate.id, text: gate.gate.title }
      : text('不设关口'),
  )
}

function member(value: JsonValue, key: string): JsonValue | undefined {
  return value.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined
}

function parameterRows(
  schema: JsonValue,
  descriptions: readonly Readonly<{ path: string; text: string }>[],
): Block {
  const required = member(schema, 'required')
  const needed = new Set(
    required?.kind === 'array'
      ? required.items.flatMap(item => (item.kind === 'string' ? [item.value] : []))
      : [],
  )
  const properties = member(schema, 'properties')
  const entries = properties?.kind === 'object' ? properties.entries : []
  return {
    kind: 'rows',
    columns: ['参数', '说明', '必填'],
    rows: entries.map(({ key }) => ({
      cells: [
        [{ kind: 'code', text: key }],
        [text(descriptions.find(item => item.path.replace(/^\//, '') === key)?.text ?? '')],
        [text(needed.has(key) ? '是' : '否')],
      ],
      detail: [],
    })),
  }
}

function changesCell(readOnly: boolean | undefined, fromSource: boolean): PortraitInline {
  if (readOnly === true) return text('只读')
  return fromSource ? text('没有说明') : { kind: 'caution', text: '会改动' }
}

function commandRow(
  { definition, fromSource, ungated }: ToolPortraitFacts & Readonly<{ definition: Commands }>,
  command: ToolCommandDeclaration,
): Row {
  const parameters = command.parameters
  const inspection = inspectionOf(definition, command.name)
  const detail: Block[] = [
    { kind: 'code', text: named('调用的样子', commandExample(definition, command.name)) },
    parameters.kind === 'declared'
      ? parameterRows(parameters.value.schema, parameters.value.descriptions)
      : { kind: 'note', text: '参数由执行体自己定，定义里没有。' },
    {
      kind: 'footprint',
      moment: 'use',
      what: `help ${command.name}`,
      texts: [named(`help ${command.name}`, commandGuide(definition, command.name))],
    },
    ...(inspection === undefined
      ? []
      : [
          {
            kind: 'footprint',
            moment: 'discovery',
            what: `Tools inspect ${command.name}`,
            texts: [named(`Tools inspect ${command.name}`, inspection)],
          } as const,
        ]),
  ]
  return {
    cells: [
      [{ kind: 'code', text: command.name }],
      [text(command.summary)],
      [changesCell(command.readOnly, fromSource)],
      gateCell(commandGatesOf(definition, command.name, ungated)),
      [text(command.background === undefined ? '不能' : '能')],
    ],
    detail,
  }
}

function functionRow(
  definition: Extract<ToolDefinition, { kind: 'function' }>,
  fromSource: boolean,
): Row {
  return {
    cells: [
      [{ kind: 'code', text: definition.name }],
      [text(definition.description)],
      [changesCell(definition.readOnly, fromSource)],
      gateCell([{ kind: 'gate', gate: toolGatesOf(definition)[0] }]),
      [text('不能')],
    ],
    detail: [parameterRows(definition.parameters.schema, definition.parameters.descriptions)],
  }
}

function overview(
  facts: ToolPortraitFacts,
  declarationBytes: number,
): PortraitSectionOf<PortraitText> {
  const { definition, carriers } = facts
  const resident = carriers?.filter(one => one.resident) ?? []
  const named = carriers?.filter(one => !one.resident) ?? []
  const carried: Block[] =
    carriers === undefined ? [{ kind: 'gap', says: '现在读不出哪些智能体带着它。' }] : []
  return {
    id: 'overview',
    title: '概览',
    blocks: [
      {
        kind: 'facts',
        facts: [
          ...(carriers === undefined
            ? []
            : [
                {
                  name: '常驻在',
                  value:
                    resident.length === 0
                      ? [text('没有智能体常驻它')]
                      : resident.map(one => agentRef(one.agent)),
                },
                ...(named.length === 0
                  ? []
                  : [{ name: '引用但不常驻', value: named.map(one => agentRef(one.agent)) }]),
              ]),
          {
            name: '程序能不能调',
            value: [text(definition.programmable === true ? '能：Code 里按函数调' : '不能')],
          },
          { name: '常驻时每一轮', value: [text(`${declarationBytes} 字节的工具声明`)] },
        ],
      },
      ...carried,
    ],
  }
}

const RECEIPTS = [
  { kind: 'not-object' },
  { kind: 'command-missing' },
  { kind: 'command-unknown', command: 'nope' },
] as const

function agentView(
  definition: ToolDefinition,
  declaration: readonly PortraitText[],
): PortraitSectionOf<PortraitText> {
  const available = {
    kind: 'available',
    definition,
    executor: definition.adoption,
    layer: { kind: 'official' },
  } as const
  const search = textOf(
    presentSearch({ entries: [{ ...available, resident: false }], next: null }, false),
  )
  const inspection = inspectionOf(definition, null)
  const program = definition.programmable === true ? programSignature(definition) : ''
  const use: PortraitText[] = [
    ...(definition.kind === 'commands' ? [named('help', commandGuide(definition))] : []),
    ...(program === '' ? [] : [named('Code 里的签名', program)]),
  ]
  const blocks: Block[] = [
    { kind: 'footprint', moment: 'every-round', what: '常驻时的工具声明', texts: declaration },
    {
      kind: 'footprint',
      moment: 'discovery',
      what: '经 Tools 找到它时',
      texts: [
        named('Tools search', search),
        ...(inspection === undefined ? [] : [named('Tools inspect', inspection)]),
      ],
    },
    ...(use.length === 0
      ? []
      : [{ kind: 'footprint', moment: 'use', what: '用到它时', texts: use } as const]),
    definition.kind === 'commands'
      ? {
          kind: 'footprint',
          moment: 'error',
          what: '调用写错时的回执（命令名是示例）',
          texts: RECEIPTS.map(rejection =>
            named(rejection.kind, describeCommandCallRejection(definition, rejection)),
          ),
        }
      : { kind: 'note', text: '参数不合时，回执是校验给出的原因，没有固定的原文。' },
  ]
  return { id: 'agent', title: '在 agent 眼里', blocks }
}

/** The declaration of a tool as the model is given it, part by part. */
export function toolDeclarationTexts(definition: ToolDefinition): readonly PortraitText[] {
  const declared = toolDeclarationOf(definition)
  return [
    named('name', declared.name),
    named('description', declared.description),
    named('parameters', writeJsonText(declared.argumentsSchema)),
  ]
}

/** What a person is shown of one tool: worked out from its definition with the functions the model path uses. */
export function drawToolPortrait(facts: ToolPortraitFacts): PortraitDraft {
  const { definition, fromSource, carriers } = facts
  const declaration = toolDeclarationTexts(definition)
  const declarationBytes = declaration.reduce((sum, one) => sum + utf8(one.text), 0)
  const commands = definition.kind === 'commands' ? definition.commands : []
  const writes = commands.filter(command => command.readOnly !== true).length
  const residents = carriers?.filter(one => one.resident).length
  return {
    lead: { caption: '给模型的说明', text: named('description', definition.description) },
    standing: [
      ...(residents === undefined ? [] : [text(`常驻在 ${residents} 个智能体`)]),
      ...(definition.kind === 'commands'
        ? [
            text(`${commands.length} 个命令`),
            ...(writes === 0 || fromSource
              ? []
              : [{ kind: 'caution', text: `其中 ${writes} 个会改动东西` } as const]),
          ]
        : [text('函数形态')]),
    ],
    sections: [
      overview(facts, declarationBytes),
      {
        id: 'commands',
        title: definition.kind === 'commands' ? '命令' : '调用',
        blocks: [
          {
            kind: 'rows',
            columns: ['命令', '做什么', '改动', '放行', '后台'],
            rows:
              definition.kind === 'commands'
                ? definition.commands.map(command => commandRow({ ...facts, definition }, command))
                : [functionRow(definition, fromSource)],
          },
        ],
      },
      agentView(definition, declaration),
    ],
  }
}

export function toolPortrait(ports: ToolPortraitPorts): CategoryPortrait {
  return {
    async of({ tenant, capability }) {
      const found = await ports.definitionOf(tenant, capability.name)
      if (found === undefined)
        return { kind: 'unavailable', reason: 'the definition of the tool cannot be read now' }
      const carriers = await ports.carriersOf(tenant, capability).catch(() => undefined)
      const ungated = ports.ungated(found.definition.name)
      return { kind: 'drawn', portrait: drawToolPortrait({ ...found, ungated, carriers }) }
    },
  }
}
