import type { CallOutcome, Calling, Json } from '@omne-harness/drb-contract'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { TenantId } from '@omne-harness/legal-identity'
import { decodeToolInvocationRef } from '@omne-harness/tool-contract/provider'
import {
  encodeToolInvocationRef,
  type ToolInvocationQueries,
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

export type ChildReads = Pick<ToolInvocationQueries<unknown, never>, 'lookup' | 'readResult'>
type Lookup = Awaited<ReturnType<ChildReads['lookup']>>
type Page = Awaited<ReturnType<ChildReads['readResult']>>

const textOf = (page: Page): string | null => {
  if ('failure' in page) return null
  const texts = page.ok.value.content.flatMap(block =>
    (block as { kind?: string }).kind === 'text' ? [(block as { text: string }).text] : [],
  )
  return texts.length === 0 ? null : texts.join('\n')
}

/** The call as the target itself ended it: done with what it said, or null while that is not known. */
export function settledOutcomeOf(
  child: string,
  lookup: Lookup,
  page: Page | null,
): CallOutcome | null {
  if ('failure' in lookup || lookup.ok.kind !== 'found') return null
  const { state } = lookup.ok
  if (state.phase !== 'settled' || state.terminal.kind !== 'completed') return null
  const text = page === null ? null : textOf(page)
  return {
    kind: 'called',
    call: child,
    result:
      text === null
        ? {
            completed: true,
            effect: state.effect.kind,
            text: 'the text of the result cannot be read',
          }
        : { text },
  }
}

/** The calls a `DRB do` makes through the program calls bound to its own scope; settled before the scope ends when one was made. */
export function drbCallingOf(
  scope: ToolExecutionScope,
  access: Readonly<{ principal: unknown; tenant: TenantId }>,
  reads: () => ChildReads | undefined,
): DrbCalling {
  const { tenant } = access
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
  /** When the program could not tell, the call itself may: read as the caller, at the call's own state. */
  async function ownOutcome(child: string): Promise<CallOutcome | null> {
    const faces = reads()
    const decoded = decodeToolInvocationRef(child)
    if (faces === undefined || 'failure' in decoded) return null
    const at = { ...access, reference: decoded.ok }
    const lookup = await faces.lookup(at).catch(() => undefined)
    if (lookup === undefined) return null
    const result =
      'ok' in lookup && lookup.ok.kind === 'found' && lookup.ok.state.phase === 'settled'
        ? lookup.ok.state.result
        : null
    const page =
      result === null
        ? null
        : await faces.readResult({ ...at, result, after: null }).catch(() => null)
    return settledOutcomeOf(child, lookup, page)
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
    const outcome: CallOutcome =
      answer === undefined ? { kind: 'unknown', call: child } : callOutcomeOf(answer, child)
    if (outcome.kind !== 'unknown' || child === null) return outcome
    return (await ownOutcome(child)) ?? outcome
  }
  return {
    calling,
    async settle() {
      if (used) await tools.settle().catch(() => undefined)
    },
  }
}
