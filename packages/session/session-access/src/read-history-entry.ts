import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { EntryId } from '@omne-harness/session-contract'
import {
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'
import { entryPart } from './entry-part.ts'
import type { SessionAccessSettings } from './ports.ts'

export type ReadHistoryEntryPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  settings: Pick<SessionAccessSettings, 'maxPageBytes' | 'historyKinds'>
}>

const INVALID = Object.freeze({ outcome: 'invalid' as const, body: {} })

export async function readHistoryEntry(
  ports: ReadHistoryEntryPorts,
  login: LoginIdentity,
  body: Body<'read-history-entry'>,
): Promise<Answer<'read-history-entry'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, faces } = admitted
  const result = await readCall(() =>
    faces.history.readEntry({
      ...access,
      entry: body.entryId as EntryId,
      kinds: ports.settings.historyKinds,
    }),
  )
  if (result === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in result) return refused('read-history-entry', result.failure)
  if (result.ok === null) return { outcome: 'not-found', body: {} }
  const bound = Math.min(Number(body.partBytes), ports.settings.maxPageBytes)
  const part = entryPart(writeJsonText(result.ok.payload), body.offset, bound)
  return part === null
    ? INVALID
    : { outcome: 'succeeded', body: { text: part.part, next: part.next } }
}
