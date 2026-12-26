/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: two, four and eight agents at once, beside somebody who writes on.
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { describe, expect, it } from 'vitest'
import { cell, paceOf, type Cell, type Part } from './many.ts'
import { A_MOMENT_MS, longestInFront, UNSEEN } from './own.ts'

const ROUNDS = 4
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

const all = (agents: number, value: unknown) =>
  Object.fromEntries(Array.from({ length: agents }, (_, at) => [`part-${'abcdefgh'[at]!}`, value]))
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
  it.each(SIZES)('%i who want the same paper, one after the other', LONG, async agents => {
    const got = await cell(agents, 'paper', async ({ letter, file, does, ref, lets }) => {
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
    keepsApart('one-paper', agents, got)
    expect(got.came).toEqual(all(agents, 'written'))
    const last = got.heard.filter(({ kind }) => kind === 'saved').length
    expect(last, 'each saved once').toBe(agents)
  })
  it.each(SIZES)('%i that slide, each with a pointer of its own', LONG, async agents => {
    const got = await cell(agents, 'nothing', async ({ name, ref, own, does }, nth) => {
      const said = []
      for (const to of [20, 80, 10 + nth * 10]) {
        const on = await ref(/slider "Slide".*?ref=(\S+)/u)
        said.push(...(await does({ do: 'set', on, to })))
      }
      const from = await own.ref(/text area "Page".*?ref=(\S+)/u)
      said.push(...(await does({ do: 'hover', on: from })))
      return [name, ...new Set(said)].length > 1 ? 'moved' : said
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
})
