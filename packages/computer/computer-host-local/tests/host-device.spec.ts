import { Desktop } from '@omne-harness/computer'
import {
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  type ScriptedDesktop,
} from '@omne-harness/computer/testing'
import type { DesktopFacility } from '@omne-harness/computer-contract'
import type { FacilityRequest } from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { ScreenRefused } from '@omne-harness/screen'
import { screenContractCases } from '@omne-harness/screen/testing'
import { describe, expect, it } from 'vitest'
import {
  answerDesktop,
  appDirectoryAt,
  desktopDevice,
  desktopScreen,
  HelperFailed,
  helperEyes,
  type DesktopHolder,
  type DesktopReply,
} from '../src/index.ts'
import { played, type Play, type Played } from './support.ts'

const NOTHING_SAID = { changes: async () => [], denied: async () => [] }
const TENANT = 'mine' as unknown as TenantId
const NOTES = {
  key: 'notes',
  name: 'Notes',
  category: null,
  opensWebAddresses: false,
  runsScripts: false,
  givesPasswords: false,
  part: null,
  ours: false,
}
const allowed = { app: 'Notes', class: 'ordinary', site: null } as const

/** A desktop whose application is not running, asked over the device as a tool asks it. */
function world(play: Play) {
  const usual: Play = ask => {
    if (ask.do === 'readiness') return { answer: { kind: 'ready', missing: [] } }
    return ask.do === 'apps' ? { answer: [{ app: NOTES, run: null }] } : play(ask)
  }
  const { helper } = played(usual)
  const eyes = helperEyes(helper, {
    briefMs: 200,
    appsMs: 200,
    lookMs: 200,
    guideMs: 200,
    startMs: 50,
  })
  const desktop = new Desktop({
    ...scriptedActing(scriptedDesktop([])),
    eyes,
    owner: async () => 'mine',
    given: [],
    tenant: NOTHING_SAID,
    now: () => '2026-01-01T00:00:00Z',
    mark: 'm',
    policy: { startWaitMs: 50 },
  })
  const holder: DesktopHolder = { ask: (_tenant, call) => answerDesktop(desktop, 'mine', call) }
  return { helper, ...over(holder) }
}
function over(holder: DesktopHolder) {
  const device = desktopDevice(holder, async () => 'satisfied')
  const facility = device.facility(TENANT, 's') as DesktopFacility<unknown>
  const request = {
    requestId: 'r',
    access: null,
    origin: null,
  } as object as FacilityRequest<unknown>
  return { device, facility, request, directory: appDirectoryAt(holder) }
}

it('keeps what a scope holds with the tenant it holds it for', async () => {
  const released: string[] = []
  const desktop = {
    release: async (scope: string) => released.push(scope) > 0,
  } as unknown as Desktop
  for (const tenant of ['mine', 'theirs'])
    await answerDesktop(desktop, tenant, { op: 'release', scope: 's' })
  expect(new Set(released).size).toBe(2)
})

it('asks what is kept out for the tenant that asks, holding nothing for it', async () => {
  const asked: string[] = []
  const desktop = {
    keepOut: async (tenant: string) => {
      asked.push(tenant)
      return { kind: 'given', value: 'the view' }
    },
  } as unknown as Desktop
  expect(await answerDesktop(desktop, 'mine', { op: 'keep-out' })).toEqual({
    kind: 'answered',
    answer: { kind: 'given', value: 'the view' },
  })
  expect(asked).toEqual(['mine'])
})

describe('when the helper goes while it is asked', () => {
  it('says that it does not answer, for what only looks', async () => {
    for (const play of ['apps', 'readiness']) {
      const { helper } = played(ask =>
        ask.do === play ? 'gone' : { answer: { kind: 'ready', missing: [] } },
      )
      const desktop = new Desktop({
        ...scriptedActing(scriptedDesktop([])),
        eyes: helperEyes(helper),
        owner: async () => 'mine',
        given: [],
        tenant: NOTHING_SAID,
        now: () => '',
        mark: 'm',
      })
      expect(await answerDesktop(desktop, 'mine', { op: 'apps', scope: 's', input: {} })).toEqual({
        kind: 'answered',
        answer: { kind: 'refused', refusal: { why: 'away', because: 'helper' } },
      })
      await helper.close()
    }
  })

  it('says that nobody knows, once it was asked to start an application', async () => {
    for (const way of ['gone', 'silent'] as const) {
      const { helper, facility, request } = world(ask =>
        ask.do === 'start' ? way : { answer: 'gone' },
      )
      expect(await facility.open({ ...request, allowed, window: null })).toEqual({
        kind: 'unknown',
        requestId: 'r',
      })
      await helper.close()
    }
  })
})

