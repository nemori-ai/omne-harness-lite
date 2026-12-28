import type { ActStep, Allowed, Answer } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { DEFAULT_ACTING_POLICY, Desktop, type HandStep } from '../src/index.ts'
import {
  appFacts,
  memoryAccount,
  quickTimers,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  scriptedHands,
  seen,
  type ScriptedApp,
} from '../src/testing.ts'

const TENANT = 'mine'
const SHEET: Allowed = { app: 'Sheet', class: 'ordinary', site: null }
const KEY = 'sheet#1|n7'
const sheet = (): ScriptedApp => ({
  facts: appFacts('Sheet'),
  run: 'sheet#1',
  windows: [
    {
      id: '7',
      title: 'Budget',
      elements: [
        seen('a', 'text field', 'March', '1'),
        seen('b', 'button', 'Save'),
        { ...seen('c', 'button', 'Undo'), states: ['disabled'] },
        seen('d', 'static text', 'Total', '1'),
        seen('p', 'password field', 'Key', '[password]'),
      ],
    },
  ],
})

function world(apps: ScriptedApp[] = [sheet()], rows: Record<string, string> = {}) {
  const paper = scriptedDesktop(apps)
  const parts = { ...scriptedActing(paper), account: memoryAccount(rows) }
  const make = (mark: string, more: object = {}) =>
    new Desktop({
      eyes: scriptedEyes(paper),
      ...parts,
      owner: async () => TENANT,
      given: [],
      tenant: { changes: async () => [], denied: async () => [] },
      now: () => '2026-01-01T00:00:00Z',
      mark,
      ...more,
    })
  const desktop = make('m')
  const window = paper.apps[0]!.windows[0]!
  const says = (id: string, value: string) => {
    window.elements = window.elements.map(one => (one.id === id ? { ...one, value } : one))
  }
  const open = async (scope = 's', on = desktop) =>
    valueOf(await on.open(TENANT, scope, { allowed: SHEET, window: null })).window.window
  const act = (ref: string, steps: readonly ActStep[], scope = 's', on = desktop) =>
    on.act(TENANT, scope, { allowed: SHEET, window: ref, steps, look: false })
  return { ...parts, paper, desktop, make, window, says, open, act }
}
const valueOf = <T>(answer: Answer<T>): T => {
  if (answer.kind === 'refused') throw new Error(answer.refusal.why)
  return answer.value
}
const until = async (so: () => boolean) => {
  while (!so()) await new Promise(setImmediate)
}
const whyOf = (answer: Answer<unknown>) => (answer.kind === 'given' ? 'given' : answer.refusal.why)
const click = (on: string): ActStep => ({ do: 'click', on, times: 1, held: [] })
const fill = (on: string, text: string, finish: 'leave' | 'stay' = 'leave'): ActStep => ({
  do: 'fill',
  on,
  text,
  where: 'all',
  finish,
})
const save: ActStep = { do: 'press', key: 's', held: ['cmd'] }

