import type { CallOutcome, Calling, Json } from '@omne-harness/drb-contract'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  encodeToolInvocationRef,
  programToolsOf,
  type ProgramCallAnswer,
  type ProgramCallFailureKind,
} from '@omne-harness/tool-contract'

/** One `DRB do` makes one call, so it always stands at the first position. */
const ORDINAL = 0
const ARGUMENT_LIMITS = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 64,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}
const plain = (value: JsonValue | null): Json =>
  value === null ? null : (JSON.parse(writeJsonText(value)) as Json)
const REFUSED: ReadonlySet<ProgramCallFailureKind> = new Set(['denied', 'unsupported', 'invalid'])
const NOT_NOW: ReadonlySet<ProgramCallFailureKind> = new Set(['unavailable', 'limit'])

/** What one answer of a program call is to DRB. The target ran and failed: the call was made, and its failure is its result. */
export function callOutcomeOf(answer: ProgramCallAnswer, child: string | null): CallOutcome {
  if (answer.kind === 'value')
    return child === null
      ? { kind: 'unknown', call: null }
      : { kind: 'called', call: child, result: plain(answer.value) }
  const { kind, effect, message } = answer.failure
  if (kind === 'failed' && effect !== 'unknown' && child !== null)
    return { kind: 'called', call: child, result: { failed: message } }
  if (effect === 'none' && REFUSED.has(kind)) return { kind: 'refused', reason: message }
  if (effect === 'none' && NOT_NOW.has(kind)) return { kind: 'unavailable', reason: message }
  return { kind: 'unknown', call: child }
}

export type DrbCalling = Readonly<{ calling: Calling | undefined; settle(): Promise<void> }>

/** The calls a `DRB do` makes through the program calls bound to its own scope; settled before the scope ends when one was made. */
export function drbCallingOf(scope: ToolExecutionScope, tenant: TenantId): DrbCalling {
  const tools = programToolsOf(scope.context)
  if (tools === undefined) return { calling: undefined, settle: async () => undefined }
  let used = false
  const childOf = async () => {
    const table = await tools.table().catch(() => undefined)
    if (table === undefined || 'failure' in table) return null
    const position = table.ok.positions.find(each => each.ordinal === ORDINAL)
    if (position === undefined) return null
    const { child: call, admission } = position
    const reference = encodeToolInvocationRef({ tenant, call, admission })
    return 'ok' in reference ? (reference.ok as string) : null
  }
  const calling: Calling = async (target, args) => {
    const tree = readJsonText(JSON.stringify(args), ARGUMENT_LIMITS)
    if (tree.kind !== 'ok') return { kind: 'refused', reason: 'the arguments are not bounded JSON' }
    used = true
    const entry = `${target.tool}.${target.command}`
    const answer = await tools
      .call({ ordinal: ORDINAL, entry, arguments: tree.value })
      .catch(() => undefined)
    const child = await childOf()
    return answer === undefined ? { kind: 'unknown', call: child } : callOutcomeOf(answer, child)
  }
  return {
    calling,
    async settle() {
      if (used) await tools.settle().catch(() => undefined)
    },
  }
}