describe('the screens through whoever holds the desktop', () => {
  const holding = (change: (desktop: ScriptedDesktop) => void = () => undefined) => {
    const paper = scriptedDesktop([])
    change(paper)
    const desktop = new Desktop({
      ...scriptedActing(scriptedDesktop([])),
      eyes: scriptedEyes(paper),
      ...scriptedActing(paper),
      owner: async () => 'mine',
      given: [],
      tenant: NOTHING_SAID,
      now: () => '',
      mark: 'm',
    })
    return desktopScreen({ ask: (_, call) => answerDesktop(desktop, 'mine', call) }, TENANT)
  }

  it.each(screenContractCases)('$name', async ({ run }) => {
    await run(({ screens, permission }) =>
      holding(paper => {
        paper.screens = screens
        const missing = permission === 'satisfied' ? [] : (['screen-recording'] as const)
        paper.readiness = { kind: 'ready', missing }
      }),
    )
  })

  it('says how many windows are not in the picture', async () => {
    const window = { window: 'n1', layer: 25, opacity: 1, shared: true, of: 'nobody' } as const
    const bounds = { x: 0, y: 0, width: 10, height: 10 }
    const backend = holding(paper => (paper.around = [{ ...window, bounds }]))
    expect(await backend.capture({ screen: '1', region: null })).toMatchObject({ leftOut: 1 })
  })

  it('takes no picture, and says so, while the screen is locked or nobody holds the desktop', async () => {
    const locked = holding(paper => (paper.readiness = { kind: 'away', because: 'locked' }))
    const alone = desktopScreen({ ask: async () => ({ kind: 'unavailable' }) }, TENANT)
    expect(await locked.permission()).toBe('unknown')
    for (const backend of [locked, alone]) {
      await expect(backend.list()).rejects.toThrow(ScreenRefused)
      await expect(backend.capture({ screen: '1', region: null })).rejects.toThrow(ScreenRefused)
    }
  })
})

