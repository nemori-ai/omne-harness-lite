import type { SessionCreation, WorkPort } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  callOf,
  createFrontOver,
  createFrontPort,
  FRONT_OVER_TEXT,
  type FrontCreation,
  type LineEntry,
} from '../src/index.ts'
import { T1 } from './world.ts'

const LEG = { tenant: 'tenant', session: 'ses_1', leg: 'leg-1' }
async function made(): Promise<FrontCreation> {
  let creation: FrontCreation | undefined
  const front = createFrontPort<string>({
    caller: async () => ({ principal: 'p', tenant: T1, account: 'a', login: 'l' }),
    called: async () => ({ kind: 'open', attended: true, definition: {} as never }),
    loop: async () => ({ kind: 'selectable', basis: {} as never }),
    head: async () => ({ entry: null }),
    create: async input => {
      creation = input.creation
      return { ok: null }
    },
    begins: () => undefined,
  })
  await front({ tenant: 'tenant', session: 'ses_1', login: 'l', leg: LEG })
  if (creation === undefined) throw new Error('no front was made')
  return creation
}

const said = (text: string, toHuman = true): LineEntry => ({
  id: text,
  kind: 'message.assistant',
  payload: { message: { blocks: [{ kind: 'text', text, visibility: { toHuman } }] } },
})

type Sent = Parameters<WorkPort['send']>[0]
function world(waiting: boolean) {
  const over: unknown[] = []
  const sent: Sent[] = []
  const tell = createFrontOver({
    over: call => {
      over.push(call)
      return waiting
    },
    send: async delivery => {
      sent.push(delivery)
      return { kind: 'arrived' } as never
    },
  })
  return { over, sent, tell }
}

describe('a front whose round is over', () => {
  it('is known by how it was made: the session of the call and its leg', async () => {
    const creation = await made()
    expect(callOf(creation)).toEqual({ line: 'ses_1', front: 'leg-1' })
    expect(callOf({ ...creation, purpose: 'conversation' })).toBeNull()
    expect(callOf({ purpose: 'call' })).toBeNull()
    const relation = { kind: 'child', parent: 'ses_1', basis: { record: 'other/leg-1' } } as never
    expect(callOf({ ...creation, relation })).toBeNull()
  })

  it('ends the leg that still waits, and notes in the session what the front said last, for the person alone', async () => {
    const w = world(true)
    await w.tell(T1, await made(), async () => [said(''), said('It was refused.'), said('Before.')])
    expect(w.over).toEqual([{ tenant: expect.any(String), session: 'ses_1', front: 'leg-1' }])
    const [note] = w.sent as [Sent]
    expect(note).toMatchObject({ session: 'ses_1', source: 'live.note', request: 'leg-1/over' })
    expect(note.input('in_1' as never, null)).toMatchObject({
      message: {
        blocks: [{ text: 'It was refused.', visibility: { toHuman: true, toModel: false } }],
      },
    })
  })

  it('says that much where the front said nothing a person may read', async () => {
    const w = world(true)
    await w.tell(T1, await made(), async () => [said('hidden', false)])
    expect(w.sent[0]?.input('in_1' as never, null)).toMatchObject({
      message: { blocks: [{ text: FRONT_OVER_TEXT }] },
    })
  })

  it('notes nothing of a call that was taken, and does nothing for a session that is no front', async () => {
    const taken = world(false)
    const never = async () => Promise.reject(new Error('read'))
    await taken.tell(T1, await made(), never)
    const other = world(true)
    await other.tell(T1, { purpose: 'conversation' } as SessionCreation, never)
    expect([taken.over.length, taken.sent, other.over, other.sent]).toEqual([1, [], [], []])
  })
})
