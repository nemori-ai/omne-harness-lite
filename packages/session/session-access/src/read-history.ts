import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { HistoryEntry, HistoryPage } from '@omne-harness/session-contract'
import { parseInstant } from '@omne-harness/utc-instant'
import {
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'
import type { SessionAccessSettings } from './ports.ts'

export type ReadHistoryPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  settings: Pick<SessionAccessSettings, 'maxPageBytes' | 'historyKinds'>
}>

export function withinPageBound(pageBytes: string, bound: number): boolean {
  const boundText = String(bound)
  return (
    pageBytes.length < boundText.length ||
    (pageBytes.length === boundText.length && pageBytes <= boundText)
  )
}

const WITHHELD = Object.freeze({ kind: 'null' as const })

/** An entry whose payload is over the page bound goes by its size; `read-history-entry` gives the payload in parts. */
function entryOf(entry: HistoryEntry, bound: number) {
  const at = entry.at === undefined ? null : parseInstant(entry.at)
  const shown = {
    entryId: entry.id,
    revision: entry.revision,
    kind: entry.kind,
    ...(at?.ok === true ? { at: at.value } : {}),
  }
  const bytes = Buffer.byteLength(writeJsonText(entry.payload))
  return bytes > bound
    ? { ...shown, payload: WITHHELD, withheld: { bytes } }
    : { ...shown, payload: entry.payload }
}

function pageOf(page: HistoryPage, bound: number) {
  return {
    entries: page.entries.map(entry => entryOf(entry, bound)),
    next: page.next,
    exhausted: page.exhausted,
    scannedThrough: page.scannedThrough,
    upper: page.upper,
    ...(page.from === undefined ? {} : { from: page.from }),
    ...(page.segment === undefined ? {} : { segment: page.segment }),
  }
}

export async function readHistory(
  ports: ReadHistoryPorts,
  login: LoginIdentity,
  body: Body<'read-history'>,
): Promise<Answer<'read-history'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  if (body.cursor === null && !withinPageBound(body.pageBytes, ports.settings.maxPageBytes))
    return { outcome: 'invalid', body: {} }
  const { access, faces } = admitted
  const result = await readCall(() =>
    body.cursor === null
      ? faces.history.begin({
          ...access,
          kinds: ports.settings.historyKinds,
          from: null,
          direction: body.direction,
          pageBytes: Number(body.pageBytes),
          ...(body.inherited === true ? { inherited: true as const } : {}),
        })
      : faces.history.next({ ...access, cursor: body.cursor }),
  )
  if (result === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in result) return refused('read-history', result.failure)
  return { outcome: 'succeeded', body: pageOf(result.ok, ports.settings.maxPageBytes) }
}
