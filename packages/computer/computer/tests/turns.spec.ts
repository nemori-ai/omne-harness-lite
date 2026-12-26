import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ACTING_POLICY,
  Desktop,
  type DesktopPolicy,
  type HandAnswer,
} from '../src/index.ts'
import {
  appFacts,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  seen,
  type ScriptedApp,
} from '../src/testing.ts'

const app = (name: string, ids: readonly string[]): ScriptedApp => ({
  facts: appFacts(name),
  run: `${name}#1`,
  windows: ids.map(id => ({ id, title: id, elements: [seen('a', 'text field', 'March', '1')] })),
})
const settled = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate)
}

/** Two applications, one with two windows; what the hands were given to do stays under way until it is let go. */
function world(policy: Partial<DesktopPolicy> = {}) {
  const sheet = app('Sheet', ['1', '2'])
  const paper = scriptedDesktop([sheet, app('Page', ['3'])])
  const parts = scriptedActing(paper)
  const { after, now } = parts.timers
  const clock = { on: 0 }
  const due: (() => void)[] = []
  const timers = {
    now: () => now() + clock.on,
    after: (ms: number, then: () => void) => {
      if (ms > 1000) due.push(then)
      return after(ms, then)
    },
  }
  const told: string[] = []
  const hears = { now: true }
  const desktop = new Desktop({
    eyes: scriptedEyes(paper),
    ...parts,
    timers,
    tell: async scope => {
      told.push(scope)
      return hears.now ? 'heard' : 'not-told'
    },
    close: async () => true,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
    policy,
  })
  const under: ((answer?: HandAnswer) => void)[] = []
  const hold = () => {
    parts.hands.next = () =>
      new Promise(done => under.push((answer = { kind: 'sent', kept: true }) => done(answer)))
  }
  const of = (name: string): Allowed => ({ app: name, class: 'ordinary', site: null })
  const open = async (scope: string, name: string, title?: string) => {
    const first = await desktop.open('mine', scope, { allowed: of(name), window: null })
    if (first.kind === 'given') return first.value.window.window
    if (first.refusal.why !== 'many-windows') throw new Error(first.refusal.why)
    const { window } = first.refusal.windows.find(each => each.title === title)!
    await desktop.open('mine', scope, { allowed: of(name), window })
    return window
  }
  const act = async (scope: string, name: string, window: string, count = 1) => {
    const fill = { do: 'fill', on: `${window}:a`, where: 'all', finish: 'leave' } as const
    const steps: ActStep[] = Array.from({ length: count }, (_, at) => ({
      ...fill,
      text: `${scope}${String(at)}`,
    }))
    const input = { allowed: of(name), window, steps, look: false }
    const answer = await desktop.act('mine', scope, input)
    return answer.kind === 'given'
      ? { ends: answer.value.steps.map(({ end }) => end), stopped: answer.value.stopped }
      : answer.refusal
  }
  return { ...parts, due, clock, sheet, paper, desktop, told, hears, under, hold, open, act }
}

describe('stopping one session', () => {
  it('leaves what another has under way alone, and answers once its own is over', async () => {
    const { desktop, hands, hold, under, open, act } = world()
    const [mine, other] = [await open('s', 'Sheet', '1'), await open('t', 'Page')]
    hold()
    const acting = [act('s', 'Sheet', mine, 2), act('t', 'Page', other, 2)]
    await expect.poll(() => under.length).toBe(2)
    let answered = false
    const stopping = desktop.stop('mine', 's').then(() => (answered = true))
    await settled()
    expect(answered).toBe(false)
    hands.next = undefined
    for (const go of under) go()
    await stopping
    expect(await Promise.all(acting)).toEqual([
      { ends: ['done', 'not-done'], stopped: 'cancelled' },
      { ends: ['done', 'done'], stopped: null },
    ])
  })

  it('while it waits for its turn does nothing, and what others wait for goes on', async () => {
    const { desktop, hands, hold, under, open, act } = world()
    const [first, second] = [await open('s', 'Sheet', '1'), await open('t', 'Sheet', '2')]
    hold()
    const acting = act('s', 'Sheet', first)
    await expect.poll(() => under.length).toBe(1)
    const waiting = act('t', 'Sheet', second)
    await settled()
    await desktop.stop('mine', 't')
    expect(await waiting).toEqual({ why: 'cut-off' })
    hands.next = undefined
    under[0]!()
    expect(await acting).toMatchObject({ ends: ['done'] })
    expect(hands.did).toHaveLength(1)
    expect(await act('t', 'Sheet', second)).toMatchObject({ ends: ['done'] })
  })
})

