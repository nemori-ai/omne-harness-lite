import { accountCodec, organizationCodec, tenant as tenantOf } from '@omne-harness/legal-identity'
import {
  createModelRuntime,
  createNoResendRetryPolicy,
  verifyRetryDecision,
  type SendResources,
} from '@omne-harness/model'
import { createTestModelDependencies } from '@omne-harness/model/testing'
import {
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  decodeProviderName,
  type ModelFailure,
  type ModelProfile,
  type ProfileResolution,
  type Supplier,
} from '@omne-harness/model-contract'
import {
  requestRepresentation,
  type JobHandle,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import { createFalFamily, FAL_OWNER, FAL_RECORDS } from '@omne-harness/pi-ai-fal'
import { composeFamilies } from '@omne-harness/pi-ai-transport'
import { createScriptedTransport } from '@omne-harness/model-contract/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createGenerationPreparation } from '../src/generation-preparation.ts'

// The deadline of an upstream job runs from the moment its request leaves; the wait before that is
// bounded by its own limit (generation-call.md, the deadline of a call).
const T0 = '2026-12-03T03:00:00.000Z'
const DEADLINE_MS = 600_000
const SEND_WITHIN_MS = 900_000
const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString()

function ok<T>(value: { ok: T } | { failure: unknown }): T {
  if ('ok' in value) return value.ok
  throw new Error(`refused: ${JSON.stringify(value.failure)}`)
}
const organization = organizationCodec.parse('org_00000000000000000000000002')
const account = accountCodec.parse('acc_00000000000000000000000002')
if (!organization.ok || !account.ok) throw new Error('no tenant for the tests')
const tenant = tenantOf(organization.value, account.value)
const adoption = (name: string, digit: string) => ({
  owner: 'tests',
  name,
  revision: '1',
  digest: digit.repeat(64),
})
const SOURCE = adoption('model-tools', '2')
const OPENROUTER = ok(decodeProviderName('openrouter'))
const SUPPLIER = { adoption: adoption('supplier', '5'), provider: OPENROUTER, model: 'lab/film' }
const PROFILE: ModelProfile<'generation'> = {
  identity: { scope: { kind: 'factory' }, kind: 'generation', route: 'lab/film' },
  adoption: adoption('lab/film', '4'),
  revision: '1' as never,
  updatedAt: '2026-12-03T00:00:00Z',
  availability: 'active',
  definition: {
    kind: 'generation',
    suppliers: [SUPPLIER],
    fallback: false,
    input: ['text'],
    output: ['video'],
    retryPolicy: adoption('retry', '3'),
    maxProducts: '1',
    parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength: '40' } }],
  },
}
const RESOLVED: ProfileResolution = {
  kind: 'resolved',
  profile: PROFILE,
  source: adoption('profiles', '6') as never,
  selectable: true,
  reasons: [],
  credential: 'available',
  shadowed: [],
}
const JOB: JobHandle = {
  id: 'job-film-17',
  poll: 'https://queue.fal.run/jobs/job-film-17/status',
  result: 'https://queue.fal.run/jobs/job-film-17',
  cancel: 'https://queue.fal.run/jobs/job-film-17/cancel',
}
const CONSUMER = 'generation-deadline-consumer'
const EVIDENCE = adoption('generation-deadline', '7')

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => {
    resolve = done
  })
  return { promise, resolve }
}
async function until(check: () => boolean, label: string): Promise<void> {
  for (let turn = 0; turn < 5000; turn++) {
    if (check()) return
    await new Promise(resolve => setImmediate(resolve))
  }
  throw new Error(`never reached: ${label}`)
}

