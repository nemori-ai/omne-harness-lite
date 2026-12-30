import { randomUUID } from 'node:crypto'
import { commitAnswer, type DomainRef, type SqlStorage } from '@omne-harness/sql-contract'
import { equal, json, operationKey } from './encoding.ts'
import {
  HitlSqlBindingSchema,
  TERMINAL_HANDLER,
  TERMINAL_PARTICIPANT,
  TERMINAL_PROTOCOL,
  terminalSchema,
  type HitlSqlBinding,
  type HitlSqlTerminal,
} from './terminal-schema.ts'

/** The reason names the storage and what it said, so that a log tells a full queue from a broken domain. */
export type HitlStorageUnavailable = Readonly<{ kind: 'unavailable'; reason: string }>
export const storageUnavailable = (said: string): HitlStorageUnavailable => ({
  kind: 'unavailable',
  reason: `storage: ${said}`,
})

export type HitlSqlTerminalResult =
  | Readonly<{ kind: 'terminal'; terminal: HitlSqlTerminal }>
  | Readonly<{ kind: 'absent' | 'conflict' }>
  | HitlStorageUnavailable
export type HitlSqlTerminalOptions = Readonly<{
  storage: SqlStorage
  domain: DomainRef
  combinationVersion: string
  manifestDigest: string
}>

/** Trusted assembly capability; application services must authenticate their caller first. */
export function createHitlSqlTerminals(options: HitlSqlTerminalOptions) {
  if (options.domain.scope.kind !== 'tenant') throw new TypeError('HITL requires a tenant domain')
  const tenant = options.domain.scope.tenant
  function binding(input: HitlSqlBinding) {
    const parsed = HitlSqlBindingSchema.safeParse(input)
    return parsed.success && parsed.data.operationRef.tenantRef === tenant ? parsed.data : undefined
  }
  function result(value: unknown, expected: HitlSqlBinding): HitlSqlTerminalResult {
    const parsed = terminalSchema.safeParse(value)
    if (!parsed.success) return { kind: 'unavailable', reason: 'terminal-record' }
    return equal(parsed.data.binding, expected)
      ? { kind: 'terminal', terminal: parsed.data }
      : { kind: 'conflict' }
  }
  return {
    async inspect(input: HitlSqlBinding): Promise<HitlSqlTerminalResult> {
      const parsed = binding(input)
      if (!parsed) return { kind: 'conflict' }
      try {
        const read = await options.storage.read({
          domain: options.domain,
          handler: TERMINAL_HANDLER,
          protocol: TERMINAL_PROTOCOL,
          requestKey: randomUUID(),
          input: json(parsed.operationRef),
        })
        if (read.kind === 'unavailable') return storageUnavailable(read.diagnostic ?? read.reason)
        if (read.kind === 'cancelled') return storageUnavailable(read.kind)
        return read.output === null ? { kind: 'absent' } : result(read.output, parsed)
      } catch {
        return storageUnavailable('terminal-read')
      }
    },
    async seal(input: HitlSqlBinding): Promise<HitlSqlTerminalResult> {
      const parsed = binding(input)
      if (!parsed) return { kind: 'conflict' }
      try {
        const committed = await options.storage.commit({
          identity: {
            ...options.domain,
            operation: 'hitl.seal',
            protocolVersion: '2',
            operationKey: operationKey(parsed.operationRef),
          },
          combinationVersion: options.combinationVersion,
          manifestDigest: options.manifestDigest,
          commands: [
            { participant: TERMINAL_PARTICIPANT, facts: { kind: 'seal', binding: json(parsed) } },
          ],
        })
        const answer = commitAnswer(committed)
        if (answer.kind !== 'settled')
          return answer.kind === 'not-done' && answer.reason === 'identity_conflict'
            ? { kind: 'conflict' }
            : storageUnavailable(answer.said)
        const { receipt } = answer
        return receipt.kind === 'committed'
          ? result(
              receipt.responses.find(reply => reply.participant === TERMINAL_PARTICIPANT)?.reply
                .response,
              parsed,
            )
          : storageUnavailable('the seal was rolled back')
      } catch {
        return storageUnavailable('terminal-seal')
      }
    },
  }
}
