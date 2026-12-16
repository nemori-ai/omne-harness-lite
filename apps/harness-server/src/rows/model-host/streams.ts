import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import type {
  ModelFailure,
  ModelInvocationRef,
  ModelStreamSelection,
  Reply,
} from '@omne-harness/model-contract'
import type { ModelStreamsBetween } from '@omne-harness/model-host-local/cordis'
import type { StreamRef } from '@omne-harness/stream-arrival'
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
import { MODEL_SLOT_RULES } from '../../model/slot-reads.ts'
import { monotonicClock } from '../../shutdown.ts'

export const MODEL_STREAM_CURRENT_TOPIC = 'model.stream-current'
export const MODEL_STREAMS_TOPIC = 'model.streams'

type Frame = Readonly<{ kind: string; reason?: string }>
type Current = SlotAccess & Readonly<{ reference: ModelInvocationRef }>

/** A slot that never accepted the call finds no state for its reference: the call is in another slot. */
const STREAM_RULES: OutcomeRules<ModelFailure> = {
  ...MODEL_SLOT_RULES,
  absent: failure =>
    MODEL_SLOT_RULES.absent(failure) ||
    (failure.kind === 'invalid' && failure.field === 'reference'),
}

const STALE = (first: unknown): boolean =>
  (first as Frame).kind === 'ended' && (first as Frame).reason === 'stale-stream'

/** A call streams on the slot that runs it: its selection and its frames are read there, wherever the session is now. */
export function modelStreamsCrossing(): ModelStreamsBetween {
  return (local, ctx) => {
    const held: { reads?: SlotReads<'current'>; streams?: SlotStreams } = {}
    const here = (input: Current): Reply<ModelStreamSelection> =>
      local.references.current({
        access: { principal: input.principal, tenant: input.tenant },
        reference: input.reference,
      })
    ctx.inject([localityKey], function modelStreamsSlots(child) {
      const locality = child.get(localityKey) as Locality
      if (locality.selfSlot() === undefined) return
      const verifier = () => child.get(principalVerifierKey, false) ?? undefined
      const issuer = () => child.get(principalIssuerKey, false) ?? undefined
      child.effect(() => {
        const reads = createSlotReads<'current'>({
          locality,
          topic: MODEL_STREAM_CURRENT_TOPIC,
          verifier,
          issuer,
          ops: { current: input => here(input as Current) },
        })
        const streams = createSlotStreams({
          locality,
          topic: MODEL_STREAMS_TOPIC,
          verifier,
          issuer,
          open: (input, signal) =>
            local.observation.observe({
              ref: input['ref'] as StreamRef,
              access: { principal: input.principal, tenant: input.tenant },
              signal,
            }),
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
      }, 'model-host.stream-slots')
    })
    return {
      references: {
        current: input =>
          findOnSlots(
            { reads: held.reads, op: 'current', rules: STREAM_RULES },
            { ...input.access, reference: input.reference } as Current,
            access => here(access as Current),
          ),
      },
      observation: {
        observe: input =>
          held.streams === undefined
            ? local.observation.observe(input)
            : (held.streams.observe(
                { ...input.access, ref: input.ref } as SlotAccess,
                input.signal,
              ) as ReturnType<typeof local.observation.observe>),
      },
    }
  }
}