/** One generation call through the preparation and the runtime; its send waits at the gate until it is let through. */
function world(
  over: Readonly<{ supplier?: typeof SUPPLIER; acquire?: SendResources<unknown>['acquire'] }> = {},
) {
  const supplier = over.supplier ?? SUPPLIER
  const principal = Object.freeze({ subject: 'generation-deadline' })
  const call = ok(decodeModelCallId('mcall_generation-deadline'))
  const instance = ok(decodeModelInstanceId('minst_generation-deadline'))
  const operation = (name: string) => ok(decodeModelOperationId(`mop_${name}-generation-deadline`))
  const proof = (record: string) => ({
    owner: 'host',
    record,
    revision: '1',
    digest: '1'.repeat(64),
  })
  const unavailable = (): { failure: ModelFailure } => ({
    failure: { kind: 'unavailable', dependency: 'generation-deadline', diagnostic: 'not-supplied' },
  })
  const memory = createTestModelDependencies<typeof principal>({
    start: T0,
    maxWaiters: 16,
    maxQueued: 8,
    sends: [],
    owners: [{ consumerOwner: CONSUMER, work: { kind: 'exempt' }, evidence: EVIDENCE }],
    limits: {
      scanPageCalls: 8,
      resultPageParts: 8,
      resultPageTargetBytes: 4096,
      readIdleMs: 1000,
      unacknowledgedResults: 10,
    },
    authority: {
      authorize: ({ access, action }) =>
        access.principal === principal
          ? { ok: { owner: 'identity', subject: principal.subject, revision: '1' } }
          : { failure: { kind: 'denied', action } },
      execution: () => ({ ok: { owner: 'host', subject: 'channel', revision: '1' } }),
    },
    evidence: [
      {
        adoption: EVIDENCE,
        continuity: given =>
          given.source.owner === 'host' && given.source.record === call
            ? { ok: given.source }
            : unavailable(),
        materialization: given => ({ ok: proof(`${given.call}/${given.dispatch}`) }),
        receive: unavailable,
        lateFact: unavailable,
        retry: verifyRetryDecision,
        handoff: unavailable,
      },
    ],
    sending: {
      credentials: {
        layerOf: () => ({ failure: { kind: 'unavailable' } }),
        resolve: () => ({ ok: new Map([['apiKey', 'synthetic']]) }),
      },
      sources: [
        {
          profile: PROFILE.adoption,
          supplier: supplier.adoption,
          provider: supplier.provider,
          model: supplier.model,
          official: true,
          current: () => ({ ok: { authorized: true } }),
        },
      ],
    },
  })
  const gate = deferred()
  const upstream = { acquired: 0, starts: 0, asks: 0, cancels: [] as string[] }
  const resources: SendResources<typeof principal> = {
    async acquire(demand) {
      upstream.acquired++
      if (over.acquire !== undefined) return over.acquire(demand)
      await gate.promise
      const script = createScriptedTransport({
        receipt: {
          supplier: demand.supplier.adoption,
          representation: requestRepresentation(demand.request),
          payloadDigest: 'a'.repeat(64),
        },
        facts: [],
        ending: { kind: 'terminated', termination: { kind: 'completed', reason: 'stop' } },
        rejection: null,
      })
      return {
        ok: {
          transport: script.transport,
          openWithCredential() {
            throw new Error('no live binding here')
          },
          startWithCredential() {
            upstream.starts++
            const submitted: TransportFact = { kind: 'submitted', job: JOB }
            return (async function* () {
              yield submitted
            })()
          },
          async release() {},
        },
      }
    },
    async follow() {
      upstream.asks++
      return { kind: 'running' }
    },
    async cancelJob({ job }) {
      upstream.cancels.push(job.id)
      return 'requested'
    },
  }
  const provider = createModelRuntime(
    {
      ...memory.dependencies,
      send: memory.controls.send.createSender({ resources }),
      retry: createNoResendRetryPolicy(),
    },
    {
      outputBatchBytes: 1024,
      outputBatchDelayMs: 0,
      observerBufferBytes: 4096,
      observerCheckIntervalMs: 25,
      resultPageTargetBytes: 4096,
      readIdleMs: 1000,
      jobFollowIntervalMs: 1000,
    },
  )
  const preparation = createGenerationPreparation<typeof principal>({
    profiles: {
      resolve: async () => ({
        ok: {
          ...RESOLVED,
          profile: { ...PROFILE, definition: { ...PROFILE.definition, suppliers: [supplier] } },
        },
      }),
    } as never,
    supplierOf: ({ supplier }) => ({
      ok: { ...supplier, credential: { layer: 'official' } } as never,
    }),
    now: () => memory.dependencies.clock.now(),
    deadlineMs: DEADLINE_MS,
    sendWithinMs: SEND_WITHIN_MS,
  })
  const access = { principal, tenant }
  const stop = new AbortController()
  let ended: unknown
  return {
    gate,
    upstream,
    clock: memory.controls.clock,
    ended: () => ended,
    /** Prepares the call now, admits it and starts to drive it; the drive goes on in the background. */
    async begin() {
      const request = ok(
        await preparation.prepare({
          principal,
          tenant,
          model: 'lab/film',
          parameters: { prompt: 'the seventeenth shot' },
          source: SOURCE,
        }),
      )
      ok(
        await provider.runtime.calls.admit({
          ...access,
          call,
          operation: operation('admit'),
          request,
          consumer: { owner: CONSUMER, work: 'work', position: 'shot-17', purpose: 'film' },
        }),
      )
      void this.drive()
    },
    async drive() {
      ended = await provider.driver.drive(
        { ...access, call, instance, operation: operation('claim'), continuity: proof(call) },
        stop.signal,
      )
    },
    async dispatch() {
      const [record] = ok(await provider.runtime.calls.dispatches({ ...access, call }))
      return record
    },
    async state() {
      return ok(await memory.dependencies.commands.loadRecovery({ ...access, call })).state
    },
    stop: () => stop.abort(),
  }
}

