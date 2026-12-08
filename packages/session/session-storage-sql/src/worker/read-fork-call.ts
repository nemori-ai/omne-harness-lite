import { forkOf } from './fork.ts'
import { handler, oneRow, scopeOf, text } from './support.ts'

// The call a forked session continues: the reply right after its fork point (the asking message of a spawn), else
// the last one before it. A reply names its call in its replay mark; its request began with the history taken over.
export default handler('session.fork-call', (raw, port) => {
  const scope = scopeOf(raw)
  if (scope === null) throw new Error('invalid input')
  const fork = forkOf(port, scope)
  if (fork === undefined) return { kind: 'none' }
  const row = oneRow(
    port,
    `SELECT json_extract(message, '$.replay.call') AS call FROM sl_model_view
      WHERE tenant = ? AND session = ? AND epoch = ? AND seq <= ? AND json_valid(message)
      AND json_extract(message, '$.role') = 'assistant'
      AND json_extract(message, '$.replay.call') IS NOT NULL
      ORDER BY seq DESC LIMIT 1`,
    [scope.tenant, fork.source, fork.epoch, fork.upper + 1n],
  )
  return row === undefined
    ? { kind: 'none' }
    : { kind: 'call', source: fork.source, call: text(row['call']) }
})