describe('a batch of steps', () => {
  it('takes nothing for its doing that came under a pointer at rest and is gone with it', async () => {
    const { hands, paper, open, act } = world()
    const ref = await open()
    const window = paper.apps[0]!.windows[0]!
    const plain = window.elements
    const under = [...plain, seen('k', 'button', 'Keep')]
    const drag: ActStep = { do: 'drag', from: `${ref}:b`, to: `${ref}:d` }
    hands.next = step => {
      if (step.do === 'hover') window.elements = under
      if (step.do === 'drag') window.elements = plain
      return { kind: 'sent', kept: false }
    }
    const hover: ActStep = { do: 'hover', on: `${ref}:b` }
    expect(valueOf(await act(ref, [hover])).steps).toEqual([{ end: 'done', proof: 'elsewhere' }])
    // It is still there after a step in between, and the pointer leaves with the one after that.
    expect(valueOf(await act(ref, [click(`${ref}:b`)])).steps).toEqual([{ end: 'sent' }])
    expect(valueOf(await act(ref, [drag])).steps).toEqual([{ end: 'sent' }])
  })

  it('is done one step after the other, and tells what each came to and what changed', async () => {
    const { hands, says, open, act } = world()
    const ref = await open()
    hands.next = step => {
      if (step.do !== 'click') return undefined as never
      says('d', '42')
      return { kind: 'sent', kept: false }
    }
    const report = valueOf(await act(ref, [fill(`${ref}:a`, '42'), click(`${ref}:b`)]))
    expect(report.steps).toEqual([
      { end: 'done', proof: 'typed' },
      { end: 'done', proof: 'elsewhere' },
    ])
    expect(report.stopped).toBeNull()
    expect(report.change?.changed.map(({ ref: at, value }) => [at, value])).toEqual([
      [`${ref}:a`, '42'],
      [`${ref}:d`, '42'],
    ])
    expect(hands.did.map(step => step.do)).toEqual(['type', 'click'])
  })

  it('takes no echo of its own writing for an effect, and presses nothing on the strength of one', async () => {
    const { hands, open, act } = world()
    const ref = await open()
    const report = valueOf(await act(ref, [fill(`${ref}:a`, '42', 'stay'), save]))
    expect(report.steps).toEqual([{ end: 'sent' }, { end: 'not-done' }])
    expect(report.stopped).toBe('unseen')
    expect(hands.did).toHaveLength(1)
  })

  it('takes what changes by itself for no effect either', async () => {
    const { paper, hands, open, act, desktop } = world()
    let ticks = 0
    const eyes = scriptedEyes(paper)
    const clock = {
      ...eyes,
      look: async (id: string, under: string | null) => {
        const look = await eyes.look(id, under)
        if (look.kind !== 'seen') return look
        return {
          ...look,
          elements: [...look.elements, seen('t', 'static text', 'Clock', `${(ticks += 1)}`)],
        }
      },
    }
    const ticking = world().make('m', { eyes: clock, hands })
    const ref = await open('s', ticking)
    const report = valueOf(await act(ref, [click(`${ref}:b`)], 's', ticking))
    expect(report.steps).toEqual([{ end: 'sent' }])
    expect(desktop).toBeDefined()
  })

  it.each([
    ['disabled', 'c', 'disabled'],
    ['is no field', 'b', 'unfit'],
    ['is for a password', 'p', 'secret'],
    ['is not there', 'z', 'stale'],
  ])('sends nothing to an element that %s', async (_, at, why) => {
    const { hands, open, act } = world()
    const ref = await open()
    const step = why === 'disabled' ? click(`${ref}:${at}`) : fill(`${ref}:${at}`, 'x')
    const report = valueOf(await act(ref, [step, save]))
    expect(report).toMatchObject({
      steps: [{ end: 'refused', why }, { end: 'not-done' }],
      stopped: 'refused',
    })
    expect(hands.did).toEqual([])
  })

  it('does not know what became of a step whose answer was lost, and does not do it again', async () => {
    const { hands, desktop, open, act } = world()
    const ref = await open()
    hands.next = () => 'lost'
    const report = valueOf(await act(ref, [click(`${ref}:b`), save]))
    expect(report).toMatchObject({
      steps: [{ end: 'unknown' }, { end: 'not-done' }],
      stopped: 'unknown',
    })
    hands.next = undefined
    expect(whyOf(await act(ref, [save]))).toBe('look-first')
    expect(hands.did).toHaveLength(1)
    await desktop.read(TENANT, 's', {
      allowed: SHEET,
      window: ref,
      what: 'text',
      scope: null,
      cursor: null,
    })
    expect(whyOf(await act(ref, [save]))).toBe('given')
  })

  it('stops what did not answer in time before anybody else has the window', async () => {
    const { hands, open, act } = world()
    const ref = await open()
    hands.next = () => 'late'
    expect(valueOf(await act(ref, [click(`${ref}:b`)])).steps).toEqual([{ end: 'unknown' }])
    expect(hands.halted).toEqual(['b1'])
  })
})

