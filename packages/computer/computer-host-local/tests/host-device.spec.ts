import { Desktop } from '@omne-harness/computer'
import type { DesktopFacility } from '@omne-harness/computer-contract'
import type { FacilityRequest } from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  answerDesktop,
  appDirectoryAt,
  desktopDevice,
  HelperFailed,
  helperEyes,
  type DesktopHolder,
  type DesktopReply,
} from '../src/index.ts'
import { played, type Play, type Played } from './support.ts'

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
    eyes,
    owner: async () => 'mine',
    listed: () => [],
    now: () => '2026-01-01T00:00:00Z',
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
  const desktop = { release: (scope: string) => void released.push(scope) } as unknown as Desktop
  for (const tenant of ['mine', 'theirs'])
    await answerDesktop(desktop, tenant, { op: 'release', scope: 's' })
  expect(new Set(released).size).toBe(2)
})

describe('when the helper goes while it is asked', () => {
  it('says that it does not answer, for what only looks', async () => {
    for (const play of ['apps', 'readiness']) {
      const { helper } = played(ask =>
        ask.do === play ? 'gone' : { answer: { kind: 'ready', missing: [] } },
      )
      const desktop = new Desktop({
        eyes: helperEyes(helper),
        owner: async () => 'mine',
        listed: () => [],
        now: () => '',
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

describe('every operation of the facility', () => {
  it('goes the whole way to the window and back', async () => {
    const window = { id: '7', title: 'Plan', width: 800, height: 600, onScreen: true }
    const element = { id: 'a', role: 'field', name: 'City', value: 'Lisbon', states: [], depth: 0 }
    const answers: Readonly<Record<string, Played>> = {
      readiness: { answer: { kind: 'ready', missing: [] } },
      apps: { answer: [{ app: NOTES, run: 'r#1' }] },
      windows: { answer: [window] },
      look: { answer: { kind: 'seen', elements: [element], complete: true, building: false } },
      picture: { answer: { width: 2, height: 1 }, bytes: new Uint8Array([7]) },
      guide: { answer: [] },
    }
    const { helper } = played(ask => answers[ask.do]!)
    const desktop = new Desktop({
      eyes: helperEyes(helper),
      owner: async () => 'mine',
      listed: () => [],
      now: () => 'now',
    })
    const { device, facility, request, directory } = over({
      ask: (_tenant, call) => answerDesktop(desktop, 'mine', call),
    })
    const valueOf = async (result: Promise<unknown>) =>
      Reflect.get(Object(Reflect.get(Object(await result), 'value')), 'value') as unknown
    const input = { ...request, allowed }
    const at = { ...input, window: 'w1' }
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
      eyes: helperEyes(helper),
      owner: async () => 'mine',
      listed: () => [],
      now: () => '',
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
    await facility.done({ ...request, window: 'w1' })
    expect(asked).toEqual([
      { tenant: 'mine', call: { op: 'apps', scope: 's', input: {} } },
      { tenant: 'mine', call: { op: 'done', scope: 's', input: { window: 'w1' } } },
    ])
  })

  it.each([
    ['unavailable', { kind: 'rejected', requestId: 'r', reason: 'unavailable' }, undefined],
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
