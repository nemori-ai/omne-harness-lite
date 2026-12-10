import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { HistoryEntry, HistoryPage } from '@omne-harness/session-contract'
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

export type ListDeliveredFilesPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  settings: Pick<SessionAccessSettings, 'maxPageBytes'>
}>

/** The entries a file is delivered in: what the agent said and what its tools gave back. */
const DELIVERING_KINDS = ['message.assistant', 'message.tool'] as const
const REFERENCE_FIELDS = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const

type Delivered = Readonly<{ message: string; block: string; revision: string; content: JsonValue }>

const member = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined
const text = (value: JsonValue | undefined): string | undefined =>
  value?.kind === 'string' && value.value !== '' ? value.value : undefined

/** The id of a named file block a person may see, with the whole reference its bytes are read by. */
function deliveredId(block: JsonValue): string | undefined {
  const ref = member(block, 'ref')
  const seen = member(member(block, 'visibility'), 'toHuman')
  const whole = REFERENCE_FIELDS.every(field => text(member(ref, field)) !== undefined)
  const named = text(member(block, 'kind')) === 'file' && text(member(block, 'name')) !== undefined
  return named && whole && seen?.kind === 'boolean' && seen.value
    ? text(member(block, 'id'))
    : undefined
}

function deliveredIn(entry: HistoryEntry): readonly Delivered[] {
  const message = member(entry.payload, 'message')
  const id = text(member(message, 'id'))
  const blocks = member(message, 'blocks')
  if (id === undefined || blocks?.kind !== 'array') return []
  return blocks.items.flatMap(content => {
    const block = deliveredId(content)
    return block === undefined ? [] : [{ message: id, block, revision: entry.revision, content }]
  })
}

/** Every file delivered in a session, oldest first, read from its whole history: the log answers, not a page of it.
 * A call given up by its caller stops at the next page. */
export async function listDeliveredFiles(
  ports: ListDeliveredFilesPorts,
  login: LoginIdentity,
  body: Body<'list-delivered-files'>,
  signal?: AbortSignal,
): Promise<Answer<'list-delivered-files'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, faces } = admitted
  const files: Delivered[] = []
  let cursor: string | null = null
  let upper = ''
  for (;;) {
    if (signal?.aborted === true) return UNAVAILABLE
    const at: string | null = cursor
    const result = await readCall<Awaited<ReturnType<typeof faces.history.begin>>>(() =>
      at === null
        ? faces.history.begin({
            ...access,
            kinds: DELIVERING_KINDS,
            from: null,
            direction: 'forward',
            pageBytes: ports.settings.maxPageBytes,
          })
        : faces.history.next({ ...access, cursor: at }),
    )
    if (result === 'basis-unavailable') return UNAVAILABLE
    if ('failure' in result) return refused('list-delivered-files', result.failure)
    const page: HistoryPage = result.ok
    if (at === null) upper = page.upper
    for (const entry of page.entries) files.push(...deliveredIn(entry))
    if (page.exhausted || page.next === null) break
    cursor = page.next
  }
  return { outcome: 'succeeded', body: { upper, files } }
}
