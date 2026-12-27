import assert from 'node:assert/strict'
import {
  relativePath,
  type CheckpointId,
  type InstanceId,
  type LandingId,
  type LineOfWork,
  type LandingStop,
  type OperationId,
  type Rework,
  type TypeName,
} from '@omne-harness/workspace-contract'
import type { LandingTerms, OwedTelling, WorkInHand } from '../copy-txn.ts'
import type { CopyScriptName, CopyScripts } from '../copy-store.ts'
import type { WorkspaceStore } from '../store.ts'
import type { StoreConformanceCase } from './store-conformance.ts'

const instance = (name: string) => `wsi_${name.padStart(26, '0')}` as InstanceId
const point = (digit: string) => digit.repeat(40) as CheckpointId
const [SOURCE, A, B, C] = ['1', 'a', 'b', 'c'].map(instance) as [
  InstanceId,
  InstanceId,
  InstanceId,
  InstanceId,
]
const pass = (name: string) => name as OperationId
const landing = (name: string) => name as LandingId
const file = relativePath('src/cart.ts')!
const TERMS: LandingTerms = {
  holdAfter: 2,
  giveUpAfter: 5,
  holdMs: 100,
  checkMs: 60,
  keepMs: 1_000,
  awayMs: 1_000,
}
const MARKED = { count: 1, first: [file] }
const CLASH: Rework = { kind: 'markers-left', files: MARKED }
const CHECK = {
  id: 'check-1',
  checkpoint: point('7'),
  prepare: null,
  command: 'pnpm test',
  askedAtMs: 10,
  untilMs: 500,
}
const NO_CLASH = { clash: null, brought: null }
const GONE: LandingStop = { kind: 'source-gone', reason: 'not-found' }

const taken = <T>(answer: { kind: string; value?: T }): T => {
  assert.equal(answer.kind === 'committed' || answer.kind === 'read', true, JSON.stringify(answer))
  return answer.value as T
}

/** Alice owns the source, Bob takes part in it; each may have two copies. */
async function shop(make: () => Promise<WorkspaceStore>) {
  const store = await make()
  const act = async <N extends CopyScriptName>(script: N, command: CopyScripts[N][0]) =>
    taken(await store.onCopies(script, command))
  await store.register({
    tenant: 'alice',
    operation: 'r1',
    digest: 'd',
    workspace: 'wsp_1',
    instance: SOURCE,
    type: 'plain' as TypeName,
    node: 'node-1',
    occupancy: '/shop',
    address: '/shop',
    material: null,
  })
  await store.govern({
    tenant: 'alice',
    operation: 'g1',
    digest: 'd',
    workspace: 'wsp_1',
    target: 'bob',
    change: 'grant-participation',
  })
  const begin = (copy: InstanceId, tenant = 'alice', over: object = {}) =>
    act('begin-copy', {
      tenant,
      operation: `begin-${copy}`,
      digest: 'd',
      copy,
      workspace: 'wsp_1',
      origin: {
        source: SOURCE,
        start: point('0'),
        base: point('0'),
        line: `line-${copy}` as LineOfWork,
        name: '运费',
      },
      branch: 'main',
      directory: `/copies/${copy}`,
      as: 'plain',
      most: 2,
      atMs: 1,
      ...over,
    })
  const built = (copy: InstanceId, tenant = 'alice') =>
    act('copy-built', {
      tenant,
      copy,
      node: 'node-1',
      occupancy: `/copies/${copy}`,
      address: `/copies/${copy}`,
      material: { root: copy },
      atMs: 2,
    })
  const lay = async (copy: InstanceId, tenant = 'alice') => {
    assert.equal((await begin(copy, tenant)).kind, 'done')
    assert.deepEqual(await built(copy, tenant), { kind: 'built' })
  }
  const ask = (copy: InstanceId, name: string, over: object = {}) =>
    act('ask-to-land', {
      tenant: 'alice',
      copy,
      pass: pass(name),
      landing: landing(`landing-${name}`),
      terms: TERMS,
      about: '加运费',
      uncheckedFor: null,
      hasChanges: true,
      marked: { count: 0, first: [] },
      at: null,
      atMs: 10,
      ...over,
    })
  const next = (atMs = 10) => act('next-turn', { source: SOURCE, atMs })
  const close = (copy: InstanceId, tenant = 'alice') =>
    act('close-copy', {
      tenant,
      copy,
      last: point('9'),
      why: { kind: 'discarded' },
      keepMs: 50,
      asOfMs: null,
      atMs: 20,
    })
  const copy = async (of: InstanceId) => {
    const found = taken(await store.copy(of))
    assert.ok(found)
    return found
  }
  return { store, act, begin, built, lay, ask, next, close, copy }
}

