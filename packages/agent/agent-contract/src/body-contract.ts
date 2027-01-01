import { writeJsonText } from '@omne-harness/json-text'
import { definePermissionUpperBounds } from '@omne-harness/permissions'
import {
  capabilityId,
  readBodyText,
  readSnapshot,
  type SyncBodyContract,
  type CapabilityId,
  type CategoryDisplay,
  type JsonValue,
  type JudgeContext,
  type Judgment,
} from '@omne-harness/assets'
import { definitionSwitches, letThroughProblem } from './let-through.ts'
import { REASONING_EFFORTS } from '@omne-harness/model-contract'
import type { Shape } from '@omne-harness/shape'
import {
  AGENT_TYPES,
  INSTRUCTION_LIMITS,
  attributeItem,
  type AgentDefinition,
  type AttributeItem,
} from './definition.ts'
import { instructionsProblem, summaryProblem } from './judge-definition.ts'
import { AGENT_FILE, agentDefinitionLayout } from './layout.ts'
import {
  INHERITED_CATEGORIES,
  INHERITED_LAYERS,
  defaultModelProblem,
  inheritProblem,
} from './inheritance.ts'
import { definitionLoopsProblem } from './loop-name.ts'

const CATEGORY = 'AgentDefinition'

export const agentDefinitionCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '智能体',
  summary: '一个智能体的定义：它的说明、能用的能力与权限上界。',
  when: '你要把一类活整个交给另一个 agent 去做，而不是自己多调几个工具时，做这一类。',
  trial:
    '发布之后用 Agents 把一件活交给它，或者按它的名字开一个会话：它最后那句回话就是交回给你的东西。',
  creation: `一个目录，根下只有一个 ${AGENT_FILE}：头部写名字、说明与引用的能力，正文是它的提示词。`,
  authoring: [
    `A definition is a directory with one file, ${AGENT_FILE}: a frontmatter, then the instructions the agent works by. Minimal:`,
    '---',
    'name: reviewer',
    'summary: Reviews one file and reports the problems it finds. Fit for a second look at a change.',
    'references:',
    '  - { category: tool, name: Files, resident: true }',
    '---',
    'You review code. Read the file you are given and report the problems you find, the worst first.',
    'name is its directory too. summary is read by whoever hands it work.',
    'references lists the capabilities it uses, each {category, name, resident?, optional?}. A reference with resident: true is in every request a session made with it sends: a tool (of the release, or published here under category tool) and an mcp endpoint are declared as tools, and the name and description of a skill go into the system prompt. A session goes without a resident skill or mcp endpoint that is not there; a resident tool that is not there keeps it from starting, unless the reference says optional: true.',
    'Other fields: attributes (a list of names: model, first_token_wait_limit, post_first_token_stall_limit), permissionBounds and letThrough.',
    'A reference of category loop-extension is a check that runs for this agent; without it the agent does not start.',
    'type: master, a person picks it for a new session, and it can be handed work too; non-master, or left out, it is only handed work.',
    'defaultModel takes { name, reasoningEffort? }. inherit: { from: official, categories: [tool, skill], resident: true } takes in every official tool and skill there is, unlisted; from: tenant takes in what this tenant and its organization hold in force, with category mcp for their MCP endpoints. It follows what comes or goes; what cannot be used is left out.',
    'notInCalls: [heading, ...] names first-level headings of the instructions whose parts a voice call leaves out: how the work is done, which the session it hands work to still follows. Without it, a call takes them whole.',
    'defaultLoop names the loop of a session that selects none; without it, the official one. allowedLoops: those a session may select; without it, any that fits. A loop fits when the definition gives what its nodes use: the tools, the definitions they hand work to, and a model of each kind they ask.',
    'Its last reply is what the one who handed it work with Agents receives. Published again, it is used from the next run.',
    'Unpublished, under .omne/agents/<name>/ in a workspace, it is only ever non-master: it can be handed work from the next turn of a session there; a person can start a session with it only once it is published.',
  ].join('\n'),
})

