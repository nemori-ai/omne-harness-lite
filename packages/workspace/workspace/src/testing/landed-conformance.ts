import assert from 'node:assert/strict'
import type { InstanceId, LineOfWork } from '@omne-harness/workspace-contract'
import {
  A,
  B,
  ENDED,
  GONE,
  MARKED,
  MOVED,
  NO_FILES,
  SOURCE,
  file,
  land,
  landing,
  noted,
  of,
  pass,
  point,
  taken,
  undoIn,
  work,
  type Shop,
} from './copy-shop.ts'

export const LANDED_CASES: Readonly<Record<string, (shop: Shop) => Promise<void>>> = {
  async 'taking one out goes before a landing that has nothing on record, is done once, and can be taken back'(
    all,
  ) {
    const { store, act, lay, ask, next } = all
    await lay(A)
    await lay(B)
    await land(all, A, '1')
    await ask(B, 'b')
    await next()
    const undo = undoIn(all)
    const root = async () => taken(await store.landing('landing-1'))
    assert.deepEqual(await undo('u0', { tenant: 'bob' }), { kind: 'not-permitted' })
    assert.deepEqual(await undo('u0', { root: landing('none') }), { kind: 'not-permitted' })
    assert.deepEqual(await undo('u0', { atMs: 1_013 }), { kind: 'kept-no-more' })
    assert.deepEqual(await undo('u0', { toward: 'in' }), { kind: 'no-change' })
    assert.deepEqual(await undo('u1'), { kind: 'accepted' })
    assert.deepEqual(await undo('u1'), { kind: 'accepted' })
    assert.deepEqual(await undo('u1', { toward: 'in' }), { kind: 'conflict' })
    assert.deepEqual(await undo('u2'), { kind: 'going' })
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
    assert.deepEqual(
      await act('end-undoing', { ...of('undoing-u1', 33), end: MOVED, files: MARKED }),
      ENDED,
    )
    const record = taken(await store.landing('undoing-u1'))
    assert.deepEqual(
      [record?.undoes, record?.root, record?.position, record?.line],
      ['landing-1', 'landing-1', 2, `line-${A}`],
    )
    const out = { by: 'undoing-u1', isOut: true, atMs: 33, keptUntilMs: 1_033 }
    assert.deepEqual((await root())?.now, out)
    assert.deepEqual(await undo('u1'), { kind: 'accepted' })
    assert.deepEqual(await undo('u3'), { kind: 'no-change' })

    assert.deepEqual(await undo('u4', { toward: 'in' }), { kind: 'accepted' })
    const early = await act('end-undoing', { ...of('undoing-u4', 34), end: MOVED, files: MARKED })
    assert.deepEqual(early, { kind: 'not-in-place' })
    const again = await next(34)
    assert.equal(again.acting?.kind === 'undoing' && again.acting.ask.of, 'undoing-u1')
    await act('end-undoing', { ...of('undoing-u4', 34), end: MOVED, files: MARKED })
    assert.equal((await root())?.now?.isOut, false)
    assert.deepEqual(await undo('u5'), { kind: 'accepted' })
  },

  async 'what cannot be taken out is on record with why, and is tried again only while nobody takes it out by hand'(
    all,
  ) {
    const { store, act, lay, next } = all
    await lay(A)
    await land(all, A, '1')
    const undo = undoIn(all)
    const root = async () => taken(await store.landing('landing-1'))!
    await undo('u1')
    await next(31)
    const places = [{ path: file, lines: [9], putAside: null }]
    const entangled = { kind: 'entangled', with: [], places, seen: point('5') } as const
    assert.deepEqual(
      await act('end-undoing', { ...of('undoing-u1', 31), end: entangled, files: NO_FILES }),
      ENDED,
    )
    const { tangle, now } = await root()
    assert.deepEqual(
      [now, tangle?.toward, tangle?.places, tangle?.moved.count, tangle?.sorting],
      [null, 'out', places, 0, { kind: 'nobody' }],
    )
    assert.equal(taken(await store.landing('undoing-u1')), null)

    const line = `line-${A}` as LineOfWork
    const over = (of: LineOfWork, isLeft: boolean, atMs = 32) =>
      act('sorted-out', {
        landing: landing('landing-1'),
        line: of,
        isLeft,
        by: null,
        said: 'it needs it',
        atMs,
      })
    const sorted = async (of: string = line, tenant = 'alice') =>
      taken(await store.landingsSorted(tenant, of)).map(each => each.landing)
    const word = { telling: 'undoing-u1:entangled', taken: { kind: 'told', line } } as const
    const going = (telling: string, of: LineOfWork) => act('word-going', { telling, line: of })
    assert.deepEqual(await sorted(), [])
    assert.deepEqual(await over(line, false), { kind: 'not-theirs' })
    assert.deepEqual(await going(word.telling, line), { kind: 'going' })
    assert.deepEqual((await root()).tangle?.sorting, { kind: 'asked', line })
    assert.deepEqual(await going('of another', line), { kind: 'superseded' })
    await act('word-taken', word)
    assert.deepEqual(await going(word.telling, line), { kind: 'superseded' })
    assert.deepEqual((await root()).tangle?.sorting, { kind: 'asked', line })
    assert.deepEqual(
      [await sorted(), await sorted('x'), await sorted(line, 'bob')],
      [['landing-1'], [], []],
    )
    assert.deepEqual(await undo('u2'), { kind: 'entangled' })
    assert.deepEqual(await over(line, true), { kind: 'noted' })
    assert.deepEqual((await root()).tangle?.sorting, {
      kind: 'not-sorted',
      line,
      reason: 'it needs it',
    })
    assert.deepEqual(await sorted(), ['landing-1'])
    assert.deepEqual(await undo('u2'), { kind: 'accepted' })
    await next(32)
    await act('end-undoing', {
      ...of('undoing-u2', 32),
      end: { kind: 'stopped', stop: GONE },
      files: NO_FILES,
    })
    const stopped = await root()
    assert.deepEqual(stopped.couldNot, { toward: 'out', atMs: 32, why: GONE })
    assert.equal(stopped.tangle?.sorting.kind, 'not-sorted')

    await undo('u3')
    await next(33)
    await act('record-work', { work: work('undoing-u3'), base: null, atMs: 33 })
    await act('note-work', noted('undoing-u3'))
    await act('end-undoing', {
      ...of('undoing-u3', 34),
      end: { kind: 'stopped', stop: GONE },
      files: MARKED,
    })
    const half = (await root()).tangle
    assert.deepEqual([half?.by, half?.moved.count, half?.why], ['undoing-u3', 1, GONE])
    assert.equal(taken(await store.landing('undoing-u3'))?.isPartly, true)
    assert.deepEqual(await undo('u4'), { kind: 'entangled' })
    const other = 'line-other' as LineOfWork
    const hand = (operation: string, to = other) =>
      act('sort-out', {
        tenant: 'alice',
        operation: pass(operation),
        landing: landing('landing-1'),
        line: to,
        atMs: 35,
      })
    assert.deepEqual(await hand('s1'), { kind: 'accepted' })
    assert.deepEqual(await hand('s1'), { kind: 'accepted' })
    assert.deepEqual(await hand('s1', line), { kind: 'conflict' })
    assert.deepEqual(await hand('s2'), { kind: 'no-change' })
    assert.deepEqual(await sorted(other), ['landing-1'])
    const owed = taken(await store.tellingsOwed(9)).filter(each => each.to === other)
    assert.equal(owed.length, 1)
    // The word of before was for nobody in particular: with one named, nobody else hears of it.
    const first = 'undoing-u3:entangled'
    assert.deepEqual(await going(first, line), { kind: 'superseded' })
    await act('word-taken', { telling: first, taken: { kind: 'nobody' } })
    assert.deepEqual((await root()).tangle?.sorting, { kind: 'asked', line: other })
    assert.deepEqual(await going(owed[0]!.telling, other), { kind: 'going' })
    await over(other, false, 36)
    await act('word-taken', { telling: owed[0]!.telling, taken: { kind: 'told', line: other } })
    const { tangle: through } = await root()
    assert.deepEqual(through?.sorting, { kind: 'sorted', line: other, atMs: 36, landing: null })
    assert.equal(through?.word, null)
    assert.deepEqual(await sorted(other), [])
    assert.deepEqual(await hand('s3'), { kind: 'not-entangled' })
    assert.deepEqual(await undo('u4'), { kind: 'accepted' })
  },

  async 'word is owed until it was taken, and none to a session of another tenant'(all) {
    const { store, act, lay, next } = all
    await lay(A)
    await lay(B)
    await land(all, A, '1')
    await land(all, B, '2')
    const undo = undoIn(all)
    for (const [name, of2] of [
      ['u1', 'landing-1'],
      ['u2', 'landing-2'],
    ] as const) {
      await undo(name, { root: landing(of2) })
      const atMs = name === 'u1' ? 31 : 32
      await next(atMs)
      await act('end-undoing', { ...of(`undoing-${name}`, atMs), end: MOVED, files: MARKED })
    }
    const all2 = async (limit = 5) => taken(await store.tellingsOwed(limit))
    const owed = async (limit?: number) => (await all2(limit)).map(each => each.telling)
    assert.deepEqual(await owed(), ['undoing-u1:undone', 'undoing-u2:undone'])
    assert.deepEqual(await all2(1), [
      {
        telling: 'undoing-u1:undone',
        source: SOURCE,
        landing: 'landing-1',
        tenant: 'alice',
        line: `line-${A}`,
        askedBy: null,
        to: null,
        what: 'undone',
        sinceMs: 31,
      },
    ])
    await act('word-taken', { telling: 'undoing-u1:undone', taken: { kind: 'nobody' } })
    await act('word-taken', { telling: 'undoing-u1:undone', taken: { kind: 'nobody' } })
    assert.deepEqual(await owed(), ['undoing-u2:undone'])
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

    const cleared = async (of: InstanceId) => {
      const { changedAtMs: asOfMs, more } = taken(await store.copy(of))!
      const as = { copy: of, token: 't', seen: more.lodging, asOfMs }
      await act('copy-going', { ...as, last: null, why: null, notBrought: [], sinceMs: 21 })
      await act('copy-went', { copy: of, token: 't' })
    }
    const line = 'x' as LineOfWork
    const origin = { source: A, start: point('0'), base: point('0'), line, name: 'x' }
    await begin(B, 'alice', { origin })
    await built(B)
    await close(A)
    await letGo(1_000, [A])
    assert.ok(taken(await store.copy(A)))
    await cleared(A)
    assert.deepEqual(await over(1_000), [[], [], null])
    await close(B)
    await cleared(B)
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

  async 'who governs takes out what another brought and wakes nobody of theirs; one that takes part no more takes out nothing'(
    all,
  ) {
    const { store, act, lay, ask, next } = all
    const bobs = async (copy: InstanceId, name: string) => {
      await lay(copy, 'bob')
      await ask(copy, name, { tenant: 'bob' })
      await next()
      const id = `landing-${name}`
      await act('record-work', { work: work(id), base: point('4'), atMs: 13 })
      await act('note-work', noted(id))
      await act('end-landing', { ...of(id), stop: null, commits: 0 })
    }
    await bobs(A, '1')
    await bobs(B, '2')
    const undo = undoIn(all)
    const took = async (name: string) => {
      await next(31)
      await act('end-undoing', { ...of(`undoing-${name}`, 31), end: MOVED, files: MARKED })
      return taken(await store.tellingsOwed(5)).map(each => each.telling)
    }
    assert.deepEqual(await undo('u1'), { kind: 'accepted' })
    assert.deepEqual(await took('u1'), [])
    const second = { root: landing('landing-2'), tenant: 'bob' }
    assert.deepEqual(await undo('u2', second), { kind: 'accepted' })
    assert.deepEqual(await took('u2'), ['undoing-u2:undone'])
    await store.govern({
      tenant: 'alice',
      operation: 'g2',
      digest: 'd',
      workspace: 'wsp_1',
      target: 'bob',
      change: 'remove',
    })
    assert.deepEqual(await undo('u3', { ...second, toward: 'in' }), { kind: 'not-permitted' })
  },

  async 'once a later try has taken it out, nobody is told of the one before that did not'(all) {
    const { store, act, lay, next } = all
    await lay(A)
    await land(all, A, '1')
    const undo = undoIn(all)
    const owed = async () => taken(await store.tellingsOwed(5)).map(each => each.telling)
    const places = [{ path: file, lines: [9], putAside: null }]
    const entangled = { kind: 'entangled', with: [], places, seen: point('5') } as const
    await undo('u1')
    await next(31)
    await act('end-undoing', { ...of('undoing-u1', 31), end: entangled, files: NO_FILES })
    assert.deepEqual(await owed(), ['undoing-u1:entangled'])
    assert.deepEqual(await undo('u2'), { kind: 'accepted' })
    await next(32)
    await act('end-undoing', { ...of('undoing-u2', 32), end: MOVED, files: MARKED })
    assert.deepEqual(await owed(), ['undoing-u2:undone'])
  },
}