describe('every operation of the facility', () => {
  it('goes the whole way to the window and back', async () => {
    const window = { id: '7', title: 'Plan', width: 800, height: 600, onScreen: true }
    const element = { id: 'a', role: 'field', name: 'City', value: 'Lisbon', states: [], depth: 0 }
    const answers: Readonly<Record<string, Played>> = {
      readiness: { answer: { kind: 'ready', missing: [] } },
      apps: { answer: [{ app: NOTES, run: 'r#1' }] },
      windows: { answer: [window] },
      stage: { answer: 'staged' },
      look: { answer: { kind: 'seen', elements: [element], complete: true, building: false } },
      picture: {
        answer: { width: 2, height: 1, part: { x: 0, y: 0, width: 2, height: 1 }, window: [2, 1] },
        bytes: new Uint8Array([7]),
      },
      guide: { answer: [] },
    }
    const { helper } = played(ask => answers[ask.do]!)
    const desktop = new Desktop({
      ...scriptedActing(scriptedDesktop([])),
      eyes: helperEyes(helper),
      owner: async () => 'mine',
      given: [],
      tenant: NOTHING_SAID,
      now: () => 'now',
      mark: 'm',
    })
    const { device, facility, request, directory } = over({
      ask: (_tenant, call) => answerDesktop(desktop, 'mine', call),
    })
    const valueOf = async (result: Promise<unknown>) =>
      Reflect.get(Object(Reflect.get(Object(await result), 'value')), 'value') as unknown
    const input = { ...request, allowed }
    const at = { ...input, window: 'wm-1' }
    expect(await valueOf(facility.apps(request))).toMatchObject([{ name: 'Notes', running: true }])
    expect(await valueOf(facility.open({ ...input, window: null }))).toMatchObject({ app: 'Notes' })
    expect(await valueOf(facility.find({ ...at, query: 'city', role: null }))).toMatchObject({
      items: [{ value: 'Lisbon' }],
    })
    const reading = { ...at, what: 'text', scope: null, cursor: null } as const
    expect(await valueOf(facility.read(reading))).toMatchObject({ content: 'City: Lisbon' })
    expect(await valueOf(facility.shot({ ...at, scope: null, longSide: 10 }))).toMatchObject({
      image: { width: 2, bytes: new Uint8Array([7]) },
    })
    expect(await valueOf(facility.guide({ ...request, permissions: ['accessibility'] }))).toEqual({
      missing: [],
    })
    expect(await directory.identify(TENANT, 'Notes', null)).toMatchObject({
      value: { key: 'notes' },
    })
    expect(await device.release(TENANT, 's')).toBeUndefined()
    expect(await valueOf(facility.done({ ...request, window: null }))).toEqual({ released: 0 })
    await helper.close()
  })

  it('throws what is neither a helper gone nor a start in doubt: that is a fault and no answer', async () => {
    const { helper } = played(() => ({ failed: 'failed' }))
    const desktop = new Desktop({
      ...scriptedActing(scriptedDesktop([])),
      eyes: helperEyes(helper),
      owner: async () => 'mine',
      given: [],
      tenant: NOTHING_SAID,
      now: () => '',
      mark: 'm',
    })
    const asking = answerDesktop(desktop, 'mine', { op: 'apps', scope: 's', input: {} })
    await expect(asking).rejects.toThrow(HelperFailed)
    await helper.close()
  })
})

describe('the desktop as a device', () => {
  const answering = (reply: DesktopReply) => {
    const asked: unknown[] = []
    return {
      asked,
      ...over({
        async ask(tenant, call) {
          asked.push({ tenant, call })
          return reply
        },
      }),
    }
  }

  it('asks the holder with the tenant and scope it was acquired for, and nothing of the request itself', async () => {
    const answer = { kind: 'given', value: [] } as const
    const { facility, request, asked } = answering({ kind: 'answered', answer })
    expect(await facility.apps(request)).toEqual({ kind: 'done', requestId: 'r', value: answer })
    await facility.done({ ...request, window: 'wm-1' })
    expect(asked).toEqual([
      { tenant: 'mine', call: { op: 'apps', scope: 's', input: {} } },
      { tenant: 'mine', call: { op: 'done', scope: 's', input: { window: 'wm-1' } } },
    ])
  })

  it('says of a stop whether it stopped, could not be brought, or is not known to have, and the same of steps', async () => {
    const steps = [{ do: 'press', key: 'escape', held: [] }] as const
    const act = {
      allowed: { app: 'Notes', class: 'ordinary', site: null },
      window: 'w',
      steps,
      look: false,
    } as const
    const stopped = { kind: 'given', value: { stopped: 1 } } as const
    for (const [reply, told] of [
      [
        { kind: 'answered', answer: stopped },
        { kind: 'done', value: stopped },
      ],
      [{ kind: 'unavailable' }, { kind: 'rejected', reason: 'unavailable' }],
      [{ kind: 'unknown' }, { kind: 'unknown' }],
    ] as const) {
      const { facility, request } = answering(reply)
      expect(await facility.stop(request)).toMatchObject(told)
      expect(await facility.act({ ...request, ...act })).toMatchObject(told)
    }
  })

  it.each([
    [
      'unavailable',
      { kind: 'rejected', requestId: 'r', reason: 'unavailable' },
      { kind: 'unknown' },
    ],
    ['unknown', { kind: 'unknown', requestId: 'r' }, { kind: 'unknown' }],
  ] as const)('passes on a holder that is %s', async (kind, result, released) => {
    const { device, facility, request, directory } = answering({ kind })
    expect(await facility.apps(request)).toEqual(result)
    expect(await device.release(TENANT, 's')).toEqual(released)
    expect(await directory.identify(TENANT, 'Notes', null)).toMatchObject({
      refusal: { why: 'away' },
    })
  })
})
