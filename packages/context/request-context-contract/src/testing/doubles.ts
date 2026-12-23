import type * as M from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  CompactionPolicyPort,
  RepresentationPolicyPort,
  CompactionPolicy,
  RepresentationPolicyConfig,
} from '../ports.js'
import { canonical, digest } from '../internal.js'
import { modalityOfBlock } from '../representation.js'

const FILE_ORDER = ['original', 'derived', 'transcript'] as const
export type MeterScript = (
  input: Parameters<M.ModelInputMeter['measure']>[0],
) =>
  | Outcome<M.RequestBudget, M.TransportFailure>
  | Promise<Outcome<M.RequestBudget, M.TransportFailure>>
export interface ScriptedInputMeter extends M.ModelInputMeter {
  readonly durability: 'none'
  calls(): number
}
export function createScriptedInputMeter(
  basis: M.ModelCountingBasis,
  script: MeterScript,
): ScriptedInputMeter {
  let count = 0
  return {
    durability: 'none',
    basis,
    calls: () => count,
    async measure(input) {
      count++
      return script(input)
    },
  }
}
export type PreparationCall = Readonly<{
  principal: unknown
  lineage: M.PreparationLineage | undefined
  assembled: readonly M.AssembledContent[]
  unfinished: readonly boolean[]
}>
export type PreparationScript = Readonly<{
  meter: M.ModelInputMeter
  plan?: (
    input: Parameters<M.ModelRequestRules['plan']>[0],
  ) => ReturnType<M.ModelRequestRules['plan']>
  acquire?: () => M.ModelFailure | null
  release?: () => Readonly<{ failure?: Extract<M.ModelFailure, { kind: 'unavailable' }> }>
  /** What is known of the entry a call left; absent: nothing of any call reads. */
  continued?: (call: M.ModelCallId) => M.ContinuedEntryFacts | null
}>
export interface ScriptedPreparationResources<P> extends M.ModelPreparationResources<P> {
  readonly durability: 'none'
  calls(): readonly PreparationCall[]
  outstanding(): number
}
/** A measurement of what continues a call tells of the entry that call left, where the script knows it. */
function telling(script: PreparationScript, lineage?: M.PreparationLineage): M.ModelInputMeter {
  const call = lineage?.continues
  const entry = call === undefined ? null : (script.continued?.(call) ?? null)
  if (entry === null) return script.meter
  return {
    ...script.meter,
    async measure(input) {
      const measured = await script.meter.measure(input)
      return 'ok' in measured ? { ok: { ...measured.ok, continued: entry } } : measured
    },
  }
}
export function createScriptedPreparationResources<P>(
  script: PreparationScript,
): ScriptedPreparationResources<P> {
  const calls: PreparationCall[] = []
  let open = 0
  return {
    durability: 'none',
    calls: () => calls,
    outstanding: () => open,
    async acquire(input) {
      const refused = script.acquire?.() ?? null
      if (refused !== null) return { failure: refused }
      const seen: M.AssembledContent[] = []
      const unfinished: boolean[] = []
      calls.push({
        principal: input.principal,
        lineage: input.lineage,
        assembled: seen,
        unfinished,
      })
      open++
      const plan =
        script.plan ??
        ((value: Parameters<M.ModelRequestRules['plan']>[0]) => ({
          ok: {
            parameters: [],
            representation: {
              kind: 'materialized' as const,
              adoption: value.assembled.representation,
              tokenInput: { kind: 'string' as const, value: canonical(value.assembled.messages) },
              media: [],
              requestBytes: String(Buffer.byteLength(canonical(value.assembled))),
            },
          },
        }))
      const bindings = input.profile.definition.suppliers.map(supplier => ({
        supplier: { ...supplier, credential: { layer: 'official' as const } },
        rules: {
          plan(value: Parameters<M.ModelRequestRules['plan']>[0]) {
            seen.push(value.assembled)
            unfinished.push(value.unfinished === true)
            return plan(value)
          },
        },
        meter: telling(script, input.lineage),
      }))
      const [first, ...rest] = bindings
      if (first === undefined)
        return {
          failure: { kind: 'unavailable', dependency: 'profile', diagnostic: 'No supplier' },
        }
      return {
        ok: {
          bindings: [first, ...rest],
          async release() {
            open--
            return script.release?.() ?? {}
          },
        },
      }
    },
  }
}
export const FIXTURE_COMPACTION_POLICY: CompactionPolicy = Object.freeze({
  triggerPercent: null,
  headroomTokens: null,
} as const)
export const FIXTURE_REPRESENTATION_CONFIG: RepresentationPolicyConfig = Object.freeze({
  preferences: {
    text: ['original', 'derived', 'transcript'],
    image: ['original', 'derived', 'transcript'],
    voice: ['original', 'derived', 'transcript'],
  },
} as const)
const identity = {
  owner: 'request-context-contract/testing',
  name: 'fixture',
  revision: '1',
  digest: 'fixture',
}
export function createScriptedCompactionPolicy(
  config: CompactionPolicy = FIXTURE_COMPACTION_POLICY,
): CompactionPolicyPort & Readonly<{ durability: 'none' }> {
  return {
    durability: 'none',
    identity,
    config,
    configDigest: () => digest(config),
  }
}
export function createScriptedRepresentationPolicy(
  config: RepresentationPolicyConfig = FIXTURE_REPRESENTATION_CONFIG,
): RepresentationPolicyPort & Readonly<{ durability: 'none' }> {
  return {
    durability: 'none',
    identity,
    config,
    choose({ block, available }) {
      const modality = modalityOfBlock(block)
      const known = modality === 'text' || modality === 'image' || modality === 'voice'
      const order = known ? config.preferences[modality] : FILE_ORDER
      return order.find(option => available.includes(option)) ?? 'none'
    },
  }
}
