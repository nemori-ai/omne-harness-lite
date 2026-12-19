import { expect, it } from 'vitest'
import { decodeSessionForkCall } from '../src/participants.ts'
import readForkCall from '../src/worker/read-fork-call.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'
import { shapeOf } from './fixtures/view-shape.ts'

const message = (seq: number, role: string, call?: string) =>
  JSON.stringify({
    id: `msg_row_${String(seq)}`,
    role,
    blocks: [{ kind: 'text', id: 't', text: role, visibility: { toModel: true, toHuman: true } }],
    ...(call === undefined ? {} : { replay: { scope: 's', format: 'f', at: [], call } }),
  })

// The source `r`: user, a reply of call a, user, a reply of call b, a tool result, a reply with no call.
function scene(fork?: Readonly<{ upper: bigint }>, kept = 6) {
  const { port, db } = migratedPort()
  const rows: [string, string?][] = [
    ['user'],
    ['assistant', 'mcall_a'],
    ['user'],
    ['assistant', 'mcall_b'],
    ['tool'],
    ['assistant'],
  ]
  for (const [index, [role, call]] of rows.slice(0, kept).entries())
    port.execute(
      'INSERT INTO sl_model_view (tenant, session, epoch, seq, entry, bytes, prefix_digest, message, shape) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        't',
        'r',
        'epoch:0',
        BigInt(index + 1),
        String(index + 1),
        1n,
        'd',
        message(index + 1, role, call),
        shapeOf(message(index + 1, role, call)),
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
  const ask = (input: object) => {
    const out = readForkCall.read(input as never, port as never)
    return out.kind === 'read' ? out.output : out
  }
  const read = () => ask({ tenant: 't', session: 'c' })
  return { db, port, read, ask }
}

const point = (reply: string, previous: string | null, call: string | null, upper = '3') => ({
  kind: 'point',
  source: 'r',
  epoch: 'epoch:0',
  upper,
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
    expect(after.read()).toEqual(point('4', '2', 'mcall_b', '4'))
  } finally {
    after.db.close()
  }
})

it('names no call for a reply that keeps none, not the call of an earlier reply', () => {
  const latest = scene({ upper: 6n })
  try {
    expect(latest.read()).toEqual(point('6', '4', null, '6'))
  } finally {
    latest.db.close()
  }
})

it('names no reply before the first one the fork took over', () => {
  const first = scene({ upper: 1n })
  try {
    expect(first.read()).toEqual(point('2', null, 'mcall_a', '1'))
  } finally {
    first.db.close()
  }
})

it('refuses an input that names no session', () => {
  const s = scene()
  try {
    expect(() => readForkCall.read('session' as never, s.port as never)).toThrow('invalid input')
  } finally {
    s.db.close()
  }
})

it('names none for a session that was not forked', () => {
  const unforked = scene()
  try {
    expect(unforked.read()).toEqual({ kind: 'none' })
  } finally {
    unforked.db.close()
  }
})

// A fork taken in the first round of its source holds no reply at all: its store still tells where it was taken.
it('tells the place of a fork though the rows it holds have no reply, and names no reply then', () => {
  const early = scene({ upper: 1n }, 1)
  try {
    const place = { kind: 'point', source: 'r', epoch: 'epoch:0', upper: '1' }
    expect(early.read()).toEqual({ ...place, reply: null, previous: null, call: null })
    expect(decodeSessionForkCall(early.read() as never)).toEqual({
      source: 'r',
      epoch: 'epoch:0',
      upper: '1',
      reply: null,
      previous: null,
      call: null,
    })
  } finally {
    early.db.close()
  }
})

it('names none for a place its source is asked of where no reply stands at it or before it', () => {
  const source = scene()
  try {
    const at = { epoch: 'epoch:0', upper: '0' }
    expect(source.ask({ tenant: 't', session: 'r', at })).toEqual({ kind: 'none' })
    expect(source.ask({ tenant: 't', session: 'r', at: { ...at, upper: '1' } })).toEqual(
      point('2', null, 'mcall_a', '1'),
    )
  } finally {
    source.db.close()
  }
})

it('is read by the participant as the point without its kind, as null for none, and as malformed for anything else', () => {
  const forked = scene({ upper: 3n })
  const unforked = scene()
  try {
    expect(decodeSessionForkCall(forked.read() as never)).toEqual({
      source: 'r',
      epoch: 'epoch:0',
      upper: '3',
      reply: '4',
      previous: '2',
      call: 'mcall_b',
    })
    expect(decodeSessionForkCall(unforked.read() as never)).toBeNull()
  } finally {
    forked.db.close()
    unforked.db.close()
  }
  const first = point('1', null, null)
  expect(decodeSessionForkCall(first)).toEqual({ ...first, kind: undefined })
  for (const broken of [
    'point',
    { kind: 'other' },
    { ...first, kind: 'fork' },
    { ...first, source: 7 },
    { ...first, epoch: null },
    { ...first, reply: 4 },
    { ...first, previous: 2 },
    { ...first, call: 9 },
    { kind: 'point', source: 'r', epoch: 'epoch:0', reply: '1', previous: null },
  ])
    expect(decodeSessionForkCall(broken as never)).toBe('malformed')
})

// Where each session keeps a store of its own, the store of the fork holds the rows up to its point and no more:
// the message that asked for the fork is in the store of its source alone.
it('answers for a point it is given in the store of the source, which holds no fork: the session asked for is the source', () => {
  const source = scene()
  try {
    const at = { epoch: 'epoch:0', upper: '3' }
    expect(source.ask({ tenant: 't', session: 'r', at })).toEqual(point('4', '2', 'mcall_b'))
    expect(source.ask({ tenant: 't', session: 'r', at: { ...at, upper: '6' } })).toEqual(
      point('6', '4', null, '6'),
    )
    expect(source.ask({ tenant: 't', session: 'r', at: { ...at, epoch: 'epoch:9' } })).toEqual({
      kind: 'none',
    })
  } finally {
    source.db.close()
  }
})

it('tells the point from the rows it holds: the store of a fork gives where to ask, not the reply after its point', () => {
  const fork = scene({ upper: 3n }, 3)
  try {
    expect(fork.read()).toEqual(point('2', null, 'mcall_a'))
  } finally {
    fork.db.close()
  }
})

it('refuses a point that is not an epoch and a whole number', () => {
  const s = scene()
  try {
    for (const at of [
      { epoch: 'epoch:0' },
      { epoch: 'epoch:0', upper: 'three' },
      { upper: '3' },
      'x',
    ])
      expect(() => s.ask({ tenant: 't', session: 'r', at })).toThrow('invalid input')
  } finally {
    s.db.close()
  }
})

it('decodes the point with its upper bound, and nothing that lacks one', () => {
  expect(decodeSessionForkCall(point('4', '2', 'mcall_b'))).toEqual({
    source: 'r',
    epoch: 'epoch:0',
    upper: '3',
    reply: '4',
    previous: '2',
    call: 'mcall_b',
  })
  const { upper: _upper, ...older } = point('4', '2', 'mcall_b')
  expect(decodeSessionForkCall(older)).toBe('malformed')
})
