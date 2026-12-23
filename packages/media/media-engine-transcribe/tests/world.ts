import { judgeContentBlock } from '@omne-harness/content-block'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import type { EngineInput, Uploads } from '@omne-harness/media-contract'
import {
  resolveModelInvocationRef,
  type FixedModelRequest,
  type GenerationModelRequest,
  type ModelFailure,
  type ModelRuntime,
  type ResultPart,
  type Settlement,
} from '@omne-harness/model-contract'
import type { ModelGenerationPreparation } from '@omne-harness/model-contract/provider'
import type { TranscriptionPorts } from '@omne-harness/media-engine-transcribe'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
export const TENANT = tenant(organization.value, account.value)
export const ASKER = Object.freeze({ subject: 'who asks for the conversion' })
export const PRINCIPAL = Object.freeze({ subject: 'the work of the session' })
export const referenceOf = (key: string, mediaType: string, bytes: number) => ({
  storage: 'local',
  key,
  mediaType,
  bytes: String(bytes),
  digest: `sha256:${'0'.repeat(64)}`,
})

export function inputOf(
  given: Readonly<{
    mediaType?: string
    parameters?: Readonly<Record<string, unknown>>
    signal?: AbortSignal
  }> = {},
): EngineInput {
  const { mediaType = 'audio/wav', parameters = {} } = given
  return {
    access: { tenant: TENANT, principal: ASKER },
    media: {
      reference: referenceOf('medium-1', mediaType, 8),
      mediaType,
      bytes: 8,
      open() {
        throw new Error('the engine reads no bytes of a medium it can name')
      },
    },
    parameters,
    signal: given.signal ?? new AbortController().signal,
  }
}

type Runtime = Pick<ModelRuntime<unknown>, 'calls' | 'consumption'>
type Asked<S extends keyof Runtime, K extends keyof Runtime[S]> = Runtime[S][K] extends (
  input: infer I,
  ...rest: never[]
) => unknown
  ? I
  : never
type Call = {
  request: FixedModelRequest
  consumer: unknown
  looks: number | null
  termination: Settlement['termination']
  pages: ResultPart[][]
  acknowledged: { result: unknown; evidence: unknown }[]
}
export const words = (text: string): ResultPart[] => {
  const shown = { toHuman: true, toModel: true }
  const judged = judgeContentBlock({ id: 'words-1', visibility: shown, kind: 'text', text })
  if ('rejected' in judged) throw new Error('illegal words')
  return [{ kind: 'sealed', block: judged.ok, trims: [] }]
}
const AWAY = { failure: { kind: 'unavailable', dependency: 'test', diagnostic: 'away' } } as const

const callOf = (reference: unknown, admissions: ReadonlyMap<string, string>): string => {
  const parts = resolveModelInvocationRef(reference, TENANT)
  if ('failure' in parts) throw new Error('the reference names no call of this tenant')
  const call = String(parts.ok.call)
  return admissions.get(call) === String(parts.ok.admission) ? call : 'no-such-admission'
}