describe('a look that fails', () => {
  const failing = () => {
    const made = world()
    const eyes = scriptedEyes(made.paper)
    const falls = { now: false }
    const look: typeof eyes.look = async (id, under) => {
      if (falls.now) throw new Error('it did not come')
      return eyes.look(id, under)
    }
    return { ...made, falls, shaky: made.make('m', { eyes: { ...eyes, look } }) }
  }
  it('leaves what was sent told as sent, and the application free for the next', async () => {
    const { hands, falls, shaky, open, act } = failing()
    const ref = await open('s', shaky)
    hands.next = () => {
      falls.now = true
      return { kind: 'sent', kept: false }
    }
    expect(valueOf(await act(ref, [click(`${ref}:b`), save], 's', shaky))).toMatchObject({
      steps: [{ end: 'sent' }, { end: 'not-done' }],
      stopped: 'unseen',
      change: null,
    })
    falls.now = false
    hands.next = undefined
    expect(whyOf(await act(ref, [save], 's', shaky))).toBe('given')
  })
  it('before the first step does nothing, and does not say that the window is gone', async () => {
    const { hands, falls, shaky, open, act } = failing()
    const ref = await open('s', shaky)
    falls.now = true
    expect(valueOf(await act(ref, [save], 's', shaky)).steps).toEqual([
      { end: 'refused', why: 'not-answering' },
    ])
    expect(hands.did).toEqual([])
  })
  it('is no reason to think a step was not done when the hands themselves fail', async () => {
    const { hands, open, act } = world()
    const ref = await open()
    hands.next = () => {
      throw new Error('it cannot be read')
    }
    expect(valueOf(await act(ref, [save])).steps).toEqual([{ end: 'unknown' }])
    hands.next = undefined
    await open()
    expect(whyOf(await act(ref, [save]))).toBe('given')
  })
})

describe('what is no evidence', () => {
  it('is an element that a look cut short did not come to', async () => {
    const { window, hands, open, act } = world()
    const ref = await open()
    window.complete = false
    hands.next = () => {
      window.elements = [...window.elements.slice(0, 2), seen('x', 'button', 'Late')]
      return { kind: 'sent', kept: false }
    }
    expect(valueOf(await act(ref, [click(`${ref}:b`)])).steps).toEqual([{ end: 'sent' }])
  })
  it('is one that goes where others went by themselves just before', async () => {
    const { paper, hands, window, make, open, act } = world()
    const eyes = scriptedEyes(paper)
    let looks = 0
    const look: typeof eyes.look = async (id, under) => {
      looks += 1
      if (looks > 2) window.elements = window.elements.slice(0, Math.max(2, 7 - looks))
      return eyes.look(id, under)
    }
    const melting = make('m', { eyes: { ...eyes, look } })
    const ref = await open('s', melting)
    hands.next = () => ({ kind: 'sent', kept: false })
    expect(valueOf(await act(ref, [click(`${ref}:b`)], 's', melting)).steps).toEqual([
      { end: 'sent' },
    ])
  })
  it('is given when one of a whole window goes after the step', async () => {
    const { window, hands, open, act } = world()
    const ref = await open()
    hands.next = () => {
      window.elements = window.elements.slice(0, 4)
      return { kind: 'sent', kept: false }
    }
    expect(valueOf(await act(ref, [click(`${ref}:b`)])).steps).toEqual([
      { end: 'done', proof: 'elsewhere' },
    ])
  })
})

describe('a step that one way does not go for', () => {
  it('is told the ways of its own element, by its reference as by its words', async () => {
    const { hands, open, act, window } = world()
    window.elements = [...window.elements, seen('m', 'pop up button', 'Sort')]
    const ref = await open()
    hands.next = () => ({ kind: 'refused', why: 'not-the-key-window' })
    const openTo = async (on: Extract<ActStep, { do: 'click' }>['on']) => {
      const [step] = valueOf(await act(ref, [{ do: 'click', on, times: 1, held: [] }])).steps
      return step!.end === 'refused' ? step!.open : step!.end
    }
    // A field is not pressed, and a list is chosen from: neither is told what goes for the button beside it.
    expect(await openTo(`${ref}:b`)).toEqual(['action', 'place', 'keys', 'menu'])
    expect(await openTo({ called: 'Save', role: 'button' })).toEqual([
      'action',
      'place',
      'keys',
      'menu',
    ])
    expect(await openTo(`${ref}:a`)).toEqual(['place', 'keys', 'menu'])
    expect(await openTo(`${ref}:m`)).toEqual(['pick', 'keys', 'menu'])
    expect(await openTo({ called: 'March', role: null })).toEqual(['place', 'keys', 'menu'])
  })

  it('says nothing of other ways where nothing was refused, or for another reason', async () => {
    const { hands, open, act } = world()
    const ref = await open()
    expect(valueOf(await act(ref, [click(`${ref}:p`)])).steps[0]).not.toHaveProperty('open')
    hands.next = () => ({ kind: 'refused', why: 'gone' })
    expect(valueOf(await act(ref, [click(`${ref}:b`)])).steps).toEqual([
      { end: 'refused', why: 'closed' },
    ])
  })
})

