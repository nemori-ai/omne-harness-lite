import { tenantCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import type { SessionAccessCheck, SessionId } from '@omne-harness/session-contract'
import type { SessionAdoptedRequests } from '@omne-harness/session-cordis-contract'
import type { AdoptedRead, AdoptedScope, ChoicesRead, Forked } from './adopted-in.ts'

type Journals = Readonly<{
  readAdopted(scope: AdoptedScope): Promise<AdoptedRead | Forked>
  readRequestChoices(
    scope: Readonly<{ tenant: TenantId; session: SessionId; reference: string }>,
  ): Promise<ChoicesRead>
}>

type Refused = Readonly<{ kind: 'denied' }> | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** Both reads of the adopted requests of a session, admitted as `history.readAdoptedRequest`. */
export function adoptedRequestsOf<P>(
  input: Readonly<{
    stopped: () => boolean
    sessionAccessCheck: SessionAccessCheck<P>
    journals: Journals
  }>,
): SessionAdoptedRequests<P> {
  async function refusal(access: Access<P>, session: SessionId): Promise<Refused | null> {
    if (input.stopped())
      return { kind: 'unavailable', diagnostic: 'the agentJournal plugin has stopped' }
    if (!tenantCodec.encode(access.tenant).ok) return { kind: 'denied' }
    let decision
    try {
      decision = await input.sessionAccessCheck.check({
        access,
        operation: 'history.readAdoptedRequest',
        target: { kind: 'session', session },
      })
    } catch (error) {
      return { kind: 'unavailable', diagnostic: `the access check threw: ${String(error)}` }
    }
    if (decision.kind === 'denied') return { kind: 'denied' }
    return decision.kind === 'allowed' ? null : decision
  }
  return {
    async readAdoptedRequest({ access, session, reference, inherited }) {
      const refused = await refusal(access, session)
      if (refused !== null) return refused
      const asked = await input.journals.readAdopted({
        tenant: access.tenant,
        session,
        reference,
        inherited,
      })
      // The fork is read under the access to the forked session: what it continues is part of it.
      const read =
        asked.kind === 'forked'
          ? await input.journals.readAdopted({
              tenant: access.tenant,
              session: asked.source as SessionId,
              ...(asked.call === null
                ? { point: { epoch: asked.epoch, reply: asked.reply, previous: asked.previous } }
                : { call: asked.call }),
            })
          : asked
      if (read.kind === 'forked')
        return { kind: 'unavailable', diagnostic: 'the source read a fork' }
      if (read.kind !== 'value' || read.value === null) return read
      return { kind: 'value', value: { ...read.value } }
    },
    async readRequestChoices({ access, session, reference }) {
      const refused = await refusal(access, session)
      if (refused !== null) return refused
      return input.journals.readRequestChoices({ tenant: access.tenant, session, reference })
    },
  }
}
