/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: two, four and eight agents at once, beside somebody who writes on.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DESKS } from '@omne-harness/computer-testbed/apps'
import { MAY_ADD_A_SCREEN, TRIAL_APPS } from '@omne-harness/computer-testbed/outside'
import { describe, expect, it } from 'vitest'
import { cell, paceOf, type Cell, type Part } from './many.ts'
import { A_MOMENT_MS, longestInFront, UNSEEN } from './own.ts'

const ROUNDS = 4
const all = (agents: number, value: unknown) =>
  Object.fromEntries(Array.from({ length: agents }, (_, at) => [`part-${'abcdefgh'[at]!}`, value]))
type Copied = Readonly<Record<string, readonly [boolean, string, boolean]>>
/** Pressed until it goes: others may have a question of theirs up just then. */
async function asked(own: Part['own'], on: string) {
  for (let left = 100; ; left -= 1) {
    const got = await own.act({ do: 'click', on, times: 1, held: [] }).catch(() => undefined)
    if (got !== undefined && got.steps[0]?.end !== 'refused') return got
    if (left === 0) throw new Error('never came to ask')
    await sleep(400)
  }
}
const counted = ({ heard }: Cell, name: string) =>
  heard.filter(({ kind, window }) => kind === 'count' && window === name).length

/** All but the first, whom something befalls. */
const others = (agents: number, value: unknown) => {
  const { 'part-a': _, ...rest } = all(agents, value)
  return rest
}
const restOf = ({ came }: Cell) => {
  const { 'part-a': first, ...rest } = came
  return { first, rest }
}

/** The person has everything they had, and nothing came to a window but what its own agent did. */
function keepsApart(which: string, agents: number, got: Cell) {
  const { came, astray, took, putOff, person, seen } = got
  process.stdout.write(
    `CELL ${JSON.stringify({ which, agents, came, astray: astray.length, ...paceOf(took), putOff, lost: person.lost, typed: person.typed, shown: seen.shown, moved: seen.windowsMoved })}\n`,
  )
  expect(astray, 'nothing of one comes to another').toEqual([])
  expect(person).toMatchObject({ lost: 0, copied: 0 })
  expect(seen).toMatchObject(UNSEEN)
  expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
}
const works = async ({ writes, does, ref }: Part) => {
  let right = 0
  for (let round = 0; round < ROUNDS; round += 1) {
    if (await writes(round)) right += 1
    const on = await ref(/button "Count" .*?ref=(\S+)/u)
    await does({ do: 'click', on, times: 1, held: [] })
  }
  return right
}

const kindsOf = ({ heard }: Cell, name: string, kind: string) =>
  heard.filter(one => one.kind === kind && one.window === name).map(({ what }) => what)
const SIZES = [2, 4, 8]
const LONG = { timeout: 180_000 }

