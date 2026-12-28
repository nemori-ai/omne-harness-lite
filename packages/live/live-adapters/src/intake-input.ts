import { tenantCodec } from '@omne-harness/legal-identity'
import type { IntakeDelivery, IntakeSessionPort, LegRef } from '@omne-harness/live-contract'
import type { InputSourceName, SessionId, WorkPort } from '@omne-harness/session-contract'
import { frontOf } from './front.ts'
import { LIVE_INTAKE, LIVE_INTAKE_NOTE } from './sources.ts'
import { BOTH, PEOPLE, systemInput, type SystemWords } from './system-input.ts'

export const stoppedText = (source: string, reason: string): string =>
  `The input source ${source} stopped for this call: ${reason}`

/** Session's intake as the input sources need it: an entry is one input of the front of the call, the same entry the same input; a note goes to the session the call is with. */
export function createIntakeSessionPort(send: WorkPort['send']): IntakeSessionPort {
  let notes = 0
  async function give(
    { tenant: text }: LegRef,
    session: (tenant: Parameters<typeof frontOf>[0]) => SessionId,
    source: InputSourceName,
    request: string,
    words: SystemWords,
  ): Promise<IntakeDelivery> {
    const tenant = tenantCodec.parse(text)
    if (!tenant.ok) return 'refused'
    const at = { tenant: tenant.value, session: session(tenant.value) }
    const sent = await send({
      ...at,
      source,
      request,
      input: id => systemInput(source, id, words),
    }).catch(() => ({ kind: 'unknown' }) as const)
    if (sent.kind === 'arrived') return 'accepted'
    return sent.kind === 'refused' ? 'refused' : 'unknown'
  }
  return {
    entry({ leg, front, source, sequence, carry, entry }) {
      const { text, contents = [], wake, quiet } = entry
      const said = {
        source,
        text,
        ...(contents.length === 0 ? {} : { contents }),
        ...(wake === undefined ? {} : { wake }),
        ...(quiet === undefined ? {} : { quiet }),
        carry,
      }
      const request = `${leg.leg}/${source}/${String(sequence)}`
      const words = { text, seen: BOTH, said, contents }
      return give(leg, tenant => frontOf(tenant, front).session, LIVE_INTAKE, request, words)
    },
    stopped({ leg, source, reason }) {
      const request = `${leg.leg}/${source}/stopped/${String((notes += 1))}`
      const words = {
        text: stoppedText(source, reason),
        seen: PEOPLE,
        said: { source, stopped: reason },
      }
      return give(leg, () => leg.session as SessionId, LIVE_INTAKE_NOTE, request, words)
    },
  }
}
