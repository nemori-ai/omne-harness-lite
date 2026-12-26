import { Context } from '@deepseek-ai/cordis'
import {
  appFacts,
  memoryAccount,
  scriptedDesktop,
  scriptedEyes,
  scriptedGuard,
  scriptedHands,
  seen,
  type ScriptedApp,
} from '@omne-harness/computer/testing'
import type {
  ActReport,
  Answer,
  DesktopFacility,
  ListChange,
} from '@omne-harness/computer-contract'
import {
  appDirectoryAt,
  desktopDevice,
  desktopScreen,
  type DesktopHolder,
} from '@omne-harness/computer-host-local'
import type { FacilityRequest } from '@omne-harness/execution-environment-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { createLocality, LocalityService, type BodyPeers } from '../../../src/locality/index.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../../src/entry/tenant-domain-scanner.ts'
import { desktopHolderOf, offerDesktop } from '../../../src/rows/computer/holder.ts'
import { fixtureTenant } from '../../entry/support.ts'

const MINE = fixtureTenant('a')
const OTHERS = fixtureTenant('b')
const textOf = (tenant: TenantId) => {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new Error('fixture tenant')
  return text.value
}
const ALLOWED = { app: 'Notes', class: 'ordinary', site: null } as const
const notes = (): ScriptedApp => ({
  facts: appFacts('Notes'),
  run: 'notes#1',
  windows: [{ id: '7', title: 'Plan', elements: [seen('a', 'text field', 'City', 'Lisbon')] }],
})

const SCANNER = { kind: 'system', component: 'scanner' }

const roots: Context[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await root.fiber.dispose()
})

type Named = Readonly<{ tenant?: string; registered?: readonly string[]; deadlineMs?: number }>

/** Workers over one ledger of who holds the system unit; each would open eyes of its own on the same desktop. */
async function workers(count: number, { tenant, registered = [], deadlineMs = 500 }: Named) {
  const paper = scriptedDesktop([notes()])
  const hands = scriptedHands(paper)
  const guard = scriptedGuard()
  const account = memoryAccount()
  const told: string[] = []
  const said = new Map<string, readonly ListChange[] | undefined>()
  let system: number | undefined
  const all = Array.from({ length: count }, () => ({
    up: true,
    silent: false,
    eyes: 0,
    root: new Context(),
    holder: undefined as unknown as DesktopHolder,
    handlers: new Map<string, (asking: unknown) => Promise<unknown>>(),
    lose: () => {},
    /** What the storage says of a commit of the system domain by another, or of having been away. */
    noticed: (() => {}) as (what: 'commit' | 'resubscribed') => void,
  }))
  for (const [at, worker] of all.entries()) {
    const peers: BodyPeers = {
      self: String(at),
      answer(topic, by) {
        worker.handlers.set(topic, by)
        return () => void worker.handlers.delete(topic)
      },
      async ask(owner, topic, asking): Promise<AskAnswer> {
        const target = all[Number(owner)]!
        if (target.silent) return new Promise(() => undefined)
        const answer = await target.handlers.get(topic)!(structuredClone(asking))
        // What crosses between processes is JSON.
        return { kind: 'answered', answer: JSON.parse(JSON.stringify(answer)) as unknown }
      },
      holderOf: async () =>
        system === undefined ? null : { owner: String(system), live: all[system]!.up },
    }
    const runtime = createLocality({
      jobs: { contribute: () => () => undefined },
      unit: async () => false,
      system: async () => worker.up && (system ??= at) === at,
      tenants: async () => [],
      stand: () => Promise.reject(new Error('unused')),
      notices: {
        subscribe(hears) {
          const before = worker.noticed
          worker.noticed = what => {
            before(what)
            hears(
              what === 'resubscribed'
                ? { kind: 'resubscribed' }
                : {
                    domain: { scope: { kind: 'system' }, transactionDomain: 'sys' },
                    generation: 1,
                    seq: 1,
                    scopeSeq: 1,
                  },
            )
          }
          return () => undefined
        },
      },
      peers: () => peers,
      slots: () => all.map((_, slot) => String(slot)),
      after(_, run) {
        run()
        return () => undefined
      },
    })
    worker.lose = () => {
      system = undefined
      runtime.dropUnit({ kind: 'system' })
    }
    roots.push(worker.root)
    worker.root.provide(tenantDomainsKey, {
      enumerate: async ({ principal }: { principal: unknown }) => ({
        kind: principal === SCANNER ? 'ready' : 'denied',
        entries: registered.map(one => ({
          tenant: one,
          domain: { scope: { kind: 'tenant', tenant: one } },
        })),
      }),
    } as never)
    worker.root.provide(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY, SCANNER as never)
    await worker.root.plugin({
      name: 'units',
      apply: child => void new LocalityService(child, runtime),
    })
    await worker.root.plugin({
      name: 'computer',
      apply: child => {
        worker.holder = offerDesktop(child, {
          open: () => {
            worker.eyes += 1
            return {
              eyes: scriptedEyes(paper),
              hands,
              guard,
              async close() {
                worker.eyes -= 1
                guard.lose()
              },
            }
          },
          account: () => account,
          tell: async (scope, { name }) => {
            told.push(`${scope} ${name}`)
            return 'heard'
          },
          close: async () => true,
          tenant,
          given: [],
          says: { changes: async tenant => said.get(tenant) ?? [], denied: async () => [] },
          clock: () => '2026-01-01T00:00:00Z',
          deadlineMs,
        })
      },
    })
  }
  const facility = (at: number, as: TenantId = MINE, scope = 's') =>
    desktopDevice(all[at]!.holder, async () => 'satisfied').facility(
      as,
      scope,
    ) as DesktopFacility<unknown>
  return {
    all,
    paper,
    hands,
    guard,
    account,
    told,
    said,
    facility,
    moves: (at: number) => void (system = at),
    async kill(at: number) {
      all[at]!.up = false
      system = undefined
      await all[at]!.root.fiber.dispose()
    },
  }
}
const request = { requestId: 'r', access: null, origin: null } as object as FacilityRequest<unknown>
const valueOf = <T>(result: unknown): T => {
  const answer = Reflect.get(Object(result), 'value') as Answer<T> | undefined
  if (answer?.kind !== 'given') throw new Error(JSON.stringify(result))
  return answer.value
}