const schemaRead = readBodyText(
  '{"kind":"agent-definition-body","properties":{"name":"string","type":"master|non-master","summary":"string","references":"[{capability:{category,name},resident?,optional?}]","attributes":"[{item}]","instructions?":"[{id,text,notInCalls?}]","permissionBounds?":"[{capabilityId,enforcementKey,allowedSet}]","letThrough?":"[{capabilityId,enforcementKey,target?}]","defaultLoop?":"string","allowedLoops?":"[string]","defaultModel?":"{name,reasoningEffort?}","inherit?":"{from,categories,resident?}"}}',
  {
    maxBytes: 1000,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 200,
    maxNumberLength: 20,
  },
)
if (schemaRead.kind !== 'ok') throw new TypeError('agent definition schema text is not a document')
const schema: JsonValue = schemaRead.value

type BodyRefusal =
  | 'incomplete-reference'
  | 'invalid-type'
  | 'invalid-summary'
  | 'name-mismatch'
  | 'duplicate-capability'
  | 'invalid-resident'
  | 'invalid-optional'
  | 'unknown-attribute'
  | 'duplicate-attribute'
  | 'invalid-instructions'
  | 'invalid-permission-bounds'
  | 'invalid-let-through'
  | 'invalid-loops'
  | 'invalid-default-model'
  | 'invalid-inherit'
  | 'unknown-field'

type Refused = { readonly ok: false; readonly rejected: BodyRefusal }
type Step<Value> = ({ readonly ok: true } & Value) | Refused
type Decoded = Step<{
  readonly references: readonly CapabilityId[]
  readonly items: readonly AttributeItem[]
}>

type Member = { readonly key: string; readonly value: JsonValue }

export function agentBodyContract(): SyncBodyContract {
  return {
    category: CATEGORY,
    schema,
    shape: bodyShape,
    judge,
    deriveDeclarations(body, context) {
      return { entries: decodeOrThrow(body, context).items }
    },
    references(body, context) {
      return decodeOrThrow(body, context).references
    },
    layout: agentDefinitionLayout,
    settings(body, context) {
      decodeOrThrow(body, context)
      return definitionSwitches(plainOf(body as JsonValue) as AgentDefinition)
    },
  }
}

function judge(body: unknown, context?: JudgeContext): Judgment {
  const decoded = decode(body, context)
  if (decoded.ok) return { ok: true }
  return Object.freeze({ ok: false, rejected: decoded.rejected })
}

function decodeOrThrow(
  body: unknown,
  context?: JudgeContext,
): Extract<Decoded, { readonly ok: true }> {
  const decoded = decode(body, context)
  if (!decoded.ok) throw new TypeError(`agent definition body failed judgment: ${decoded.rejected}`)
  return decoded
}

function reject(rejected: BodyRefusal): Refused {
  return { ok: false, rejected }
}

function decode(body: unknown, context?: JudgeContext): Decoded {
  const members = membersOf(body)
  if (members === undefined) return reject('incomplete-reference')
  const identity = checkIdentity(members, context)
  if (identity !== undefined) return identity
  const standing = checkStanding(members)
  if (standing !== undefined) return standing
  const references = decodeReferences(valueAt(members, 'references'))
  if (!references.ok) return references
  const items = decodeAttributes(valueAt(members, 'attributes'))
  if (!items.ok) return items
  const instructions = decodeInstructions(valueAt(members, 'instructions'))
  if (!instructions.ok) return instructions
  const permissionBounds = valueAt(members, 'permissionBounds')
  if (
    permissionBounds !== undefined &&
    definePermissionUpperBounds(JSON.parse(writeJsonText(permissionBounds))).kind ===
      'invalid-input'
  )
    return reject('invalid-permission-bounds')
  if (loopsProblem(members) !== undefined) return reject('invalid-loops')
  if (defaultModelProblem(plainOf(valueAt(members, 'defaultModel'))) !== undefined)
    return reject('invalid-default-model')
  if (inheritProblem(plainOf(valueAt(members, 'inherit'))) !== undefined)
    return reject('invalid-inherit')
  if (letThroughProblem(plainOf(valueAt(members, 'letThrough'))) !== undefined)
    return reject('invalid-let-through')
  if (!onlyKeys(members, BODY_KEYS)) return reject('unknown-field')
  return { ok: true, references: references.ids, items: items.items }
}

const text = { kind: 'text' } as const
const list = <T>(item: T) => ({ kind: 'array', item }) as const
const named = (name: string, says: string) => ({ kind: 'opaque', name, says }) as const

