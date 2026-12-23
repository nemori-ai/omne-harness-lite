import { describe, expect, it } from 'vitest'
import { stepSide, UNWANTED, type SideEvent, type SideState } from '@omne-harness/plugin-protocol'

const loading = (
  version: string,
  more: Partial<Extract<SideState, { kind: 'loading' }>> = {},
): SideState => ({
  kind: 'loading',
  version,
  next: 'keep',
  ...more,
})
const loaded = (version: string): SideState => ({ kind: 'loaded', version })
const failed = (version: string): SideState => ({
  kind: 'failed',
  version,
  reason: 'the file is gone',
})
const held = (version: string): SideState => ({ kind: 'held', version })

const listed = (version: string): SideEvent => ({ kind: 'listed', version })
const UNLISTED: SideEvent = { kind: 'unlisted' }
const RESTARTED: SideEvent = { kind: 'restarted' }
const RENEWED: SideEvent = { kind: 'renewed' }
const waiting = (version: string): SideState => ({
  kind: 'waiting',
  version,
  lacks: [{ kind: 'point', name: 'shell.pages' }],
})
const load = (version: string) => ({ kind: 'load', version }) as const
const unload = (version: string) => ({ kind: 'unload', version }) as const

describe('one plugin on one side: every state under every thing that happens to the list', () => {
  it.each([
    ['unwanted, listed', UNWANTED, listed('v1'), loading('v1'), [load('v1')]],
    ['unwanted, unlisted', UNWANTED, UNLISTED, UNWANTED, []],
    ['unwanted, restarted', UNWANTED, RESTARTED, UNWANTED, []],
    ['loading, listed the same', loading('v1'), listed('v1'), loading('v1'), []],
    ['loading, unlisted', loading('v1'), UNLISTED, loading('v1', { next: 'unload' }), []],
    [
      'loading, another version',
      loading('v1'),
      listed('v2'),
      loading('v1', { next: { load: 'v2' } }),
      [],
    ],
    ['loading, restarted', loading('v1'), RESTARTED, loading('v1'), [load('v1')]],
    ['loaded, listed the same', loaded('v1'), listed('v1'), loaded('v1'), []],
    ['loaded, unlisted', loaded('v1'), UNLISTED, UNWANTED, [unload('v1')]],
    [
      'loaded, another version',
      loaded('v1'),
      listed('v2'),
      loading('v2', { over: 'v1' }),
      [load('v2')],
    ],
    ['loaded, restarted', loaded('v1'), RESTARTED, loading('v1'), [load('v1')]],
    ['failed, listed the same', failed('v1'), listed('v1'), failed('v1'), []],
    ['failed, unlisted', failed('v1'), UNLISTED, UNWANTED, []],
    ['failed, another version', failed('v1'), listed('v2'), loading('v2'), [load('v2')]],
    ['failed, restarted', failed('v1'), RESTARTED, loading('v1'), [load('v1')]],
    ['held, listed the same', held('v1'), listed('v1'), held('v1'), []],
    ['held, unlisted', held('v1'), UNLISTED, UNWANTED, []],
    ['held, another version', held('v1'), listed('v2'), loading('v2'), [load('v2')]],
    ['held, restarted', held('v1'), RESTARTED, held('v1'), []],
  ] as const)('%s', (_name, state, event, next, effects) => {
    expect(stepSide(state, event)).toStrictEqual({ state: next, effects })
  })
})

