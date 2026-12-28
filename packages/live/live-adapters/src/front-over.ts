import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionCreation, SessionId, WorkPort } from '@omne-harness/session-contract'
import { CALL_PURPOSE } from './front.ts'
import { lastWords, type LineEntry } from './line.ts'
import { LIVE_NOTE } from './sources.ts'
import { PEOPLE, systemInput } from './system-input.ts'

export const FRONT_OVER_TEXT = 'The call ended before it opened.'

const LEG = /^leg\/(.+)$/u

/** The two ends of a call, from how its front was made: the session it is with, and the leg it was made for. */
export function callOf({
  purpose,
  relation,
}: Pick<SessionCreation, 'purpose' | 'relation'>): Readonly<{
  line: SessionId
  front: string
}> | null {
  if (purpose !== CALL_PURPOSE || relation?.kind !== 'child') return null
  const front = LEG.exec(relation.basis.record)?.[1]
  return front === undefined ? null : { line: relation.parent, front }
}

export type FrontOverPorts = Readonly<{
  /** Ends the leg if no call took its offer yet, and answers whether it did. */
  over(call: Readonly<{ tenant: string; session: string; front: string }>): boolean
  send: WorkPort['send']
}>

/** The round of a front is over: a leg still waiting for its call ends now, and the person reads in the session what the front said of it. */
export function createFrontOver({ over, send }: FrontOverPorts) {
  return async (
    tenant: TenantId,
    creation: Pick<SessionCreation, 'purpose' | 'relation'>,
    said: () => Promise<readonly LineEntry[]>,
  ): Promise<void> => {
    const call = callOf(creation)
    const text = tenantCodec.encode(tenant)
    if (call === null || !text.ok) return
    const { line: session, front } = call
    if (!over({ tenant: text.value, session, front })) return
    const words = lastWords(await said()) || FRONT_OVER_TEXT
    await send({
      tenant,
      session,
      source: LIVE_NOTE,
      request: `${front}/over`,
      input: id =>
        systemInput(LIVE_NOTE, id, { text: words, seen: PEOPLE, said: { front, over: true } }),
    }).catch(() => undefined)
  }
}
