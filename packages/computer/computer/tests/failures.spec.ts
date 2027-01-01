import type { Allowed } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { runsWhenOpened } from '../src/files.ts'
import { Desktop, type HandRefusal } from '../src/index.ts'
import type { Heard } from '../src/sides.ts'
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

const allowed = (app: string): Allowed => ({ app, class: 'ordinary', site: null })
const settled = async () => {
  for (let turn = 0; turn < 30; turn += 1) await new Promise(setImmediate)
}
/** Answers no the first time it is asked, and what it would have answered after that. */
const firstFails = <A extends unknown[], T>(
  then: (...of: A) => Promise<T>,
  no: () => Promise<T>,
) => {
  let asked = 0
  return (...of: A) => ((asked += 1) === 1 ? no() : then(...of))
}
const breaks = async (): Promise<never> => {
  throw new Error('not now')
}

function world(more: (its: Parts) => object = () => ({})) {
  const its = parts()
  const desktop = new Desktop({
    ...its,
    eyes: scriptedEyes(its.paper),
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    close: async () => true,
    now: () => '',
    mark: 'm',
    ...more(its),
  })
  const open = async (scope = 's', app = 'Sheet') => {
    const answer = await desktop.open('mine', scope, { allowed: allowed(app), window: null })
    return answer.kind === 'given' ? answer.value.window.window : answer.refusal.why
  }
  const press = async (
    window: string,
    key = 'return',
    held: readonly 'cmd'[] = [],
    [scope, app] = ['s', 'Sheet'],
  ) => {
    const steps = [{ do: 'press', key, held } as const]
    const input = { allowed: allowed(app!), window, steps, look: false }
    const answer = await desktop.act('mine', scope!, input)
    if (answer.kind === 'refused') throw new Error(answer.refusal.why)
    return answer.value
  }
  return { ...its, desktop, open, press }
}
type Parts = ReturnType<typeof parts>
function parts() {
  const paper = scriptedDesktop([
    {
      facts: appFacts('Sheet'),
      run: 'sheet#1',
      windows: [{ id: '7', title: 'Budget', elements: [seen('b', 'button', 'Save')] }],
    },
  ])
  const told: string[] = []
  const tell = async (scope: string): Promise<Heard> => {
    told.push(scope)
    return 'heard'
  }
  const [guard, account, hands] = [scriptedGuard(), memoryAccount(), scriptedHands(paper)]
  return { paper, told, tell, guard, account, hands, timers: quickTimers() }
}

describe('what the hands say they did not do', () => {
  it.each<[HandRefusal, string]>([
    ['gone', 'closed'],
    ['stale', 'stale'],
    ['no-such-key', 'no-such-key'],
    ['person-using', 'person-using'],
    ['not-the-key-window', 'no-quiet-way'],
    ['withheld', 'withheld'],
    ['no-answer', 'not-answering'],
    ['disabled', 'disabled'],
    ['unfit', 'unfit'],
    ['for-the-person', 'for-the-person'],
    ['out-of-view', 'out-of-view'],
    ['opens-menu', 'opens-menu'],
    ['one-at-a-time', 'one-at-a-time'],
    ['only-by-hand', 'only-by-hand'],
    ['no-such-choice', 'no-such-choice'],
  ])('is told as it was: %s', async (why, end) => {
    const { hands, open, press } = world()
    const window = await open()
    hands.next = () => ({ kind: 'refused', why })
    expect((await press(window)).steps).toMatchObject([{ end: 'refused', why: end }])
  })
})

describe('what counts for an answer of the application', () => {
  const windowOf = ({ paper }: ReturnType<typeof world>) => paper.apps[0]!.windows
  it.each<[string, (all: ReturnType<typeof windowOf>) => void]>([
    ['a window that comes', all => void all.push({ id: '8', title: 'New', elements: [] })],
    ['a window that goes', all => void all.pop()],
  ])('%s', async (_, change) => {
    const its = world()
    const window = await its.open()
    windowOf(its).push({ id: '9', title: 'Beside', elements: [] })
    its.hands.next = () => (change(windowOf(its)), { kind: 'sent', kept: false })
    expect((await its.press(window)).steps).toEqual([{ end: 'done', proof: 'window' }])
  })

  it('is no more of it told than fits, and how much was left out', async () => {
    const its = world(() => ({ policy: { changes: 3 } }))
    const window = await its.open()
    const [paper] = windowOf(its)
    paper!.elements = [seen('b', 'button', 'Save'), seen('c', 'static text', 'Total', '1')]
    const rows = Array.from({ length: 5 }, (_, at) =>
      seen(`r${String(at)}`, 'button', `B${String(at)}`),
    )
    its.hands.next = () => {
      paper!.elements = [
        seen('b', 'button', 'Save'),
        seen('c', 'static text', 'Total', '2'),
        ...rows,
      ]
      return { kind: 'sent', kept: false }
    }
    const { change } = await its.press(window)
    expect([change?.changed.length, change?.appeared.length, change?.more]).toEqual([1, 2, 3])
  })

  it('may save while the keyboard is in a password, and write nothing there', async () => {
    const its = world()
    const [paper] = windowOf(its)
    paper!.elements = [{ ...seen('p', 'password field', 'Key', '[password]'), states: ['focused'] }]
    const window = await its.open()
    expect((await its.press(window, 's', ['cmd'])).steps).toEqual([{ end: 'sent' }])
    expect((await its.press(window, 'v', ['cmd'])).steps).toMatchObject([{ why: 'secret' }])
  })
})

