import { judgeMessage, projectMessage } from '@omne-harness/message'
import { canonicalText } from '../codec.ts'
import { modelViewPrefix } from '../model-view-identity.ts'
import { viewOf } from './fork.ts'
import { readSharedBlob, readSharedBlobs } from './shared-blobs.ts'
import {
  handler,
  PAGE_BYTES,
  PAGE_ROWS,
  scopeOf,
  text,
  type Executor,
  type Row,
} from './support.ts'

const POSITION = /^[1-9][0-9]*$/u

function epochOf(prefix: string, frozen: unknown): string {
  if (typeof frozen !== 'string' || !frozen.startsWith(prefix))
    throw new TypeError('invalid frozen view identity')
  const epoch = frozen.slice(prefix.length)
  if (!/^epoch:(0|[1-9]\d*)$/u.test(epoch)) throw new TypeError('invalid frozen view epoch')
  return epoch
}

function visibleText(body: string): string | null {
  const judged = judgeMessage(JSON.parse(body))
  const projected = 'ok' in judged ? projectMessage(judged.ok, 'toModel') : null
  return projected === null ? null : canonicalText(projected.message)
}

const wholeText = (port: Executor, tenant: string, digest: string): string | null =>
  readSharedBlob(port, tenant, digest)?.payload ?? null

// The messages of a view as it stood when an input was frozen, as many as fit one page, each in the canonical text its
// digest is taken of; one the store no longer holds, or that a model may not see, comes back without a text.
export default handler('session.frozen-messages', (raw, port) => {
  const scope = scopeOf(raw)
  const { entries, frozenEpoch } = raw as Readonly<{ entries?: unknown; frozenEpoch?: unknown }>
  if (
    scope === null ||
    !Array.isArray(entries) ||
    entries.length === 0 ||
    entries.length > PAGE_ROWS ||
    !entries.every(entry => typeof entry === 'string' && POSITION.test(entry))
  )
    throw new TypeError('invalid input')
  const epoch = epochOf(modelViewPrefix(scope.tenant, scope.session), frozenEpoch)
  const view = viewOf(port, scope, epoch)
  const rows = new Map<string, Row | undefined>(
    (entries as string[]).map(entry => [entry, view.rowOf(entry)]),
  )
  const named = [...rows.values()].flatMap(row => {
    const message = row === undefined ? '' : text(row['message'])
    return message.startsWith('sha256:') ? [message] : []
  })
  readSharedBlobs(port, scope.tenant, named)
  const messages: { entry: string; payload: string | null }[] = []
  let bytes = 0
  let index = 0
  for (; index < entries.length && (index === 0 || bytes < PAGE_BYTES); index += 1) {
    const entry = entries[index] as string
    const row = rows.get(entry)
    const stored = row === undefined ? null : text(row['message'])
    const body =
      stored?.startsWith('sha256:') === true ? wholeText(port, scope.tenant, stored) : stored
    const payload = body === null ? null : visibleText(body)
    bytes += payload === null ? 0 : Buffer.byteLength(payload)
    messages.push({ entry, payload })
  }
  return { kind: 'messages', messages, rest: entries.slice(index) as string[] }
})
