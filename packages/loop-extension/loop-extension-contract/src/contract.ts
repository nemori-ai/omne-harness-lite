import {
  AGENT_POINTS,
  POWERS,
  isLoopPointPosition,
  type ExtensionPosition,
  type LoopExtensionDeclaration,
  type AgentPoint,
  type Power,
} from '@omne-harness/agent-contract'
import {
  digestBytes,
  isReadBody,
  readBodyText,
  refusal,
  type AssetSummary,
  type SyncBodyContract,
  type CategoryDisplay,
  type JsonValue,
  type Judgment,
} from '@omne-harness/assets'
import type { SettingDefinitions } from '@omne-harness/settings'
import type { Shape } from '@omne-harness/shape'
import { loopExtensionLayout } from './package.ts'

export const LOOP_EXTENSION_CATEGORY = 'loop-extension'
export const RUN_SETTING = 'run'

export const loopExtensionCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '拓展件',
  summary: '挂在 agent 循环某一处位置上的一段判断：观察、改写或否决这一步。',
  when: '你只想在推进的某一处插一手——看一眼、改一改或者拦下来——而不是另写一整条推进方式时，做这一类。',
  trial:
    '发布之后先调 OmneExtensions configure（category: "loop-extension", item: "run", value: true）打开「运行」，再起一轮会话验它在挂的位置上生效。',
  creation:
    '一个目录，根下有 extension.json；命令型另带它运行的脚本。发布之后要打开「运行」才生效。',
  authoring: [
    'A loop extension is a directory with extension.json at its root, and for a command the script it runs. Whole and minimal:',
    'extension.json:',
    '{ "name": "watch", "position": "before_action", "power": "veto",',
    '  "implementation": { "kind": "command", "interpreter": "node", "entry": "watch.mjs", "timeout": "PT30S" } }',
    'watch.mjs:',
    "let text = ''",
    'for await (const chunk of process.stdin) text += chunk',
    'const request = JSON.parse(text)',
    "process.stdout.write(JSON.stringify({ kind: 'observed' }))",
    "name is the name it is published under. position is where it runs: one of Agent's points (execution_started, before_model_call, after_model_call, before_action, after_action, before_terminal, after_terminal), or a point a loop definition declares, written <loop>.<point>; the official loop default declares before_compaction, after_compaction and batch_ready.",
    'power is the most it may do there: observe, rewrite or veto. onError (optional) says what an error of the script means: ignore, record, or treat_as_veto for a veto.',
    'The script reads one JSON request from standard input: mode (fresh or replay) and input (position, subject, earlier). It writes one JSON output to standard output and exits 0: { "kind": "observed" }, or { "kind": "veto", "reason": "..." } where the power is veto. Anything else, a nonzero exit or a timeout is recorded as an error. It gets no way to call back into the system.',
    'Holding one does not run it: after it is published, turn its setting run on. It then runs from the next time the loop passes its position, in every session of the tenant; turning run off stops it the same way. An agent definition can name it instead, in references with category loop-extension: then it runs for that agent alone, without run. With onlyWhereNamed: true it runs in no other way, and has no setting run. One a plugin carries runs while the plugin is enabled, and has no setting run: at one of the points of Agent it also needs the plugin to name session-content under server.needs and the person to allow that on the page of the plugin; until then its code is not called and it counts as having changed nothing, and the rest of the plugin works.',
  ].join('\n'),
})

const POINT_TEXT: Readonly<Record<AgentPoint, string>> = {
  execution_started: '执行开始之后',
  before_model_call: '调模型之前',
  after_model_call: '调模型之后',
  before_action: '执行动作之前',
  after_action: '执行动作之后',
  before_terminal: '落终态之前',
  after_terminal: '落终态之后',
}
const POWER_TEXT: Readonly<Record<Power, string>> = {
  observe: '只观察',
  rewrite: '可以改写',
  veto: '可以否决',
}
const ERROR_TEXT: Readonly<Record<NonNullable<LoopExtensionDeclaration['onError']>, string>> = {
  ignore: '忽略，这一步照常',
  record: '记下，这一步照常',
  treat_as_veto: '当作否决',
}

