import type { ImOutcome } from '@omne-harness/im-contract'
import { describe, expect, it } from 'vitest'
import type { Im } from '../src/index.ts'
import { BREAKS, BRIEF, createWorld, heardOf, hears, TENANT, type World } from './world.ts'

const WANTED = '按仓列出退货件数的表'
const why = (outcome: ImOutcome<unknown>): string => {
  if (outcome.kind !== 'refused') return outcome.kind
  const { reason } = outcome
  return 'why' in reason ? `${reason.kind}: ${reason.why}` : reason.kind
}
const goesOn = async (world: World, im: Im, ms = 2_000) => {
  world.passes(ms)
  await im.reconcile(TENANT)
}
/** A colleague asked for something, and the conversation that answers has read it. */
async function asked(brief: Partial<typeof BRIEF> = {}, world: World = createWorld()) {
  const im = world.starts()
  const { version: _version, id: _id, at: _at, ...given } = { ...BRIEF, ...brief }
  await im.briefs.put(TENANT, { ...given, version: 0 })
  await hears(im, heardOf(world, '能给张表吗', { id: 'C:q1', addressed: 'yes' }))
  await goesOn(world, im)
  world.reads()
  const exchange = async () => {
    const page = await im.exchanges.page(TENANT, null, 5)
    return page.kind === 'done' ? page.value.exchanges[0]! : Promise.reject(new Error('none'))
  }
  const session = (await exchange()).home!.session!
  const starts = (id = 'call-1') =>
    im.exchanges.start(TENANT, {
      id,
      session,
      wanted: WANTED,
      quoted: { by: '小李', text: '能给张表吗' },
    })
  return { world, im, session, exchange, starts }
}
type At = Awaited<ReturnType<typeof asked>>
const maker = ({ world }: Pick<At, 'world'>) => [...world.making.keys()][0]!
const gives = (at: At, id = 'g1', text = '苏州 1320 件', files: readonly string[] = []) =>
  at.im.exchanges.give(TENANT, { id, session: maker(at), text, files })
const told = ({ world, session }: At) => world.textsTo(session).slice(1)

describe('something a colleague wants made', () => {
  it('is made in a conversation of its own, in the workspace of the note, that is told who wants what in whose words', async () => {
    const at = await asked()
    at.world.busy.set('room/im/job/call-1', 'going')
    expect(await at.im.exchanges.placeOf(TENANT, at.session)).toEqual({
      kind: 'done',
      value: 'copy',
    })
    expect(await at.starts()).toEqual({ kind: 'done', value: 'started' })
    expect([...at.world.making.values()]).toEqual([
      { title: `给 #华东 做：${WANTED}`, shows: BRIEF.shows, isApart: true },
    ])
    const [text = ''] = at.world.textsTo(maker(at))
    expect(text).toContain('the group "华东"')
    expect(text).toContain(`<wanted>\n${WANTED}\n</wanted>`)
    expect(text).toContain('<said by="小李">\n能给张表吗\n</said>')
    expect(text).toContain('IM give')
    expect(await at.im.exchanges.working(TENANT)).toEqual({ kind: 'read', value: [maker(at)] })
    expect(told(at)).toEqual([])
  })

  it('is started once by one call, however often that is made', async () => {
    const at = await asked()
    await at.starts()
    await at.starts()
    expect(at.world.making.size).toBe(1)
    expect(at.world.textsTo(maker(at))).toHaveLength(1)
    await at.starts('call-2')
    expect(at.world.making.size).toBe(2)
  })

  it('is not started where the note opens no workspace, or by a conversation that answers nobody', async () => {
    const at = await asked({ shows: null })
    expect(await at.im.exchanges.placeOf(TENANT, at.session)).toEqual({
      kind: 'done',
      value: 'none',
    })
    expect(why(await at.starts())).toBe('no-place')
    const other = { id: 'x', session: 's-mine', wanted: WANTED, quoted: null }
    expect(why(await at.im.exchanges.start(TENANT, other))).toBe('answers-nobody')
    expect(why(await at.im.exchanges.placeOf(TENANT, 's-mine'))).toBe('answers-nobody')
    expect(at.world.making.size).toBe(0)
  })

  it('that could not be opened just now is opened in a moment; refused for good, those who answer hear that nothing comes', async () => {
    const at = await asked()
    at.world.opens.push('unknown')
    expect(await at.starts()).toEqual({ kind: 'done', value: 'starting' })
    at.world.busy.set('room/im/job/call-1', 'going')
    await goesOn(at.world, at.im, 16_000)
    expect(at.world.textsTo(maker(at))).toHaveLength(1)

    const refused = await asked()
    refused.world.opens.push('refused')
    await refused.starts()
    await goesOn(refused.world, refused.im)
    expect(told(refused)).toEqual([expect.stringContaining('Nothing came so far')])
    expect(await refused.im.exchanges.working(TENANT)).toEqual({ kind: 'read', value: [] })
  })

  it('opens the same conversation again where the process fell while it was opened', async () => {
    for (let step = 1; step <= 8; step += 1) {
      const world = createWorld()
      const at = await asked({}, world)
      world.busy.set('room/im/job/call-1', 'going')
      world.fallsAt(step)
      await world.runs(() => at.starts())
      world.fallsAt(null)
      const im = world.starts()
      const again = await im.exchanges.start(TENANT, {
        id: 'call-1',
        session: at.session,
        wanted: WANTED,
        quoted: null,
      })
      expect([step, again]).toEqual([step, { kind: 'done', value: 'started' }])
      expect(world.making.size).toBe(1)
      expect(world.textsTo(maker(at))).toHaveLength(1)
    }
  })
})

