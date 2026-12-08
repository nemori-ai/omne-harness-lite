import { forkOf } from './fork.ts'
import { handler, rowsOf, scopeOf, text } from './support.ts'

// The reply right after the fork point (the asking message of a spawn), else the last one before it, and the reply
// before that: the call that wrote it had its input boundary between the two. A replay mark names that call.
export default handler('session.fork-call', (raw, port) => {
  const scope = scopeOf(raw)
  if (scope === null) throw new Error('invalid input')
  const fork = forkOf(port, scope)
  if (fork === undefined) return { kind: 'none' }
  const [reply, previous] = rowsOf(
    port,
    `SELECT seq, json_extract(message, '$.replay.call') AS call FROM sl_model_view
      WHERE tenant = ? AND session = ? AND epoch = ? AND seq <= ? AND json_valid(message)
      AND json_extract(message, '$.role') = 'assistant' ORDER BY seq DESC LIMIT 2`,
    [scope.tenant, fork.source, fork.epoch, fork.upper + 1n],
  )
  if (reply === undefined) return { kind: 'none' }
  const call = reply['call']
  return {
    kind: 'point',
    source: fork.source,
    epoch: fork.epoch,
    reply: String(reply['seq']),
    previous: previous === undefined ? null : String(previous['seq']),
    call: call === null || call === undefined ? null : text(call),
  }
})
