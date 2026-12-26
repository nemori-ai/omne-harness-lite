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
  const make = (mark = 'm', more: object = {}) =>
    new Desktop({
      eyes: scriptedEyes(paper),
      hands,
      guard,
      account,
      tell: async (scope, { name }) => {
        told.push(`${scope} ${name}`)
        return hears.now ? 'heard' : 'not-told'
      },
      close: async () => true,
      timers: quickTimers(),
      owner: async () => 'mine',
      given: [],
      tenant: { changes: async () => [], denied: async () => [] },
      now: () => '',
      mark,
      ...more,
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
    expect(await act(window)).toBe('look-first')
    expect(await open()).toBe(window)
    expect(await act(window)).toMatchObject({ stopped: null })
    expect(told).toEqual(['s l1'])
  })

  it('has every window looked at again, also one that was only looked at before', async () => {
    const { guard, open, act } = world()
    const window = await open()
    guard.press('l1')
    guard.lift()
    await settled()
    expect(await act(window)).toBe('look-first')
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
    const { guard, account, hands, desktop, make, open } = world()
    await open()
    guard.press('l1')
    await settled()
    desktop.end()
    guard.lose()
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

describe('what is under way when the person stops everything', () => {
  it('gives nothing it took: no outline, no text and no picture', async () => {
    const { paper, guard, open, desktop } = world()
    const window = await open()
    const wanted = { allowed: ALLOWED, window } as const
    const looks = [
      () => desktop.open('mine', 't', { allowed: ALLOWED, window: null }),
      () => desktop.find('mine', 's', { ...wanted, query: 'march', role: null }),
      () => desktop.read('mine', 's', { ...wanted, what: 'text', scope: null, cursor: null }),
      () => desktop.shot('mine', 's', { ...wanted, scope: null, longSide: 100 }),
      () => desktop.names('mine', window, [`${window}:a`]),
    ]
    for (const [at, look] of looks.entries()) {
      const going = look()
      await new Promise<void>(done => {
        const { push } = paper.asked
        paper.asked.push = what => {
          guard.press(`l${String(at)}`)
          paper.asked.push = push
          done()
          return push.call(paper.asked, what)
        }
      })
      expect(await going).toMatchObject({ refusal: { why: 'locked' } })
      guard.lift()
      await settled()
    }
  })

  it('takes no further look at the window of a batch, and no picture of it', async () => {
    const { paper, guard, hands, open, desktop } = world()
    const window = await open()
    let looks = 0
    hands.next = () => {
      guard.press('l1')
      looks = paper.asked.length
      return { kind: 'broken-off', why: 'locked' }
    }
    const steps = [{ do: 'press', key: 'a', held: [] }] as const
    const input = { allowed: ALLOWED, window, steps, look: true }
    expect(await desktop.act('mine', 's', input)).toMatchObject({
      value: { stopped: 'locked', change: null, frame: null },
    })
    expect(paper.asked.length).toBe(looks)
  })

  it('tells what was done and nothing of the window where it came at the last look of a batch', async () => {
    const { paper, guard, hands, open, desktop } = world()
    const window = await open()
    hands.next = () => {
      const { push } = paper.asked
      let looks = 0
      paper.asked.push = what => {
        looks += 1
        if (looks === 2) guard.press('l1')
        return push.call(paper.asked, what)
      }
      return { kind: 'sent', kept: true }
    }
    const fill = { do: 'fill', text: '2', where: 'all', finish: 'leave' } as const
    const steps = [{ ...fill, on: `${window}:a` }]
    const input = { allowed: ALLOWED, window, steps, look: false }
    expect(await desktop.act('mine', 's', input)).toMatchObject({
      value: { steps: [{ end: 'done' }], stopped: 'locked', change: null },
    })
  })

  it('gives no more of a text that was read before', async () => {
    const { guard, make, open } = world()
    let meanwhile = () => {}
    const changes = async () => (meanwhile(), [])
    const desktop = make('m', {
      tenant: { changes, denied: async () => [] },
      policy: { readChars: 4 },
    })
    const window = await open(desktop)
    const wanted = { allowed: ALLOWED, window, what: 'text', scope: null } as const
    const first = await desktop.read('mine', 's', { ...wanted, cursor: null })
    const cursor = first.kind === 'given' ? first.value.cursor : null
    expect(cursor).not.toBeNull()
    meanwhile = () => guard.press('l1')
    expect(await desktop.read('mine', 's', { ...wanted, cursor })).toMatchObject({
      refusal: { why: 'locked' },
    })
  })
})

describe('a helper that does not start', () => {
  const waiting = () => {
    const due: (() => void)[] = []
    const after = (_: number, then: () => void) => {
      due.push(then)
      return () => undefined
    }
    return { due, timers: { now: () => 0, after } }
  }
  it('is tried again, unless one has come meanwhile', async () => {
    const { guard, account, make } = world()
    account.locks['l1'] = []
    const { due, timers } = waiting()
    const { start } = guard
    let starts = 0
    guard.start = async () => {
      starts += 1
      throw new Error('it did not come')
    }
    const desktop = make('n', { timers })
    await desktop.begin()
    await settled()
    due.splice(0).forEach(then => then())
    await settled()
    expect(starts).toBe(2)
    guard.start = start
    guard.come()
    await settled()
    due.splice(0).forEach(then => then())
    await settled()
    guard.lift()
    await settled()
    expect(account.locks).toEqual({})
  })
  it('is not wanted any more by one who gave the desktop to another', async () => {
    const { guard, account, desktop, open } = world()
    account.locks['l1'] = []
    await open()
    await settled()
    let starts = 0
    guard.start = async () => void (starts += 1)
    desktop.end()
    guard.lose()
    await settled()
    expect(starts).toBe(0)
  })
})

describe('one who gave the desktop to another', () => {
  it('does not take the account from them, though a call of before still comes', async () => {
    const { account, make, open } = world()
    let reads = 0
    const { read } = account
    account.read = () => ((reads += 1), read())
    const before = make('n')
    before.end()
    expect(await open(before)).toBe('busy')
    expect(reads).toBe(0)
  })
})

describe('a call that is not a batch yet', () => {
  /** The disk answers only when it is told to, so the act waits before its first key. */
  const slow = async () => {
    const made = world()
    const window = await made.open()
    const { window: write } = made.account
    let let_: () => void = () => {}
    const gate = new Promise<void>(done => (let_ = done))
    made.account.window = async (at, owner) => {
      await gate
      return write(at, owner)
    }
    const acting = made.act(window)
    await settled()
    return { ...made, window, acting, go: () => let_() }
  }
  it('is stopped with its session, and sends nothing after that was answered', async () => {
    const { desktop, hands, acting, go } = await slow()
    const stopping = desktop.stop('mine', 's')
    go()
    expect(await stopping).toEqual({ kind: 'given', value: { stopped: 1 } })
    expect(await acting).toBe('cut-off')
    expect(hands.did).toEqual([])
  })
  it('does not take a window for a session that is over', async () => {
    const { paper, account, hands, desktop, make, act } = world()
    const eyes = scriptedEyes(paper)
    let go: () => void = () => {}
    let gate = Promise.resolve()
    const slowly = make('n', { eyes: { ...eyes, apps: () => gate.then(eyes.apps) } })
    const opened = await slowly.open('mine', 's', { allowed: ALLOWED, window: null })
    if (opened.kind === 'refused') throw new Error(opened.refusal.why)
    gate = new Promise(done => (go = done))
    const acting = act(opened.value.window.window, slowly)
    await settled()
    const leaving = slowly.release('s')
    go()
    expect(await leaving).toBe(true)
    expect(await acting).toBe('closed')
    expect([hands.did, account.windows]).toEqual([[], {}])
    expect(desktop).toBeDefined()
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
    // One that is only looked at is not in use, but stays where it was brought to.
    expect(guard.shown).toEqual({ windows: 0, apps: [], runs: ['sheet#1'] })
    await act(window)
    expect(guard.shown).toEqual({ windows: 1, apps: ['Sheet'], runs: ['sheet#1'] })
    expect(await desktop.release('s')).toBe(true)
    expect(guard.shown).toEqual({ windows: 0, apps: [], runs: [] })
  })
})