type Declaration = LoopExtensionDeclaration<ExtensionPosition>

function placeText(position: ExtensionPosition): string {
  if (oneOf(AGENT_POINTS, position)) return POINT_TEXT[position as AgentPoint]
  const [loop, point] = position.split('.')
  return `环 ${loop ?? ''} 声明的点 ${point ?? ''}`
}

function summaryOf(declaration: Declaration): AssetSummary {
  const { position, power, implementation, onError, onlyWhereNamed } = declaration
  const how =
    implementation.kind === 'builtin'
      ? `内建：${implementation.builtinName}`
      : `命令：${implementation.interpreter} ${implementation.entry}，时限 ${implementation.timeout}`
  return {
    title: declaration.name,
    description: `在「${placeText(position)}」运行，${POWER_TEXT[power]}这一步。`,
    facts: [
      { name: '位置', text: placeText(position) },
      { name: '干预力', text: POWER_TEXT[power] },
      { name: '实现', text: how },
      ...(onError === undefined ? [] : [{ name: '出错时', text: ERROR_TEXT[onError] }]),
      ...(onlyWhereNamed === true ? [{ name: '管到谁', text: '只管点名它的 agent' }] : []),
    ],
  }
}

const PROVIDER = 'loop-extension'
const GROUP = 'loop-extension'
const ID_LITERAL = /^[a-zA-Z0-9.:/-]$/u

const schemaRead = readBodyText(
  JSON.stringify({
    kind: 'loop-extension-body',
    properties: { declaration: { name: 'string', position: 'string', power: 'string' } },
  }),
  {
    maxBytes: 1000,
    maxDepth: 8,
    maxItems: 16,
    maxMembers: 16,
    maxStringLength: 200,
    maxNumberLength: 20,
  },
)
if (schemaRead.kind !== 'ok') throw new TypeError('loop extension schema text is not a document')
const schema: JsonValue = schemaRead.value

const record = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null

// A version body is a tagged JSON tree. It is read by shape: a body that came back from storage is no longer the snapshot the inspection made.
function plain(value: unknown): unknown {
  const node = record(value)
  const { items, entries } = node ?? {}
  switch (node?.['kind']) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return node['value']
    case 'number':
      return Number(node['lexeme'])
    case 'array':
      return Array.isArray(items) ? items.map(plain) : undefined
    case 'object':
      return Array.isArray(entries)
        ? Object.fromEntries(
            entries.map(entry => [record(entry)?.['key'], plain(record(entry)?.['value'])]),
          )
        : undefined
    default:
      return undefined
  }
}

const oneOf = (list: readonly string[], value: unknown): boolean =>
  typeof value === 'string' && list.includes(value)

/** The declaration a version body holds, or null when the tree is not such a body. */
export function declarationOf(body: unknown): Declaration | null {
  const declaration = record(record(plain(body))?.['declaration'])
  const kind = record(declaration?.['implementation'])?.['kind']
  if (declaration === null || typeof declaration['name'] !== 'string') return null
  const { position } = declaration
  if (!oneOf(AGENT_POINTS, position) && !isLoopPointPosition(position)) return null
  if (!oneOf(POWERS, declaration['power'])) return null
  return oneOf(['builtin', 'command'], kind) ? (declaration as Declaration) : null
}

function judge(body: unknown, context?: { capabilityName?: string }): Judgment {
  if (!isReadBody(body)) return refusal('incomplete-reference')
  const declaration = declarationOf(body)
  if (declaration === null) return refusal('not-a-declaration')
  if (context?.capabilityName !== undefined && declaration.name !== context.capabilityName)
    return refusal('name-mismatch')
  return { ok: true }
}

function judged(body: unknown, context?: { capabilityName?: string }): Declaration {
  const decision = judge(body, context)
  const declaration = declarationOf(body)
  if (!decision.ok || declaration === null)
    throw new TypeError(
      `loop extension body failed judgment: ${decision.ok ? '' : decision.rejected}`,
    )
  return declaration
}

function settingsId(text: string): string {
  let out = ''
  for (const character of text)
    out += ID_LITERAL.test(character) ? character : `_${character.codePointAt(0)!.toString(16)}_`
  return out
}

