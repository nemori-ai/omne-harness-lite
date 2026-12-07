import { describe, expect, it } from 'vitest'
import type { DrbId } from '@omne-harness/drb-contract'
import { AGENT, ASKER, PERSON, TENANT, codeOf, dir, inner, valueOf, world } from './world.ts'

async function poster() {
  const w = world()
  const drb = await w.make('poster', [
    ['drafts', dir('/drafts')],
    ['final', dir('/final')],
  ])
  const note = (words: string, more: { member?: string; request?: string; drb?: DrbId } = {}) =>
    w.services.use.note(ASKER, PERSON, {
      drb: more.drb ?? drb,
      member: more.member ?? null,
      words,
      request: more.request ?? null,
    })
  const notes = async (of: DrbId = drb) =>
    valueOf(await w.services.manage.history(ASKER, of, 0, 50, ['note'])).map(each => each.what)
  const owed = async () => {
    const outbox = await w.store.outbox(TENANT)
    return outbox.kind === 'read' ? outbox.value.filter(each => each.kind === 'note') : outbox
  }
  return { ...w, drb, note, notes, owed }
}

describe('leaving a remark on a DRB or one of its members (DRB-22)', () => {
  it('records one entry and owes one event to those who follow it, with who said what', async () => {
    const w = await poster()
    const said = valueOf(await w.note('the date is the 12th, not the 11th'))
    expect(said.recalled).toBe(false)
    expect(await w.notes()).toEqual([
      { kind: 'note', member: null, words: 'the date is the 12th, not the 11th', request: null },
    ])
    expect(await w.owed()).toEqual([
      {
        id: `note:${w.drb}:${String(said.seq)}`,
        kind: 'note',
        drb: w.drb,
        seq: said.seq,
        by: PERSON,
        member: null,
        words: 'the date is the 12th, not the 11th',
        at: expect.any(String),
        outers: [],
      },
    ])
  })

  it('names a member as do names it, by the name of its role or its id, through a DRB held as a member', async () => {
    const w = await poster()
    const outer = await w.make('season', [['spring', inner(w.drb)]])
    valueOf(await w.note('too dark', { member: 'drafts' }))
    valueOf(await w.note('use the logo', { member: 'spring/final', drb: outer }))
    const [drafts, final] = valueOf(await w.services.manage.show(ASKER, w.drb)).drb.definition
      .members
    const [spring] = valueOf(await w.services.manage.show(ASKER, outer)).drb.definition.members
    expect([await w.notes(), await w.notes(outer)]).toEqual([
      [{ kind: 'note', member: [drafts!.id], words: 'too dark', request: null }],
      [{ kind: 'note', member: [spring!.id, final!.id], words: 'use the logo', request: null }],
    ])
  })

  it('refuses a member that is not there, and words that say nothing; nothing is recorded', async () => {
    const w = await poster()
    expect([
      codeOf(await w.note('x', { member: 'nowhere' })),
      codeOf(await w.note('   ')),
      await w.notes(),
      await w.owed(),
    ]).toEqual(['unknown-member', 'invalid-note', [], []])
  })

  it('recalls the same remark under the same request key, and refuses another remark under it', async () => {
    const w = await poster()
    const first = valueOf(await w.note('too dark', { member: 'drafts', request: 'n1' }))
    const again = valueOf(await w.note('too dark', { member: 'drafts', request: 'n1' }))
    expect([
      again,
      codeOf(await w.note('too bright', { member: 'drafts', request: 'n1' })),
    ]).toEqual([{ seq: first.seq, recalled: true }, 'request-conflict'])
    expect([(await w.notes()).length, ((await w.owed()) as unknown[]).length]).toEqual([1, 1])
  })

  it('is refused on a released DRB; on a sleeping one it is recorded and nobody is told', async () => {
    const w = await poster()
    valueOf(await w.services.close.sleep(ASKER, PERSON, w.drb))
    valueOf(await w.note('seen while it sleeps'))
    const asleep = [(await w.notes()).length, await w.owed()]
    const impact = valueOf(await w.services.close.impact(ASKER, w.drb, 'release'))
    valueOf(await w.services.close.release(ASKER, PERSON, w.drb, impact.basis))
    expect([asleep, codeOf(await w.note('too late'))]).toEqual([[1, []], 'released'])
  })

  it('is data: it hands nothing to any session, selects nothing and calls no tool', async () => {
    const w = await poster()
    valueOf(
      await w.services.use.note(ASKER, AGENT, {
        drb: w.drb,
        member: 'drafts',
        words: 'do it now',
        request: 'n1',
      }),
    )
    expect([w.ports.handed, w.ports.calls, w.ports.selecting]).toEqual([[], [], []])
  })
})