/** A Model that keeps calls by their id and settles them as a test tells it to; a cancelled call settles at the next look. */
export function world() {
  const calls = new Map<string, Call>()
  const admissions = new Map<string, string>()
  const log: string[] = []
  const prepared: Parameters<ModelGenerationPreparation<unknown>['prepare']>[0][] = []
  const uploaded: { mediaType: string; parts: Uint8Array[]; digest: string }[] = []
  const state = {
    time: 0,
    modelAway: false,
    preparationAway: false,
    work: { principal: PRINCIPAL as unknown, session: 'session-1' as string | null } as
      | { principal: unknown; session: string | null }
      | undefined,
    refuse: new Map<'prepare' | 'admit' | 'inspect' | 'beginRead' | 'readNext', ModelFailure>(),
    /** The step of an upload the custody refuses. */
    refuseUpload: null as 'begin' | 'append' | 'commit' | null,
    onWait: () => {},
    next: {
      looks: 0 as number | null,
      termination: { kind: 'completed', reason: 'stop' } as Settlement['termination'],
      pages: [words('  今天下午三点开会。 ')] as ResultPart[][],
    },
  }
  const refusal = (step: 'prepare' | 'admit' | 'inspect' | 'beginRead' | 'readNext') => {
    const failure = state.refuse.get(step)
    return failure === undefined ? null : { failure }
  }
  const settlementOf = (call: Call) =>
    ({ version: 'v1', termination: call.termination, cursor: 'c1', source: {} }) as never
  const reading = (call: Call, at: number) => ({
    kind: 'reading',
    page: {
      parts: call.pages[at] ?? [],
      next: at + 1 < call.pages.length ? String(at + 1) : null,
      settlement: settlementOf(call),
    },
  })
  const model = {
    calls: {
      async inspect(input: Asked<'calls', 'inspect'>) {
        log.push('inspect')
        const refused = refusal('inspect')
        if (refused !== null) return refused
        const call = calls.get(callOf(input.reference, admissions))
        if (call === undefined) return { ok: { kind: 'not-accepted' } }
        const phase = call.looks === 0 ? 'settled' : 'running'
        if (call.looks !== null && call.looks > 0) call.looks -= 1
        return { ok: { kind: 'found', state: { phase, settlement: settlementOf(call) } } }
      },
      async admit(input: Asked<'calls', 'admit'>) {
        log.push('admit')
        admissions.set(String(input.call), String(input.operation))
        const { request, consumer } = input
        const refused = refusal('admit')
        if (refused === null || refused.failure.kind === 'commit-unknown')
          calls.set(String(input.call), {
            request,
            consumer,
            acknowledged: [],
            ...structuredClone(state.next),
          })
        return refused ?? { ok: {} }
      },
      async cancel(input: Asked<'calls', 'cancel'>) {
        log.push('cancel')
        const call = calls.get(String(input.call))
        if (call !== undefined) {
          call.looks = 0
          call.termination = { kind: 'interrupted', control: input.operation }
        }
        return { ok: {} }
      },
    },
    consumption: {
      async beginRead(input: Asked<'consumption', 'beginRead'>) {
        log.push('beginRead')
        const call = calls.get(callOf(input.reference, admissions))
        if (call === undefined) return AWAY
        return (
          refusal('beginRead') ?? {
            ok: { kind: 'started', read: 'read-1', value: reading(call, 0) },
          }
        )
      },
      async readNext(input: Asked<'consumption', 'readNext'>) {
        log.push('readNext')
        const call = calls.get(String(input.call))
        if (call === undefined) return AWAY
        return refusal('readNext') ?? { ok: reading(call, Number(input.after)) }
      },
      async closeRead() {
        log.push('closeRead')
        return { ok: { kind: 'ended', reason: 'closed' } }
      },
      async acknowledge(input: Asked<'consumption', 'acknowledge'>) {
        log.push('acknowledge')
        const { result, evidence } = input
        calls.get(String(input.call))?.acknowledged.push({ result, evidence })
        return { ok: {} }
      },
    },
  } as unknown as Runtime
  const preparation: ModelGenerationPreparation<unknown> = {
    async prepare(input) {
      log.push('prepare')
      prepared.push(input)
      return (
        refusal('prepare') ?? { ok: { kind: 'generation' } as unknown as GenerationModelRequest }
      )
    },
  }
  const unavailable = { failure: { kind: 'unavailable', dependency: 'store' } } as const
  const uploads: Pick<Uploads, 'begin' | 'append' | 'commit'> = {
    async begin({ upload, mediaType }) {
      if (state.refuseUpload === 'begin') return unavailable
      uploaded.push({ mediaType, parts: [], digest: '' })
      return { ok: { kind: 'uploading', ticket: { upload, nextSequence: 0, partBytes: 3 } } }
    },
    async append({ sequence, part }) {
      if (state.refuseUpload === 'append') return unavailable
      uploaded.at(-1)?.parts.push(part)
      return { ok: { nextSequence: sequence + 1 } }
    },
    async commit({ digest }) {
      if (state.refuseUpload === 'commit') return unavailable
      Object.assign(uploaded.at(-1) ?? {}, { digest })
      return { ok: { ref: referenceOf('staged-1', 'audio/wav', 8), facts: { kind: 'file' } } }
    },
  }
  const ports: TranscriptionPorts<unknown> = {
    model: () => (state.modelAway ? undefined : model),
    preparation: () => (state.preparationAway ? undefined : preparation),
    uploads: () => uploads,
    workOf: () => state.work,
    pollMs: 10,
    letGoMs: 100,
    now: () => state.time,
    wait: async ms => {
      state.time += ms
      state.onWait()
    },
  }
  const only = (): Call => {
    const [call, ...more] = [...calls.values()]
    if (call === undefined || more.length > 0) throw new Error(`${String(calls.size)} calls`)
    return call
  }
  return { ports, calls, log, prepared, uploaded, state, only }
}
