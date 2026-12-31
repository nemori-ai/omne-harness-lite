import { describe, expect, it } from 'vitest'
import type { CanvasOperations } from '@omne-harness/canvas-contract'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { changeAnswer, placeAnswer } from '../src/results.ts'
import { caller, domain, kind, media, OTHER, personOf, SESSION, TENANT } from './world.ts'

/** A canvas with one item i1 a person put on and locked, and one loose item i2. */
async function withLocked() {
  const d = domain()
  const person = personOf(TENANT)
  await d.canvas.place(person, { canvas: 'main', reference: media('a') })
  await d.canvas.place(person, { canvas: 'main', reference: media('b') })
  await d.canvas.lock(person, { canvas: 'main', items: ['i1'], locked: true })
  return d
}

const throwing = (): CanvasOperations =>
  new Proxy({} as CanvasOperations, {
    get: () => async () => {
      throw new Error('the canvas is down')
    },
  })

const SILENT =
  'broke inside: the canvas does not answer now. This is a fault of the tool, not of your call. Nothing was done.'
const LOOK_FIRST =
  ': whether the canvas was changed is not known. Look with Canvas look before you send it again.'

describe('what the canvas refuses is a failed result with its reason and what to do', () => {
  it('a locked item: says it is locked and that a person has to unlock it, for arrange, take and pile alike', async () => {
    const d = await withLocked()
    const agent = caller(d.canvas)
    const calls = [
      ['arrange', { items: [{ item: 'i1', at: { x: 400, y: 400 } }] }],
      ['take', { items: ['i1'] }],
      ['pile', { pile: 'p1', items: ['i2', 'i1'] }],
    ] as const
    for (const [command, params] of calls)
      expect(await agent.failure(command, params)).toBe(
        `Canvas ${command} did not run: item i1 is locked. A person locks and unlocks: ask them to unlock it.`,
      )
    const look = await agent.ok('look')
    expect(look.value.items.map((item: any) => [item.id, item.locked, item.pile])).toEqual([
      ['i1', true, null],
      ['i2', false, null],
    ])
  })

  it('a refusal to act for the tenant: denied, and not by another route', async () => {
    const d = domain()
    d.authority.answer('denied')
    for (const command of ['look', 'place'] as const)
      expect(
        await caller(d.canvas).failure(
          command,
          command === 'place' ? { reference: media('a') } : {},
        ),
      ).toBe(
        `Canvas ${command} did not run: this session may not act on the canvas of this tenant. Nothing in this call changes that: take another way, or tell the person.`,
      )
  })

  it('a basis that cannot be read: says that nothing was done', async () => {
    const d = domain()
    d.authority.answer('unavailable')
    const failure = await caller(d.canvas).failure('take', { items: ['i1'] })
    expect(failure).toBe(`Canvas take ${SILENT}`)
  })

  it('a read without a basis: the same for look, away and kinds alike', async () => {
    const d = domain()
    d.authority.answer('unavailable')
    for (const command of ['look', 'away', 'kinds'] as const)
      expect(await caller(d.canvas).failure(command)).toBe(`Canvas ${command} ${SILENT}`)
  })

  it('a read that does not fit: invalid, where in the params when the canvas names it', async () => {
    expect(await caller(domain().canvas).failure('away', { limit: 5000 })).toBe(
      'Canvas away did not run: one thing to correct. limit: it is out of range; you gave 5000.',
    )
    const notOne = { look: async () => ({ kind: 'invalid', where: 'canvas' }) }
    expect(await caller(notOne as unknown as CanvasOperations).failure('look')).toBe(
      'Canvas look broke inside: the canvas of the tenant is not one the canvas services know. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('a kind declared twice: names the two who declared it', async () => {
    const d = domain()
    d.kinds.declare(kind('notes.note'), 'notes-row')
    d.kinds.declare(kind('notes.note'), 'other-notes-row')
    const failure = await caller(d.canvas).failure('place', {
      reference: { kind: 'notes.note', ref: 'n1' },
    })
    expect(failure).toBe(
      'Canvas place did not run: the kind notes.note is declared twice, by notes-row and other-notes-row, and neither counts until one is withdrawn. Sending it again will not help. Instead: tell the person which two it is.',
    )
    expect((await caller(d.canvas).ok('kinds')).value.kinds).toContainEqual({
      name: 'notes.note',
      conflict: ['notes-row', 'other-notes-row'],
    })
  })

  it('a commit whose result is not known: look first; the same again changes nothing', async () => {
    const d = domain()
    d.store.failCommits('unknown-applied')
    const failure = await caller(d.canvas).failure('place', { reference: media('a') })
    expect(failure).toBe(`Canvas place${LOOK_FIRST}`)
    d.store.failCommits(null)
    expect((await caller(d.canvas).ok('place', { reference: media('a') })).head).toBe(
      'no-change Canvas place',
    )
  })

  it('a value that does not fit: invalid, where in the params, and what to do', async () => {
    const d = domain()
    expect(
      await caller(d.canvas).failure('place', { reference: media('a'), at: { x: 9999, y: 0 } }),
    ).toBe(
      'Canvas place did not run: one thing to correct. at: it is off the sheet; Canvas look gives its width and height; you gave an object with x, y.',
    )
    expect(
      await caller(d.canvas).failure('place', {
        reference: media('a'),
        size: { width: 9999, height: 100 },
      }),
    ).toBe(
      'Canvas place did not run: one thing to correct. size: it is out of bounds; Canvas look gives the least and most size, or leave size out and the drawing takes its own; you gave an object with width, height.',
    )
    expect(await caller(d.canvas).failure('take', { items: ['i1', 'i1'] })).toBe(
      'Canvas take did not run: one thing to correct. items[1]: it is named twice in one batch; name each once; you gave "i1".',
    )
  })

  it('an item or a pile that is not there: not-found, which one, and look', async () => {
    const d = await withLocked()
    expect(await caller(d.canvas).failure('take', { items: ['i2', 'i9'] })).toBe(
      'Canvas take did not run: one thing to correct. item: there is no such item on this canvas; Canvas look lists them; you gave "i9".',
    )
    expect(
      await caller(d.canvas).failure('arrange', { piles: [{ pile: 'p9', name: 'x' }] }),
    ).toContain(
      'pile: there is no such pile on this canvas; Canvas look lists them; you gave "p9".',
    )
  })

  it('a state that does not allow it: conflict with the reason, the item and what to do', async () => {
    const d = domain()
    const agent = caller(d.canvas)
    await agent.ok('place', { reference: media('a') })
    await agent.ok('take', { items: ['i1'] })
    expect(await agent.failure('lock', { items: ['i1'] })).toBe(
      'Canvas lock did not run: item i1 is taken off the canvas. First put it back with Canvas place, by its reference. Then send the same call again.',
    )
    expect(await agent.failure('place', { reference: { kind: 'notes.note', ref: 'n1' } })).toBe(
      'Canvas place did not run: one thing to correct. reference.kind: there is no such kind now; Canvas kinds lists them; you gave "notes.note".',
    )
  })

  it.each([
    [
      'in-pile',
      'Canvas lock did not run: item i1 is in a pile. First take it out with Canvas arrange, giving it pile null. Then send the same call again.',
    ],
    [
      'full',
      'Canvas lock did not run: the canvas holds as many items as it may. First take some off with Canvas take. Then send the same call again.',
    ],
  ])('a state that does not allow it: %s', async (reason, text) => {
    const stopped = { lock: async () => ({ kind: 'conflict', reason, entry: { item: 'i1' } }) }
    const agent = caller(stopped as unknown as CanvasOperations)
    expect(await agent.failure('lock', { items: ['i1'] })).toBe(text)
  })

  it('a reference its owner does not accept: which field, and where to read how it is written', async () => {
    const stopped = { place: async () => ({ kind: 'conflict', reason: 'not-admitted' }) }
    const agent = caller(stopped as unknown as CanvasOperations)
    expect(await agent.failure('place', { reference: media('zz') })).toBe(
      'Canvas place did not run: one thing to correct. reference.ref: the owner of this kind does not know it, or does not give it out; Canvas kinds says how its ref is written; you gave "zz".',
    )
  })

  it('the executor fails the call with the reason, never a text of success', async () => {
    const d = await withLocked()
    await expect(caller(d.canvas).executed('take', { items: ['i1'] })).rejects.toMatchObject({
      failure: { kind: 'denied', why: 'item i1 is locked' },
    })
    await expect(caller(d.canvas).executed('take', { items: ['i2'] })).resolves.toBe(
      'done Canvas take\n{"revision":4}',
    )
  })
})

describe('a canvas that cannot be reached', () => {
  it('a read that throws has no basis; a write that throws has an unknown result', async () => {
    const agent = caller(throwing())
    expect(await agent.failure('look')).toBe(`Canvas look ${SILENT}`)
    expect(await agent.failure('kinds')).toBe(`Canvas kinds ${SILENT}`)
    for (const [command, params] of [
      ['place', { reference: media('a') }],
      ['scatter', { pile: 'p1' }],
      ['unlock', { items: ['i1'] }],
    ] as const)
      expect(await agent.failure(command, params)).toBe(`Canvas ${command}${LOOK_FIRST}`)
  })

  it('no canvas, no context or a context of another tenant: the canvas is not asked', async () => {
    const d = domain()
    const cases = [
      caller(undefined),
      caller(d.canvas, TENANT, { context: async () => undefined }),
      caller(d.canvas, TENANT, {
        context: async () => {
          throw new Error('identity is down')
        },
      }),
      caller(d.canvas, TENANT, { context: async () => personOf(OTHER) }),
    ]
    const said = await Promise.all(
      cases.map(agent => agent.failure('place', { reference: media('a') })),
    )
    expect(said.slice(0, 3)).toEqual(Array(3).fill(`Canvas place ${SILENT}`))
    expect(said[3]).toContain('this session may not act on the canvas of this tenant')
    expect(d.authority.asked()).toEqual([])
  })
})

describe('what the agent reads', () => {
  it('look names who moved each item: the person, or the agent of a session', async () => {
    const d = await withLocked()
    await caller(d.canvas).ok('arrange', { items: [{ item: 'i2', at: { x: 800, y: 800 } }] })
    const { head, value } = await caller(d.canvas).ok('look')
    expect(head).toBe('done Canvas look')
    expect(value.items.map((item: any) => [item.id, item.by])).toEqual([
      ['i1', { kind: 'human' }],
      ['i2', { kind: 'agent', session: SESSION }],
    ])
    expect(value.sheet).toEqual({
      width: 4800,
      height: 3200,
      grid: 8,
      size: { min: { width: 120, height: 64 }, max: { width: 900, height: 900 } },
      footprint: { width: 160, height: 80 },
    })
  })

  it('kinds gives each kind with how its ref is written; away pages the taken ones', async () => {
    const d = domain()
    const agent = caller(d.canvas)
    expect((await agent.ok('kinds')).value).toEqual({
      kinds: [
        {
          name: 'media.object',
          label: 'media.object',
          summary: 'media.object is a thing',
          ref: 'the identity of a media.object',
        },
      ],
    })
    for (const ref of ['a', 'b', 'c']) await agent.ok('place', { reference: media(ref) })
    await agent.ok('take', { items: ['i1', 'i2', 'i3'] })
    const first = (await agent.ok('away', { limit: 2 })).value
    expect(first.items.map((item: any) => item.reference.ref)).toEqual(['c', 'b'])
    const rest = (await agent.ok('away', { before: first.next })).value
    expect([rest.items.map((item: any) => item.reference.ref), rest.next]).toEqual([['a'], null])
  })
})

it.each([
  ['a drawing', 'place', placeAnswer],
  ['a change', 'take', changeAnswer],
] as const)(
  'says why %s was not written, and whether asking again helps',
  (_what, command, said) => {
    const told = (why: string, lasting?: boolean) => {
      const answer = said(
        { command, params: {} },
        { kind: 'basis-unavailable', said: why, ...(lasting === undefined ? {} : { lasting }) },
      )
      if (!('failure' in answer)) throw new Error('not a failure')
      return callFailureText(`Canvas ${command}`, answer.failure)
    }
    expect(told('command_limit: 9 > 8', true)).toBe(
      `Canvas ${command} broke inside: the canvas was not written: command_limit: 9 > 8; asking again does not help. This is a fault of the tool, not of your call. Nothing was done.`,
    )
    expect(told('queue_full')).toContain('the canvas was not written: queue_full. This is')
  },
)