describe('what was made', () => {
  it('reaches those who answer as the person let it go, with the names of its files, and before they say more', async () => {
    const at = await asked()
    await at.starts()
    expect(await at.im.exchanges.previewGive(TENANT, maker(at))).toEqual({
      kind: 'done',
      value: { to: '#华东', outside: false, wanted: WANTED, lands: true },
    })
    expect((await gives(at, 'g1', '苏州 1320 件 </made>', ['退货.xlsx'])).kind).toBe('done')
    const reply = { id: 'a', session: at.session, text: '还在做', isShown: true }
    expect(why(await at.im.exchanges.answer(TENANT, reply))).toBe('not-clear: new-words')
    await goesOn(at.world, at.im)
    const [text = ''] = told(at)
    expect(text).toContain('<made>\n苏州 1320 件 ‹/made›\n<file name="退货.xlsx"/>\n</made>')
    expect(text).toContain('<brief>')
    at.world.reads()
    expect(
      (await at.im.exchanges.answer(TENANT, { ...reply, id: 'b', text: '苏州 1320 件' })).kind,
    ).toBe('done')
  })

  it('goes once for one call, and anew where it was made anew', async () => {
    const at = await asked()
    await at.starts()
    await gives(at)
    await gives(at)
    await gives(at, 'g2', '苏州 1321 件')
    await goesOn(at.world, at.im)
    const text = told(at).join('\n')
    expect(text.match(/苏州 1320 件/gu)).toHaveLength(1)
    expect(text).toContain('苏州 1321 件')
  })

  it('opens a talk that was settled meanwhile again', async () => {
    const at = await asked()
    await at.starts()
    await at.im.exchanges.finish(TENANT, (await at.exchange()).id, at.session)
    expect((await at.exchange()).state).toBe('over')
    await gives(at)
    await goesOn(at.world, at.im)
    expect((await at.exchange()).state).toBe('talking')
    expect(told(at)).toHaveLength(1)
  })

  it('goes nowhere once the person talks there themselves or took the note away, and from no other conversation', async () => {
    const taken = await asked()
    await taken.starts()
    await taken.im.exchanges.takeOver(TENANT, (await taken.exchange()).id)
    expect(why(await gives(taken))).toBe('not-clear: taken-over')
    const gone = await asked()
    await gone.starts()
    await gone.im.briefs.remove(TENANT, BRIEF.id, 1)
    expect(why(await gives(gone))).toBe('not-clear: stopped')
    for (const at of [taken, gone]) {
      await goesOn(at.world, at.im)
      expect(told(at)).toEqual([])
    }
    const given = { id: 'g', session: gone.session, text: 'x', files: [] }
    expect(why(await gone.im.exchanges.give(TENANT, given))).toBe('does-no-job')
    expect(why(await gone.im.exchanges.previewGive(TENANT, 's-mine'))).toBe('does-no-job')
  })
})

