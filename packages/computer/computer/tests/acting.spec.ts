import type { ActStep, Allowed, Answer } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { DEFAULT_ACTING_POLICY, Desktop, type HandStep } from '../src/index.ts'
import {
  appFacts,
  memoryAccount,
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
    ['is for a password', 'p', 'unfit'],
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

describe('whose window it is', () => {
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