// Holding an extension does not run it: the tenant turns `run` on. The version of the definition comes
// from its content alone, so a new version of the extension keeps the value the tenant set.
function runSetting(name: string): SettingDefinitions {
  const content = runSettingContent(name)
  const version = digestBytes(new TextEncoder().encode(JSON.stringify(content)))
  return { ...content, version }
}

function runSettingContent(name: string): Omit<SettingDefinitions, 'version'> {
  return {
    providerId: PROVIDER,
    definitionId: settingsId(name),
    groups: [
      {
        id: GROUP,
        parentId: null,
        title: '运行',
        description: `拓展件 ${name} 运行不运行。`,
        order: 0,
      },
    ],
    items: [
      {
        id: RUN_SETTING,
        groupId: GROUP,
        category: 'preference',
        presentation: {
          title: '运行',
          description: `在它声明的位置上运行拓展件 ${name}。持有它不等于运行它。`,
          impact: '打开之后，它在这个租户的每个会话里观察、改写或否决 agent 的这一步。',
          clear: '回到缺省：不运行。',
          adoption: 'next-read',
        },
        valueSchema: { type: 'boolean' },
        default: { kind: 'value', value: false },
        merge: 'override',
        sensitivity: 'ordinary',
      },
    ],
  }
}

const text = { kind: 'text' } as const

/** What one extension looks like: the body keeps the declaration of extension.json, judged, under one field. */
const bodyShape: Shape = {
  kind: 'object',
  says: 'one loop extension',
  fields: {
    declaration: {
      says: 'what extension.json wrote',
      shape: {
        kind: 'object',
        fields: {
          name: { shape: text, says: 'the name it is published under' },
          position: {
            shape: text,
            says: "an Agent point, or a loop's point written <loop>.<point>",
          },
          power: { shape: { kind: 'literal', values: [...POWERS] } },
          dimension: { shape: { kind: 'json' }, optional: true },
          needs: {
            shape: { kind: 'array', item: { kind: 'json' }, nonempty: true },
            optional: true,
          },
          implementation: {
            says: 'builtin with builtinName, or command with interpreter, entry and timeout',
            shape: {
              kind: 'one-of',
              shapes: [
                {
                  kind: 'object',
                  fields: {
                    kind: { shape: { kind: 'literal', values: ['builtin'] } },
                    builtinName: { shape: text },
                  },
                },
                {
                  kind: 'object',
                  fields: {
                    kind: { shape: { kind: 'literal', values: ['command'] } },
                    interpreter: { shape: text },
                    entry: { shape: text, says: 'a file of this directory' },
                    timeout: { shape: text, says: 'an ISO 8601 duration, such as PT30S' },
                  },
                },
              ],
            },
          },
          onError: {
            shape: { kind: 'literal', values: ['ignore', 'record', 'treat_as_veto'] },
            optional: true,
          },
          unavailability: { shape: { kind: 'literal', values: ['skip', 'veto'] }, optional: true },
          onlyWhereNamed: {
            shape: { kind: 'boolean' },
            optional: true,
            says: 'it runs only for an agent whose definition names it',
          },
        },
      },
    },
    manifest: {
      optional: true,
      shape: {
        kind: 'opaque',
        name: 'file list',
        says: 'the files of the directory it was read from',
      },
    },
  },
}

export function loopExtensionBodyContract(): SyncBodyContract {
  return {
    category: LOOP_EXTENSION_CATEGORY,
    schema,
    shape: bodyShape,
    layout: loopExtensionLayout,
    judge,
    deriveDeclarations(body, context) {
      const { position, power, implementation } = judged(body, context)
      return {
        entries: [
          `position:${position}`,
          `power:${power}`,
          `implementation:${implementation.kind}`,
        ],
      }
    },
    settings(body, context) {
      const { name, onlyWhereNamed } = judged(body, context)
      return onlyWhereNamed === true ? null : runSetting(name)
    },
    summarize: (body, context) => summaryOf(judged(body, context)),
    references(body, context) {
      judged(body, context)
      return []
    },
  }
}