describe('the deadline of a generation job', () => {
  const opened: ReturnType<typeof world>[] = []
  afterEach(() => {
    for (const each of opened.splice(0)) {
      each.gate.resolve()
      each.stop()
    }
  })

  it('runs from the send: a job held in the host until just before the old deadline is still followed past it', async () => {
    const w = world()
    opened.push(w)
    await w.begin()
    await until(() => w.upstream.acquired === 1, 'the send waits at the gate')
    w.clock.advanceTo(at(DEADLINE_MS - 1000))
    w.gate.resolve()
    await until(() => w.clock.pending() >= 1, 'the job is submitted and waits to be followed')
    expect(w.upstream.starts).toBe(1)
    w.clock.advanceTo(at(DEADLINE_MS + 1000))
    await until(() => w.upstream.asks >= 1, 'the job is followed once')
    await until(
      () => w.clock.pending() >= 1 || w.ended() !== undefined,
      'the follow goes on or the call ends',
    )
    expect(w.upstream.cancels).toEqual([])
    expect((await w.dispatch())?.terminal).toBeNull()
  })

  it('ends a request held past the send limit as not sent, and sends nothing upstream', async () => {
    const w = world()
    opened.push(w)
    await w.begin()
    await until(() => w.upstream.acquired === 1, 'the send waits at the gate')
    w.clock.advanceTo(at(SEND_WITHIN_MS + 1000))
    w.gate.resolve()
    await until(
      () => w.ended() !== undefined || w.upstream.starts > 0,
      'the call ends or its request leaves',
    )
    expect(w.upstream.starts).toBe(0)
    expect(w.ended()).toEqual({ ok: undefined })
    const fault = { cause: 'upstream-unavailable', diagnostic: 'send-deadline' }
    expect(await w.dispatch()).toMatchObject({
      send: 'not-sent',
      terminal: { kind: 'failed', fault },
    })
    expect(await w.state()).toMatchObject({
      phase: 'settled',
      settlement: { termination: { kind: 'failed', fault } },
    })
  })

  it('ends a call whose resources are never at hand once its send limit is past, asking for them no more', async () => {
    const w = world({
      acquire: async () => ({
        failure: { kind: 'unavailable', dependency: 'uploads', diagnostic: 'away' },
      }),
    })
    opened.push(w)
    await w.begin()
    await until(() => w.ended() !== undefined, 'the first drive answers')
    expect(w.ended()).toMatchObject({ failure: { kind: 'unavailable', diagnostic: 'away' } })
    await w.drive()
    expect((await w.dispatch())?.terminal).toBeNull()
    const asked = w.upstream.acquired
    w.clock.advanceTo(at(SEND_WITHIN_MS + 1000))
    await w.drive()
    expect(w.ended()).toEqual({ ok: undefined })
    expect(w.upstream).toMatchObject({ acquired: asked, starts: 0 })
    const fault = { cause: 'upstream-unavailable', diagnostic: 'send-deadline' }
    expect(await w.dispatch()).toMatchObject({
      send: 'not-sent',
      terminal: { kind: 'failed', fault },
    })
    expect(await w.state()).toMatchObject({
      phase: 'settled',
      settlement: { termination: { kind: 'failed', fault } },
    })
  })

  it('ends a call formed on a record an upgrade has replaced, at once and without a send', async () => {
    const families = composeFamilies([createFalFamily()])
    const [record] = FAL_RECORDS
    if (record === undefined) throw new Error('no record')
    const w = world({
      supplier: {
        adoption: { ...adoption(record.name, '8'), owner: FAL_OWNER, revision: 'old' },
        provider: ok(decodeProviderName(record.route.provider)),
        model: record.route.model,
      },
      acquire: async demand => ({
        ok: {
          transport: {
            async prepare(_request: unknown, supplier: Supplier) {
              return families.acquire(supplier, new AbortController().signal)
            },
          } as never,
          openWithCredential: () => {
            throw new Error(`${demand.dispatch} is not sent`)
          },
          startWithCredential: () => {
            throw new Error(`${demand.dispatch} is not sent`)
          },
          async release() {},
        },
      }),
    })
    opened.push(w)
    await w.begin()
    await until(() => w.ended() !== undefined, 'the drive ends')
    expect(w.ended()).toEqual({ ok: undefined })
    const fault = { cause: 'profile-withdrawn' }
    expect(await w.dispatch()).toMatchObject({
      send: 'not-sent',
      terminal: { kind: 'failed', fault },
    })
    expect(await w.state()).toMatchObject({
      phase: 'settled',
      settlement: { termination: { kind: 'failed', fault } },
    })
  })
})
