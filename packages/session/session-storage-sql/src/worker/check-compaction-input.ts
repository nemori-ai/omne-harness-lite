import { blobDigest, canonicalText } from '../codec.ts'
import { frozenHistoryClaim } from '../frozen-history.ts'
import { modelViewPrefix } from '../model-view-identity.ts'
import { MAX_COMPACTION_ROWS, readCompactionWindow } from './compaction-window.ts'
import { viewOf } from './fork.ts'
import { handler, oneRow, scopeOf, text } from './support.ts'

export default handler('session.compaction-input-check', (raw, port) => {
  const scope = scopeOf(raw)
  const { epoch: claimed, digest } = raw as Readonly<{ epoch?: unknown; digest?: unknown }>
  if (scope === null || typeof claimed !== 'string' || typeof digest !== 'string')
    return { kind: 'invalid', reason: 'invalid history claim' }
  const journal = oneRow(
    port,
    'SELECT epoch FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    [scope.tenant, scope.session],
  )
  if (journal === undefined) return { kind: 'unavailable' }
  const epoch = text(journal['epoch'])
  if (claimed !== `${modelViewPrefix(scope.tenant, scope.session)}${epoch}`)
    return { kind: 'changed' }
  const current = readCompactionWindow(port, { ...scope, epoch, upper: null, coverTo: null })
  if (current.kind !== 'context') return { kind: 'unavailable' }
  const window = current.value
  const upper = window.covered.at(-1)?.ref
  if (upper === undefined) return { kind: 'invalid', reason: 'the log has nothing to cover' }
  const view = viewOf(port, scope, epoch)
  const rows = [...window.covered, ...window.after]
  const messages = new Map(
    rows.filter(row => row.message !== null).map(row => [String(row.ref), row.message]),
  )
  const entries = view
    .rows(0n, view.upper(), MAX_COMPACTION_ROWS + 1, 'entry, seq')
    .flatMap(row => {
      const ref = text(row['entry'])
      const message = messages.get(ref)
      return message === undefined
        ? []
        : [
            {
              ref,
              sequence: String(BigInt(String(row['seq'])) - 1n),
              message: blobDigest(canonicalText(message)),
            },
          ]
    })
  const visible = new Set(entries.map(entry => entry.ref))
  const expected = frozenHistoryClaim({
    epoch: claimed,
    origin: window.origin,
    upper,
    base: window.base,
    logOrder: rows.map(row => row.ref),
    barriers: window.open.filter(ref => !visible.has(ref)),
    protected: window.open.filter(ref => visible.has(ref)),
    entries,
  })
  return expected.digest === digest
    ? { kind: 'verified' }
    : {
        kind: 'invalid',
        reason: 'the frozen history is not the complete current model view with its open work',
      }
})
