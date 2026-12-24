import type { Allowed } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { Desktop, type AgentWord, type Heard } from '../src/index.ts'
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

const MINUTE = 60_000
const settled = async () => {
  for (let turn = 0; turn < 40; turn += 1) await new Promise(setImmediate)
}
/** Time that stands still until a test moves it, but for the short waits of the work itself. */
function clock() {
  const quick = quickTimers()
  const waiting = new Set<{ at: number; due: () => void }>()
  let now = 0
  return {
    timers: {
      now: () => now,
      after(ms: number, due: () => void) {
        if (ms <= 5000) return quick.after(Math.min(ms, 1000), due)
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

const sheet = (name: string, run: string, ...ids: readonly string[]) => ({
  facts: appFacts(name),
  run,
  windows: ids.map(id => ({
    id,
    title: `${name} ${id}`,
    elements: [seen('a', 'text field', 'March', '1'), seen('b', 'button', 'Save')],
  })),
})
type Said = AgentWord & Readonly<{ scope: string }>

function world() {
  const paper = scriptedDesktop([sheet('Sheet', 'sheet#1', '7'), sheet('Mail', 'mail#1', '9')])
  const [guard, account, hands] = [scriptedGuard(), memoryAccount(), scriptedHands(paper)]
  const eyes = { ...scriptedEyes(paper) }
  const told: Said[] = []
  const closed: string[] = []
  const answers = { heard: 'heard' as Heard, closes: true }
  const time = clock()
  const make = (mark = 'm') =>
    new Desktop({
      eyes,
      hands,
      guard,
      account,
      tell: async (scope, word) => {
        told.push({ scope, ...word })
        return answers.heard
      },
      close: async (scope, token) => {
        closed.push(`${scope} ${token}`)
        return answers.closes
      },
      timers: time.timers,
      owner: async () => 'mine',
      given: [],
      tenant: { changes: async () => [], denied: async () => [] },
      now: () => '',
      mark,
    })
  const desktop = make()
  const allowed = (app: string): Allowed => ({ app, class: 'ordinary', site: null })
  const open = async (app = 'Sheet', scope = 's', on = desktop) => {
    const answer = await on.open('mine', scope, { allowed: allowed(app), window: null })
    return answer.kind === 'given' ? answer.value.window.window : answer.refusal
  }
  const act = async (window: unknown, app = 'Sheet', scope = 's', on = desktop) => {
    const fill = { do: 'fill', on: `${String(window)}:a`, where: 'all', finish: 'leave' } as const
    const steps = [
      { ...fill, text: '2' },
      { ...fill, text: '3' },
    ]
    const input = { allowed: allowed(app), window: String(window), steps, look: false }
    const answer = await on.act('mine', scope, input)
    return answer.kind === 'given' ? answer.value : answer.refusal
  }
  const read = async (window: unknown, on = desktop) => {
    const input = { window: String(window), what: 'text', scope: null, cursor: null } as const
    const answer = await on.read('mine', 's', { allowed: allowed('Sheet'), ...input })
    return answer.kind === 'given' ? 'read' : answer.refusal
  }
  const begun = async () => {
    const window = await open()
    await act(window)
    return { window, key: Object.keys(account.windows)[0]! }
  }
  return {
    paper,
    eyes,
    guard,
    account,
    hands,
    told,
    closed,
    answers,
    time,
    make,
    desktop,
    open,
    act,
    read,
    begun,
  }
}
const WITH_PERSON = { why: 'with-person', token: null }
const LOCKED = { why: 'locked', what: 'window' }

describe('a window the person takes over', () => {
  it('ends the batch between two keys, comes before them, and is refused to the agent, to look at too', async () => {
    const { desktop, hands, guard, account, told, answers, begun, act, read } = world()
    const { window, key } = await begun()
    answers.heard = 'interrupted'
    let taking: unknown
    hands.next = () => {
      hands.next = undefined
      taking = desktop.person.take('mine', key, 30 * MINUTE)
      return { kind: 'sent', kept: true }
    }
    expect(await act(window)).toMatchObject({
      steps: [{ end: 'done' }, { end: 'not-done' }],
      stopped: 'taken',
      change: null,
    })
    expect(await taking).toEqual({ kind: 'given', value: null })
    expect(guard.presented).toEqual(['7'])
    expect(account.sides[key]).toMatchObject({ hold: { holder: 'person', operating: true } })
    expect([await act(window), await read(window)]).toEqual([WITH_PERSON, WITH_PERSON])
    await settled()
    expect(told).toEqual([
      { scope: 's', what: 'taken', windows: [window], name: `${key}/m/1/taken` },
    ])
  })

  it('is given back with a word to the agent that had stopped for it, and looked at again before anything is done', async () => {
    const { desktop, account, told, answers, begun, act, read } = world()
    const { window, key } = await begun()
    answers.heard = 'interrupted'
    await desktop.person.take('mine', key, null)
    await settled()
    expect(await desktop.person.giveBack('mine', key, 'done')).toEqual({
      kind: 'given',
      value: null,
    })
    await settled()
    expect(told.map(({ what }) => what)).toEqual(['taken', 'returned'])
    expect(await act(window)).toEqual({ why: 'look-first' })
    expect(await read(window)).toBe('read')
    expect(await act(window)).toMatchObject({ stopped: null })
    expect(account.sides).toEqual({})
  })

  it('says nothing of it to an agent that was at rest', async () => {
    const { desktop, told, begun } = world()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    await settled()
    await desktop.person.giveBack('mine', key, 'done')
    await settled()
    expect(told.map(({ what }) => what)).toEqual(['taken'])
  })

  it('goes back by itself once nobody touched it for the time the tenant set, and not before', async () => {
    const { desktop, time, paper, begun, read } = world()
    const { window, key } = await begun()
    await desktop.person.take('mine', key, 30 * MINUTE)
    await time.pass(29 * MINUTE)
    expect(await read(window)).toEqual(WITH_PERSON)
    paper.personAt = { run: 'sheet#1', number: 'n7', idleMs: 4_000 }
    await time.pass(MINUTE / 2)
    paper.personAt = { run: 'mail#1', number: 'n9', idleMs: 0 }
    await time.pass(29 * MINUTE)
    expect(await read(window)).toEqual(WITH_PERSON)
    await time.pass(2 * MINUTE)
    expect(await read(window)).toBe('read')
  })

  it('stays with them where it is not to go back by itself, and while it is locked', async () => {
    const { desktop, time, begun, read } = world()
    const { window, key } = await begun()
    await desktop.person.take('mine', key, null)
    await time.pass(1000 * MINUTE)
    expect(await read(window)).toEqual(WITH_PERSON)
    await desktop.person.take('mine', key, 30 * MINUTE)
    await desktop.person.lock('mine', { window: key })
    await time.pass(1000 * MINUTE)
    expect(await read(window)).toEqual(LOCKED)
    await desktop.person.unlock('mine', { window: key })
    await time.pass(29 * MINUTE)
    expect(await read(window)).toEqual(WITH_PERSON)
    await time.pass(2 * MINUTE)
    expect(await read(window)).toBe('read')
  })

  it('goes back all the same where the person is in it and does nothing', async () => {
    const { desktop, time, paper, begun, read } = world()
    const { window, key } = await begun()
    await desktop.person.take('mine', key, 30 * MINUTE)
    paper.personAt = { run: 'sheet#1', number: 'n7', idleMs: 20 * MINUTE }
    await time.pass(29 * MINUTE)
    await time.pass(2 * MINUTE)
    expect(await read(window)).toBe('read')
  })

  it('is let go of once they closed it, though nobody asks', async () => {
    const { desktop, time, paper, account, begun } = world()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    paper.apps[0]!.hangs = true
    await time.pass(MINUTE)
    expect(Object.keys(account.sides)).toEqual([key])
    paper.apps[0]!.hangs = false
    paper.apps[0]!.windows = []
    await time.pass(MINUTE)
    expect([account.windows, account.sides]).toEqual([{}, {}])
  })

  it('has what came up in its application since with it, until it is given back', async () => {
    const { desktop, paper, begun, open } = world()
    const { key } = await begun()
    const other = sheet('Sheet', 'sheet#1', '6').windows[0]!
    paper.apps[0]!.windows.push(other)
    const wanted = { allowed: { app: 'Sheet', class: 'ordinary', site: null } as const }
    const many = (await desktop.open('mine', 't', { ...wanted, window: null })) as any
    const [, mine] = many.refusal.windows
    const opened = () => desktop.open('mine', 't', { ...wanted, window: mine.window })
    expect(await opened()).toMatchObject({ kind: 'given' })
    await desktop.person.take('mine', key, null)
    expect(await opened()).toMatchObject({ kind: 'given' })

    paper.apps[0]!.windows = [{ ...other, id: '8', title: 'Sign in' }]
    expect(await open('Sheet', 'u')).toEqual(WITH_PERSON)
    expect((await desktop.person.windows('mine')) as any).toMatchObject({
      value: {
        windows: expect.not.arrayContaining([expect.objectContaining({ title: 'Sign in' })]),
      },
    })
    await desktop.person.giveBack('mine', key, 'done')
    expect(await open('Sheet', 'u')).toMatch(/^wm-/u)
  })

  it('is not in a picture of the screen, nor is what came up in its application since, nor one that is locked', async () => {
    const { desktop, paper, eyes, begun, open } = world()
    const { key } = await begun()
    await open('Mail', 't')
    const drawn = async () => {
      const answer = await desktop.screenPicture('mine', { screen: '1', part: null })
      if (answer.kind === 'refused') return answer.refusal
      return [new TextDecoder().decode(answer.value.png), answer.value.leftOut]
    }
    expect(await drawn()).toEqual(['n7 n9', 0])
    await desktop.person.take('mine', key, null)
    paper.apps[0]!.windows.push({ id: '8', title: 'Save as', elements: [] })
    expect(await drawn()).toEqual(['n9', 2])
    await desktop.person.lock('mine', { app: 'mail#1' })
    expect(await drawn()).toEqual(['', 3])
    await desktop.person.unlock('mine', { app: 'mail#1' })
    await desktop.person.giveBack('mine', key, 'done')
    expect(await drawn()).toEqual(['n7 n8 n9', 0])

    const { frame } = eyes
    eyes.frame = async (...asked) => {
      eyes.frame = frame
      const taken = await frame(...asked)
      await desktop.person.take('mine', key, null)
      return taken
    }
    expect(await drawn()).toEqual(['n9', 2])
  })

  it('is told to its agent as it stands, without a question to any application', async () => {
    const { desktop, paper, begun, open } = world()
    const { window, key } = await begun()
    const mail = await open('Mail', 't')
    const asked = paper.asked.length
    const standing = async (scope: string) => {
      const answer = await desktop.standing('mine', scope)
      return answer.kind === 'given' ? answer.value : answer.refusal
    }
    const sheet = { window, app: 'Sheet', holder: 'agent', locked: null }
    expect(await standing('s')).toEqual({ stopped: false, windows: [sheet] })
    expect(await standing('nobody')).toEqual({ stopped: false, windows: [] })
    await desktop.person.take('mine', key, null)
    await desktop.person.lock('mine', { app: 'mail#1' })
    expect(await standing('s')).toMatchObject({ windows: [{ ...sheet, holder: 'person' }] })
    expect(await standing('t')).toMatchObject({ windows: [{ window: mail, locked: 'app' }] })
    expect(paper.asked).toHaveLength(asked)
    expect(await desktop.standing('theirs', 's')).toMatchObject({ kind: 'refused' })
  })

  it('is not let go of for having rested, and stands with the next one who keeps the account', async () => {
    const { desktop, time, account, make, begun, open } = world()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    await time.pass(61 * MINUTE)
    expect(account.windows).toEqual({ [key]: 's' })
    desktop.end()
    const next = make('n')
    expect(await open('Sheet', 's', next)).toEqual(WITH_PERSON)
    expect(await next.person.giveBack('mine', key, 'done')).toMatchObject({ kind: 'given' })
    expect(await open('Sheet', 's', next)).toMatch(/^wn-/u)
  })

  it('is told of again, under the same name, by the next one where nobody heard it', async () => {
    const { desktop, make, told, answers, begun } = world()
    const { key } = await begun()
    answers.heard = 'not-told'
    await desktop.person.take('mine', key, null)
    await settled()
    desktop.end()
    answers.heard = 'heard'
    told.length = 0
    await make('n').begin()
    await settled()
    expect(told).toEqual([expect.objectContaining({ what: 'taken', name: `${key}/m/1/taken` })])
  })

  it('is anybody else’s once its session is gone, and the person keeps what is before them', async () => {
    const { desktop, account, begun, open } = world()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    expect(await desktop.release('s')).toBe(true)
    await settled()
    expect([account.windows, account.sides]).toEqual([{}, {}])
    expect(await open('Sheet', 't')).toMatch(/^w/u)
  })
})

describe('a lock', () => {
  it('on one window keeps the agent from that one alone, whoever asks, until the person takes it off', async () => {
    const { desktop, told, begun, open, act, read } = world()
    const { window, key } = await begun()
    await desktop.person.lock('mine', { window: key })
    await settled()
    expect(told).toEqual([expect.objectContaining({ what: 'locked', scope: 's' })])
    expect([await act(window), await read(window)]).toEqual([LOCKED, LOCKED])
    const other = await open('Mail')
    expect(await act(other, 'Mail')).toMatchObject({ stopped: null })
    expect(await desktop.release('s')).toBe(true)
    expect(await open('Sheet', 't')).toEqual(LOCKED)
    await desktop.person.unlock('mine', { window: key })
    expect(await open('Sheet', 't')).toMatch(/^w/u)
    expect(told).toHaveLength(1)
  })

  it('on an application keeps it from all of its windows, ends what is under way there alone, and is kept', async () => {
    const { desktop, account, make, hands, told, begun, open, act } = world()
    const { window } = await begun()
    hands.next = () => {
      hands.next = undefined
      void desktop.person.lock('mine', { app: 'sheet#1' })
      return { kind: 'sent', kept: true }
    }
    const APP = { why: 'locked', what: 'app' }
    expect(await act(window)).toMatchObject({ stopped: 'locked' })
    await settled()
    expect(told).toEqual([expect.objectContaining({ what: 'app', scope: 's', windows: [window] })])
    expect([await act(window), await open('Sheet', 't')]).toEqual([APP, APP])
    expect(await open('Mail')).toMatch(/^w/u)
    expect(Object.values(account.locks)).toEqual([[]])
    desktop.end()
    const next = make('n')
    expect(await open('Sheet', 's', next)).toEqual(APP)
    await next.person.unlock('mine', { app: 'sheet#1' })
    expect(account.locks).toEqual({})
    expect(await open('Sheet', 's', next)).toMatch(/^wn-/u)
  })

  it('on all from the menu bar stops the time of a window the person has, and leaves their other locks', async () => {
    const { desktop, guard, time, begun, read } = world()
    const { window, key } = await begun()
    await desktop.person.take('mine', key, 30 * MINUTE)
    guard.press('l1')
    await time.pass(100 * MINUTE)
    expect(await read(window)).toEqual({ why: 'locked', what: 'all' })
    guard.lift()
    await settled()
    await time.pass(29 * MINUTE)
    expect(await read(window)).toEqual(WITH_PERSON)
    await time.pass(2 * MINUTE)
    expect(await read(window)).toBe('read')
  })
})

describe('whoever asks', () => {
  it('for another tenant gets nothing, and for a window nobody has hears that it is not there', async () => {
    const { desktop, begun } = world()
    const { key } = await begun()
    const foreign = { kind: 'refused', refusal: { why: 'away', because: 'another-tenant' } }
    expect(await desktop.person.take('theirs', key, null)).toEqual(foreign)
    expect(await desktop.person.lock('theirs', { app: 'sheet#1' })).toEqual(foreign)
    expect(await desktop.person.unlock('theirs', { window: key })).toEqual(foreign)
    expect(await desktop.person.giveBack('theirs', key, 'done')).toEqual(foreign)
    const gone = { kind: 'refused', refusal: { why: 'closed' } }
    expect(await desktop.person.take('mine', 'sheet#1|99', null)).toEqual(gone)
    expect(await desktop.person.lock('mine', { window: 'sheet#1|99' })).toEqual(gone)
  })

  it('for a window that closed meanwhile hears so, and nothing of it is left', async () => {
    const { desktop, guard, account, begun } = world()
    const { key } = await begun()
    guard.present = async () => 'gone'
    const gone = { kind: 'refused', refusal: { why: 'closed' } }
    expect(await desktop.person.take('mine', key, null)).toEqual(gone)
    await settled()
    expect([account.windows, account.sides]).toEqual([{}, {}])
  })

  it('for a window whose application does not answer has it all the same, and it is not taken to have closed', async () => {
    const { desktop, guard, account, paper, begun } = world()
    const { key } = await begun()
    paper.apps[0]!.hangs = true
    expect(await desktop.person.take('mine', key, null)).toEqual({ kind: 'given', value: null })
    expect(guard.presented).toEqual([])
    expect(await desktop.person.watch('mine', key, 800)).toEqual({
      kind: 'refused',
      refusal: { why: 'not-answering' },
    })
    expect(account.sides[key]).toMatchObject({ hold: { holder: 'person' } })
  })
})

describe('what the person sees of the desktop', () => {
  it('has the ways that are off, each where it is, and opens one again there or everywhere', async () => {
    const { desktop, account, paper, begun, make } = world()
    const row = (way: string, app: string, version = '1', system = 'paper') =>
      JSON.stringify([way, system, `key.${app}`, version])
    const off = {
      [row('native pick', 'sheet')]: 'front',
      [row('native pick', 'sheet', '0')]: 'front',
      [row('page click', 'mail')]: 'order',
      [row('page click', 'gone')]: 'order',
      [row('native key', 'mail', '0')]: 'front',
      [row('native drag', 'mail', '1', 'older')]: 'front',
    }
    Object.assign(account.ways, off)
    await begun()
    const listed = async (on = desktop) => {
      const answer = await on.waysOff('mine')
      return answer.kind === 'given' ? answer.value : answer.refusal
    }
    const sheet = { way: 'native pick', app: { key: 'key.sheet', name: 'Sheet' } }
    const everywhere = { way: 'page click', app: null }
    expect(await listed()).toEqual([sheet, everywhere])
    expect(await desktop.reopen('mine', 'native pick', 'key.sheet')).toMatchObject({
      kind: 'given',
    })
    expect(await listed()).toEqual([everywhere])
    expect(await desktop.reopen('mine', 'page click', null)).toMatchObject({ kind: 'given' })
    expect(await listed()).toEqual([])
    expect(Object.keys(account.ways)).toHaveLength(2)
    expect(await listed(make('n'))).toEqual([])
    account.ways[row('page key', 'sheet')] = 'front'
    account.way = async () => false
    const next = make('o')
    expect(await next.reopen('mine', 'page key', null)).toMatchObject({ kind: 'refused' })
    expect(await listed(next)).toHaveLength(1)
    expect(paper.apps).toHaveLength(2)
    expect(await desktop.waysOff('theirs')).toMatchObject({ kind: 'refused' })
    expect(await desktop.reopen('theirs', 'page key', null)).toMatchObject({ kind: 'refused' })
  })

  const seenBy = async (desktop: Desktop) => {
    const answer = await desktop.person.windows('mine')
    if (answer.kind !== 'given') throw new Error(answer.refusal.why)
    return answer.value
  }

  it('has each window an agent is at, under its session and by its title, with who has it', async () => {
    const { desktop, begun, open, paper } = world()
    const { key } = await begun()
    await open('Mail', 't')
    const [, mail] = (await seenBy(desktop)).windows
    expect(await seenBy(desktop)).toEqual({
      locked: false,
      windows: [
        {
          window: key,
          scope: 's',
          app: { run: 'sheet#1', name: 'Sheet', locked: false },
          title: 'Sheet 7',
          busy: false,
          hold: { holder: 'agent', locked: false },
        },
        expect.objectContaining({ scope: 't', title: 'Mail 9' }),
      ],
    })
    await desktop.person.take('mine', key, null)
    await desktop.person.lock('mine', { app: 'mail#1' })
    paper.apps[1]!.windows[0]!.title = 'Another'
    const [first, second] = (await seenBy(desktop)).windows
    expect(first!.hold).toEqual({ holder: 'person', locked: false, operating: true, asked: false })
    expect(second).toEqual({ ...mail, title: 'Another', app: { ...mail!.app, locked: true } })
  })

  it('starts nothing to look while no agent has a window, and has them still while the applications do not answer', async () => {
    const { desktop, begun, eyes } = world()
    const { apps, windows } = eyes
    const down = async (): Promise<never> => {
      throw new Error('not here')
    }
    Object.assign(eyes, { apps: down, windows: down })
    expect(await seenBy(desktop)).toEqual({ locked: false, windows: [] })
    Object.assign(eyes, { apps, windows })
    const { key } = await begun()
    Object.assign(eyes, { apps: down, windows: down })
    expect((await seenBy(desktop)).windows).toEqual([
      expect.objectContaining({ window: key, scope: 's', title: '' }),
    ])
    expect(await desktop.person.lock('mine', { window: key })).toEqual({
      kind: 'given',
      value: null,
    })
  })

  it('leaves out what an agent was only told the name of', async () => {
    const { desktop, open, paper } = world()
    paper.apps[0]!.windows.push({ id: '8', title: 'Sheet 8', elements: [] })
    expect(await open()).toMatchObject({ why: 'many-windows' })
    expect((await seenBy(desktop)).windows).toEqual([])
  })

  it('shows a lock that outlived its session to whoever is kept out by it, so that it can be taken off', async () => {
    const { desktop, begun, open } = world()
    const { key } = await begun()
    await desktop.person.lock('mine', { window: key })
    expect(await desktop.release('s')).toBe(true)
    expect((await seenBy(desktop)).windows).toEqual([])
    expect(await open('Sheet', 't')).toEqual(LOCKED)
    expect((await seenBy(desktop)).windows).toEqual([
      expect.objectContaining({ window: key, scope: 't', hold: { holder: 'agent', locked: true } }),
    ])
    await desktop.person.unlock('mine', { window: key })
    expect(typeof (await open('Sheet', 't'))).toBe('string')
  })

  it('has nothing of a window that closed, nor of what stood on it', async () => {
    const { desktop, begun, paper, account } = world()
    const { key } = await begun()
    await desktop.person.lock('mine', { window: key })
    paper.apps[0]!.windows.length = 0
    expect((await seenBy(desktop)).windows).toEqual([])
    await settled()
    expect([account.sides, account.windows]).toEqual([{}, {}])
  })
})
