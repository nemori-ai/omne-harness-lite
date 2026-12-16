import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import type { ToolCallFaces } from '@omne-harness/tool-access'
import type { ToolFailure } from '@omne-harness/tool-contract'
import {
  createSlotReads,
  createSlotStreams,
  findOnSlots,
  localityKey,
  type Locality,
  type OutcomeRules,
  type SlotAccess,
  type SlotReads,
  type SlotStreams,
} from '../../locality/index.ts'
import { monotonicClock } from '../../shutdown.ts'

export const TOOL_CALL_READS_TOPIC = 'tool.call-reads'
export const TOOL_STREAMS_TOPIC = 'tool.streams'

type Op = 'current' | 'readResult' | 'readOutput' | 'children'
type Frame = Readonly<{ kind: string; reason?: string }>
type Faces = ToolCallFaces
type Fn = (input: never) => Promise<unknown>

/** A slot that never ran the call refuses it, or finds no state for its reference: the call is in another slot. */
export const TOOL_CALL_RULES: OutcomeRules<ToolFailure> = {
  absent: failure =>
    failure.kind === 'denied' || (failure.kind === 'invalid' && failure.field === 'reference'),
  passing: failure => failure.kind === 'unavailable' || failure.kind === 'commit-unknown',
  lost: diagnostic => ({ kind: 'unavailable', dependency: 'tool-slot-reads', diagnostic }),
}

const AWAY: ToolFailure = {
  kind: 'unavailable',
  dependency: 'toolRuntime',
  diagnostic: 'not-provided',
}
const STALE = (first: unknown): boolean =>
  (first as Frame).kind === 'ended' && (first as Frame).reason === 'stale-stream'
const noPositions = (table: unknown): boolean =>
  ((table as { positions?: readonly unknown[] }).positions ?? []).length === 0

/** The reads of one call this slot answers, from its own runtime. */
function opsOf(
  local: () => Faces | undefined,
): Readonly<Record<Op, (input: SlotAccess) => Promise<unknown>>> {
  const run = async (pick: (faces: Faces) => Fn | undefined, input: unknown) => {
    const faces = local()
    const read = faces === undefined ? undefined : pick(faces)
    return read === undefined ? { failure: AWAY } : read(input as never)
  }
  return {
    current: ({ principal, tenant, ...rest }) =>
      run(f => (i => f.instances.current(i)) as Fn, {
        access: { principal, tenant },
        reference: rest['reference'],
      }),
    readResult: input => run(f => (i => f.queries.readResult(i)) as Fn, input),
    readOutput: input => run(f => (i => f.queries.readOutput(i)) as Fn, input),
    children: input =>
      run(f => {
        const table = f.children()
        return table === undefined ? undefined : ((i => table.table(i)) as Fn)
      }, input),
  }
}

/** The reads of a call by its reference, made on the slot that ran it; one process alone reads here. */
export function toolCallFacesOnSlots(
  ctx: Context,
  local: () => Faces | undefined,
): () => Faces | undefined {
  const held: { reads?: SlotReads<Op>; streams?: SlotStreams } = {}
  const ops = opsOf(local)
  ctx.inject([localityKey], function toolCallSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    const verifier = () => child.get(principalVerifierKey, false) ?? undefined
    const issuer = () => child.get(principalIssuerKey, false) ?? undefined
    child.effect(() => {
      const reads = createSlotReads<Op>({
        locality,
        topic: TOOL_CALL_READS_TOPIC,
        verifier,
        issuer,
        ops,
      })
      const streams = createSlotStreams({
        locality,
        topic: TOOL_STREAMS_TOPIC,
        verifier,
        issuer,
        open: ({ principal, tenant, ...rest }, signal) => {
          const faces = local()
          if (faces === undefined)
            return (async function* () {
              yield { kind: 'ended', reason: 'unavailable' }
            })()
          return faces.observation.observe({
            ref: rest['ref'] as never,
            access: { principal, tenant } as never,
            signal,
          })
        },
        notHere: STALE,
        lost: () => ({ kind: 'ended', reason: 'unavailable' }),
        now: monotonicClock.now,
      })
      Object.assign(held, { reads, streams })
      return () => {
        if (held.reads === reads) Object.assign(held, { reads: undefined, streams: undefined })
        reads.withdraw()
        streams.withdraw()
      }
    }, 'tool-access.call-slots')
  })
  const find = (op: Op, input: unknown, empty?: (value: unknown) => boolean) =>
    findOnSlots(
      { reads: held.reads, op, rules: TOOL_CALL_RULES },
      input as SlotAccess,
      access => ops[op](access) as never,
      empty,
    ) as never
  return () => {
    const faces = local()
    if (faces === undefined) return undefined
    const flat = (input: { access: object; reference: unknown }) => ({
      ...input.access,
      reference: input.reference,
    })
    return {
      instances: { current: input => find('current', flat(input)) },
      queries: {
        readResult: input => find('readResult', input),
        readOutput: input => find('readOutput', input),
      },
      children: () =>
        faces.children() === undefined
          ? undefined
          : { table: input => find('children', input, noPositions) },
      observation: {
        observe: input =>
          held.streams === undefined
            ? faces.observation.observe(input)
            : (held.streams.observe(
                { ...input.access, ref: input.ref } as SlotAccess,
                input.signal,
              ) as ReturnType<Faces['observation']['observe']>),
      },
    }
  }
}
