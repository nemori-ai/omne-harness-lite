import type { Allowed } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { Desktop } from '../src/index.ts'
import {
  appFacts,
  memoryAccount,
  quickTimers,
  scriptedDesktop,
  scriptedEyes,
  scriptedGuard,
  scriptedHands,
  seen,
} from '../src/testing.ts'

const ALLOWED: Allowed = { app: 'Sheet', class: 'ordinary', site: null }
const settled = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate)
}

function world() {
  const paper = scriptedDesktop([
    {
      facts: appFacts('Sheet'),
      run: 'sheet#1',
      windows: [
        {
          id: '7',
          title: 'Budget',
          elements: [seen('a', 'text field', 'March', '1'), seen('b', 'button', 'Save')],
        },
      ],
    },
  ])
  const [guard, account, hands] = [scriptedGuard(), memoryAccount(), scriptedHands(paper)]
  const told: string[] = []
  const hears = { now: true }
  const make = (mark = 'm') =>
    new Desktop({
      eyes: scriptedEyes(paper),
      hands,
      guard,
      account,
      tell: async (scope, lock) => {
        told.push(`${scope} ${lock}`)
        return hears.now
      },
      timers: quickTimers(),
      owner: async () => 'mine',
      given: [],
      tenant: { changes: async () => [], denied: async () => [] },
      now: () => '',
      mark,
    })
  const desktop = make()
  const open = async (on = desktop, scope = 's') => {
    const answer = await on.open('mine', scope, { allowed: ALLOWED, window: null })
    return answer.kind === 'given' ? answer.value.window.window : answer.refusal.why
  }
  const act = async (window: string, on = desktop, scope = 's') => {
    const fill = { do: 'fill', text: '2', where: 'all', finish: 'leave' } as const
    const steps = [
      { ...fill, on: `${window}:a` },
      { ...fill, on: `${window}:a`, text: '3' },
    ]
    const answer = await on.act('mine', scope, { allowed: ALLOWED, window, steps, look: false })
    return answer.kind === 'given' ? answer.value : answer.refusal.why
  }
  return { paper, guard, account, hands, told, hears, make, desktop, open, act }
}

describe('a stop from the menu bar', () => {
  it('ends the batch between two keys, and nothing is looked at or done until the person takes it off', async () => {
    const { guard, account, hands, desktop, told, open, act } = world()
    const window = await open()
    hands.next = () => {
      guard.press('l1')
      return { kind: 'sent', kept: true }
    }
    expect(await act(window)).toMatchObject({
      steps: [{ end: 'done' }, { end: 'not-done' }],
      stopped: 'locked',
    })
    await settled()
    expect(account.locks).toEqual({ l1: [] })
    expect(guard.box.size).toBe(0)
    expect(told).toEqual(['s l1'])
    hands.next = undefined
    expect([await open(), await act(window)]).toEqual(['locked', 'locked'])
    expect(await desktop.identify('mine', 'Sheet')).toMatchObject({ refusal: { why: 'locked' } })
    expect(await desktop.apps('mine')).toMatchObject({ kind: 'given' })
    expect(hands.did).toHaveLength(1)

    guard.lift()
    await settled()
    expect([account.locks, guard.marks.size]).toEqual([{}, 0])
    expect(await act(window)).toMatchObject({ stopped: null })
    expect(told).toEqual(['s l1'])
  })

  it('is known from the hands themselves when they are quicker than the word of it', async () => {
    const { hands, open, act } = world()
    const window = await open()
    hands.next = () => ({ kind: 'refused', why: 'locked' })
    expect(await act(window)).toMatchObject({
      steps: [{ end: 'not-done' }, { end: 'not-done' }],
      stopped: 'locked',
    })
  })

  it('stands before anything is asked of the next holder, and is marked again in a helper that comes', async () => {
    const { guard, account, hands, make, open } = world()
    await open()
    guard.press('l1')
    await settled()
    guard.marks.clear()
    const next = make('n')
    expect(await next.begin()).toBe(true)
    await settled()
    expect([...guard.marks]).toEqual(['l1'])
    expect(await open(next)).toBe('locked')
    guard.lose()
    await settled()
    expect([...guard.marks]).toEqual(['l1'])
    expect(account.locks).toEqual({ l1: [] })
    expect(hands.did).toEqual([])
  })

  it('that only the helper could write down is brought along by it', async () => {
    const { guard, account, make, open } = world()
    guard.box.add('l9')
    const desktop = make('n')
    await desktop.begin()
    await settled()
    expect(account.locks).toEqual({ l9: [] })
    expect(guard.box.size).toBe(0)
    expect(await open(desktop)).toBe('locked')
  })

  it('is told to every session that has a window, again until it is heard, also by the next holder', async () => {
    const { guard, account, told, hears, make, open, act } = world()
    await act(await open())
    hears.now = false
    guard.press('l1')
    await settled()
    expect(account.locks).toEqual({ l1: ['s'] })
    expect(new Set(told)).toEqual(new Set(['s l1']))
    hears.now = true
    told.length = 0
    await make('n').begin()
    await settled()
    expect(told[0]).toBe('s l1')
    expect(account.locks).toEqual({ l1: [] })
  })

  it('does not come back when the disk was slow to forget it', async () => {
    const { guard, account, open, act } = world()
    await act(await open())
    const { lock } = account
    let fails = 2
    account.lock = async (name, owed) => (owed === null && fails-- > 0 ? false : lock(name, owed))
    guard.press('l1')
    await settled()
    guard.lift()
    await settled()
    expect(await open()).not.toBe('locked')
    expect([fails, account.locks]).toEqual([-1, {}])
  })
})

describe('a stop of one session', () => {
  it('ends what it has under way and is no lock', async () => {
    const { hands, desktop, open, act } = world()
    const window = await open()
    let stopping: Promise<unknown> | undefined
    hands.next = () => {
      stopping ??= desktop.stop('mine', 's')
      return { kind: 'sent', kept: true }
    }
    expect(await act(window)).toMatchObject({
      steps: [{ end: 'done' }, { end: 'not-done' }],
      stopped: 'cancelled',
    })
    expect(await stopping).toEqual({ kind: 'given', value: { stopped: 1 } })
    expect(await act(window)).toMatchObject({ stopped: null })
    expect(await desktop.stop('theirs', 's')).toMatchObject({ kind: 'refused' })
  })
})

describe('what the person sees in use', () => {
  it('is the applications of the windows that are held, and nothing once they are let go of', async () => {
    const { guard, desktop, open, act } = world()
    const window = await open()
    expect(guard.shown).toEqual({ windows: 0, apps: [] })
    await act(window)
    expect(guard.shown).toEqual({ windows: 1, apps: ['Sheet'] })
    expect(await desktop.release('s')).toBe(true)
    expect(guard.shown).toEqual({ windows: 0, apps: [] })
  })
})
