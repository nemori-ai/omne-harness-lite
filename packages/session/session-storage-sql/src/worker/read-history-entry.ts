import { writeEntryText } from '../entry-codec.ts'
import { entrySession } from './fork.ts'
import { readSharedEntry } from './shared-messages.ts'
import { handler, oneRow, packed, scopeOf, text } from './support.ts'

const MAX_KINDS = 64

export default handler('session.history-entry', (raw, port) => {
  const scope = scopeOf(raw)
  const input = raw as Readonly<{ entry: unknown; kinds: unknown }>
  if (
    scope === null ||
    typeof input.entry !== 'string' ||
    !/^[1-9][0-9]*$/.test(input.entry) ||
    !Array.isArray(input.kinds) ||
    input.kinds.length > MAX_KINDS ||
    !input.kinds.every(kind => typeof kind === 'string')
  )
    throw new TypeError('invalid input')
  const kinds = input.kinds as readonly string[]
  const journal = oneRow(
    port,
    'SELECT tail FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    [scope.tenant, scope.session],
  )
  if (journal === undefined) return { kind: 'absent' }
  const position = BigInt(input.entry)
  const row = oneRow(
    port,
    'SELECT kind, entry FROM sl_entry WHERE tenant = ? AND session = ? AND position = ? LIMIT 1',
    [scope.tenant, entrySession(port, scope, position), position],
  )
  if (row === undefined || (kinds.length > 0 && !kinds.includes(text(row['kind']))))
    return { kind: 'none' }
  return {
    kind: 'entry',
    entry: writeEntryText(readSharedEntry(port, scope.tenant, packed(row['entry']))),
  }
})
