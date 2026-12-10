import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { HistoryEntry, HistoryPage, SessionFailure } from '@omne-harness/session-contract'
import {
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'
import type { KeptValues, SessionAccessSettings } from './ports.ts'

export type ReadCallRecordPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  kept: () => KeptValues | undefined
  settings: Pick<SessionAccessSettings, 'maxPageBytes'>
}>

const RECORDED = ['run.call-recorded']
type Page =
  | Readonly<{ ok: HistoryPage }>
  | Readonly<{ failure: SessionFailure }>
  | 'basis-unavailable'
type Found = HistoryEntry | null | Exclude<Page, Readonly<{ ok: HistoryPage }>>

function member(value: JsonValue | undefined, key: string): JsonValue | undefined {
  return value?.kind === 'object'
    ? value.entries.find(entry => entry.key === key)?.value
    : undefined
}
const textOf = (value: JsonValue | undefined): string | null =>
  value?.kind === 'string' ? value.value : null

/** The digests a call record refers to: what the call was asked, and what it gave back. */
function digestsOf(payload: JsonValue): Readonly<{ request: string; answer: string }> | null {
  const record = member(payload, 'record')
  const request = textOf(member(record, 'request'))
  const answer = textOf(member(member(record, 'outcome'), 'answer'))
  return request === null || answer === null ? null : { request, answer }
}

/** The record of this session's history with this id, read back page by page from the newest. */
async function recordOf(admitted: Admitted, entry: string, pageBytes: number): Promise<Found> {
  const { access, faces } = admitted
  let page: Page = await readCall(() =>
    faces.history.begin({
      ...access,
      kinds: RECORDED,
      from: null,
      direction: 'backward',
      pageBytes,
    }),
  )
  for (;;) {
    if (page === 'basis-unavailable' || 'failure' in page) return page
    const found = page.ok.entries.find(each => each.id === entry)
    if (found !== undefined) return found
    const cursor = page.ok.next
    if (page.ok.exhausted || cursor === null) return null
    page = await readCall(() => faces.history.next({ ...access, cursor }))
  }
}

export async function readCallRecord(
  ports: ReadCallRecordPorts,
  login: LoginIdentity,
  body: Body<'read-call-record'>,
): Promise<Answer<'read-call-record'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const found = await recordOf(admitted, body.entry, ports.settings.maxPageBytes)
  if (found === 'basis-unavailable') return UNAVAILABLE
  if (found === null) return { outcome: 'not-found', body: {} }
  if ('failure' in found) return refused('read-call-record', found.failure)
  const refers = digestsOf(found.payload)
  const kept = ports.kept()
  if (refers === null || kept === undefined) return UNAVAILABLE
  const { request, answer } = refers
  const { tenant } = admitted.access
  const both = await readCall(() =>
    Promise.all([
      kept.read({ tenant, session: body.session, digest: request }),
      kept.read({ tenant, session: body.session, digest: answer }),
    ]),
  )
  if (both === 'basis-unavailable') return UNAVAILABLE
  const [asked, told] = both
  if (asked.kind !== 'read' || told.kind !== 'read') return UNAVAILABLE
  return { outcome: 'succeeded', body: { request: asked.value, answer: told.value } }
}