describe('one plugin on one side: when the load in flight ends', () => {
  const DONE: SideEvent = { kind: 'done' }
  const BROKE: SideEvent = { kind: 'broke', reason: 'the file is gone' }

  it.each([
    ['done, kept', loading('v1'), DONE, loaded('v1'), []],
    ['done, over an older one', loading('v2', { over: 'v1' }), DONE, loaded('v2'), [unload('v1')]],
    [
      'done, but unlisted meanwhile',
      loading('v1', { next: 'unload' }),
      DONE,
      UNWANTED,
      [unload('v1')],
    ],
    [
      'done, but another version came meanwhile',
      loading('v1', { next: { load: 'v2' } }),
      DONE,
      loading('v2', { over: 'v1' }),
      [load('v2')],
    ],
    [
      'done over an older one, but unlisted meanwhile: both generations go',
      loading('v2', { next: 'unload', over: 'v1' }),
      DONE,
      UNWANTED,
      [unload('v2'), unload('v1')],
    ],
    [
      'done over an older one, but a third version came meanwhile: the oldest goes, the one just loaded stays until the third is in',
      loading('v2', { next: { load: 'v3' }, over: 'v1' }),
      DONE,
      loading('v3', { over: 'v2' }),
      [unload('v1'), load('v3')],
    ],
    ['broke, kept', loading('v1'), BROKE, failed('v1'), []],
    [
      'broke, over an older one: the older one is not on the list any more',
      loading('v2', { over: 'v1' }),
      BROKE,
      failed('v2'),
      [unload('v1')],
    ],
    [
      'broke, but unlisted meanwhile',
      loading('v1', { next: 'unload', over: 'v0' }),
      BROKE,
      UNWANTED,
      [unload('v0')],
    ],
    [
      'broke, but another version came meanwhile',
      loading('v1', { next: { load: 'v2' }, over: 'v0' }),
      BROKE,
      loading('v2', { over: 'v0' }),
      [load('v2')],
    ],
    [
      'broke, and the list rolled back to the older generation still live',
      loading('v2', { next: { load: 'v1' }, over: 'v1' }),
      BROKE,
      loaded('v1'),
      [],
    ],
    ['the floor holds it', loading('v1'), { kind: 'held' }, held('v1'), []],
    [
      'the floor holds it, over an older one',
      loading('v2', { over: 'v1' }),
      { kind: 'held' },
      held('v2'),
      [unload('v1')],
    ],
    [
      'the floor holds it, but unlisted meanwhile',
      loading('v1', { next: 'unload' }),
      { kind: 'held' },
      UNWANTED,
      [],
    ],
    [
      'the floor holds it, but another version came meanwhile: that one is loaded',
      loading('v1', { next: { load: 'v2' } }),
      { kind: 'held' },
      loading('v2'),
      [load('v2')],
    ],
  ] as const)('%s', (_name, state, event, next, effects) => {
    expect(stepSide(state, event)).toStrictEqual({ state: next, effects })
  })

  it.each([UNWANTED, loaded('v1'), failed('v1'), held('v1')])(
    'nothing is in flight in %j: an ending changes nothing',
    state => {
      for (const event of [DONE, BROKE, { kind: 'held' }] as const)
        expect(stepSide(state, event)).toEqual({ state, effects: [] })
    },
  )

  it('listed again with the same version while it was to be unloaded: it is kept', () => {
    expect(stepSide(loading('v1', { next: 'unload' }), listed('v1'))).toEqual({
      state: loading('v1'),
      effects: [],
    })
    expect(stepSide(loading('v1', { next: { load: 'v2' } }), listed('v1'))).toEqual({
      state: loading('v1'),
      effects: [],
    })
  })

  it('restarted while another version or an unload was to follow: what the list last said is what is loaded', () => {
    expect(stepSide(loading('v1', { next: { load: 'v2' }, over: 'v0' }), RESTARTED)).toEqual({
      state: loading('v2'),
      effects: [load('v2')],
    })
    expect(stepSide(loading('v1', { next: 'unload', over: 'v0' }), RESTARTED)).toEqual({
      state: UNWANTED,
      effects: [],
    })
  })
})

