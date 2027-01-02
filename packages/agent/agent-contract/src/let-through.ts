import { digestBytes } from '@omne-harness/assets'
import type { SettingDefinitions, SettingItem } from '@omne-harness/settings'
import type { AgentDefinition, AssetReference } from './definition.ts'

/** What a definition would like to do without the person being asked: one gate, and for a targeted one the target. A request, nothing more. */
export type LetThroughRequest = Readonly<{
  capabilityId: string
  enforcementKey: string
  target?: string
}>

export const NAMED_EXTENSION_CATEGORY = 'loop-extension'
export const LET_THROUGH_LIMIT = 32
const TARGET_BYTES = 1024

const FIELDS = ['capabilityId', 'enforcementKey', 'target']
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

function requestProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return 'is not {capabilityId, enforcementKey, target?}'
  const { capabilityId, enforcementKey, target } = value as Record<string, unknown>
  const extra = Object.keys(value).find(key => !FIELDS.includes(key))
  if (extra !== undefined) return `has ${extra}, which is no field of it`
  if (!isText(capabilityId) || !isText(enforcementKey))
    return 'names no capabilityId and enforcementKey as text'
  if (target === undefined) return undefined
  return isText(target) && new TextEncoder().encode(target).byteLength <= TARGET_BYTES
    ? undefined
    : `has a target that is no text of at most ${TARGET_BYTES} bytes`
}

const identityOf = ({ capabilityId, enforcementKey, target }: LetThroughRequest): string =>
  JSON.stringify([capabilityId, enforcementKey, target ?? null])

/** What is wrong with what a definition writes under `letThrough`, read as plain values. Whether the gate is there is not asked here. */
export function letThroughProblem(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) return 'letThrough is not a list'
  if (value.length > LET_THROUGH_LIMIT)
    return `letThrough has ${value.length} requests; it takes at most ${LET_THROUGH_LIMIT}`
  const seen = new Set<string>()
  for (const [index, each] of value.entries()) {
    const problem = requestProblem(each)
    if (problem !== undefined) return `letThrough[${index}] ${problem}`
    const identity = identityOf(each as LetThroughRequest)
    if (seen.has(identity)) return `letThrough[${index}] says again what an earlier one says`
    seen.add(identity)
  }
  return undefined
}

/** The extensions a definition names, in the order it writes them. */
export const namedExtensionsOf = ({
  references,
}: Pick<AgentDefinition, 'references'>): readonly AssetReference[] =>
  references.filter(({ capability }) => capability.category === NAMED_EXTENSION_CATEGORY)

const hashed = (text: string): string =>
  digestBytes(new TextEncoder().encode(text))
    .replace(/^sha256:/u, '')
    .slice(0, 24)

/** The switch by which a person lets one request through; its name holds no version, so a new version of the definition keeps what stands. */
export const letThroughItemOf = (request: LetThroughRequest): string =>
  `let.${hashed(identityOf(request))}`
/** The switch by which a person lets an extension this definition names run a program on their machine. */
export const programItemOf = (extension: string): string => `program.${hashed(extension)}`

const PROVIDER = 'agent.rules'
const LET_GROUP = 'let'
const PROGRAM_GROUP = 'program'

const switchOf = (
  id: string,
  groupId: string,
  said: Readonly<{ title: string; description: string; impact: string }>,
): SettingItem => ({
  id,
  groupId,
  category: 'preference',
  presentation: {
    ...said,
    clear: '清除后回到关着。',
    adoption: 'next-read',
    byPerson: true,
  },
  valueSchema: { type: 'boolean' },
  default: { kind: 'value', value: false },
  merge: 'override',
  sensitivity: 'ordinary',
})

const askedOf = ({ capabilityId, enforcementKey, target }: LetThroughRequest): string =>
  `${capabilityId} 的 ${enforcementKey}${target === undefined ? '' : `，${target}`}`

/** The switches of a definition, all closed until a person opens them; null when it asks for nothing. */
export function definitionSwitches(
  definition: Pick<AgentDefinition, 'name' | 'references' | 'letThrough'>,
): SettingDefinitions | null {
  const { name, letThrough = [] } = definition
  const programs = namedExtensionsOf(definition).map(({ capability }) => capability.name)
  if (letThrough.length === 0 && programs.length === 0) return null
  const content = {
    providerId: PROVIDER,
    definitionId: hashed(name),
    groups: [
      ...(letThrough.length === 0
        ? []
        : [
            {
              id: LET_GROUP,
              parentId: null,
              title: '想不用问的',
              description: `${name} 想不用问你就做的事。打开的只管用它的对话，别的 agent 照旧。`,
              order: 0,
            },
          ]),
      ...(programs.length === 0
        ? []
        : [
            {
              id: PROGRAM_GROUP,
              parentId: null,
              title: '它点名的检查',
              description: `${name} 动手前要过的检查。检查要在这台电脑上跑脚本的，先由你打开。`,
              order: 1,
            },
          ]),
    ],
    items: [
      ...letThrough.map(request =>
        switchOf(letThroughItemOf(request), LET_GROUP, {
          title: `不用问：${askedOf(request)}`,
          description: `打开后，用 ${name} 的对话做这一样不再问你。你设成禁止的照旧做不了。`,
          impact: '你平时把它设成询问的，用这个 agent 时也不再问。',
        }),
      ),
      ...programs.map(extension =>
        switchOf(programItemOf(extension), PROGRAM_GROUP, {
          title: `让 ${extension} 在这台电脑上跑脚本`,
          description: `${extension} 是一段脚本时，打开它 ${name} 才开工；它不跑脚本时，这一项不起作用。`,
          impact: '这段脚本以你的身份在这台电脑上运行，不在沙箱里。',
        }),
      ),
    ],
  }
  return { ...content, version: hashed(JSON.stringify(content)) }
}
