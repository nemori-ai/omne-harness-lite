import { expect, it } from 'vitest'
import readForkCall from '../src/worker/read-fork-call.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const message = (seq: number, role: string, call?: string) =>
  JSON.stringify({
    id: `msg_row_${String(seq)}`,
    role,
    blocks: [{ kind: 'text', id: 't', text: role, visibility: { toModel: true, toHuman: true } }],
    ...(call === undefined ? {} : { replay: { scope: 's', format: 'f', at: [], call } }),
  })

// The source `r`: user, a reply of call a, user, a reply of call b, a tool result, a reply with no call.
function scene(fork?: Readonly<{ upper: bigint }>) {
  const { port, db } = migratedPort()
  const rows: [string, string?][] = [
    ['user'],
    ['assistant', 'mcall_a'],
    ['user'],
    ['assistant', 'mcall_b'],
    ['tool'],
    ['assistant'],
  ]
  for (const [index, [role, call]] of rows.entries())
    port.execute(
      'INSERT INTO sl_model_view (tenant, session, epoch, seq, entry, bytes, prefix_digest, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        't',
        'r',
        'epoch:0',
        BigInt(index + 1),
        String(index + 1),
        1n,
        'd',
        message(index + 1, role, call),
      ],
    )
  if (fork !== undefined)
    port.execute('INSERT INTO sl_fork VALUES (?, ?, ?, ?, ?, ?, ?)', [
      't',
      'c',
      'r',
      'epoch:0',
      fork.upper,
      40n,
      '10',
    ])
  const read = () => {
    const out = readForkCall.read({ tenant: 't', session: 'c' }, port as never)
    return out.kind === 'read' ? out.output : out
  }
  return { db, read }
}

const point = (reply: string, previous: string | null, call: string | null) => ({
  kind: 'point',
  source: 'r',
  epoch: 'epoch:0',
  reply,
  previous,
  call,
})

it('gives the reply right after the fork point, the message that asked for the fork, with the call it names', () => {
  const s = scene({ upper: 3n })
  try {
    expect(s.read()).toEqual(point('4', '2', 'mcall_b'))
  } finally {
    s.db.close()
  }
})

it('else gives the last reply the fork took over and the reply before it', () => {
  const after = scene({ upper: 4n })
  try {
    expect(after.read()).toEqual(point('4', '2', 'mcall_b'))
  } finally {
    after.db.close()
  }
})

it('names no call for a reply that keeps none, not the call of an earlier reply', () => {
  const latest = scene({ upper: 6n })
  try {
    expect(latest.read()).toEqual(point('6', '4', null))
  } finally {
    latest.db.close()
  }
})

it('names none for a session that was not forked, or forked before any reply', () => {
  const unforked = scene()
  const early = scene({ upper: 0n })
  try {
    expect(unforked.read()).toEqual({ kind: 'none' })
    expect(early.read()).toEqual({ kind: 'none' })
  } finally {
    unforked.db.close()
    early.db.close()
  }
})
