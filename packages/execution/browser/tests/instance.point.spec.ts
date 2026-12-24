import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { BrowserStep, PageBrief } from '@omne-harness/browser-contract'
import { createBrowserInstance, DEFAULT_BROWSER_POLICY } from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

const SCOPE = 'a'
const SIDE = 800

function world() {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: fake.backend,
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-17T00:00:00.000Z',
    incarnation: 'first',
    secrets: NO_SECRETS,
  })
  const open = async (path: string): Promise<PageBrief> => {
    const answer = await instance.open(SCOPE, {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
    })
    if (answer.kind !== 'done') throw new Error(`open answered ${JSON.stringify(answer)}`)
    return answer.value
  }
  const shot = async (tab: string, scope: string | null = null, longSide = SIDE) =>
    instance.shot(SCOPE, { tab, scope, longSide })
  const act = async (tab: string, steps: readonly BrowserStep[]) => {
    const answer = await instance.act(SCOPE, { tab, steps })
    if (answer.kind !== 'done') throw new Error(`act answered ${JSON.stringify(answer)}`)
    return answer.value
  }
  return { fake, instance, open, shot, act }
}

const at = (x: number, y: number): BrowserStep => ({ do: 'click', on: { by: 'point', x, y } })
const press: BrowserStep = { do: 'press', key: 'Tab' }
const refusal = (reason: string) => ({ kind: 'refused', reason, candidates: [] })