describe('the floor stops one version for its calls', () => {
  const stopped = (version: string): SideEvent => ({ kind: 'stopped', version, reason: 'r' })
  const heldFor = (version: string): SideState => ({ kind: 'held', version, reason: 'r' })
  it.each([
    ['loaded, this version', loaded('v1'), stopped('v1'), heldFor('v1'), [unload('v1')]],
    ['loaded, another version', loaded('v2'), stopped('v1'), loaded('v2'), []],
    ['failed, this version', failed('v1'), stopped('v1'), heldFor('v1'), []],
    [
      'waiting, this version',
      { kind: 'waiting', version: 'v1', lacks: [] } as SideState,
      stopped('v1'),
      heldFor('v1'),
      [],
    ],
    ['held already', held('v1'), stopped('v1'), held('v1'), []],
    [
      'loading: the load in flight lands as it lands',
      loading('v1'),
      stopped('v1'),
      loading('v1'),
      [],
    ],
    ['unwanted', UNWANTED, stopped('v1'), UNWANTED, []],
  ] as const)('%s', (_name, state, event, next, effects) => {
    expect(stepSide(state, event)).toEqual({ state: next, effects })
  })
})

describe('one plugin on one side: the list came again over a connection made anew', () => {
  it.each([
    ['unwanted: nothing to load', UNWANTED, UNWANTED, []],
    [
      'loading: the load in flight decides',
      loading('v1', { next: { load: 'v2' } }),
      loading('v1', { next: { load: 'v2' } }),
      [],
    ],
    ['loaded: it stays, the connection did not unload it', loaded('v1'), loaded('v1'), []],
    [
      'failed: loaded again in the same version, the failure may have come from the lost connection',
      failed('v1'),
      loading('v1'),
      [load('v1')],
    ],
    [
      'waiting: it waits for what it lacks, not for the connection',
      waiting('v1'),
      waiting('v1'),
      [],
    ],
    ['held: the floor holds it on purpose', held('v1'), held('v1'), []],
  ] as const)('%s', (_name, state, next, effects) => {
    expect(stepSide(state, RENEWED)).toStrictEqual({ state: next, effects })
  })
})

