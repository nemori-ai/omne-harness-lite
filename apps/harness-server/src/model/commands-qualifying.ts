import type { Access } from '@omne-harness/legal-identity'
import type { CallAccess, Reply } from '@omne-harness/model-contract'
import type { ModelReadLease } from './qualification.ts'
import type { ModelCommands } from '@omne-harness/model-contract/provider'

const METHODS = [
  'admit',
  'scanPending',
  'loadRecovery',
  'loadControl',
  'loadOrigin',
  'loadRequest',
  'claim',
  'prepareDispatch',
  'recordMaterialization',
  'recordSend',
  'openReceiveWindow',
  'preserve',
  'recordLateFact',
  'prepareRetry',
  'decideRetry',
  'settle',
  'control',
  'recordPropagation',
  'acquireRead',
  'nextRead',
  'endRead',
  'handoff',
  'abandon',
  'confirmAccount',
  'advanceCleanup',
  'keepWarm',
  'releaseWarmth',
  'endKeepAlive',
  'query',
] as const satisfies readonly (keyof ModelCommands<unknown>)[]

type Listed = (typeof METHODS)[number]
type Missing = Exclude<keyof ModelCommands<unknown>, Listed | 'recall' | 'dispatches'>
const complete: Missing extends never ? true : Missing = true
void complete

export type Qualify = (access: Access<unknown>) => Promise<() => void>

type AnyMethod = (input: Access<unknown>) => Promise<unknown>

export function qualifyingCommands(
  inner: ModelCommands<unknown>,
  qualify: Qualify,
  qualifyRead: (access: Access<unknown>) => Promise<ModelReadLease>,
): ModelCommands<unknown> {
  const wrapped: Record<string, AnyMethod> = {}
  for (const name of METHODS) {
    const method = inner[name] as AnyMethod
    wrapped[name] = async input => {
      const release = await qualify(input)
      try {
        return await method.call(inner, input)
      } finally {
        release()
      }
    }
  }
  return Object.freeze({
    ...wrapped,
    ...qualifyingReads(inner, qualifyRead),
  }) as unknown as ModelCommands<unknown>
}

type QualifiedReads = Pick<ModelCommands<unknown>, 'recall' | 'dispatches'>

/** The two reads of the commands, each checked against the reader's qualification before and after. */
export function qualifyingReads(
  inner: QualifiedReads,
  qualifyRead: (access: Access<unknown>) => Promise<ModelReadLease>,
): QualifiedReads {
  async function read<T>(
    input: CallAccess<unknown>,
    action: 'inspect' | 'read-account',
    call: () => Reply<T>,
  ): Reply<T> {
    const lease = await qualifyRead(input)
    try {
      const resource = { kind: 'call' as const, call: input.call, consumer: null }
      const before = await lease.check(action, resource)
      if ('failure' in before) return before
      const result = await call()
      const after = await lease.check(action, resource)
      return 'failure' in after ? after : result
    } finally {
      lease.release()
    }
  }
  return Object.freeze({
    recall: (input: Parameters<QualifiedReads['recall']>[0]) =>
      read(input, 'inspect', () => inner.recall(input)),
    dispatches: (input: Parameters<QualifiedReads['dispatches']>[0]) =>
      read(input, 'read-account', () => inner.dispatches(input)),
  })
}