describe('whatever call of the storage goes wrong', () => {
  /** Each way it ends, with what is there afterwards, at every call and in every way the storage can fail. */
  async function everyBreak(
    run: (at: At) => Promise<ImOutcome<unknown>>,
    before?: (at: At) => Promise<unknown>,
  ) {
    const ends: { said: string; at: At }[] = []
    for (const how of BREAKS)
      for (let call = 1; call <= 60; call += 1) {
        const at = await asked()
        at.world.busy.set('room/im/job/call-1', 'going')
        await before?.(at)
        at.world.breaks(call, how)
        const said = await run(at).then(
          ({ kind }) => kind,
          () => 'not known',
        )
        if (at.world.calls() < call) break
        at.world.breaks(null)
        ends.push({ said, at })
      }
    return ends
  }

  it('a job is never said not to be there where it is', async () => {
    const ends = await everyBreak(at => at.starts())
    for (const { said, at } of ends) {
      const jobs = await at.im.exchanges.working(TENANT)
      expect(jobs.kind === 'read' && jobs.value.length === 1 && said === 'unavailable').toBe(false)
    }
    expect(ends.map(({ said }) => said)).toContain('unavailable')
    expect(ends.map(({ said }) => said)).toContain('done')
  })

  it('a result is never said not to have gone where it did', async () => {
    const ends = await everyBreak(
      at => gives(at),
      at => at.starts(),
    )
    for (const { said, at } of ends) {
      await goesOn(at.world, at.im)
      const isThere = told(at).join('').includes('苏州 1320 件')
      expect([said, isThere]).not.toEqual(['unavailable', true])
      if (said === 'done') expect(isThere).toBe(true)
    }
    expect(ends.map(({ said }) => said)).toContain('unavailable')
  })
})

/** The person chose that what colleagues want is made right in the workspace. */
const THERE = { shows: { ...BRIEF.shows!, madeThere: true } } as const
describe('while the person has not read what is made right in the workspace', () => {
  const aloud = (at: At, id: string) =>
    at.im.exchanges.answer(TENANT, { id, session: at.session, text: '46 份', isShown: false })
  const barred = async ({ im }: At) => {
    const read = await im.exchanges.draftsOnly(TENANT)
    return read.kind === 'read' ? read.value.map(({ why: because }) => because) : read.kind
  }
  it('nothing is said from that workspace which they did not read, until it is handed over or put away', async () => {
    const at = await asked(THERE)
    expect((await aloud(at, 'a')).kind).toBe('done')
    at.world.busy.set('room/im/job/call-1', 'going')
    await at.starts()
    expect(why(await aloud(at, 'b'))).toBe('drafts-only: made')
    expect(await barred(at)).toEqual(['made'])
    const shown = { id: 'c', session: at.session, text: '在做了', isShown: true }
    expect((await at.im.exchanges.answer(TENANT, shown)).kind).toBe('done')
    await gives(at)
    expect(await barred(at)).toEqual([])

    const away = await asked(THERE)
    await away.starts()
    away.world.archived.add(maker(away))
    expect(await barred(away)).toEqual(['made'])
    await away.im.tidies(TENANT)
    expect(await barred(away)).toEqual([])
  })

  it('a note that shows another workspace is not held up by it', async () => {
    const at = await asked(THERE)
    await at.starts()
    const { version: _version, id: _id, at: _at, ...given } = BRIEF
    const shows = { ...BRIEF.shows!, workspace: 'another' }
    await at.im.briefs.put(TENANT, { ...given, shows, version: 1 })
    expect(await barred(at)).toEqual([])
  })
})