describe('waiting for the turn in an application', () => {
  it('comes to an end by itself, and the application is free once the other is done', async () => {
    const { hands, hold, under, open, act } = world({
      acting: { ...DEFAULT_ACTING_POLICY, turnMs: 500 },
    })
    const [first, second] = [await open('s', 'Sheet', '1'), await open('t', 'Sheet', '2')]
    hold()
    const acting = act('s', 'Sheet', first)
    await expect.poll(() => under.length).toBe(1)
    expect(await act('t', 'Sheet', second)).toEqual({ why: 'busy', with: 'others' })
    hands.next = undefined
    under[0]!()
    await acting
    expect(await act('t', 'Sheet', second)).toMatchObject({ ends: ['done'] })
  })

  it('is not done by whoever has a question open elsewhere, for others may wait for that', async () => {
    const { sheet, paper, hands, hold, under, open, act } = world()
    paper.apps[1]!.windows.push({ ...paper.apps[1]!.windows[0]!, id: '4', title: '4' })
    const [asks, page] = [await open('s', 'Sheet', '1'), await open('s', 'Page', '3')]
    const other = await open('t', 'Page', '4')
    hands.next = () => {
      sheet.windows[0]!.elements = [...sheet.windows[0]!.elements, seen('q', 'sheet', 'Save?')]
      return { kind: 'sent', kept: true }
    }
    await act('s', 'Sheet', asks)
    hold()
    const acting = act('t', 'Page', other)
    await expect.poll(() => under.length).toBe(1)
    expect(await act('s', 'Page', page)).toEqual({ why: 'busy', with: 'others' })
    hands.next = undefined
    under[0]!()
    await acting
  })

  it('goes on once the person answered the question another session brought up', async () => {
    const { sheet, hands, open, act } = world()
    const [first, second] = [await open('s', 'Sheet', '1'), await open('t', 'Sheet', '2')]
    const plain = sheet.windows[0]!.elements
    hands.next = () => {
      sheet.windows[0]!.elements = [...plain, seen('q', 'sheet', 'Save?')]
      return { kind: 'sent', kept: true }
    }
    await act('s', 'Sheet', first)
    hands.next = undefined
    expect(await act('t', 'Sheet', second)).toEqual({ why: 'busy', with: 'dialog' })
    sheet.windows[0]!.elements = plain
    expect(await act('t', 'Sheet', second)).toMatchObject({ ends: ['done'] })
  })
})

describe('what is not known any more', () => {
  it('is looked at before the next step, when what became of the last is not known', async () => {
    const { hands, open, act } = world()
    const window = await open('s', 'Page')
    hands.next = () => ({ kind: 'broken-off', why: null })
    expect(await act('s', 'Page', window)).toMatchObject({ ends: ['unknown'] })
    hands.next = undefined
    expect(await act('s', 'Page', window)).toEqual({ why: 'look-first' })
    await open('s', 'Page')
    expect(await act('s', 'Page', window)).toMatchObject({ ends: ['done'] })
  })

  it('ends a batch between two steps when the helper went, though the next would be answered', async () => {
    const { hands, guard, open, act } = world()
    const window = await open('s', 'Page')
    hands.next = () => {
      guard.lose()
      hands.next = undefined
      return { kind: 'sent', kept: true }
    }
    expect(await act('s', 'Page', window, 2)).toEqual({
      ends: ['done', 'not-done'],
      stopped: 'helper',
    })
    expect(await act('s', 'Page', window)).toEqual({ why: 'look-first' })
  })
})

describe('what a stop owes the sessions', () => {
  it('is told again to those who did not hear it, and only to them', async () => {
    const { guard, told, hears, due, open, act, account } = world()
    await act('s', 'Sheet', await open('s', 'Sheet', '1'))
    await act('t', 'Sheet', await open('t', 'Sheet', '2'))
    hears.now = false
    guard.press('l')
    await settled()
    expect(told).toEqual(['s', 't'])
    expect(account.locks).toEqual({ l: ['s', 't'] })
    const again = async () => {
      told.length = 0
      for (const then of due.splice(0)) then()
      await settled()
      return [...told]
    }
    hears.now = true
    expect(await again()).toEqual(['s', 't'])
    expect(account.locks).toEqual({ l: [] })
    expect(await again()).toEqual([])
  })
})

describe('a window nobody touched for a while', () => {
  it("is anybody's again after the time it may rest and not before; what the person stopped stays stopped", async () => {
    const { due, clock, account, guard, desktop, open, act } = world({ restMs: 600_000 })
    const window = await open('s', 'Page')
    await act('s', 'Page', window)
    const passes = (ms: number) => {
      clock.on += ms
      for (const then of due.splice(0)) then()
    }
    passes(599_000)
    await settled()
    expect(Object.values(account.windows)).toEqual(['s'])
    guard.press('l1')
    await settled()
    passes(60_000)
    await settled()
    expect(account.windows).toEqual({})
    expect(
      (
        await desktop.open('mine', 's', {
          allowed: { app: 'Page', class: 'ordinary', site: null },
          window: null,
        })
      ).kind,
    ).toBe('refused')
    expect(Object.keys(account.locks)).toEqual(['l1'])
  })
})

describe('a step that touches something long after it began', () => {
  it('is known a while after it was over, and not for ever', async () => {
    const { hands, account, open, act } = world()
    const batches: string[] = []
    const { act: carries } = hands
    hands.act = order => {
      batches.push(order.batch)
      return carries(order)
    }
    const page = await open('s', 'Page')
    for (let turn = 0; turn < 40; turn += 1) await act('s', 'Page', page)
    hands.hears({ batch: batches[0]!, number: 0, what: 'front' })
    await settled()
    expect(account.ways).toEqual({})
    hands.hears({ batch: batches.at(-10)!, number: 0, what: 'front' })
    await settled()
    expect(Object.values(account.ways)).toEqual(['front'])
  })

  it('is known however many others came and went meanwhile', async () => {
    const { hands, hold, under, account, open, act } = world()
    const [slow, quick] = [await open('s', 'Sheet', '1'), await open('t', 'Page')]
    let first: string | undefined
    const { act: carries } = hands
    hands.act = order => {
      first ??= order.batch
      return carries(order)
    }
    hold()
    const acting = act('s', 'Sheet', slow)
    await expect.poll(() => under.length).toBe(1)
    hands.next = undefined
    for (let turn = 0; turn < 40; turn += 1) await act('t', 'Page', quick)
    hands.hears({ batch: first!, number: 0, what: 'front' })
    under[0]!()
    expect(await acting).toMatchObject({ stopped: 'seat' })
    await settled()
    expect(Object.keys(account.ways)).toEqual([expect.stringContaining('key.sheet')])
  })
})