describe('a stop, where one part of it fails the first time', () => {
  it('stands though the disk would not take it, and is told of once it has', async () => {
    const { guard, account, told, open } = world(({ account }) => ({
      account: { ...account, lock: firstFails(account.lock, async () => false) },
    }))
    await open()
    guard.press('l1')
    expect(await open()).toBe('locked')
    await settled()
    expect([account.locks, guard.box.size, await open()]).toEqual([{ l1: [] }, 0, 'locked'])
    expect(told).toEqual([])
  })

  it('is not off before the disk says so', async () => {
    let refuses = true
    const { guard, account, open } = world(({ account }) => ({
      account: {
        ...account,
        lock: async (lock: string, owed: readonly string[] | null) =>
          !(owed === null && refuses) && account.lock(lock, owed),
      },
    }))
    guard.press('l1')
    await settled()
    guard.lift()
    await settled()
    expect([account.locks, await open()]).toEqual([{ l1: [] }, 'locked'])
    refuses = false
    await settled()
    expect([account.locks, await open()]).toEqual([{}, expect.stringMatching(/^wm-/u)])
  })

  it.each(['mark', 'clear'] as const)('is asked again of the helper: %s', async what => {
    const { guard, account } = world(({ guard }) => ({
      guard: { ...guard, listen: guard.listen, [what]: firstFails(guard[what], breaks) },
    }))
    guard.press('l1')
    await settled()
    guard.lose()
    guard.come()
    await settled()
    expect([...guard.marks]).toEqual(['l1'])
    guard.lift()
    await settled()
    expect([[...guard.marks], account.locks]).toEqual([[], {}])
  })

  it('is fetched from the disk of a helper that fell before it could tell of it', async () => {
    const { guard, account, open } = world()
    await open()
    guard.box.add('l1')
    guard.lose()
    await settled()
    expect([...guard.marks]).toEqual(['l1'])
    expect([account.locks, await open()]).toEqual([{ l1: [] }, 'locked'])
  })

  it('tells again whom it did not reach, and nobody twice', async () => {
    const told: string[] = []
    const timers = quickTimers()
    const { paper, guard, open, press, account } = world(() => ({
      timers: {
        ...timers,
        after: (ms: number, then: () => void) => timers.after(ms === 5000 ? 1 : ms, then),
      },
      tell: async (scope: string) => {
        told.push(scope)
        const well = scope === 's' || told.filter(one => one === 't').length > 1
        return well ? ('heard' as const) : ('not-told' as const)
      },
    }))
    paper.apps.push({
      facts: appFacts('Notes'),
      run: 'notes#1',
      windows: [{ id: '4', title: 'Notes', elements: [seen('b', 'button', 'Go')] }],
    })
    await press(await open())
    await press(await open('t', 'Notes'), 'return', [], ['t', 'Notes'])
    guard.press('l1')
    await settled()
    expect(told).toEqual(['s', 't', 't'])
    expect(account.locks).toEqual({ l1: [] })
  })
})

describe('a file that runs when it is opened', () => {
  it.each([
    'com.apple.terminal.settings',
    'com.apple.terminal.session',
    'com.apple.shortcut',
    'com.apple.installer-package-archive',
    'com.apple.installer-package',
    'com.apple.installer-meta-package',
    'public.disk-image',
    'com.apple.mobileconfig',
    'com.apple.mobileprovision',
    'com.apple.web-internet-location',
    'com.apple.internet-location',
    'com.apple.file-internet-location',
    'com.microsoft.internet-shortcut',
  ])('is known by its kind, whatever its name: %s', kind => {
    const file = { path: '/a/plan.txt', id: '1', types: [kind], opener: null }
    expect(runsWhenOpened(file, appFacts('Editor'))).toBe(true)
  })
})