describe('where the keyboard is after a step', () => {
  const tab: ActStep = { do: 'press', key: 'tab', held: [] }
  const from = async (
    first: string | null,
    next: string | null,
    steps: (ref: string) => ActStep[],
  ) => {
    const { window, hands, open, act } = world()
    const goes = (to: string | null) => {
      window.elements = window.elements.map(({ states, ...one }) => {
        const others = states.filter(state => state !== 'focused')
        return { ...one, states: one.id === to ? [...others, 'focused'] : others }
      })
    }
    goes(first)
    const ref = await open()
    hands.next = () => {
      goes(next)
      return { kind: 'sent', kept: false }
    }
    const report = valueOf(await act(ref, steps(ref)))
    return { ...report, ref, did: hands.did.length }
  }

  it('is told of a key that took it on, and the next step may count on it', async () => {
    const { steps, ref, stopped } = await from('a', 'b', () => [tab, save])
    expect(steps[0]).toMatchObject({
      end: 'done',
      proof: 'keyboard',
      went: { ref: `${ref}:b`, role: 'button', name: 'Save' },
    })
    expect([steps[1]!.end, stopped]).not.toContain('not-done')
  })

  it('is told of a press that brought it into what is written in, and not of one that only chose a button', async () => {
    const pressed = (id: string) => (ref: string) => [click(`${ref}:${id}`)]
    expect((await from('b', 'a', pressed('a'))).steps).toMatchObject([{ proof: 'keyboard' }])
    expect((await from('a', 'b', pressed('b'))).steps).toEqual([{ end: 'sent' }])
  })

  it('is told at once of a key that only moves, and of another once nothing else came of it', async () => {
    const looksOf = async (key: string) => {
      const { window, hands, paper, make, open, act } = world()
      window.elements = window.elements.map(one =>
        one.id === 'a' ? { ...one, states: ['focused'] } : one,
      )
      const eyes = scriptedEyes(paper)
      let looks = 0
      const look: typeof eyes.look = async (id, under) => {
        looks += 1
        return eyes.look(id, under)
      }
      const desktop = make('m', { eyes: { ...eyes, look } })
      const ref = await open('s', desktop)
      hands.next = () => {
        looks = 0
        window.elements = window.elements.map(one => ({
          ...one,
          states: one.id === 'b' ? ['focused'] : one.states.filter(state => state !== 'focused'),
        }))
        return { kind: 'sent', kept: false }
      }
      const step: ActStep = { do: 'press', key, held: [] }
      const report = valueOf(await act(ref, [step], 's', desktop))
      expect(report.steps).toMatchObject([{ end: 'done', proof: 'keyboard' }])
      return looks
    }
    expect(await looksOf('tab')).toBeLessThan(await looksOf('return'))
  })

  it('says nothing where nothing had it before, where it stays, and where our own writing put it', async () => {
    expect((await from(null, 'a', () => [tab])).steps).toEqual([{ end: 'sent' }])
    expect((await from('a', 'a', () => [tab])).steps).toEqual([{ end: 'sent' }])
    expect((await from('b', 'a', ref => [fill(`${ref}:a`, '1', 'stay')])).steps).toEqual([
      { end: 'sent' },
    ])
  })
})

describe('a password', () => {
  it.each([
    ['a', []],
    ['delete', []],
    ['v', ['cmd']],
  ] as const)('is not typed key by key either: %s %j', async (key, held) => {
    const { window, hands, open, act } = world()
    window.elements = window.elements.map(one =>
      one.id === 'p' ? { ...one, states: ['focused'] } : one,
    )
    const ref = await open()
    const step: ActStep = { do: 'press', key, held }
    expect(valueOf(await act(ref, [step])).steps).toEqual([{ end: 'refused', why: 'secret' }])
    expect(hands.did).toEqual([])
    expect(valueOf(await act(ref, [{ ...step, key: 'return', held: [] }])).steps).toEqual([
      { end: 'sent' },
    ])
  })
})