describe('agents at once', { skip: !MAY_ADD_A_SCREEN }, () => {
  it.each(SIZES)('%i, each at an application of its own', LONG, async agents => {
    const got = await cell(agents, 'nothing', works)
    keepsApart('own-applications', agents, got)
    expect(got.came).toEqual(all(agents, ROUNDS))
    for (const name of Object.keys(got.came)) expect(counted(got, name)).toBe(ROUNDS)
  })
  it.each(SIZES)('%i in windows of one application', LONG, async agents => {
    const got = await cell(agents, 'application', works)
    keepsApart('one-application', agents, got)
    expect(got.came).toEqual(all(agents, ROUNDS))
    for (const name of Object.keys(got.came)) expect(counted(got, name)).toBe(ROUNDS)
  })
  it.each(
    SIZES.flatMap(agents => (['paper', 'window'] as const).map(which => [agents, which] as const)),
  )('%i who want the same %s, one after the other', LONG, async (agents, which) => {
    const got = await cell(agents, which, async ({ letter, file, does, ref, lets }) => {
      const on = await ref(/text area "Page".*?ref=(\S+)/u)
      const text = `${letter.repeat(6)};`
      const ends = await does(
        { do: 'fill', on, text, where: 'end', finish: 'stay' },
        { do: 'press', key: 's', held: ['cmd'] },
      )
      await expect.poll(() => readFileSync(file, 'utf8'), { timeout: 3_000 }).toContain(text)
      await lets()
      return ends.includes('refused') ? ends : 'written'
    })
    keepsApart(`one-${which}`, agents, got)
    expect(got.came).toEqual(all(agents, 'written'))
    const last = got.heard.filter(({ kind }) => kind === 'saved').length
    expect(last, 'each saved once').toBe(agents)
  })
  it.each(SIZES)('%i that slide, each with a pointer of its own', LONG, async agents => {
    const got = await cell(agents, 'nothing', async ({ ref, own, does }, nth) => {
      const said = []
      for (const to of [20, 80, 10 + nth * 10]) {
        const on = await ref(/slider "Slide".*?ref=(\S+)/u)
        said.push(...(await does({ do: 'set', on, to })))
      }
      const from = await own.ref(/text area "Page".*?ref=(\S+)/u)
      said.push(...(await does({ do: 'hover', on: from })))
      return said.every(end => end === 'done' || end === 'sent') ? 'moved' : said
    })
    keepsApart('pointers', agents, got)
    expect(got.came).toEqual(all(agents, 'moved'))
    for (const [nth, name] of Object.keys(all(agents, 0)).entries())
      expect(kindsOf(got, name, 'slide').at(-1)).toBe(String(10 + nth * 10))
  })
  it.each(SIZES)('%i that would copy: none may, and they write on', LONG, async agents => {
    const got = await cell(agents, 'nothing', async ({ does, writes }) => {
      const before = await writes(0)
      const [copies] = await does({ do: 'press', key: 'c', held: ['cmd'] })
      return [before, copies, await writes(1)]
    })
    keepsApart('clipboard', agents, got)
    for (const [name, [before, copies, after]] of Object.entries(got.came as Copied))
      expect([name, before, copies.startsWith('refused'), after]).toEqual([name, true, true, true])
  })
  it.each(SIZES)(
    '%i while each in turn has a question of the application up',
    LONG,
    async agents => {
      const got = await cell(agents, 'application', async ({ own, does, ref, writes }) => {
        const right = [await writes(0)]
        const on = await ref(/button "Ask" .*?ref=(\S+)/u)
        const { windows } = await asked(own, on)
        if (windows[0] === undefined) return 'no question came up'
        await sleep(700)
        await own.inWindow(windows[0].window).press('Yes')
        await sleep(300)
        right.push(await writes(1))
        const count = await ref(/button "Count" .*?ref=(\S+)/u)
        await does({ do: 'click', on: count, times: 1, held: [] })
        return right
      })
      keepsApart('questions', agents, got)
      expect(got.came).toEqual(all(agents, [true, true]))
      for (const name of Object.keys(got.came))
        expect([kindsOf(got, name, 'answered'), counted(got, name)]).toEqual([['yes'], 1])
    },
  )
  it.each(SIZES)('%i that open a menu at the same time', LONG, async agents => {
    const got = await cell(agents, 'nothing', async ({ does, ref }) => {
      const ends = []
      for (const name of ['Two', 'Three', 'One']) {
        const on = await ref(/pop up button "Few" .*?ref=(\S+)/u)
        ends.push(...(await does({ do: 'menu', on, path: [name] })))
      }
      return ends
    })
    keepsApart('menus', agents, got)
    for (const name of Object.keys(got.came))
      expect(kindsOf(got, name, 'pick')).toEqual(['Two', 'Three', 'One'])
  })
  it.each(SIZES)('%i, and one falls with a key held down', LONG, async agents => {
    const got = await cell(agents, 'nothing', async (part, nth) => {
      if (nth > 0) return works(part)
      const { letter, own, falls, follows, hears } = part
      const keys = Array.from(
        { length: 40 },
        () => ({ do: 'press', key: letter, held: ['shift'] }) as const,
      )
      const under = own.act(...keys).then(({ steps }) => steps.length, String)
      await hears('key', 5)
      const from = performance.now()
      const isLetGo = await falls()
      const isSoon = performance.now() - from < 2_000
      await under
      const next = await follows()
      await next.act({ do: 'press', key: letter, held: [] })
      return { isLetGo, isSoon }
    })
    keepsApart('falls-with-a-key', agents, got)
    const { first, rest } = restOf(got)
    expect(first).toEqual({ isLetGo: true, isSoon: true })
    const keys = kindsOf(got, 'part-a', 'key')
    expect([keys.length > 5, keys.length < 41], 'it fell on the way').toEqual([true, true])
    expect(new Set(keys.slice(0, -1)), 'with the key held').toEqual(new Set(['131072:A']))
    expect(keys.at(-1), 'and the next one there is as it was sent').toBe('0:a')
    expect(rest).toEqual(others(agents, ROUNDS))
  })
  it.each(SIZES)('%i, and one is broken off while it drags', LONG, async agents => {
    const got = await cell(
      agents,
      'nothing',
      async (part, nth) => {
        if (nth > 0) return works(part)
        const { ref, stops, does, hears } = part
        const [from, to] = [
          await ref(/slider "Slide".*?ref=(\S+)/u),
          await ref(/text area "Page".*?ref=(\S+)/u),
        ]
        // Beside somebody who writes on nothing is dragged: it goes when they rest.
        const under = does({ do: 'drag', from, to })
        await hears('press')
        await stops()
        const ends = await under
        // It has let go of the button where the next press comes through.
        const on = await ref(/button "Count" .*?ref=(\S+)/u)
        return { ends, after: await does({ do: 'click', on, times: 1, held: [] }) }
      },
      { isBusy: true },
    )
    keepsApart('broken-off-dragging', agents, got)
    const { first, rest } = restOf(got)
    expect(first).toEqual({
      ends: [expect.stringMatching(/^(?:unknown|not-done)$/u)],
      after: ['sent'],
    })
    expect(
      kindsOf(got, 'part-a', 'slide').filter(at => at !== '10'),
      'it is put back',
    ).toEqual([])
    expect(counted(got, 'part-a')).toBe(1)
    expect(rest).toEqual(others(agents, ROUNDS))
  })
  it.each(SIZES)('%i who want the same paper, and the one who has it falls', LONG, async agents => {
    const got = await cell(
      agents,
      'paper',
      async ({ letter, file, does, ref, lets, falls }, nth) => {
        const on = await ref(/text area "Page".*?ref=(\S+)/u)
        if (nth === 0) {
          await does({ do: 'fill', on, text: 'a', where: 'end', finish: 'stay' })
          return falls()
        }
        const text = `${letter.repeat(6)};`
        await does(
          { do: 'fill', on, text, where: 'end', finish: 'stay' },
          { do: 'press', key: 's', held: ['cmd'] },
        )
        await expect.poll(() => readFileSync(file, 'utf8'), { timeout: 3_000 }).toContain(text)
        await lets()
        return 'written'
      },
    )
    keepsApart('falls-with-the-paper', agents, got)
    expect(restOf(got)).toEqual({ first: true, rest: others(agents, 'written') })
  })
  it.each(SIZES)('%i, and the person goes to where one works', LONG, async agents => {
    const [desk] = DESKS
    const got = await cell(
      agents,
      'nothing',
      async (part, nth) => {
        if (nth > 0) return works(part)
        const { letter, own, hears, personPresses } = part
        const keys = Array.from(
          { length: 60 },
          () => ({ do: 'press', key: letter, held: [] }) as const,
        )
        // On a busy machine a key may show too late, or the application not answer: whoever works looks, and goes on.
        const goesOn = async (
          left: number,
        ): Promise<Awaited<ReturnType<typeof own.act>>['steps']> => {
          const { steps } = await own.act(...keys)
          const stop = steps.find(({ end }) => end !== 'done')
          const isSlow =
            stop?.end === 'sent' || (stop?.end === 'refused' && stop.why === 'not-answering')
          return isSlow && left > 0 ? goesOn(left - 1) : steps
        }
        const under = goesOn(10).catch(String)
        await hears('key', 5).catch(async (why: unknown) => {
          throw new Error(`${String(why)}: ${JSON.stringify((await under).slice(0, 6))}`)
        })
        await personPresses()
        execFileSync('/usr/bin/open', ['-a', join(TRIAL_APPS, `${desk!.name}.app`)])
        const told = await under
        await sleep(1_000)
        return { ends: typeof told === 'string' ? told : told.at(-1)?.end }
      },
      { typist: false },
    )
    const { first, rest } = restOf(got) as {
      first: { ends: string }
      rest: unknown
    }
    // The system may take seconds to bring it, long after it was asked to: until then the person is elsewhere. Before that it
    // may have come forward by itself, and was sent back at once.
    const came = got.seen.went.findLast(line => line.startsWith(`${desk!.name} `))
    expect(came, 'it came before the person').toBeDefined()
    const cameAt = got.seen.began + Number(came!.split(' ').at(-1)) / 1_000
    const keys = got.heard.filter(({ kind, window }) => kind === 'key' && window === 'part-a')
    const after = keys.filter(({ at }) => at > cameAt).map(({ at }) => at - cameAt)
    const shown = got.seen.shown.filter(({ name }) => name !== desk!.name)
    process.stdout.write(
      `CELL ${JSON.stringify({ which: 'person-comes', agents, came: got.came, astray: got.astray.length, ...paceOf(got.took), putOff: got.putOff, lost: 0, shown, heard: keys.length, after })}\n`,
    )
    expect(Math.max(0, ...after), 'no key comes where the person is').toBeLessThan(0.5)
    expect(got.astray).toEqual([])
    expect(shown).toEqual([])
    expect(first.ends, 'it was at work, and gave way').toMatch(/^(?:refused|unknown|not-done)$/u)
    expect(
      got.seen.shown.map(({ name }) => name),
      'the person has it',
    ).toContain(desk!.name)
    expect(rest).toEqual(others(agents, ROUNDS))
  })
  it('tells a key that nobody at that window has', LONG, async () => {
    const got = await cell(2, 'nothing', async ({ does }, nth) =>
      nth === 0 ? does({ do: 'press', key: 'b', held: [] }) : 'rests',
    )
    expect(got.astray.map(({ window, what }) => [window, what])).toEqual([['part-a', '0:b']])
  })
})
