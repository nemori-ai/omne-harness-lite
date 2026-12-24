import type { WindowSight } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { Desktop } from '../src/index.ts'
import {
  appFacts,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  scriptedLive,
  seen,
} from '../src/testing.ts'
import { TAKES_WITHIN_MS } from '../src/watching.ts'

const settled = async () => {
  for (let turn = 0; turn < 40; turn += 1) await new Promise(setImmediate)
}
/** Time that stands still until a test moves it. */
function clock() {
  const waiting = new Set<{ at: number; due: () => void }>()
  let now = 0
  return {
    timers: {
      now: () => now,
      after(ms: number, due: () => void) {
        const one = { at: now + ms, due }
        waiting.add(one)
        return () => void waiting.delete(one)
      },
    },
    async pass(ms: number) {
      now += ms
      for (const one of waiting) if (one.at <= now && waiting.delete(one)) one.due()
      await settled()
    },
  }
}

async function world() {
  const window = { id: '7', title: 'Plan', elements: [seen('a', 'text field', 'City', 'Lisbon')] }
  const paper = scriptedDesktop([{ facts: appFacts('Notes'), run: 'notes#1', windows: [window] }])
  const [live, time] = [scriptedLive(), clock()]
  const desktop = new Desktop({
    ...scriptedActing(paper),
    eyes: scriptedEyes(paper, live),
    timers: time.timers,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  const allowed = { app: 'Notes', class: 'ordinary', site: null } as const
  await desktop.open('mine', 's', { allowed, window: null })
  const all = await desktop.person.windows('mine')
  const key = all.kind === 'given' ? all.value.windows[0]!.window : ''
  const watch = async (pixels = 800) => {
    const answer = await desktop.person.watch('mine', key, pixels)
    if (answer.kind !== 'given') throw new Error(answer.refusal.why)
    return answer.value
  }
  const next = async (who: number) => {
    const answer = await desktop.person.sights('mine', who)
    if (answer.kind !== 'given') throw new Error(answer.refusal.why)
    return answer.value
  }
  const told = ({ sights }: Readonly<{ sights: readonly WindowSight[] }>) =>
    sights.map(sight => (sight.kind === 'picture' ? sight.picture.number : sight.kind))
  return { desktop, paper, window, live, time, key, watch, next, told }
}

describe('a window somebody watches', () => {
  it('is told as it is now, then by its pictures, which are taken once however many watch', async () => {
    const { live, watch, next, told } = await world()
    expect(live.asked).toEqual([])
    const [one, other] = [await watch(800), await watch(1200)]
    expect(await next(one)).toEqual({
      sights: [
        { kind: 'held', hold: { holder: 'agent', locked: false } },
        { kind: 'face', title: 'Plan', onScreen: true },
      ],
      over: null,
    })
    live.shows('7', { number: 1, alone: true })
    live.shows('7', { number: 2 })
    expect([told(await next(one)), told(await next(other))]).toEqual([
      [1, 2],
      ['held', 'face', 1, 2],
    ])
    expect(live.asked).toEqual(['watch 7 800', 'watch 7 1200', 'seen 7 1', 'seen 7 2'])
  })

  it('waits for the next thing, and says after a while that there was none', async () => {
    const { live, watch, next, told, time } = await world()
    const who = await watch()
    await next(who)
    const waiting = next(who)
    live.shows('7', { number: 1, alone: true })
    expect(told(await waiting)).toEqual([1])
    const nothing = next(who)
    await settled()
    await time.pass(4_000)
    expect(await nothing).toEqual({ sights: [], over: null })
  })

  it('costs nothing once nobody watches: they left, or took nothing for a while', async () => {
    const { desktop, live, watch, next, time } = await world()
    const [one, other] = [await watch(), await watch()]
    await desktop.person.unwatch('mine', one)
    expect(live.asked).not.toContain('unwatch 7')
    await next(other)
    await time.pass(TAKES_WITHIN_MS)
    expect(live.asked.at(-1)).toBe('unwatch 7')
    expect(await next(other)).toEqual({ sights: [], over: 'broke' })
    await watch()
    expect(live.asked.at(-1)).toBe('watch 7 800')
  })

  it('says at once whose it is now, and its new title before long', async () => {
    const { desktop, watch, next, key, window, time } = await world()
    const who = await watch()
    await next(who)
    const waiting = next(who)
    await desktop.person.take('mine', key, null)
    expect((await waiting).sights).toMatchObject([{ kind: 'held', hold: { holder: 'person' } }])
    window.title = 'Plan 2'
    await time.pass(2_000)
    expect((await next(who)).sights).toEqual([{ kind: 'face', title: 'Plan 2', onScreen: true }])
  })

  it('is said to be in use from the first thing the agent does there until a while after the last', async () => {
    const { desktop, time } = await world()
    const said: boolean[] = []
    const busy = async () => {
      const all = await desktop.person.windows('mine')
      return all.kind === 'given' && all.value.windows[0]!.busy
    }
    desktop.person.onChange(() => void busy().then(is => said.push(is)))
    const allowed = { app: 'Notes', class: 'ordinary', site: null } as const
    const read = () =>
      desktop.read('mine', 's', {
        allowed,
        window: 'wm-1',
        what: 'text',
        scope: null,
        cursor: null,
      })
    expect(await busy()).toBe(false)
    await read()
    await time.pass(2_000)
    await read()
    await time.pass(2_000)
    expect([await busy(), said]).toEqual([true, [true]])
    await time.pass(3_000)
    expect([await busy(), said]).toEqual([false, [true, false]])
  })

  it('is over when it closes, and to be watched again when only its pictures broke', async () => {
    const { desktop, paper, live, watch, next, time, key } = await world()
    const who = await watch()
    await next(who)
    live.ends('7')
    expect(await next(who)).toEqual({ sights: [], over: 'broke' })
    const again = await watch()
    await next(again)
    const waiting = next(again)
    paper.apps[0]!.windows.length = 0
    await time.pass(2_000)
    expect(await waiting).toEqual({ sights: [], over: 'closed' })
    expect(live.asked.at(-1)).toBe('unwatch 7')
    expect(await desktop.person.watch('mine', key, 800)).toEqual({
      kind: 'refused',
      refusal: { why: 'closed' },
    })
  })

  it('is shown to its own tenant alone', async () => {
    const { desktop, key, watch, live } = await world()
    const who = await watch()
    const foreign = { kind: 'refused', refusal: { why: 'away', because: 'another-tenant' } }
    expect(await desktop.person.watch('other', key, 800)).toEqual(foreign)
    expect(await desktop.person.sights('other', who)).toEqual(foreign)
    expect(await desktop.person.unwatch('other', who)).toEqual(foreign)
    expect(live.asked).toEqual(['watch 7 800'])
  })
})