/** What one definition looks like, as the person who writes it sees it: the author reads this, and a misfit names the field. */
const GATED = '<category>.<name> of what it uses, such as tool.Files'
const GATE =
  '<category>.<gate>, such as tool.write; OmneExtensions settings of that one lists its gates'

const bodyShape: Shape = {
  kind: 'object',
  says: 'one agent definition',
  fields: {
    name: { shape: text, says: 'the name it is published under' },
    type: { shape: { kind: 'literal', values: [...AGENT_TYPES] }, optional: true },
    summary: { shape: text, says: 'what this one is fit for, read by whoever hands it work' },
    references: {
      optional: true,
      shape: list({
        kind: 'object',
        fields: {
          capability: {
            shape: {
              kind: 'object',
              fields: { category: { shape: text }, name: { shape: text } },
            },
          },
          resident: { shape: { kind: 'boolean' }, optional: true },
          optional: {
            shape: { kind: 'boolean' },
            optional: true,
            says: 'a session is made without it where it is not there',
          },
        },
      }),
    },
    attributes: {
      optional: true,
      shape: list({ kind: 'object', fields: { item: { shape: text } } }),
    },
    instructions: {
      optional: true,
      shape: list({
        kind: 'object',
        fields: {
          id: { shape: text },
          text: { shape: text },
          notInCalls: {
            optional: true,
            says: 'the first-level headings of the text whose parts a call leaves out',
            shape: list(text),
          },
        },
      }),
    },
    permissionBounds: {
      optional: true,
      says: 'the most this one may ever be allowed, whatever a session grants it',
      shape: list({
        kind: 'object',
        fields: {
          capabilityId: { shape: text, says: GATED },
          enforcementKey: { shape: text, says: GATE },
          allowedSet: { shape: list(text), says: 'of deny, ask and auto, the ones it may reach' },
        },
      }),
    },
    letThrough: {
      optional: true,
      says: 'what it asks to do unasked, each a switch the person opens',
      shape: list({
        kind: 'object',
        fields: {
          capabilityId: { shape: text, says: GATED },
          enforcementKey: { shape: text, says: GATE },
          target: {
            shape: text,
            optional: true,
            says: 'for a gate that goes by target, the one meant, as the card of that action names it',
          },
        },
      }),
    },
    defaultLoop: { shape: text, optional: true },
    allowedLoops: { shape: list(text), optional: true },
    defaultModel: {
      optional: true,
      says: 'the model a session made with it starts with when none is named',
      shape: {
        kind: 'object',
        fields: {
          name: { shape: text },
          reasoningEffort: {
            shape: { kind: 'literal', values: [...REASONING_EFFORTS] },
            optional: true,
          },
        },
      },
    },
    inherit: {
      optional: true,
      says: 'takes in all the deployment brings (official) or the tenant holds in force (tenant) of these categories, as it is at each run',
      shape: {
        kind: 'object',
        fields: {
          from: { shape: { kind: 'literal', values: [...INHERITED_LAYERS] } },
          categories: { shape: list({ kind: 'literal', values: [...INHERITED_CATEGORIES] }) },
          resident: { shape: { kind: 'boolean' }, optional: true },
        },
      },
    },
    manifest: {
      optional: true,
      shape: named('file list', 'the files of the directory it was read from'),
    },
  },
}

const BODY_KEYS = [
  'name',
  'type',
  'summary',
  'references',
  'attributes',
  'instructions',
  'permissionBounds',
  'letThrough',
  'defaultLoop',
  'allowedLoops',
  'defaultModel',
  'inherit',
  'manifest',
]

const plainOf = (value: JsonValue | undefined): unknown =>
  value === undefined ? undefined : JSON.parse(writeJsonText(value))

function loopsProblem(members: readonly Member[]): string | undefined {
  return definitionLoopsProblem(
    plainOf(valueAt(members, 'defaultLoop')),
    plainOf(valueAt(members, 'allowedLoops')),
  )
}

function checkStanding(members: readonly Member[]): Refused | undefined {
  const type = textOf(valueAt(members, 'type'))
  if (!AGENT_TYPES.some(known => known === type)) return reject('invalid-type')
  const summary = textOf(valueAt(members, 'summary'))
  return summary === undefined || summaryProblem(summary) !== undefined
    ? reject('invalid-summary')
    : undefined
}

