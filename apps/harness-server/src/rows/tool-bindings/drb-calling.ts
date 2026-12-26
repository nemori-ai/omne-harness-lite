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
  type ProgramCallFailure,
  type ProgramCallFailureKind,
} from '@omne-harness/tool-contract'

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

const direct = ({ tool, command }: Readonly<{ tool: string; command: string }>) =>
  `DRB reaches a member by a program call, which this target does not take: call ${tool} ${command} yourself with the same input`

export const failedCall = (call: string, message: string): CallOutcome => ({
  kind: 'called',
  call,
  result: { failed: message },
})

/** What one answer of a program call is to DRB. The target ran and failed: the call was made, and its failure is its result. */
export function callOutcomeOf(
  answer: ProgramCallAnswer,
  child: string | null,
  target?: Readonly<{ tool: string; command: string }>,
): CallOutcome {
  if (answer.kind === 'value') {
    const value = plain(answer.value)
    return child === null
      ? { kind: 'unknown', call: null }
      : { kind: 'called', call: child, result: value, ...(value === null ? {} : { value }) }
  }
  const { kind, effect, message } = answer.failure
  if (kind === 'failed' && effect !== 'unknown' && child !== null) return failedCall(child, message)
  if (effect === 'none' && kind === 'unsupported' && target !== undefined)
    return { kind: 'refused', reason: message, next: direct(target) }
  if (effect === 'none' && REFUSED.has(kind)) return { kind: 'refused', reason: message }
  if (effect === 'none' && NOT_NOW.has(kind)) return { kind: 'unavailable', reason: message }
  return { kind: 'unknown', call: child }
}

export type DrbCalling = Readonly<{ calling: Calling | undefined; settle(): Promise<void> }>

export type ChildReads = Pick<ToolInvocationQueries<unknown, never>, 'lookup' | 'readResult'>
type Lookup = Awaited<ReturnType<ChildReads['lookup']>>
type Page = Awaited<ReturnType<ChildReads['readResult']>>

export type ResultText = Readonly<{
  texts: readonly string[]
  whole: boolean
  data?: Json
  failure?: ProgramCallFailure
}>

/** The text of a result read to its last page. Null when its first page cannot be read; `whole` is false when a later one cannot. */
export async function resultTextOf(
  read: (after: string | null) => Promise<Page>,
): Promise<ResultText | null> {
  const texts: string[] = []
  let given: Pick<ResultText, 'data' | 'failure'> = {}
  for (let after: string | null = null; ;) {
    const page: Page | null = await read(after).catch(() => null)
    if (page === null || 'failure' in page)
      return after === null ? null : { texts, whole: false, ...given }
    for (const block of page.ok.value.content)
      if ((block as { kind?: string }).kind === 'text') texts.push((block as { text: string }).text)
    const { data } = page.ok.value
    if (after === null && data?.kind === 'json') given = { data: plain(data.value) }
    if (after === null && data?.kind === 'none' && data.failure !== undefined)
      given = { failure: data.failure }
    if (typeof page.ok.next !== 'string') return { texts, whole: true, ...given }
    after = page.ok.next
  }
}

/** The call as the target itself ended it: done with what it said, or null while that is not known. */
export function settledOutcomeOf(
  child: string,
  lookup: Lookup,
  read: ResultText | null,
): CallOutcome | null {
  if ('failure' in lookup || lookup.ok.kind !== 'found') return null
  const { state } = lookup.ok
  if (state.phase !== 'settled' || state.terminal.kind !== 'completed') return null
  if (read === null || read.texts.length === 0) {
    const text = 'the text of the result cannot be read'
    return {
      kind: 'called',
      call: child,
      result: { completed: true, effect: state.effect.kind, text },
    }
  }
  const text = read.texts.join('\n')
  const result = read.whole ? { text } : { text, truncated: true }
  return {
    kind: 'called',
    call: child,
    result,
    ...(read.data === undefined ? {} : { value: read.data }),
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
  // One `DRB do` makes one call, or two when its operation first needs another: each stands at the next position.
  let made = 0
  const childOf = async (ordinal: number) => {
    const table = await tools.table().catch(() => undefined)
    if (table === undefined || 'failure' in table) return null
    const position = table.ok.positions.find(each => each.ordinal === ordinal)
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
    const read =
      result === null
        ? null
        : await resultTextOf(after => faces.readResult({ ...at, result, after }))
    return settledOutcomeOf(child, lookup, read)
  }
  const calling: Calling = async (target, args) => {
    const tree = readJsonText(JSON.stringify(args), ARGUMENT_LIMITS)
    if (tree.kind !== 'ok') return { kind: 'refused', reason: 'the arguments are not bounded JSON' }
    const ordinal = made
    made += 1
    const entry = `${target.tool}.${target.command}`
    const answer = await tools
      .call({ ordinal, entry, arguments: tree.value })
      .catch(() => undefined)
    const child = await childOf(ordinal)
    const outcome: CallOutcome =
      answer === undefined ? { kind: 'unknown', call: child } : callOutcomeOf(answer, child, target)
    if (outcome.kind !== 'unknown' || child === null) return outcome
    return (await ownOutcome(child)) ?? outcome
  }
  return {
    calling,
    async settle() {
      if (made > 0) await tools.settle().catch(() => undefined)
    },
  }
}
