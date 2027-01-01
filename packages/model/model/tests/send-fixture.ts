import { withoutProducts } from '../src/products.ts'
import { expect } from 'vitest'
import { createModelRuntime, type SendResources } from '@omne-harness/model'
import { createTestModelDependencies, type MemorySendSource } from '@omne-harness/model/testing'
import { createScriptedTransport } from '@omne-harness/model-contract/testing'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  type CredentialPort,
  type CredentialResolution,
  type ModelCommands,
  type SendDemand,
  type MaterializedTransport,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import type { WireRecord } from '@omne-harness/model-contract'
import { fixture, identity, instance, op, proof, unbox } from './memory-fixture.ts'

export const synthetic = 'synthetic-send-credential'
export const secrets: ReadonlyMap<string, string> = new Map([['apiKey', synthetic]])
export type Principal = ReturnType<typeof fixture>['principal']
export const signal = () => new AbortController().signal
export async function sendFixture(
  options: {
    tenant?: boolean
    credentials?: CredentialPort<Principal>
    registered?: boolean
    facts?: Parameters<typeof createScriptedTransport>[0]['facts']
    wire?: WireRecord
    scope?: TenantId
    configureSource?(source: MemorySendSource<Principal>): void
  } = {},
) {
  const f = fixture(options.scope)
  const originalRequest = structuredClone(f.admit.request)
  const request = options.tenant
    ? {
        ...originalRequest,
        suppliers: [
          {
            ...originalRequest.suppliers[0],
            credential: { layer: 'tenant' as const },
          },
        ] as const,
      }
    : originalRequest
  let sourceAuthorized = true
  const admit = { ...f.admit, request }
  const source: MemorySendSource<Principal> = {
    profile: structuredClone(request.profile),
    supplier: structuredClone(request.suppliers[0].adoption),
    provider: request.suppliers[0].provider,
    model: request.suppliers[0].model,
    official: true,
    current: () => ({ ok: { authorized: sourceAuthorized } }),
  }
  options.configureSource?.(source)
  const credentials: CredentialPort<Principal> =
    options.credentials ?? credentialPort(succeed(secrets))
  const assembly = createTestModelDependencies({
    ...f.options,
    start: '2026-10-19T00:00:00Z',
    maxWaiters: 2,
    maxQueued: 10,
    sends: [],
    sending: {
      credentials,
      sources: options.registered === false ? [] : [source],
    },
  })
  const provider = createModelRuntime(assembly.dependencies, {
    outputBatchBytes: 1024,
    outputBatchDelayMs: 0,
    observerBufferBytes: 1024,
    observerCheckIntervalMs: 25,
    resultPageTargetBytes: 128,
    readIdleMs: 1000,
  })
  unbox(await provider.runtime.calls.admit(admit))
  expect(
    await provider.driver.drive(
      { ...admit, operation: op('claim'), instance: instance(), continuity: proof(admit.call) },
      signal(),
    ),
  ).toMatchObject({ failure: { kind: 'unavailable', dependency: 'model-send' } })
  const recovery = unbox(await assembly.dependencies.commands.loadRecovery(admit))
  const dispatch = unbox(await provider.runtime.calls.dispatches(admit))[0]
  if (!dispatch || !recovery.execution) throw new Error('fixture prepared dispatch')
  const demand: SendDemand<Principal> = {
    ...admit,
    execution: recovery.execution,
    dispatch: dispatch.dispatch,
    supplier: dispatch.supplier,
    initiator: recovery.initiator,
  }
  const events: string[] = []
  const delivered: TransportFact[] = []
  let starts = 0,
    pulls = 0,
    returns = 0,
    acquired = 0
  let valueMatches = false,
    receivedSignal: AbortSignal | undefined
  let startThrows = false,
    streamThrows = false
  const releaseFailures = new Set<string>()
  const resources: SendResources<Principal> = {
    async acquire() {
      acquired += 1
      const transport = createScriptedTransport({
        receipt: {
          supplier: dispatch.supplier.adoption,
          representation: request.representation,
          payloadDigest: 'a'.repeat(64),
          ...(options.wire === undefined ? {} : { wire: options.wire }),
        },
        facts: options.facts ?? [
          { kind: 'block-open', index: 'one', mode: 'append', content: 'text' },
        ],
        ending: { kind: 'terminated', termination: { kind: 'completed', reason: 'stop' } },
        rejection: null,
      })
      let materialization: MaterializedTransport | undefined
      const close = async (name: string) => {
        events.push(name)
        if (releaseFailures.has(name)) throw new Error(synthetic)
      }
      return {
        ok: {
          transport: {
            async prepare(input, supplier, dispatch) {
              const prepared = await transport.transport.prepare(input, supplier, dispatch)
              if ('failure' in prepared) return prepared
              return {
                ok: {
                  async materialize(abort) {
                    const result = await prepared.ok.materialize(abort)
                    if ('failure' in result || !('start' in result.ok)) return result
                    materialization = { ...result.ok, close: () => close('materialized') }
                    return { ok: materialization }
                  },
                  close: () => close('prepared'),
                },
              }
            },
          },
          openWithCredential() {
            throw new Error('this fixture has no live binding')
          },
          startWithCredential(actual, value, abort) {
            valueMatches = value.get('apiKey') === synthetic && actual === materialization
            starts += 1
            receivedSignal = abort
            if (startThrows) throw new Error(synthetic)
            const stream = withoutProducts(actual.start(abort))
            const source = stream[Symbol.asyncIterator]()
            return {
              [Symbol.asyncIterator]() {
                return {
                  async next() {
                    pulls += 1
                    if (streamThrows) throw new Error(synthetic)
                    const result = await source.next()
                    if (!result.done) delivered.push(result.value)
                    return result
                  },
                  async return() {
                    returns += 1
                    return source.return ? source.return() : { done: true, value: undefined }
                  },
                }
              },
            }
          },
          release: () => close('resource'),
        },
      }
    },
  }
  const makeSender = (
    overrides: Partial<Parameters<typeof assembly.controls.send.createSender>[0]> = {},
  ) => assembly.controls.send.createSender({ resources, ...overrides })
  return {
    ...f,
    ...assembly,
    admit,
    request,
    source,
    credentials,
    provider,
    demand,
    resources,
    makeSender,
    events,
    delivered,
    releaseFailures,
    counts: () => ({ starts, pulls, returns, acquired, valueMatches, receivedSignal }),
    async additionalDemand(name = 'second') {
      const next = {
        ...admit,
        call: unbox(
          (await import('@omne-harness/model-contract')).decodeModelCallId(`mcall_${name}`),
        ),
        operation: op(`admit-${name}`),
      }
      unbox(await provider.runtime.calls.admit(next))
      expect(
        await provider.driver.drive(
          {
            ...next,
            operation: op(`claim-${name}`),
            instance: instance(name),
            continuity: proof(next.call),
          },
          signal(),
        ),
      ).toMatchObject({ failure: { kind: 'unavailable', dependency: 'model-send' } })
      const recovery = unbox(await assembly.dependencies.commands.loadRecovery(next))
      const dispatch = unbox(await assembly.dependencies.commands.dispatches(next))[0]
      if (!recovery.execution || !dispatch) throw new Error('additional prepared')
      return {
        ...next,
        execution: recovery.execution,
        dispatch: dispatch.dispatch,
        supplier: dispatch.supplier,
        initiator: recovery.initiator,
      }
    },
    throwStart: () => {
      startThrows = true
    },
    throwStream: () => {
      streamThrows = true
    },
    otherTenant: identity('6'),
    setSourceAuthorized: (value: boolean) => {
      sourceAuthorized = value
    },
  }
}
export function credentialPort(result: CredentialResolution): CredentialPort<Principal> {
  return {
    layerOf: () => fail({ kind: 'unavailable' }),
    resolve: () => result,
  }
}
export async function collect(facts: AsyncIterable<TransportFact>) {
  const all = []
  for await (const fact of facts) all.push(fact)
  return all
}
export type SendWriteMethod = 'recordMaterialization' | 'recordSend'
export function faultCommands(
  f: Awaited<ReturnType<typeof sendFixture>>,
  method: SendWriteMethod,
  effect: 'applied' | 'not-applied',
) {
  let injected = false
  const inputs: unknown[] = []
  const references: unknown[] = []
  let original:
    | { tenant: typeof f.tenant; call: typeof f.admit.call; operation: typeof f.admit.operation }
    | undefined
  const commands: ModelCommands<Principal> = { ...f.dependencies.commands }
  const wrap =
    <A extends Parameters<ModelCommands<Principal>[SendWriteMethod]>[0], T>(
      run: (input: A) => Promise<T>,
    ) =>
    async (input: A) => {
      inputs.push(structuredClone({ ...input, tenant: undefined }))
      references.push(input)
      if (!injected) {
        injected = true
        original = input
        f.controls.commands.injectUnknown({ ...input, method, effect })
      }
      return run(input)
    }
  if (method === 'recordMaterialization')
    commands.recordMaterialization = wrap(commands.recordMaterialization)
  if (method === 'recordSend') commands.recordSend = wrap(commands.recordSend)
  return {
    commands,
    inputs,
    references,
    reveal() {
      if (!original) throw new Error('write not observed')
      f.controls.commands.reveal({
        ...original,
        result: effect === 'applied' ? 'committed' : 'not-committed',
      })
    },
  }
}
