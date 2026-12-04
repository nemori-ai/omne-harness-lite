import type {
  ReadRequest,
  ReadResult,
  ReadUnavailableReason,
  SqlStorage,
} from '@omne-harness/sql-contract'
import type { Core } from './core.ts'
import { DOMAIN_BYTES, decodeScope, decodeShare, isName } from './fields.ts'
import { canonicalJson, isStrictJson, jsonShape, utf8Length } from './json.ts'

export function createRead(core: Core): SqlStorage['read'] {
  const answer = answerRead(core)
  return async (input: ReadRequest, options): Promise<ReadResult> => {
    const result = await answer(input, options)
    const raw = input as Partial<ReadRequest> | null
    const domain = raw?.domain?.transactionDomain
    const known = core.catalog.readHandlers.some(item => item.handler === raw?.handler)
    core.readings.read(
      isName(domain, DOMAIN_BYTES) ? domain : '',
      known ? String(raw?.handler) : '',
      result.kind,
    )
    return result
  }
}

const overInputLimit = (input: Parameters<typeof jsonShape>[0], config: Core['config']): boolean =>
  jsonShape(input).depth > config.maxJsonDepth ||
  utf8Length(canonicalJson(input)) > config.maxReadInputBytes

function answerRead(core: Core): SqlStorage['read'] {
  const { config } = core
  return async (input: ReadRequest, options): Promise<ReadResult> => {
    const raw = input as Partial<ReadRequest> | null
    const requestKey = isName(raw?.requestKey) ? raw.requestKey : null
    const unavailable = (reason: ReadUnavailableReason, text: string = reason): ReadResult =>
      ({
        kind: 'unavailable',
        requestKey,
        reason,
        diagnostic: core.diagnostic(text),
      }) as ReadResult
    if (core.lifecycle.closing) return unavailable('closing')
    if (options?.signal?.aborted === true) return { kind: 'cancelled', requestKey }
    const scope = decodeScope(raw?.domain?.scope)
    const share = decodeShare(options)
    if (
      requestKey === null ||
      scope === null ||
      share === null ||
      !isName(raw?.domain?.transactionDomain, DOMAIN_BYTES) ||
      !isName(raw.handler) ||
      !isName(raw.protocol) ||
      !('input' in raw) ||
      !isStrictJson(raw.input)
    )
      return unavailable('invalid')
    if (overInputLimit(raw.input, config)) return unavailable('read_limit', 'input_limit')
    const handler = core.catalog.readHandlers.find(
      item => item.handler === raw.handler && item.protocol === raw.protocol,
    )
    if (handler === undefined || handler.maxOutputBytes > config.maxReadResultBytes)
      return unavailable('handler_unavailable')
    // A reader sees committed facts only: what the write set of the domain holds is committed first.
    const settling = core.domains.settleWriteSet(raw.domain.transactionDomain)
    if (settling !== null) {
      const lost = await settling
      if (lost !== null) return unavailable('read_failed', lost)
    }
    const outcome = await core.readers
      .read({
        domain: raw.domain.transactionDomain,
        share,
        scope,
        handler,
        input: raw.input,
        signal: options?.signal,
      })
      .catch(() => null)
    if (outcome === null) return unavailable('read_failed', 'provider_error')
    switch (outcome.kind) {
      case 'read':
        return { kind: 'read', requestKey, output: outcome.output }
      case 'cancelled':
        return { kind: 'cancelled', requestKey }
      case 'unavailable':
        return unavailable(outcome.reason, outcome.diagnostic)
    }
  }
}
