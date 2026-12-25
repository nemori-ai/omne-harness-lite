import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeValue } from '../codec.ts'
import { SessionDirectoryExpectedSchema } from '../session-projection.ts'
import { attachedInState } from './session-list.ts'
import { handler, oneRow, text } from './support.ts'

// What this session's own domain says the tenant view should hold; the tenant domain's rows are a
// copy of it, repaired by the periodic reconcile when a projection was lost.
type Input = Readonly<{ tenant: string; session: string }>

export default handler('session.directory-expected', (raw, port) => {
  const input = raw as unknown as Input
  if (typeof input?.tenant !== 'string' || typeof input?.session !== 'string')
    throw new Error('invalid input')
  const row = oneRow(
    port,
    'SELECT state FROM sl_directory_cache WHERE tenant = ? AND session = ? LIMIT 1',
    [input.tenant, input.session],
  )
  if (row === undefined) return { kind: 'absent' }
  const decoded = decodeValue(JSON.parse(text(row['state'])) as JsonValue)
  const parsed = SessionDirectoryExpectedSchema.safeParse(decoded)
  if (!parsed.success) return { kind: 'absent' }
  const { directory } = parsed.data
  const attached = directory.attached ?? attachedInState(port, input.tenant, input.session)
  return { ...parsed.data, directory: { ...directory, attached } }
})
