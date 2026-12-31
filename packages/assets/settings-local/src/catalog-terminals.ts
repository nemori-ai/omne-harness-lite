import { commitAnswer } from '@omne-harness/sql-contract'
import { equal, json } from './encoding.ts'
import { operationBindingSchema, type OperationBinding } from './schema.ts'
import { terminalKey } from './terminal-record.ts'
import type { SettingsSqlTerminalOptions, SettingsSqlTerminalResult } from './terminal-schema.ts'
import { CATALOG_TERMINAL, catalogTerminalSchema } from './catalog-terminal-schema.ts'

const unavailable = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

export function createCatalogTerminals(options: SettingsSqlTerminalOptions) {
  return {
    async seal(input: OperationBinding): Promise<SettingsSqlTerminalResult> {
      const parsed = operationBindingSchema.safeParse(input)
      if (
        !parsed.success ||
        !equal(parsed.data.domain, options.domain) ||
        parsed.data.subject.kind !== 'catalog-capture'
      )
        return { kind: 'conflict' }
      const binding = parsed.data
      try {
        const result = await options.storage.commit({
          identity: {
            ...options.domain,
            operation: 'settings.catalog-seal',
            protocolVersion: '2',
            operationKey: terminalKey(binding),
          },
          combinationVersion: options.combinationVersion,
          manifestDigest: options.manifestDigest,
          commands: [
            {
              participant: CATALOG_TERMINAL.participant,
              facts: { kind: 'seal', binding: json(binding) },
            },
          ],
        })
        const answer = commitAnswer(result)
        // The seal has one identity for one capture, so one whose outcome is not known is made again.
        if (answer.kind !== 'settled')
          return answer.kind === 'not-done' && answer.reason === 'identity_conflict'
            ? { kind: 'conflict' }
            : unavailable(answer.said)
        if (answer.receipt.kind !== 'committed') return unavailable('the seal was rolled back')
        const terminal = catalogTerminalSchema.safeParse(
          answer.receipt.responses.find(r => r.participant === CATALOG_TERMINAL.participant)?.reply
            .response,
        )
        if (!terminal.success) return unavailable('the terminal cannot be read')
        return equal(terminal.data.binding, binding)
          ? { kind: 'terminal', terminal: terminal.data }
          : { kind: 'conflict' }
      } catch {
        return unavailable('the seal failed')
      }
    },
  }
}