describe('one plugin on one side: a generation is a version and the optional points that are there', () => {
  const P = ['generative-ui.pieces']
  const listedWith = (version: string, present: readonly string[]): SideEvent => ({
    kind: 'listed',
    version,
    present,
  })
  const loadWith = (version: string, present: readonly string[]) =>
    ({ kind: 'load', version, present }) as const
  const unloadWith = (version: string, present: readonly string[]) =>
    ({ kind: 'unload', version, present }) as const
  const loadedWith = (version: string, present: readonly string[]): SideState => ({
    kind: 'loaded',
    version,
    present,
  })
  const step = (state: SideState, ...events: readonly SideEvent[]) =>
    events.reduce<{ state: SideState; effects: readonly unknown[] }>(
      (at, event) => {
        const next = stepSide(at.state, event)
        return { state: next.state, effects: [...at.effects, ...next.effects] }
      },
      { state, effects: [] },
    )

  it.each([
    [
      'loaded, the same version with other points there: a new generation loads over the old',
      loadedWith('v1', []),
      listedWith('v1', P),
      loading('v1', { present: P, over: 'v1', overPresent: [] }),
      [loadWith('v1', P)],
    ],
    [
      'loaded, listed with no points written and none were there: the same generation',
      loadedWith('v1', []),
      listed('v1'),
      loadedWith('v1', []),
      [],
    ],
    [
      'failed, the same version with other points there: loaded again',
      { ...failed('v1'), present: [] },
      listedWith('v1', P),
      loading('v1', { present: P }),
      [loadWith('v1', P)],
    ],
    [
      'waiting, the same version with other points there: it waits on, and keeps the points there',
      waiting('v1'),
      listedWith('v1', P),
      { ...waiting('v1'), present: P },
      [],
    ],
    [
      'held, the same version with other points there: still held',
      held('v1'),
      listedWith('v1', P),
      held('v1'),
      [],
    ],
    [
      'loading, the same version with other points there: that generation follows',
      loading('v1', { present: [] }),
      listedWith('v1', P),
      loading('v1', { present: [], next: { load: 'v1', present: P } }),
      [],
    ],
  ])('%s', (_name, state, event, next, effects) => {
    expect(stepSide(state, event)).toEqual({ state: next, effects })
  })

  it('the new generation of the same version loads, then the old one is unloaded: two generations, two tags', () => {
    const over = loading('v1', { present: P, over: 'v1', overPresent: [] })
    expect(stepSide(over, { kind: 'done' })).toEqual({
      state: loadedWith('v1', P),
      effects: [unloadWith('v1', [])],
    })
  })

  it.each([
    ['broke', { kind: 'broke', reason: 'it threw' } as const, 'failed'],
    ['lacking', { kind: 'lacking', lacks: [{ kind: 'port', name: 'web' }] } as const, 'waiting'],
  ])('the new generation of the same version %s: the old one is unloaded', (_n, event, kind) => {
    const over = loading('v1', { present: P, over: 'v1', overPresent: [] })
    const after = stepSide(over, event)
    expect(after.state).toMatchObject({ kind, version: 'v1', present: P })
    expect(after.effects).toEqual([unloadWith('v1', [])])
  })

  it('the list went back to the old points while the new generation loaded, and it broke: the old one stays loaded, nothing loads again', () => {
    expect(
      step(loadedWith('v1', []), listedWith('v1', P), listedWith('v1', []), {
        kind: 'broke',
        reason: 'it threw',
      }),
    ).toEqual({ state: loadedWith('v1', []), effects: [loadWith('v1', P)] })
  })

  it('the list let it go while the new generation of the same version loaded: both generations are unloaded', () => {
    expect(step(loadedWith('v1', []), listedWith('v1', P), UNLISTED, { kind: 'done' })).toEqual({
      state: UNWANTED,
      effects: [loadWith('v1', P), unloadWith('v1', P), unloadWith('v1', [])],
    })
  })

  it('a waiting one keeps the points last listed, and loads with them when what it lacks appears', () => {
    expect(step(waiting('v1'), listedWith('v1', P), { kind: 'appeared' })).toEqual({
      state: loading('v1', { present: P }),
      effects: [loadWith('v1', P)],
    })
  })

  it('a loaded one whose required point leaves waits with the points it had, and unloads its generation', () => {
    const lacks = [{ kind: 'point', name: 'tool.sources' }] as const
    expect(stepSide(loadedWith('v1', P), { kind: 'lost', lacks })).toEqual({
      state: { kind: 'waiting', version: 'v1', lacks, present: P },
      effects: [unloadWith('v1', P)],
    })
  })

  const ASIDE = [{ point: P[0]!, key: 'weather', id: '', reason: 'the point refused the data' }]

  it('a generation that set an optional member aside is loaded, and keeps what it set aside', () => {
    expect(stepSide(loading('v1', { present: P }), { kind: 'done', aside: ASIDE })).toEqual({
      state: { ...loadedWith('v1', P), aside: ASIDE },
      effects: [],
    })
  })

  it('a new generation loading over one that set a member aside keeps that, and gives it back if the new one breaks', () => {
    const before: SideState = { kind: 'loaded', version: 'v1', present: P, aside: ASIDE }
    const over = stepSide(before, listedWith('v1', []))
    expect(over.state).toEqual(
      loading('v1', { present: [], over: 'v1', overPresent: P, overAside: ASIDE }),
    )
    expect(
      step(before, listedWith('v1', []), listedWith('v1', P), { kind: 'broke', reason: 'x' }),
    ).toEqual({ state: before, effects: [loadWith('v1', [])] })
  })

  it('a generation that loads after another that set a member aside carries that one as the older', () => {
    const loadingFirst = loading('v1', { present: P, next: { load: 'v1', present: [] } })
    expect(stepSide(loadingFirst, { kind: 'done', aside: ASIDE }).state).toEqual(
      loading('v1', { present: [], over: 'v1', overPresent: P, overAside: ASIDE }),
    )
  })
})