describe('where nothing was let go', () => {
  it('those who answer hear so after the person who talked there themselves handed it back', async () => {
    const at = await asked()
    await at.starts()
    const { id } = await at.exchange()
    await at.im.exchanges.takeOver(TENANT, id)
    await goesOn(at.world, at.im, 16_000)
    await at.im.exchanges.handBack(TENANT, id)
    await goesOn(at.world, at.im, 400_000)
    await goesOn(at.world, at.im)
    expect(told(at)).toEqual([expect.stringContaining('Nothing came so far')])
  })

  it('those who answer hear so once the work rests, once, and hear of what comes later', async () => {
    const at = await asked()
    at.world.busy.set('room/im/job/call-1', 'going')
    await at.starts()
    await goesOn(at.world, at.im, 16_000)
    await goesOn(at.world, at.im, 16_000)
    expect(told(at)).toEqual([])
    at.world.busy.delete('room/im/job/call-1')
    for (const _look of [1, 2, 3]) await goesOn(at.world, at.im, 16_000)
    expect(told(at)).toEqual([expect.stringContaining('Nothing came so far')])
    expect(told(at)[0]).toContain(WANTED)
    await gives(at)
    await goesOn(at.world, at.im)
    expect(told(at)).toHaveLength(2)
    expect(told(at)[1]).toContain('苏州 1320 件')
  })

  it('nothing is said after something was given, nor in a talk that is settled', async () => {
    const given = await asked()
    await given.starts()
    await gives(given)
    for (const _look of [1, 2]) await goesOn(given.world, given.im, 16_000)
    expect(told(given)).toHaveLength(1)
    const over = await asked()
    await over.starts()
    await over.im.exchanges.finish(TENANT, (await over.exchange()).id, over.session)
    for (const _look of [1, 2]) await goesOn(over.world, over.im, 16_000)
    expect((await over.exchange()).state).toBe('over')
    expect(told(over)).toEqual([])
  })

  it('a conversation that was put away makes nothing any more', async () => {
    const at = await asked()
    await at.starts()
    await gives(at)
    at.world.archived.add(maker(at))
    await at.im.tidies(TENANT)
    expect(await at.im.exchanges.working(TENANT)).toEqual({ kind: 'read', value: [] })
    expect(why(await gives(at, 'g2'))).toBe('does-no-job')
  })
})

describe('made in a copy of its own', () => {
  const draftsOnly = async ({ im }: At) => {
    const read = await im.exchanges.draftsOnly(TENANT)
    return read.kind === 'read' ? read.value : read.kind
  }
  it('it holds nobody up who answers, and they say nothing of it: nobody sees it there', async () => {
    const at = await asked()
    at.world.busy.set('room/im/job/call-1', 'going')
    await at.starts()
    expect(await draftsOnly(at)).toEqual([])
    const aloud = { id: 'a', session: at.session, text: '46 份', isShown: false }
    expect((await at.im.exchanges.answer(TENANT, aloud)).kind).toBe('done')
  })

  it('comes into the workspace once the person let it be handed over, and not before', async () => {
    const at = await asked()
    await at.starts()
    for (const _look of [1, 2]) await goesOn(at.world, at.im, 16_000)
    expect(at.world.landing).toEqual([])
    await gives(at)
    await gives(at, 'g2', '苏州 1321 件')
    for (const _look of [1, 2]) await goesOn(at.world, at.im, 16_000)
    expect(at.world.landing).toEqual([maker(at)])
    const again = await at.im.exchanges.previewGive(TENANT, maker(at))
    expect(again).toMatchObject({ value: { lands: false } })
  })

  it('comes there though nobody answered for the copies at first, and though what makes it was put away meanwhile', async () => {
    const at = await asked()
    await at.starts()
    at.world.deaf.copies = 2
    expect((await gives(at)).kind).toBe('done')
    expect(at.world.landing).toEqual([])
    at.world.archived.add(maker(at))
    await at.im.tidies(TENANT)
    for (const _look of [1, 2, 3]) await goesOn(at.world, at.im, 16_000)
    expect(at.world.landing).toEqual([maker(at)])
    const owing = await at.world.store.owing(TENANT, at.world.now())
    expect(owing).toMatchObject({ value: { jobs: [] } })
  })

  it('comes there wherever the process falls while it is handed over', async () => {
    for (let step = 1; step <= 6; step += 1) {
      const world = createWorld()
      const at = await asked({}, world)
      await at.starts()
      world.fallsAt(step)
      await world.runs(() => gives(at))
      world.fallsAt(null)
      const im = world.starts()
      const given = { id: 'g1', session: maker(at), text: '苏州 1320 件', files: [] }
      await im.exchanges.give(TENANT, given)
      await goesOn(world, im, 16_000)
      expect([step, new Set(world.landing)]).toEqual([step, new Set([maker(at)])])
      expect(
        told(at)
          .join('')
          .match(/苏州 1320 件/gu),
      ).toHaveLength(1)
    }
  })

  it('is made right in the workspace where the person chose that, and then there is nothing to let', async () => {
    const at = await asked(THERE)
    expect(await at.im.exchanges.placeOf(TENANT, at.session)).toEqual({
      kind: 'done',
      value: 'workspace',
    })
    await at.starts()
    expect([...at.world.making.values()]).toMatchObject([{ isApart: false }])
    expect(at.world.textsTo(maker(at))[0]).not.toContain('a copy of your own')
    expect(await at.im.exchanges.previewGive(TENANT, maker(at))).toMatchObject({
      value: { lands: false },
    })
    await gives(at)
    await goesOn(at.world, at.im, 16_000)
    expect(at.world.landing).toEqual([])
  })
})