const work = (name: string, over: Partial<WorkInHand> = {}): WorkInHand => ({
  source: SOURCE,
  landing: landing(name),
  at: 'writing',
  seen: point('4'),
  people: point('4'),
  into: point('5'),
  aside: [],
  lookedAt: [],
  rounds: [],
  hasWritten: false,
  baseIfStopped: null,
  files: { count: 1, first: [file] },
  checked: { kind: 'passed', command: 'pnpm test' },
  recordedAtMs: 12,
  ...over,
})
const noted = (name: string) => ({
  source: SOURCE,
  landing: landing(name),
  at: 'between' as const,
  baseIfStopped: null,
  aside: [],
  lookedAt: [],
  rounds: [{ before: point('4'), after: point('5') }],
  hasWritten: true,
  files: { count: 1, first: [file] },
})
const of = (name: string, atMs = 13) => ({ source: SOURCE, landing: landing(name), atMs })
const tellingOf = (telling: string, sinceMs = 1): OwedTelling => ({
  telling,
  source: SOURCE,
  landing: landing('landing-1'),
  tenant: 'alice',
  line: 'line-1' as LineOfWork,
  what: 'undone',
  sinceMs,
})

type Shop = Awaited<ReturnType<typeof shop>>
async function land({ act, ask, next }: Shop, copy: InstanceId, name: string, atMs = 13) {
  await ask(copy, name)
  await next(atMs)
  const id = `landing-${name}`
  await act('record-work', { work: work(id), base: point('4'), atMs })
  await act('note-work', noted(id))
  return act('end-landing', { ...of(id, atMs), stop: null, tell: [] })
}

