import { describe, expect, it } from 'vitest'
import type { HandoffStanding } from '@omne-harness/drb-contract'
import { ASKER, PERSON, dir, valueOf, world } from './world.ts'

const STANDINGS: readonly HandoffStanding[] = [
  { kind: 'waiting', returnedFrom: null },
  { kind: 'waiting', returnedFrom: 'run-1' },
  { kind: 'working', run: 'run-2' },
  { kind: 'ended', outcome: 'completed', run: 'run-2' },
  { kind: 'ended', outcome: 'failed', run: 'run-2' },
  { kind: 'ended', outcome: 'cancelled', run: 'run-2' },
  { kind: 'settled', by: 'archived' },
  { kind: 'not-taken', reason: 'the session takes no input of this source' },
  { kind: 'absent' },
]

async function handed(request = 'h1') {
  const w = world()
  const drb = await w.make('poster', [['drafts', dir('/drafts')]])
  const input = { drb, to: 'session-b', request, words: 'take the poster over' }
  valueOf(await w.services.use.handoff(ASKER, PERSON, input))
  const fateIn = async (read: 'show' | 'history') => {
    const entries =
      read === 'show'
        ? valueOf(await w.services.manage.show(ASKER, drb)).handoffs
        : valueOf(await w.services.manage.history(ASKER, drb, 0, 50))
    return entries.filter(each => each.what.kind === 'handoff').map(each => each.fate)
  }
  return { ...w, drb, fateIn }
}

describe('where a handoff went is read from the session side each time (DRB-20)', () => {
  it.each(STANDINGS)('show and history give %o as the port answers it', async standing => {
    const w = await handed()
    w.ports.fates.set('session-b/h1', { kind: 'read', value: standing })
    expect([await w.fateIn('show'), await w.fateIn('history')]).toEqual([[standing], [standing]])
  })

  it('follows the port from one read to the next: nothing of it is kept', async () => {
    const w = await handed()
    w.ports.fates.set('session-b/h1', {
      kind: 'read',
      value: { kind: 'waiting', returnedFrom: null },
    })
    const first = await w.fateIn('show')
    w.ports.fates.set('session-b/h1', { kind: 'read', value: { kind: 'working', run: 'run-9' } })
    expect([first, await w.fateIn('show')]).toEqual([
      [{ kind: 'waiting', returnedFrom: null }],
      [{ kind: 'working', run: 'run-9' }],
    ])
  })

  it('answers unavailable when the port cannot read it or is not there, never a state', async () => {
    const w = await handed()
    w.ports.fates.set('session-b/h1', { kind: 'unavailable', reason: 'Session is not there now' })
    const unread = await w.fateIn('history')
    w.ports.without('handoffs')
    expect([unread, await w.fateIn('show')]).toEqual([
      [{ kind: 'unavailable', reason: 'Session is not there now' }],
      [{ kind: 'unavailable', reason: 'nothing adapts the port "handoffs" of DRB now' }],
    ])
  })

  it('gives every entry that is no handoff a null fate', async () => {
    const w = await handed()
    const fates = valueOf(await w.services.manage.history(ASKER, w.drb, 0, 50)).map(each => [
      each.what.kind,
      each.fate === null,
    ])
    expect(fates).toEqual([
      ['created', true],
      ['handoff', false],
    ])
  })
})

describe('the record is read by kind', () => {
  it('history gives only the kinds asked for, paged by seq after the filter', async () => {
    const w = await handed('h1')
    for (const request of ['w1', 'w2', 'w3'])
      valueOf(
        await w.services.operate.do(ASKER, PERSON, {
          drb: w.drb,
          operation: 'drafts.write',
          input: { path: `${request}.md`, text: 'x' },
          request,
        }),
      )
    valueOf(
      await w.services.use.handoff(ASKER, PERSON, {
        drb: w.drb,
        to: 'session-c',
        request: 'h2',
        words: 'and this',
      }),
    )
    const of = async (after: number, limit: number) =>
      valueOf(await w.services.manage.history(ASKER, w.drb, after, limit, ['handoff'])).map(each =>
        each.what.kind === 'handoff' ? [each.seq > after, each.what.to] : each.what.kind,
      )
    const all = valueOf(await w.services.manage.history(ASKER, w.drb, 0, 50, ['handoff']))
    expect([await of(0, 50), await of(0, 1), await of(all[0]!.seq, 50)]).toEqual([
      [
        [true, 'session-b'],
        [true, 'session-c'],
      ],
      [[true, 'session-b']],
      [[true, 'session-c']],
    ])
  })

  it('show keeps the latest handoffs in sight however many entries came after', async () => {
    const w = await handed()
    for (let turn = 0; turn < 25; turn += 1)
      valueOf(
        await w.services.operate.do(ASKER, PERSON, {
          drb: w.drb,
          operation: 'drafts.write',
          input: { path: `f${String(turn)}.md`, text: 'x' },
          request: `w${String(turn)}`,
        }),
      )
    const early = valueOf(await w.services.manage.show(ASKER, w.drb))
    const again = { drb: w.drb, to: 'session-c', request: 'h2', words: 'and this' }
    valueOf(await w.services.use.handoff(ASKER, PERSON, again))
    const view = valueOf(await w.services.manage.show(ASKER, w.drb))
    const whatOf = (to: string, input: string) => ({ kind: 'handoff', to, input })
    expect([
      early.recent.some(each => each.what.kind === 'handoff'),
      early.handoffs.map(each => each.what),
      view.handoffs.map(each => each.what),
      view.recent.at(-1)?.what,
    ]).toEqual([
      false,
      [whatOf('session-b', 'h1')],
      [whatOf('session-b', 'h1'), whatOf('session-c', 'h2')],
      whatOf('session-c', 'h2'),
    ])
  })
})