describe('a step by position stands on the last whole-page shot of the tab (table four)', () => {
  it('a whole-page shot lets one step click where its pixel falls on the page', async () => {
    const { fake, open, shot, act } = world()
    const page = await open('/board')
    expect(await shot(page.tab)).toMatchObject({
      kind: 'done',
      value: { image: { width: 64, height: 40 } },
    })
    const report = await act(page.tab, [at(16, 30)])
    expect(report.outcomes).toEqual([{ kind: 'done' }])
    expect(fake.points()).toEqual([{ scope: `session:${SCOPE}`, fx: 16 / 64, fy: 30 / 40 }])
  })

  it('refuses a step by position with no shot, and does nothing', async () => {
    const { fake, open, act } = world()
    const page = await open('/board')
    expect((await act(page.tab, [at(1, 1)])).outcomes).toEqual([refusal('no-shot')])
    expect(fake.points()).toEqual([])
  })

  it('a shot of one element gives no shot to place by, and spends the one there is', async () => {
    const { open, shot, act } = world()
    const page = await open('/form')
    const save = page.outline.find(item => item.name === 'Save')?.ref ?? ''
    expect(await shot(page.tab, save)).toMatchObject({ kind: 'done' })
    expect((await act(page.tab, [at(1, 1)])).outcomes).toEqual([refusal('no-shot')])
    await shot(page.tab)
    await shot(page.tab, save)
    expect((await act(page.tab, [at(1, 1)])).outcomes).toEqual([refusal('no-shot')])
  })

  it('a shot refused for an element gone stale neither takes the shot there is nor gives one', async () => {
    const { fake, open, shot, act } = world()
    const page = await open('/board')
    const heading = page.outline[0]?.ref ?? ''
    fake.renew()
    await shot(page.tab)
    expect(await shot(page.tab, heading)).toMatchObject({ kind: 'rejected', reason: 'notFound' })
    expect((await act(page.tab, [at(1, 30)])).outcomes).toEqual([{ kind: 'done' }])
  })

  it('a tab back from the person has no shot', async () => {
    const { instance, open, shot, act } = world()
    const page = await open('/board')
    await shot(page.tab)
    await instance.give(SCOPE, { tab: page.tab, token: 'card', returnAfterMs: null })
    await instance.takeBack(SCOPE, { tab: page.tab, token: 'card', answered: true })
    expect((await act(page.tab, [at(1, 30)])).outcomes).toEqual([refusal('no-shot')])
  })

  it('refuses a pixel outside the shot', async () => {
    const { fake, open, shot, act } = world()
    const page = await open('/board')
    await shot(page.tab)
    expect((await act(page.tab, [at(64, 10)])).outcomes).toEqual([refusal('off-shot')])
    await shot(page.tab)
    expect((await act(page.tab, [at(10, 40)])).outcomes).toEqual([refusal('off-shot')])
    for (const [x, y] of [
      [-1, 10],
      [10, -1],
      [Number.NaN, 10],
    ] as const) {
      await shot(page.tab)
      expect((await act(page.tab, [at(x, y)])).outcomes).toEqual([refusal('off-shot')])
    }
    expect(fake.points()).toEqual([])
  })

  it('takes the corner pixel of the shot as inside it', async () => {
    const { fake, open, shot, act } = world()
    const page = await open('/board')
    await shot(page.tab)
    expect((await act(page.tab, [at(0, 0)])).outcomes).toEqual([{ kind: 'done' }])
    expect(fake.points()).toEqual([{ scope: `session:${SCOPE}`, fx: 0, fy: 0 }])
  })

  it('acts on the element the pixel falls on as on that element, with its checks', async () => {
    const { fake, open, shot, act } = world()
    const page = await open('/form')
    await shot(page.tab)
    expect((await act(page.tab, [at(10, 32)])).outcomes).toEqual([
      { kind: 'refused', reason: 'disabled', candidates: [] },
    ])
    await shot(page.tab)
    const saved = await act(page.tab, [at(10, 27)])
    expect(saved.outcomes).toEqual([{ kind: 'done' }])
    expect(saved.title).toBe('Saved')
    expect(fake.points()).toEqual([])
  })

  it('refuses to fill a place with nothing the page names', async () => {
    const { open, shot, act } = world()
    const page = await open('/board')
    await shot(page.tab)
    const fill: BrowserStep = {
      do: 'fill',
      on: { by: 'point', x: 5, y: 30 },
      value: { kind: 'text', text: 'x' },
    }
    expect((await act(page.tab, [fill])).outcomes).toEqual([refusal('unsuitable')])
  })

  it('any act spends the shot, and a second step by position in one act finds none', async () => {
    const { open, shot, act } = world()
    const page = await open('/board')
    await shot(page.tab)
    await act(page.tab, [press])
    expect((await act(page.tab, [at(1, 1)])).outcomes).toEqual([refusal('no-shot')])
    await shot(page.tab)
    expect((await act(page.tab, [at(1, 30), at(2, 30)])).outcomes).toEqual([
      { kind: 'done' },
      refusal('no-shot'),
    ])
  })

  it('a new document, by open or by the page itself, takes the shot away', async () => {
    const { fake, instance, open, shot, act } = world()
    const page = await open('/board')
    await shot(page.tab)
    await instance.open(SCOPE, { tab: page.tab, destination: { go: 'reload' } })
    expect((await act(page.tab, [at(1, 30)])).outcomes).toEqual([refusal('no-shot')])
    await shot(page.tab)
    fake.renew()
    expect((await act(page.tab, [at(1, 30)])).outcomes).toEqual([refusal('no-shot')])
  })

  it('an open with a destination takes the shot away even when it goes nowhere', async () => {
    const { instance, open, shot, act } = world()
    const page = await open('/board')
    await shot(page.tab)
    await instance.open(SCOPE, { tab: page.tab, destination: { go: 'forward' } })
    expect((await act(page.tab, [at(1, 30)])).outcomes).toEqual([refusal('no-shot')])
  })

  it('keeps the picture within the long side it was asked for, and refuses no long side', async () => {
    const { open, shot } = world()
    const page = await open('/board')
    expect(await shot(page.tab, null, 32)).toMatchObject({
      kind: 'done',
      value: { image: { width: 32, height: 20 } },
    })
    expect(await shot(page.tab, null, 1)).toMatchObject({ kind: 'done' })
    expect(await shot(page.tab, null, 0)).toMatchObject({
      kind: 'rejected',
      reason: 'invalidInput',
    })
  })
})