const CASES: Readonly<Record<string, (shop: Shop) => Promise<void>>> = {
  async 'a copy is an instance once it is built, and not before'({ store, begin, built, copy }) {
    assert.deepEqual(await begin(A), { kind: 'done', value: { copy: A }, changed: true })
    assert.deepEqual(await begin(A), { kind: 'done', value: { copy: A }, changed: false })
    const instances = async () =>
      taken(await store.state('alice', 'wsp_1'))!.instances.map(each => each.instance)
    assert.deepEqual(await instances(), [SOURCE])
    assert.equal((await copy(A)).state.kind, 'building')
    assert.deepEqual(await built(A, 'bob'), { kind: 'not-building' })
    assert.deepEqual(await built(A), { kind: 'built' })
    assert.deepEqual(await built(A), { kind: 'built' })
    assert.deepEqual(await instances(), [SOURCE, A])
    const { origin, branch, state } = await copy(A)
    assert.deepEqual(
      [origin.tenant, origin.name, branch, state],
      ['alice', '运费', 'main', { kind: 'open' }],
    )
    assert.deepEqual(await built(B), { kind: 'not-building' })
  },

  async 'a copy that was not built is begun anew by the same name, and one that was discarded is not'({
    act,
    begin,
    close,
  }) {
    const same = { operation: 'begin' }
    assert.equal((await begin(A, 'alice', same)).kind, 'done')
    assert.deepEqual(await begin(B, 'alice', same), {
      kind: 'done',
      value: { copy: A },
      changed: false,
    })
    const why = { kind: 'not-built', reason: 'too many files are open' } as const
    const given = { tenant: 'alice', copy: A, last: null, why, keepMs: 0, asOfMs: null, atMs: 2 }
    assert.equal((await act('close-copy', given)).kind, 'closed')
    assert.deepEqual(await begin(B, 'alice', same), {
      kind: 'done',
      value: { copy: B },
      changed: true,
    })
    assert.equal((await act('close-copy', given)).kind, 'closed')
    assert.equal((await close(B)).kind, 'closed')
    assert.deepEqual(await begin(C, 'alice', same), {
      kind: 'done',
      value: { copy: B },
      changed: false,
    })
  },

  async 'a tenant has so many copies at most, and a closed one gives its place back'({
    store,
    begin,
    lay,
    close,
  }) {
    await lay(A)
    await begin(B)
    assert.deepEqual(await begin(C), { kind: 'not-performed', reason: 'too-many-copies' })
    assert.equal((await begin(C, 'bob')).kind, 'done')
    await close(B)
    assert.equal((await begin(instance('d'))).kind, 'done')
    await store.govern({
      tenant: 'alice',
      operation: 'g2',
      digest: 'd',
      workspace: 'wsp_1',
      target: 'bob',
      change: 'remove',
    })
    assert.deepEqual(await begin(instance('e'), 'bob'), { kind: 'not-permitted' })
  },

  async 'only one’s own copy is the source of another copy'({ begin, lay }) {
    await lay(A)
    const origin = {
      source: A,
      start: point('0'),
      base: point('0'),
      line: 'x' as LineOfWork,
      name: 'x',
    }
    assert.deepEqual(await begin(B, 'bob', { origin }), { kind: 'not-permitted' })
    assert.equal((await begin(B, 'alice', { origin })).kind, 'done')
    const nowhere = { origin: { ...origin, source: instance('z') } }
    assert.deepEqual(await begin(C, 'bob', nowhere), { kind: 'not-permitted' })
  },

  async 'a copy tells the directories it comes from, up to what is no copy, also once they are no instances'({
    store,
    begin,
    built,
    lay,
    close,
  }) {
    const told = async () =>
      new Map(
        taken(await store.state('alice', 'wsp_1'))!.copies.map(each => [
          each.copy,
          each.directories,
        ]),
      )
    assert.deepEqual(await told(), new Map())
    await lay(A)
    const origin = {
      source: A,
      start: point('0'),
      base: point('0'),
      line: 'x' as LineOfWork,
      name: 'x',
    }
    await begin(B, 'alice', { origin })
    assert.deepEqual(await told(), new Map([[A, ['/shop']]]))
    await built(B)
    assert.deepEqual((await told()).get(B), [`/copies/${A}`, '/shop'])
    assert.equal((await close(A)).kind, 'closed')
    assert.deepEqual(await told(), new Map([[B, [`/copies/${A}`, '/shop']]]))
  },

  async 'a copy is discarded by its own tenant or who governs, and only once'({
    store,
    lay,
    close,
    copy,
  }) {
    await lay(A)
    await lay(B, 'bob')
    assert.deepEqual(await close(A, 'bob'), { kind: 'not-permitted' })
    assert.equal((await close(B, 'alice')).kind, 'closed')
    const closed = await close(A)
    assert.deepEqual(closed, { kind: 'closed', copy: await copy(A) })
    assert.deepEqual((await copy(A)).state, { kind: 'closed', keptUntilMs: 70 })
    assert.equal((await copy(A)).last, point('9'))
    assert.deepEqual(await close(A), closed)
    const { instances } = taken(await store.state('alice', 'wsp_1'))!
    assert.deepEqual(
      instances.map(each => each.instance),
      [SOURCE],
    )
  },

  async 'a workspace with a copy that is not closed is not destroyed, and a copy is not dissociated'({
    store,
    lay,
    close,
  }) {
    await lay(A)
    const destroy = (operation: string) =>
      store.destroy({ tenant: 'alice', operation, digest: 'd', workspace: 'wsp_1' })
    assert.deepEqual(taken(await destroy('x1')), { kind: 'not-performed', reason: 'copies-open' })
    assert.deepEqual(
      taken(
        await store.dissociate({
          tenant: 'alice',
          operation: 'x2',
          digest: 'd',
          workspace: 'wsp_1',
          instance: A,
        }),
      ),
      { kind: 'not-performed', reason: 'discard-copy-instead' },
    )
    await close(A)
    assert.equal(taken(await destroy('x3')).kind, 'done')
  },

  async 'the base of a copy moves only from where it was worked out'({ act, lay, copy }) {
    await lay(A)
    const move = (from: string, base: string) =>
      act('change-base', { copy: A, from: point(from), base: point(base), atMs: 5 })
    assert.deepEqual(await move('0', '2'), { kind: 'changed' })
    assert.deepEqual(await move('0', '3'), { kind: 'stale' })
    assert.equal((await copy(A)).origin.base, point('2'))
  },

  async 'one lands at a time, in the order they asked, and what landed is on record'(all) {
    const { store, act, lay, ask, next, copy } = all
    await lay(A)
    await lay(B)
    assert.deepEqual(await ask(A, '1'), { kind: 'waiting', landing: 'landing-1', ahead: 0 })
    assert.deepEqual(await ask(B, '2'), { kind: 'waiting', landing: 'landing-2', ahead: 1 })
    assert.deepEqual(await ask(B, '2'), { kind: 'waiting', landing: 'landing-2', ahead: 1 })
    const due = async (atMs = 10) => taken(await store.landingsDue(atMs, 5))
    assert.deepEqual(await due(), { sources: [SOURCE], nextMs: null })
    const turn = await next()
    assert.equal(turn.acting?.kind === 'landing' && turn.acting.copy.copy, A)
    assert.equal(turn.isNew, true)
    assert.deepEqual(await next(), { ...turn, isNew: false })

    const notHis = await act('record-work', { work: work('landing-2'), base: null, atMs: 11 })
    assert.deepEqual(notHis, { kind: 'not-in-place' })
    await act('record-work', { work: work('landing-1'), base: point('4'), atMs: 12 })
    assert.deepEqual((await copy(A)).state, { kind: 'landing', isRecorded: true })
    assert.deepEqual((await next()).work, work('landing-1'))
    await act('note-work', noted('landing-1'))
    const ended = await act('end-landing', { ...of('landing-1'), stop: null, tell: [] })
    assert.deepEqual(ended, { kind: 'ended', landing: 'landing-1' })

    assert.deepEqual((await copy(A)).state, { kind: 'open' })
    assert.equal((await copy(A)).origin.base, point('5'))
    const end = { kind: 'landed', landing: 'landing-1' }
    assert.deepEqual(await ask(A, '1'), { kind: 'ended', end })
    assert.deepEqual(await ask(B, '1'), { kind: 'conflict' })
    const record = taken(await store.landing('landing-1'))
    assert.deepEqual(record, {
      landing: 'landing-1',
      workspace: 'wsp_1',
      source: SOURCE,
      position: 1,
      tenant: 'alice',
      copy: A,
      line: `line-${A}`,
      name: '运费',
      about: '加运费',
      undoes: null,
      isPartly: false,
      checked: { kind: 'passed', command: 'pnpm test' },
      rounds: [{ before: point('4'), after: point('5') }],
      files: { count: 1, first: [file] },
      putAside: [],
      settled: [],
      timesSentBack: 0,
      askedAtMs: 10,
      recordedAtMs: 12,
      endedAtMs: 13,
      keptUntilMs: 1_013,
    })
    const after = await next()
    assert.equal(after.acting?.kind === 'landing' && after.acting.copy.copy, B)
    assert.equal(after.work, null)
  },

  async 'nothing is landed without changes, with marks left, or by another tenant'({
    lay,
    ask,
    next,
  }) {
    await lay(A)
    assert.deepEqual(await ask(A, '1', { hasChanges: false }), { kind: 'nothing-to-land' })
    assert.deepEqual(await ask(A, '1', { tenant: 'bob' }), { kind: 'not-permitted' })
    assert.deepEqual(await ask(B, '1'), { kind: 'not-permitted' })
    const end = { kind: 'sent-back', rework: CLASH, isInPlace: false, timesSentBack: 1 }
    assert.deepEqual(await ask(A, '1', { marked: MARKED }), { kind: 'ended', end })
    assert.deepEqual(await ask(A, '1', { marked: MARKED }), { kind: 'ended', end })
    assert.equal((await next()).acting, null)
  },

  async 'marks left count each time it is said to be done, and the same again gives it up'({
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    const again = (name: string, at: string) => ask(A, name, { marked: MARKED, at: point(at) })
    const back = (timesSentBack: number) => ({
      kind: 'ended',
      end: { kind: 'sent-back', rework: CLASH, isInPlace: false, timesSentBack },
    })
    assert.deepEqual(await again('1', '5'), back(1))
    assert.deepEqual((await copy(A)).state, { kind: 'rework', isPartly: false })
    assert.deepEqual(await again('2', '6'), back(2))
    const stop = { kind: 'given-up', rework: CLASH }
    const over = { kind: 'ended', end: { kind: 'stopped', stop, landing: null } }
    assert.deepEqual(await again('3', '6'), over)
    assert.deepEqual((await copy(A)).state, { kind: 'open' })
    assert.deepEqual(await ask(A, '4'), { kind: 'waiting', landing: 'landing-4', ahead: 0 })
    await next()
    assert.deepEqual((await copy(A)).more.marks.length, 2)
  },

  async 'what is sent back keeps its turn, and the place the second time until its time is up'({
    store,
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    await lay(B)
    const back = (name: string, cause: string, atMs = 20) =>
      act('send-back', { ...of(name, atMs), cause, rework: CLASH, base: point('3'), ...NO_CLASH })
    await ask(A, '1')
    await next()
    const first = { kind: 'sent-back', rework: CLASH, isInPlace: false, timesSentBack: 1 }
    assert.deepEqual(await back('landing-1', 'clash'), { kind: 'sent-back', end: first })
    assert.deepEqual(await ask(A, '1'), { kind: 'ended', end: first })
    assert.deepEqual((await copy(A)).state, { kind: 'rework', isPartly: false })
    assert.equal((await copy(A)).origin.base, point('3'))
    await ask(B, 'b')
    assert.deepEqual(await ask(A, '2'), { kind: 'waiting', landing: 'landing-1', ahead: 0 })
    await next()
    const again = await back('landing-1', 'check failed')
    assert.equal(
      again.kind === 'sent-back' && again.end.kind === 'sent-back' && again.end.isInPlace,
      true,
    )
    assert.deepEqual(taken(await store.landingsDue(20, 5)), { sources: [], nextMs: 120 })
    assert.equal((await next(119)).acting, null)
    const over = await next(120)
    assert.equal(over.acting?.kind === 'landing' && over.acting.copy.copy, B)
    assert.deepEqual((await copy(A)).state, { kind: 'rework', isPartly: false })
  },

  async 'what the source brings is known until it is in the copy'({ act, lay, ask, next, copy }) {
    await lay(A)
    await ask(A, '1')
    const taking = {
      left: point('6'),
      into: point('7'),
      base: point('8'),
      rework: null,
      brought: null,
    }
    const note = () => act('note-taking', { ...of('landing-1'), taking })
    assert.deepEqual(await note(), { kind: 'not-in-place' })
    await next()
    assert.deepEqual(await note(), { kind: 'acted' })
    const known = async () => {
      const { acting } = await next()
      return acting?.kind === 'landing' ? acting.ask.taking : undefined
    }
    assert.deepEqual(await known(), taking)
    await act('call-away', { tenant: 'alice', copy: A, pass: pass('1'), atMs: 14 })
    await ask(A, '2')
    assert.deepEqual(await known(), taking)
    assert.deepEqual(
      await act('taken-in', { ...of('landing-1'), base: point('8'), brought: null }),
      {
        kind: 'acted',
      },
    )
    assert.equal(await known(), null)
    assert.equal((await copy(A)).origin.base, point('8'))
  },

  async 'a half that ends is counted from where what was put aside still comes'({
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    await ask(A, '1')
    await next()
    await act('record-work', { work: work('landing-1'), base: point('4'), atMs: 12 })
    await act('note-work', { ...noted('landing-1'), baseIfStopped: point('3') })
    await act('end-landing', { ...of('landing-1'), stop: GONE, tell: [] })
    const { state, why, origin } = await copy(A)
    assert.deepEqual([state, why, origin.base], [{ kind: 'unfinished' }, GONE, point('3')])
  },

  async 'a copy that changed since it was looked at is not closed'({ act, lay, copy }) {
    await lay(A)
    const { changedAtMs } = await copy(A)
    const close = (asOfMs: number) =>
      act('close-copy', {
        tenant: 'alice',
        copy: A,
        last: null,
        why: { kind: 'all-landed' },
        keepMs: 5,
        asOfMs,
        atMs: 9,
      })
    assert.deepEqual(await close(changedAtMs - 1), { kind: 'changed-since' })
    assert.equal((await close(changedAtMs)).kind, 'closed')
  },

  async 'the directory of a copy is owed until it is cleared'({ store, act, lay, close, copy }) {
    await lay(A)
    await lay(B)
    const clear = () => act('copy-cleared', { copy: A, atMs: 30 })
    const laidOut = async (limit = 5) =>
      taken(await store.copiesLaidOut(limit)).map(each => each.copy)
    assert.deepEqual(await clear(), { kind: 'not-closed' })
    const why = {
      kind: 'discarded',
      repositoriesNotKept: { count: 1, first: ['sub' as never] },
    } as const
    const last = () => act('copy-last', { copy: A, last: point('8'), why, atMs: 29 })
    assert.deepEqual(await last(), { kind: 'not-closed' })
    await close(A)
    assert.deepEqual(await last(), { kind: 'noted' })
    assert.equal((await copy(A)).last, point('8'))
    assert.deepEqual((await copy(A)).why, why)
    assert.deepEqual(await laidOut(), [A, B])
    assert.deepEqual(await laidOut(1), [A])
    assert.deepEqual(await clear(), { kind: 'cleared' })
    assert.deepEqual(await clear(), { kind: 'cleared' })
    assert.deepEqual(await last(), { kind: 'cleared' })
    assert.deepEqual(await laidOut(), [B])
  },

  async 'one that is sent back for the same again is stopped and says so'({
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    for (const name of ['1', '2']) {
      await ask(A, name)
      await next()
      await act('send-back', {
        ...of('landing-1'),
        cause: 'clash',
        rework: CLASH,
        base: null,
        ...NO_CLASH,
      })
    }
    const end = {
      kind: 'stopped',
      stop: { kind: 'given-up', rework: CLASH },
      landing: null,
    }
    assert.deepEqual(await ask(A, '2'), { kind: 'ended', end })
    const { state, why } = await copy(A)
    assert.deepEqual([state, why], [{ kind: 'open' }, end.stop])
    assert.equal((await next()).acting, null)
  },

  async 'a part that came to the source is on record when its time is up, and it goes on later'({
    store,
    act,
    lay,
    ask,
    next,
    copy,
    close,
  }) {
    await lay(A)
    await ask(A, '1')
    await next()
    await act('record-work', { work: work('landing-1'), base: null, atMs: 12 })
    await act('note-work', noted('landing-1'))
    await act('send-back', {
      ...of('landing-1', 20),
      cause: 'clash',
      rework: CLASH,
      base: null,
      ...NO_CLASH,
    })
    assert.deepEqual((await copy(A)).state, { kind: 'rework', isPartly: true })
    const over = [{ landing: 'landing-1', workspace: 'wsp_1' }]
    assert.deepEqual((await next(120)).over, over)
    assert.deepEqual((await next(120)).over, over)
    assert.deepEqual(taken(await store.landingsDue(120, 5)).sources, [SOURCE])
    await act('holds-let-go', { source: SOURCE, landings: [landing('landing-1')] })
    assert.deepEqual((await next(120)).over, [])
    assert.deepEqual(taken(await store.landingsDue(120, 5)).sources, [])
    const owed = taken(await store.tellingsOwed(5))
    assert.deepEqual(
      owed.map(({ what, landing: of_ }) => [what, of_]),
      [['unfinished', 'landing-1']],
    )
    assert.deepEqual((await copy(A)).state, { kind: 'unfinished' })
    const half = taken(await store.landing('landing-1'))
    assert.deepEqual([half?.isPartly, half?.rounds.length], [true, 1])
    assert.deepEqual(taken(await store.sourceAt(SOURCE)).work, null)

    await ask(A, '2', { landing: landing('landing-2') })
    assert.deepEqual((await copy(A)).state, { kind: 'landing', isRecorded: true })
    await next(130)
    await act('send-back', {
      ...of('landing-2', 130),
      cause: 'x',
      rework: CLASH,
      base: null,
      ...NO_CLASH,
    })
    assert.deepEqual((await copy(A)).state, { kind: 'rework', isPartly: true })
    assert.deepEqual(await close(A), { kind: 'refused', reason: 'being-written' })
    await next(300)
    assert.deepEqual((await copy(A)).state, { kind: 'unfinished' })
    await ask(A, '3', { landing: landing('landing-3') })
    await next(310)
    await act('end-landing', { ...of('landing-3', 310), stop: GONE, tell: [] })
    assert.deepEqual((await copy(A)).state, { kind: 'unfinished' })
  },

  async 'an agent that is called away keeps its turn, unless what it lands is on record'({
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    await lay(B)
    const away = (copy: InstanceId, name: string) =>
      act('call-away', { tenant: 'alice', copy, pass: pass(name), atMs: 12 })
    await ask(A, '1')
    await ask(B, 'b')
    await next()
    await act('want-check', { ...of('landing-1'), check: CHECK })
    assert.deepEqual(await away(A, 'other'), { kind: 'called-away' })
    assert.equal((await copy(A)).state.kind, 'landing')
    assert.deepEqual(await away(A, '1'), { kind: 'called-away' })
    assert.deepEqual((await copy(A)).state, { kind: 'open' })
    assert.deepEqual(await ask(A, '1'), { kind: 'ended', end: { kind: 'called-away' } })
    const late = await act('record-work', { work: work('landing-1'), base: null, atMs: 13 })
    assert.deepEqual(late, { kind: 'not-in-place' })

    await next()
    await act('record-work', { work: work('landing-b'), base: null, atMs: 13 })
    assert.deepEqual(await away(B, 'b'), { kind: 'goes-on' })
    await ask(A, '2')
    await act('end-landing', { ...of('landing-b'), stop: null, tell: [] })
    const turn = await next()
    assert.deepEqual(
      turn.acting?.kind === 'landing' && [turn.acting.ask.landing, turn.acting.ask.pass],
      ['landing-1', '2'],
    )
  },

  async 'a session that does not answer in time loses the place, and its attempt is over'({
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    await lay(B)
    await ask(A, '1')
    await ask(B, 'b')
    await next()
    await act('want-check', { ...of('landing-1'), check: CHECK })
    const turn = await next(500)
    assert.equal(turn.acting?.kind === 'landing' && turn.acting.copy.copy, B)
    assert.deepEqual((await copy(A)).state, { kind: 'open' })
    assert.deepEqual(await ask(A, '1'), { kind: 'ended', end: { kind: 'called-away' } })
  },

  async 'a copy that is discarded leaves the queue, unless it is being written'({
    act,
    lay,
    ask,
    next,
    close,
  }) {
    await lay(A)
    await lay(B)
    await ask(A, '1')
    await ask(B, 'b')
    await next()
    await close(A)
    const turn = await next()
    assert.equal(turn.acting?.kind === 'landing' && turn.acting.copy.copy, B)
    await act('record-work', { work: work('landing-b'), base: null, atMs: 13 })
    assert.deepEqual(await close(B), { kind: 'refused', reason: 'being-written' })
  },

  async 'undoing goes before a landing that has nothing on record, and is done once'(all) {
    const { store, act, lay, ask, next } = all
    await lay(A)
    await lay(B)
    await land(all, A, '1')
    await ask(B, 'b')
    await next()
    const undo = (operation: string, tenant = 'alice', over: object = {}) =>
      act('ask-to-undo', {
        operation: pass(operation),
        landing: landing(`undoing-${operation}`),
        of: landing('landing-1'),
        tenant,
        keepMs: 1_000,
        atMs: 30,
        ...over,
      })
    assert.deepEqual(await undo('u0', 'bob'), { kind: 'not-permitted' })
    assert.deepEqual(await undo('u0', 'alice', { of: landing('none') }), { kind: 'not-permitted' })
    assert.deepEqual(await undo('u0', 'alice', { atMs: 1_013 }), { kind: 'kept-no-more' })
    assert.deepEqual(await undo('u1'), { kind: 'waiting' })
    assert.deepEqual(await undo('u1'), { kind: 'waiting' })
    assert.deepEqual(await undo('u2'), { kind: 'undone-already' })
    const undoing = await next(31)
    assert.equal(undoing.acting?.kind === 'undoing' && undoing.acting.ask.landing, 'undoing-u1')
    const waiting = await act('record-work', { work: work('landing-b'), base: null, atMs: 31 })
    assert.deepEqual(waiting, { kind: 'not-in-place' })
    const into = work('undoing-u1', { into: point('4') })
    assert.deepEqual(await act('record-work', { work: into, base: null, atMs: 32 }), {
      kind: 'acted',
    })
    assert.deepEqual((await next(32)).work, into)
    await act('note-work', noted('undoing-u1'))
    const over = await act('end-undoing', { ...of('undoing-u1', 33), isEntangled: false, tell: [] })
    assert.deepEqual(over, { kind: 'ended', landing: 'undoing-u1' })
    const record = taken(await store.landing('undoing-u1'))
    assert.deepEqual([record?.undoes, record?.position, record?.line], ['landing-1', 2, null])
    for (const operation of ['u1', 'u3'])
      assert.deepEqual(await undo(operation), { kind: 'undone-already' })
    const back = { of: landing('undoing-u1') }
    assert.deepEqual(await undo('u4', 'alice', back), { kind: 'waiting' })
    const nothing = await act('end-undoing', {
      ...of('undoing-u4', 34),
      isEntangled: true,
      tell: [],
    })
    assert.deepEqual(nothing, { kind: 'not-in-place' })
    await next(34)
    const entangled = await act('end-undoing', {
      ...of('undoing-u4', 34),
      isEntangled: true,
      tell: [],
    })
    assert.deepEqual(entangled, { kind: 'ended', landing: null })
    assert.deepEqual(await undo('u5', 'alice', back), { kind: 'waiting' })
  },

  async 'word is owed until it was taken'({ store, act, lay, ask, next }) {
    await lay(A)
    await ask(A, '1')
    await next()
    const tell = [tellingOf('t2', 2), tellingOf('t1', 1)]
    await act('end-landing', { ...of('landing-1'), stop: GONE, tell })
    const owed = async (limit = 5) =>
      taken(await store.tellingsOwed(limit)).map(each => each.telling)
    assert.deepEqual(await owed(), ['t1', 't2'])
    assert.deepEqual(await owed(1), ['t1'])
    assert.deepEqual(taken(await store.tellingsOwed(1)), [tellingOf('t1', 1)])
    await act('telling-taken', { telling: 't1' })
    await act('telling-taken', { telling: 't1' })
    assert.deepEqual(await owed(), ['t2'])
  },

  async 'what was kept is let go of when its time is over, a landing in two steps'(all) {
    const { store, act, lay, begin, built, close } = all
    await lay(A)
    await land(all, A, '1')
    const landed = taken(await store.landing(landing('landing-1')))!
    const over = async (atMs: number) => {
      const { landings, copies, nextMs } = taken(await store.keptOver(atMs, 5))
      return [landings.map(each => each.landing), copies.map(each => each.copy), nextMs]
    }
    const until = landed.keptUntilMs
    assert.deepEqual(await over(until - 1), [[], [], until])
    assert.deepEqual(await over(until), [['landing-1'], [], null])
    const letGo = (atMs: number, copies: readonly InstanceId[] = []) =>
      act('let-go', { landings: [landing('landing-1')], copies, atMs })
    await letGo(until - 1)
    assert.equal(taken(await store.landing(landing('landing-1')))!.rounds.length, 1)
    await letGo(until)
    const left = taken(await store.landing(landing('landing-1')))!
    assert.deepEqual([left.rounds, left.files, left.isLetGo], [[], landed.files, true])
    const again = until + (until - landed.endedAtMs)
    assert.deepEqual(await over(until), [[], [], again])
    await letGo(again)
    assert.equal(taken(await store.landing(landing('landing-1'))), null)

    const line = 'x' as LineOfWork
    const origin = { source: A, start: point('0'), base: point('0'), line, name: 'x' }
    await begin(B, 'alice', { origin })
    await built(B)
    await close(A)
    await letGo(1_000, [A])
    assert.ok(taken(await store.copy(A)))
    await act('copy-cleared', { copy: A, atMs: 21 })
    assert.deepEqual(await over(1_000), [[], [], null])
    await close(B)
    await act('copy-cleared', { copy: B, atMs: 21 })
    assert.deepEqual(await over(69), [[], [], 70])
    assert.deepEqual(await over(70), [[], [B], null])
    await letGo(69, [B])
    assert.ok(taken(await store.copy(B)))
    await letGo(70, [B])
    assert.equal(taken(await store.copy(B)), null)
    assert.deepEqual(await over(70), [[], [A], null])
  },

  async 'the landings of a source are read page by page, the latest first'(all) {
    const { store, lay, copy } = all
    await lay(A)
    await lay(B)
    for (const [name, of] of [
      ['1', A],
      ['2', B],
      ['3', A],
    ] as const)
      await land(all, of, name)
    const page = async (before: number | null, limit: number) =>
      taken(await store.landings(SOURCE, before, limit)).map(each => each.landing)
    assert.deepEqual(await page(null, 2), ['landing-3', 'landing-2'])
    assert.deepEqual(await page(2, 2), ['landing-1'])
    assert.deepEqual(taken(await store.landings(A, null, 2)), [])
    const names = (found: readonly { copy: InstanceId }[]) => found.map(each => each.copy)
    assert.deepEqual(names(taken(await store.copiesIn('wsp_1'))), [A, B])
    assert.deepEqual(names(taken(await store.copiesFor('alice', (await copy(B)).origin.line))), [B])
    assert.deepEqual(names(taken(await store.copiesFor('bob', (await copy(B)).origin.line))), [])
  },
}

export const copyConformanceCases: readonly StoreConformanceCase[] = Object.entries(CASES).map(
  ([name, run]) => ({ name, run: async make => run(await shop(make)) }),
)