describe('a window that is let go of', () => {
  it('is free once nobody can be typing in it any more, though the helper fell just before', async () => {
    const { guard, hands, desktop, account, open, act } = world()
    const [mine, theirs] = [await open('s'), await open('other')]
    await act(mine, [save])
    hands.next = () => {
      guard.lose()
      return 'lost'
    }
    await act(mine, [save])
    hands.next = undefined
    expect(await desktop.done(TENANT, 's', null)).toMatchObject({ value: { released: 1 } })
    await open('other')
    expect(whyOf(await act(theirs, [save], 'other'))).toBe('given')
    expect(account.windows).toEqual({ [KEY]: 'other' })
  })
})

describe('a session that ends while the helper falls', () => {
  it('has left once another is at the desktop', async () => {
    const { hands, desktop, account, open, act } = world()
    const mine = await open()
    let leaving: Promise<boolean> | undefined
    hands.next = () => {
      leaving = desktop.release('s')
      return 'lost'
    }
    await act(mine, [save])
    expect(await leaving).toBe(true)
    expect(account.windows).toEqual({})
  })
  it('has not left while no other can come', async () => {
    const { paper, guard, make, act } = world()
    const eyes = scriptedEyes(paper)
    const timers = quickTimers()
    const late: (() => void)[] = []
    const after = (ms: number, then: () => void) =>
      ms === 8000 ? (late.push(then), () => undefined) : timers.after(ms, then)
    let ready = true
    const readiness = async () =>
      ready ? eyes.readiness() : ({ kind: 'away', because: 'helper' } as const)
    const desktop = make('n', { eyes: { ...eyes, readiness }, timers: { ...timers, after } })
    const opened = await desktop.open(TENANT, 's', { allowed: SHEET, window: null })
    await act(valueOf(opened).window.window, [save], 's', desktop)
    ready = false
    guard.lose()
    const leaving = desktop.release('s')
    await new Promise(setImmediate)
    for (const then of late) then()
    expect(await leaving).toBe(false)
    ready = true
    expect(await desktop.release('s')).toBe(true)
  })
})

describe('whose window it is', () => {
  it('asks for no helper to let go of nothing', async () => {
    const { paper, make } = world()
    const eyes = scriptedEyes(paper)
    let asked = 0
    const readiness = async () => ((asked += 1), eyes.readiness())
    expect(await make('n', { eyes: { ...eyes, readiness } }).release('nobody')).toBe(true)
    expect(asked).toBe(0)
  })

  it('is on the disk before the first key goes to it', async () => {
    const { account, hands, open, act } = world()
    const ref = await open()
    expect(account.windows).toEqual({})
    hands.next = () => {
      expect(account.windows).toEqual({ [KEY]: 's' })
      return { kind: 'sent', kept: false }
    }
    await act(ref, [click(`${ref}:b`)])
    expect(hands.did).toHaveLength(1)
  })

  it('is not decided by looking: others may look, and only one acts', async () => {
    const { desktop, open, act } = world()
    const [mine, theirs] = [await open('s'), await open('other')]
    expect(whyOf(await act(mine, [save], 's'))).toBe('given')
    expect(whyOf(await act(theirs, [save], 'other'))).toBe('held')
    expect(await open('other')).toBe(theirs)
    await desktop.done(TENANT, 's', null)
    expect(whyOf(await act(theirs, [save], 'other'))).toBe('given')
  })

  it('outlives who keeps it: the next one keeps others out, and has it looked at before it is acted in', async () => {
    const { make, open, act } = world([sheet()], { [KEY]: 's' })
    const next = make('n')
    const theirs = await open('other', next)
    expect(whyOf(await act(theirs, [save], 'other', next))).toBe('held')
    const mine = await open('s', next)
    expect(whyOf(await act(mine, [save], 's', next))).toBe('given')
  })

  it('is nobody to look into or act in while it is not known what the person stopped, and is once that can be read', async () => {
    const { hands, make, account } = world()
    let there = false
    const read = async () => (there ? account.read() : undefined)
    const unread = make('n', { account: { ...account, read } })
    const asked = { allowed: SHEET, window: null }
    expect(await unread.open(TENANT, 's', asked)).toMatchObject({
      refusal: { why: 'busy', with: 'record' },
    })
    expect(whyOf(await unread.apps(TENANT))).toBe('busy')
    there = true
    expect(whyOf(await unread.open(TENANT, 's', asked))).toBe('given')
    expect(hands.did).toEqual([])
  })

  it('is nobody to act in while it cannot be written down', async () => {
    const { hands, make, open, act, account } = world()
    const policy = { acting: { ...DEFAULT_ACTING_POLICY, recordMs: 500 } }
    const deaf = make('n', { account: { ...account, window: async () => false }, policy })
    const ref = await open('s', deaf)
    const acting = act(ref, [save], 's', deaf)
    expect(await acting).toMatchObject({ refusal: { why: 'busy', with: 'record' } })
    expect(hands.did).toEqual([])
  })

  it('goes to nobody with the keys of a scope that is gone still on their way', async () => {
    const { desktop, hands, open, act, account } = world()
    const ref = await open()
    let answered: (() => void) | undefined
    const begun = new Promise<void>(resolve => {
      hands.next = async () => {
        resolve()
        await new Promise<void>(done => (answered = done))
        return { kind: 'sent', kept: false }
      }
    })
    const acting = act(ref, [click(`${ref}:b`), save])
    await begun
    const released = desktop.release('s')
    await until(() => hands.halted.length > 0)
    expect(hands.halted).toEqual(['b1'])
    expect(account.windows).toEqual({ [KEY]: 's' })
    answered!()
    expect(valueOf(await acting)).toMatchObject({
      steps: [{ end: 'sent' }, { end: 'not-done' }],
      stopped: 'closed',
    })
    expect(await released).toBe(true)
    expect(account.windows).toEqual({})
  })
})