function checkIdentity(members: readonly Member[], context?: JudgeContext): Refused | undefined {
  const name = textOf(valueAt(members, 'name'))
  if (name === undefined || name === '') return reject('incomplete-reference')
  if (context?.capabilityName !== undefined && name !== context.capabilityName)
    return reject('name-mismatch')
  return undefined
}

function decodeReferences(
  value: JsonValue | undefined,
): Step<{ readonly ids: readonly CapabilityId[] }> {
  if (value === undefined || value.kind !== 'array') return reject('incomplete-reference')
  const ids: CapabilityId[] = []
  for (const element of value.items) {
    const decoded = decodeReference(element)
    if (!decoded.ok) return decoded
    ids.push(decoded.id)
  }
  if (new Set(ids.map(id => JSON.stringify([id.category, id.name]))).size !== ids.length)
    return reject('duplicate-capability')
  return { ok: true, ids }
}

function decodeReference(element: JsonValue): Step<{ readonly id: CapabilityId }> {
  const members = membersOf(element)
  const capability = membersOf(valueAt(members, 'capability'))
  if (members === undefined || capability === undefined) return reject('incomplete-reference')
  const id = capabilityId(
    textOf(valueAt(capability, 'category')) ?? '',
    textOf(valueAt(capability, 'name')) ?? '',
  )
  if (!id.ok) return reject('incomplete-reference')
  const resident = valueAt(members, 'resident')
  if (resident !== undefined && resident.kind !== 'boolean') return reject('invalid-resident')
  const optional = valueAt(members, 'optional')
  if (optional !== undefined && optional.kind !== 'boolean') return reject('invalid-optional')
  if (
    !onlyKeys(members, ['capability', 'resident', 'optional']) ||
    !onlyKeys(capability, ['category', 'name'])
  )
    return reject('unknown-field')
  return { ok: true, id: id.id }
}

function decodeAttributes(
  value: JsonValue | undefined,
): Step<{ readonly items: readonly AttributeItem[] }> {
  if (value === undefined || value.kind !== 'array') return reject('unknown-attribute')
  const items: AttributeItem[] = []
  for (const element of value.items) {
    const members = membersOf(element)
    const item = attributeItem(textOf(valueAt(members, 'item')))
    if (members === undefined || item === undefined) return reject('unknown-attribute')
    if (!onlyKeys(members, ['item'])) return reject('unknown-field')
    if (items.includes(item)) return reject('duplicate-attribute')
    items.push(item)
  }
  return { ok: true, items }
}

function decodeInstructions(value: JsonValue | undefined): Step<Record<never, never>> {
  if (value === undefined) return { ok: true }
  if (value.kind !== 'array' || value.items.length === 0) return reject('invalid-instructions')
  const sections: { id: string; text: string; notInCalls: unknown }[] = []
  for (const element of value.items) {
    const members = membersOf(element)
    const id = textOf(valueAt(members, 'id'))
    const text = textOf(valueAt(members, 'text'))
    if (members === undefined || id === undefined || id === '' || text === undefined || text === '')
      return reject('invalid-instructions')
    if (!onlyKeys(members, ['id', 'text', 'notInCalls'])) return reject('unknown-field')
    sections.push({ id, text, notInCalls: plainOf(valueAt(members, 'notInCalls')) })
  }
  if (
    sections.length > INSTRUCTION_LIMITS.maxSections ||
    instructionsProblem(sections) !== undefined
  )
    return reject('invalid-instructions')
  return { ok: true }
}

function membersOf(value: unknown): readonly Member[] | undefined {
  const node = readSnapshot(value)
  return node?.kind === 'object' ? node.entries : undefined
}

function valueAt(members: readonly Member[] | undefined, key: string): JsonValue | undefined {
  return members?.find(member => member.key === key)?.value
}

function textOf(value: JsonValue | undefined): string | undefined {
  return value?.kind === 'string' ? value.value : undefined
}

function onlyKeys(members: readonly Member[], allowed: readonly string[]): boolean {
  return members.every(member => allowed.includes(member.key))
}