describe('what a report says of the page, so the model knows why a step did not get through', () => {
  it('says the page is mostly canvas where canvas covers most of it', async () => {
    const { open, act } = world()
    const board = await open('/board')
    const missed = await act(board.tab, [
      { do: 'click', on: { by: 'name', role: 'button', name: 'Go' } },
    ])
    expect(missed.outcomes).toEqual([refusal('not-found')])
    expect(missed.canvas).toBe(true)
    const form = await open('/form')
    expect((await act(form.tab, [press])).canvas).toBe(false)
  })

  it('says nothing changed only when every step was done and neither the page nor its document moved', async () => {
    const { fake, instance, open, act } = world()
    const page = await open('/form')
    expect((await act(page.tab, [press])).unchanged).toBe(true)
    const missing = { do: 'click', on: { by: 'name', role: 'button', name: 'Nope' } } as const
    expect((await act(page.tab, [missing])).unchanged).toBe(false)
    expect((await act(page.tab, [press, missing])).unchanged).toBe(false)
    const save = { do: 'click', on: { by: 'name', role: 'button', name: 'Save' } } as const
    expect((await act(page.tab, [save])).unchanged).toBe(false)
    const late = await open('/late')
    expect((await act(late.tab, [{ do: 'wait', text: 'Ready' }])).unchanged).toBe(false)
    const covered = await open('/covered')
    const accept = { do: 'click', on: { by: 'name', role: 'button', name: 'Accept' } } as const
    expect((await act(covered.tab, [accept])).unchanged).toBe(false)

    const form = await open('/form')
    const go = fake.holdPerforms()
    const acting = instance.act(SCOPE, { tab: form.tab, steps: [press] })
    await new Promise(resolve => setTimeout(resolve, 0))
    fake.renew()
    go()
    expect(await acting).toMatchObject({ kind: 'done', value: { unchanged: false } })
  })

  it('names the check for humans a page carries, in its brief and after an act', async () => {
    const { open, act } = world()
    const check = await open('/check')
    expect(check.challenge).toBe('turnstile')
    expect((await act(check.tab, [press])).challenge).toBe('turnstile')
    expect((await open('/form')).challenge).toBe(null)
  })
})

type Op = 'whole' | 'element' | 'point' | 'press' | 'reload' | 'renew' | 'turn'

describe('the shot a step by position stands on, against its model', () => {
  it('a step by position is refused for want of a shot exactly when the model has none', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.constantFrom<Op>('whole', 'element', 'point', 'press', 'reload', 'renew', 'turn'),
          {
            maxLength: 14,
            size: 'max',
          },
        ),
        async ops => {
          const { fake, instance, open, shot, act } = world()
          const page = await open('/board')
          const heading = page.outline[0]?.ref ?? ''
          let held = false
          for (const op of ops) {
            if (op === 'whole') {
              await shot(page.tab)
              held = true
            } else if (op === 'element') {
              if ((await shot(page.tab, heading)).kind === 'done') held = false
            } else if (op === 'turn') {
              await instance.give(SCOPE, { tab: page.tab, token: 'card', returnAfterMs: null })
              await instance.takeBack(SCOPE, { tab: page.tab, token: 'card', answered: true })
              held = false
            } else if (op === 'press') {
              await act(page.tab, [press])
              held = false
            } else if (op === 'reload') {
              await instance.open(SCOPE, { tab: page.tab, destination: { go: 'reload' } })
              held = false
            } else if (op === 'renew') {
              fake.renew()
              held = false
            } else {
              const [outcome] = (await act(page.tab, [at(3, 30)])).outcomes
              expect(outcome).toEqual(held ? { kind: 'done' } : refusal('no-shot'))
              held = false
            }
          }
        },
      ),
      { numRuns: 200 },
    )
  })
})