describe('what is written down of a job in a copy', () => {
  const jobOf = async ({ world }: At) => {
    const read = await world.store.job(TENANT, 'call-1')
    return read.kind === 'read' ? read.value : null
  }
  it('is that it is held, then that it is to be let until the copy heard it, and then that it was', async () => {
    const at = await asked()
    await at.starts()
    expect(await jobOf(at)).toMatchObject({ copy: 'held' })
    expect(at.world.textsTo(maker(at))[0]).toContain('a copy of your own')
    at.world.deaf.copies = 2
    await gives(at)
    expect(await jobOf(at)).toMatchObject({ copy: 'letting', state: 'working', given: 1 })
    await gives(at, 'g2', '苏州 1321 件')
    const letting = await jobOf(at)
    expect(letting).toMatchObject({ copy: 'letting', given: 2 })
    expect(Date.parse(letting!.due!) - Date.parse(at.world.now())).toBe(15_000)
    await goesOn(at.world, at.im, 16_000)
    expect(await jobOf(at)).toMatchObject({ copy: 'let', due: null, given: 2 })
  })

  it('is nothing where it is made right in the workspace, and it says so', async () => {
    const at = await asked(THERE)
    await at.starts()
    expect(await jobOf(at)).not.toHaveProperty('copy')
    expect(at.world.textsTo(maker(at))[0]).toContain('Make it in this workspace.\n')
  })
})

it('a round that makes something and breaks off is at rest: those who answer hear that nothing came', async () => {
  const at = await asked()
  at.world.busy.set('room/im/job/call-1', 'going')
  await at.starts()
  await goesOn(at.world, at.im, 16_000)
  at.world.busy.set('room/im/job/call-1', 'failed')
  for (const _look of [1, 2]) await goesOn(at.world, at.im, 16_000)
  expect(told(at)).toEqual([expect.stringContaining('Nothing came so far')])
})

describe('the person hears', () => {
  const heard = ({ world }: At) => [...world.told.values()]
  it('that what they let be made was not begun, and why', async () => {
    for (const reason of ['no-copies', 'no-room', 'too-many', 'refused'] as const) {
      const at = await asked()
      at.world.opens.push(reason)
      await at.starts()
      await goesOn(at.world, at.im)
      expect(heard(at)).toMatchObject([
        { kind: 'not-begun', why: reason, text: WANTED, place: '华东' },
      ])
      expect(told(at)).toEqual([expect.stringContaining('Nothing came so far')])
    }
  })

  it('that it was not begun where nobody could tell for ten minutes, and it is tried no more', async () => {
    const at = await asked()
    at.world.opens.push(...Array.from({ length: 100 }, () => 'unknown' as const))
    await at.starts()
    for (let quarter = 0; quarter < 39; quarter += 1) await goesOn(at.world, at.im, 15_000)
    expect(heard(at)).toEqual([])
    for (let quarter = 0; quarter < 3; quarter += 1) await goesOn(at.world, at.im, 15_000)
    expect(heard(at)).toMatchObject([{ kind: 'not-begun', why: 'no-answer' }])
    const left = at.world.opens.length
    await goesOn(at.world, at.im, 60_000)
    expect(at.world.opens).toHaveLength(left)
  })

  it('nothing where it was only slow to begin', async () => {
    const at = await asked()
    at.world.opens.push('unknown')
    await at.starts()
    await goesOn(at.world, at.im, 16_000)
    expect(heard(at)).toEqual([])
  })
})