describe('two batches in one application', () => {
  it('never mix, though they come at once', async () => {
    const two = sheet()
    two.windows.push({ ...sheet().windows[0]!, id: '8', title: 'Other' })
    const { hands, paper, desktop } = world([two])
    const listed = async (scope: string) => {
      const answer = await desktop.open(TENANT, scope, { allowed: SHEET, window: null })
      if (answer.kind !== 'refused' || answer.refusal.why !== 'many-windows') throw new Error()
      return answer.refusal.windows.map(({ window }) => window)
    }
    const [a] = await listed('s')
    const [, b] = await listed('other')
    for (const [scope, window] of [
      ['s', a!],
      ['other', b!],
    ] as const)
      await desktop.open(TENANT, scope, { allowed: SHEET, window })
    const plain = scriptedHands(paper)
    const order: string[] = []
    hands.next = async (step: HandStep) => {
      order.push(step.do === 'type' ? step.text : '')
      await new Promise(done => setImmediate(done))
      return plain.act({ window: '7', batch: '', number: 0, step })
    }
    const steps = (ref: string, text: string) =>
      [1, 2, 3].map(() => fill(`${ref}:a`, text, 'leave'))
    const act = (scope: string, window: string, text: string) =>
      desktop.act(TENANT, scope, {
        allowed: SHEET,
        window,
        steps: steps(window, text),
        look: false,
      })
    await Promise.all([act('s', a!, 'one'), act('other', b!, 'two')])
    expect(order).toEqual(['one', 'one', 'one', 'two', 'two', 'two'])
  })
})

describe('applications that are only looked at', () => {
  it('are not acted in', async () => {
    const app = { ...sheet(), facts: appFacts('Sheet', { runsScripts: true }) }
    const { hands, open, act } = world([app])
    const ref = await open()
    expect(whyOf(await act(ref, [save]))).toBe('look-only')
    expect(hands.did).toEqual([])
  })
})

describe('the person at the same application', () => {
  it.each([
    ['before the step', { kind: 'refused', why: 'person-using' }, 'refused', 'refused'],
    ['in the middle of it', { kind: 'broken-off', why: 'person-using' }, 'unknown', 'person'],
  ] as const)(
    'is given way to %s, and the window is looked at again first',
    async (_, said, end, why) => {
      const { hands, open, act } = world()
      const ref = await open()
      hands.next = () => said
      const report = valueOf(await act(ref, [click(`${ref}:b`), save]))
      expect(report.steps.map(step => step.end)).toEqual([end, 'not-done'])
      expect(report.stopped).toBe(why)
      hands.next = undefined
      expect(whyOf(await act(ref, [save]))).toBe('look-first')
      await open()
      expect(whyOf(await act(ref, [save]))).toBe('given')
    },
  )
})