describe('the desktop of a machine', () => {
  it('is one for all workers: what one opened another reads on, and only the holder opens eyes', async () => {
    const { all, facility } = await workers(3, { tenant: textOf(MINE) })
    const { window } = valueOf<{ window: { window: string } }>(
      await facility(0).open({ ...request, allowed: ALLOWED, window: null }),
    )
    for (const at of [0, 1, 2]) {
      const input = { ...request, allowed: ALLOWED, window: window.window }
      const found = await facility(at).find({ ...input, query: 'city', role: null })
      expect(valueOf(found)).toMatchObject({ items: [{ value: 'Lisbon' }] })
      const { image } = valueOf<{ image: { bytes: unknown } }>(
        await facility(at).shot({ ...input, scope: null, longSide: 100 }),
      )
      expect(image.bytes).toBeInstanceOf(Uint8Array)
    }
    expect(all.map(({ eyes }) => eyes)).toEqual([1, 0, 0])
  })

  it('is heard to have changed by whoever looks on, whichever worker serves them', async () => {
    const { all, facility } = await workers(3, { tenant: textOf(MINE) })
    const heard = [0, 0, 0]
    for (const [at, { root }] of all.entries())
      desktopHolderOf(root)!.subscribe(textOf(MINE), () => (heard[at]! += 1))
    let others = 0
    desktopHolderOf(all[1]!.root)!.subscribe(textOf(OTHERS), () => (others += 1))
    await facility(1).open({ ...request, allowed: ALLOWED, window: null })
    await expect.poll(() => heard.every(count => count > 0)).toBe(true)
    expect(others).toBe(0)
  })

  it('is let go of by who has it no more, though nobody asks that one anything', async () => {
    const { all, guard, moves } = await workers(2, { tenant: textOf(MINE) })
    await expect.poll(() => all.map(({ eyes }) => eyes)).toEqual([1, 0])
    guard.press('l1')
    moves(1)
    all[0]!.noticed('commit')
    all[1]!.noticed('commit')
    await expect.poll(() => all.map(({ eyes }) => eyes)).toEqual([0, 1])
  })

  it('rises again by itself at the same worker once the storage is back', async () => {
    const { all, facility } = await workers(1, { tenant: textOf(MINE) })
    await expect.poll(() => all[0]!.eyes).toBe(1)
    all[0]!.up = false
    await facility(0).apps(request)
    expect(all[0]!.eyes).toBe(0)
    all[0]!.up = true
    all[0]!.noticed('resubscribed')
    await expect.poll(() => all[0]!.eyes).toBe(1)
  })

  it('goes on at another worker when its holder falls; the old references are closed', async () => {
    const { all, facility, kill } = await workers(2, { tenant: textOf(MINE) })
    const opened = await facility(1).open({ ...request, allowed: ALLOWED, window: null })
    const { window } = valueOf<{ window: { window: string } }>(opened).window
    const holding = all.findIndex(({ eyes }) => eyes === 1)
    const other = 1 - holding
    await kill(holding)
    expect(all[holding]!.eyes).toBe(0)
    const input = { ...request, allowed: ALLOWED }
    expect(await facility(other).find({ ...input, window, query: '', role: null })).toMatchObject({
      value: { refusal: { why: 'closed' } },
    })
    expect(valueOf(await facility(other).open({ ...input, window: null }))).toMatchObject({
      app: 'Notes',
    })
  })

  it('keeps a window for the session that acted in it when another worker comes to hold the desktop', async () => {
    const { all, facility, hands, account, kill } = await workers(2, { tenant: textOf(MINE) })
    const input = { ...request, allowed: ALLOWED }
    const act = async (at: number, scope: string) => {
      const opened = await facility(at, MINE, scope).open({ ...input, window: null })
      const { window } = valueOf<{ window: { window: string } }>(opened).window
      const step = {
        do: 'fill',
        on: `${window}:a`,
        text: scope,
        where: 'all',
        finish: 'leave',
      } as const
      return facility(at, MINE, scope).act({ ...input, window, steps: [step], look: false })
    }
    expect(valueOf<ActReport>(await act(0, 's')).steps).toEqual([{ end: 'done', proof: 'typed' }])
    expect(Object.keys(account.windows)).toEqual(['notes#1|n7'])
    const holding = all.findIndex(({ eyes }) => eyes === 1)
    await kill(holding)
    const other = 1 - holding
    expect(await act(other, 'another')).toMatchObject({ value: { refusal: { why: 'held' } } })
    expect(valueOf<ActReport>(await act(other, 's')).stopped).toBeNull()
    expect(hands.did).toHaveLength(2)
  })

  it('stands stopped as soon as another worker comes to hold it, before anybody asks', async () => {
    const { all, facility, guard, account, told, kill } = await workers(2, { tenant: textOf(MINE) })
    const input = { ...request, allowed: ALLOWED, window: null }
    const opened = await facility(1).open(input)
    const { window } = valueOf<{ window: { window: string } }>(opened).window
    const step = {
      do: 'fill',
      on: `${window}:a`,
      text: 'x',
      where: 'all',
      finish: 'leave',
    } as const
    await facility(1).act({ ...input, window, steps: [step], look: false })
    guard.press('l1')
    await expect.poll(() => told).toEqual([`${JSON.stringify([textOf(MINE), 's'])} l1`])
    const holding = all.findIndex(({ eyes }) => eyes === 1)
    await kill(holding)
    const other = 1 - holding
    // Nobody has asked for anything yet: the menu has to offer to lift it all the same.
    all[other]!.noticed('commit')
    await expect.poll(() => [...guard.marks]).toEqual(['l1'])
    for (const answer of [
      await facility(other).open(input),
      await facility(other).act({ ...input, window, steps: [step], look: false }),
    ])
      expect(answer).toMatchObject({ value: { refusal: { why: 'locked' } } })
    const screen = desktopScreen(all[other]!.holder, MINE)
    await expect(screen.capture({ screen: '1', region: null })).rejects.toThrow('locked')
    guard.lift()
    await expect.poll(() => account.locks).toEqual({})
    expect(valueOf(await facility(other).open(input))).toMatchObject({ app: 'Notes' })
  })

  it('lets go of the one desktop as soon as another worker may have it, asked or not', async () => {
    const { all, facility } = await workers(1, { tenant: textOf(MINE) })
    await facility(0).apps(request)
    expect(all[0]!.eyes).toBe(1)
    all[0]!.lose()
    expect(all[0]!.eyes).toBe(0)
    expect(valueOf(await facility(0).apps(request))).toHaveLength(1)
  })

  it('keeps out of an application from the next question on, at every worker, and out of the pictures of the screen', async () => {
    const { all, said, facility } = await workers(2, { tenant: textOf(MINE) })
    const opened = await facility(1).open({ ...request, allowed: ALLOWED, window: null })
    const { window } = valueOf<{ window: { window: string } }>(opened).window
    const picture = async (at: number) =>
      desktopScreen(all[at]!.holder, MINE).capture({ screen: '1', region: null })
    expect(await picture(1)).toMatchObject({ leftOut: 0 })
    said.set(textOf(MINE), [{ change: 'keep-out', key: appFacts('Notes').key, name: 'Notes' }])
    const input = { ...request, allowed: ALLOWED, window, query: '', role: null }
    for (const at of [0, 1]) {
      expect(await facility(at).find(input)).toMatchObject({
        value: { refusal: { why: 'off-limits', by: 'tenant' } },
      })
      const shot = await picture(at)
      expect(shot).toMatchObject({ leftOut: 1 })
      expect((shot as { png: unknown }).png).toBeInstanceOf(Uint8Array)
    }
    said.clear()
    expect(await facility(0).find(input)).toMatchObject({ value: { refusal: { why: 'closed' } } })
  })

  it('does not say an application was not started when the holder never answered', async () => {
    const { all, facility } = await workers(2, { tenant: textOf(MINE), deadlineMs: 50 })
    await facility(0).apps(request)
    all[0]!.silent = true
    expect(await facility(1).open({ ...request, allowed: ALLOWED, window: null })).toEqual({
      kind: 'unknown',
      requestId: 'r',
    })
  })

  it('tells another tenant nothing of it, whichever command they give at whichever worker', async () => {
    const { paper, facility, all } = await workers(2, { tenant: textOf(MINE) })
    await facility(0).open({ ...request, allowed: ALLOWED, window: null })
    const before = paper.asked.length
    const input = { ...request, allowed: ALLOWED, window: 'w1' }
    for (const at of [0, 1]) {
      const theirs = facility(at, OTHERS)
      const answers = [
        await theirs.apps(request),
        await theirs.open({ ...input, window: null }),
        await theirs.find({ ...input, query: '', role: null }),
        await theirs.read({ ...input, what: 'text', scope: null, cursor: null }),
        await theirs.shot({ ...input, scope: null, longSide: 100 }),
        await theirs.act({ ...input, steps: [], look: false }),
        await theirs.stop(request),
        await theirs.guide({ ...request, permissions: ['accessibility'] }),
        await theirs.done({ ...request, window: null }),
      ]
      const fixed = { kind: 'refused', refusal: { why: 'away', because: 'another-tenant' } }
      expect(answers).toEqual(answers.map(() => ({ kind: 'done', requestId: 'r', value: fixed })))
      expect(await appDirectoryAt(all[at]!.holder).identify(OTHERS, 'Notes', null)).toEqual(fixed)
      const screens = desktopScreen(all[at]!.holder, OTHERS)
      expect(await screens.permission()).toBe('unknown')
      await expect(screens.capture({ screen: '1', region: null })).rejects.toThrow('away')
    }
    expect(paper.asked).toHaveLength(before)
  })

  it.each([
    [[textOf(MINE)], 'done'],
    [[textOf(MINE), textOf(OTHERS)], 'away'],
  ] as const)('is for the only tenant there is when none is named: %#', async (registered, as) => {
    const { facility } = await workers(1, { registered })
    const answer = await facility(0).apps(request)
    if (as === 'done') expect(valueOf(answer)).toHaveLength(1)
    else expect(answer).toMatchObject({ value: { refusal: { why: 'away' } } })
  })

  it('is gone with its row, and its eyes are shut', async () => {
    const { all, facility } = await workers(1, { tenant: textOf(MINE) })
    await facility(0).apps(request)
    const [{ root }] = all as [(typeof all)[number]]
    expect(desktopHolderOf(root)).toBe(all[0]!.holder)
    await root.fiber.dispose()
    expect([desktopHolderOf(root), all[0]!.eyes]).toEqual([undefined, 0])
    expect(await facility(0).apps(request)).toMatchObject({ reason: 'unavailable' })
  })
})
