import { forkOf } from './fork.ts'
import { handler, rowsOf, scopeOf, text } from './support.ts'

type Place = Readonly<{ source: string; epoch: string; upper: bigint }>

/** `at`: the place of a fork taken from the session asked for. The rows are those this store holds, so a fork with a store of its own asks its source. */
function placeGiven(raw: unknown, session: string): Place | undefined {
  const at = (raw as { at?: unknown }).at
  if (at === undefined) return undefined
  const { epoch, upper } = (typeof at === 'object' && at !== null ? at : {}) as Record<
    string,
    unknown
  >
  if (typeof epoch !== 'string' || typeof upper !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(upper))
    throw new Error('invalid input')
  return { source: session, epoch, upper: BigInt(upper) }
}

// The reply right after the fork point (the asking message of a spawn), else the last one before it, and the reply
// before that: the call that wrote it had its input boundary between the two. A replay mark names that call.
export default handler('session.fork-call', (raw, port) => {
  const scope = scopeOf(raw)
  if (scope === null) throw new Error('invalid input')
  const given = placeGiven(raw, scope.session)
  const fork: Place | undefined = given ?? forkOf(port, scope)
  if (fork === undefined) return { kind: 'none' }
  const place = { kind: 'point', source: fork.source, epoch: fork.epoch, upper: String(fork.upper) }
  const [reply, previous] = rowsOf(
    port,
    `SELECT seq, json_extract(message, '$.replay.call') AS call FROM sl_model_view
      WHERE tenant = ? AND session = ? AND epoch = ? AND seq <= ? AND json_valid(message)
      AND json_extract(message, '$.role') = 'assistant' ORDER BY seq DESC LIMIT 2`,
    [scope.tenant, fork.source, fork.epoch, fork.upper + 1n],
  )
  // The store of a fork may hold no reply of its source: it still tells where the fork was taken.
  if (reply === undefined)
    return given === undefined
      ? { ...place, reply: null, previous: null, call: null }
      : { kind: 'none' }
  const call = reply['call']
  return {
    ...place,
    reply: String(reply['seq']),
    previous: previous === undefined ? null : String(previous['seq']),
    call: call === null ? null : text(call),
  }
})