describe('a question an application asks', () => {
  const asking = async () => {
    const all = world()
    const app = all.paper.apps[0]!
    const ref = await all.open()
    all.hands.next = () => {
      app.windows.push({
        id: '9',
        title: 'Save as',
        asks: true,
        elements: [seen('y', 'button', 'OK')],
      })
      return { kind: 'sent', kept: false }
    }
    await all.act(ref, [click(`${ref}:b`)])
    all.hands.next = undefined
    app.windows.push({ id: '8', title: 'Other', elements: [seen('z', 'button', 'Go')] })
    const theirs = async () => {
      const listed = await all.desktop.open(TENANT, 'other', { allowed: SHEET, window: null })
      if (listed.kind !== 'refused' || listed.refusal.why !== 'many-windows') throw new Error()
      const { window } = listed.refusal.windows.find(({ title }) => title === 'Other')!
      await all.desktop.open(TENANT, 'other', { allowed: SHEET, window })
      return whyOf(await all.act(window, [click(`${window}:z`)], 'other'))
    }
    return { ...all, app, ref, theirs }
  }

  it('keeps the application for whoever brought it up, who can answer it', async () => {
    const { desktop, theirs, act, app } = await asking()
    expect(await theirs()).toBe('busy')
    const listed = await desktop.open(TENANT, 's', { allowed: SHEET, window: null })
    if (listed.kind !== 'refused' || listed.refusal.why !== 'many-windows') throw new Error()
    const { window } = listed.refusal.windows.find(({ title }) => title === 'Save as')!
    await desktop.open(TENANT, 's', { allowed: SHEET, window })
    expect(whyOf(await act(window, [click(`${window}:y`)]))).toBe('given')
    expect(await theirs()).toBe('busy')
    app.windows = app.windows.filter(({ id }) => id !== '9')
    expect(await theirs()).toBe('given')
  })

  it.each([
    ['once the person answered it', 'answered'],
    ['once whoever brought it up is gone', 'gone'],
  ])('is nobody’s any more %s', async (_, how) => {
    const { desktop, theirs, app } = await asking()
    if (how === 'gone') await desktop.release('s')
    else app.windows = app.windows.filter(({ id }) => id !== '9')
    expect(await theirs()).toBe('given')
  })

  it('that was there before is not of the making of whoever comes later', async () => {
    const { paper, open, act } = world()
    const app = paper.apps[0]!
    const ref = await open()
    app.windows.push({ id: '9', title: 'Update?', asks: true, elements: [] })
    await act(ref, [save])
    const mine = app.windows.shift()!
    app.windows = [{ ...mine, id: '8' }]
    const theirs = await open('other')
    app.windows.push({ id: '9', title: 'Update?', asks: true, elements: [] })
    expect(whyOf(await act(theirs, [save], 'other'))).toBe('given')
  })
})

describe('what is touched, for the person to read', () => {
  it('is named as the window has it now, whoever of the sessions has the window', async () => {
    const { desktop, open, says, window } = world()
    const ref = await open()
    says('a', '7')
    window.title = 'Budget 2'
    expect(await desktop.names(TENANT, ref, [`${ref}:b`, `${ref}:gone`, 'w-other:b'])).toEqual({
      kind: 'given',
      value: { title: 'Budget 2', elements: [{ role: 'button', name: 'Save' }, null, null] },
    })
  })

  it('is not told of a window nobody has, one that does not answer, or to another tenant', async () => {
    const { desktop, open, paper } = world()
    const ref = await open()
    expect(whyOf(await desktop.names(TENANT, 'w-none', []))).toBe('closed')
    expect(whyOf(await desktop.names('theirs', ref, []))).toBe('away')
    paper.apps[0]!.hangs = true
    expect(whyOf(await desktop.names(TENANT, ref, []))).toBe('not-answering')
    paper.apps[0]!.hangs = false
    paper.apps[0]!.windows = []
    expect(whyOf(await desktop.names(TENANT, ref, []))).toBe('closed')
  })
})
