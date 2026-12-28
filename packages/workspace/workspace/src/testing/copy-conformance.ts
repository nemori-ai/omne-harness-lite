import assert from 'node:assert/strict'
import { LAID_WITHIN_MS, type InstanceId, type LineOfWork } from '@omne-harness/workspace-contract'
import {
  A,
  B,
  C,
  CHECK,
  CLASH,
  GONE,
  MARKED,
  NO_CLASH,
  SOURCE,
  file,
  instance,
  landing,
  noted,
  of,
  pass,
  point,
  shop,
  taken,
  work,
  type Shop,
} from './copy-shop.ts'
import { LANDED_CASES } from './landed-conformance.ts'
import type { StoreConformanceCase } from './store-conformance.ts'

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
    const given = {
      tenant: 'alice',
      copy: A,
      last: null,
      why,
      keepMs: 0,
      asOfMs: null,
      operation: null,
      atMs: 2,
    }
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
    assert.deepEqual(taken(await destroy('x1')), {
      kind: 'not-performed',
      reason: 'copies-open',
      copies: [{ copy: A, name: '运费' }],
    })
    await lay(B, 'bob')
    assert.deepEqual(taken(await destroy('x3')), {
      kind: 'not-performed',
      reason: 'copies-open',
      copies: [
        { copy: A, name: '运费' },
        { copy: B, name: null },
      ],
    })
    await close(B, 'bob')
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

  async 'what comes in while a line works is known until it is in, and counts only from where it was worked out'({
    act,
    lay,
    ask,
    copy,
  }) {
    await lay(A)
    const taking = {
      left: point('6'),
      into: point('7'),
      base: point('2'),
      rework: null,
      brought: { files: { ...MARKED, count: 2 }, by: [] },
    }
    const CAME = { files: MARKED, by: [] }
    const begin = (from: string) => act('take-in', { copy: A, from: point(from), taking, atMs: 5 })
    const end = (left: string) =>
      act('took-in', {
        copy: A,
        taking: { ...taking, left: point(left) },
        base: point('2'),
        clash: null,
        brought: CAME,
        atMs: 6,
      })
    assert.deepEqual(await end('6'), { kind: 'stale' })
    assert.deepEqual(await begin('3'), { kind: 'stale' })
    assert.deepEqual(await begin('0'), { kind: 'begun' })
    assert.deepEqual(await begin('0'), { kind: 'stale' })
    assert.deepEqual(await end('5'), { kind: 'stale' })
    assert.deepEqual((await copy(A)).more.taking, taking)
    assert.deepEqual(await end('6'), { kind: 'changed' })
    const { origin, more } = await copy(A)
    assert.deepEqual([origin.base, more.taking], [point('2'), null])
    assert.deepEqual(more.marks, [
      { kind: 'took', atMs: 6, files: CAME.files, by: [], notTaken: [] },
    ])
    await ask(A, '1')
    assert.deepEqual(await begin('2'), { kind: 'stale' })
  },

  async 'what goes into a copy while it lands stays on record with the copy when that landing ends on the way'({
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    await ask(A, '1')
    await next()
    const taking = {
      left: point('6'),
      into: point('7'),
      base: point('2'),
      rework: null,
      brought: null,
    }
    await act('note-taking', { ...of('landing-1'), taking })
    const stop = { kind: 'source-gone', reason: 'gone' } as const
    await act('end-landing', { ...of('landing-1'), stop, commits: 0 })
    assert.deepEqual((await copy(A)).more.taking, { ...taking, by: 'landing-1' })
    const end = { copy: A, taking, base: point('2'), clash: null, brought: null, atMs: 9 }
    assert.deepEqual(await act('took-in', end), { kind: 'changed' })
    const { origin, more } = await copy(A)
    assert.deepEqual([origin.base, more.taking], [point('2'), null])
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
    const ended = await act('end-landing', { ...of('landing-1'), stop: null, commits: 0 })
    assert.deepEqual(ended, { kind: 'ended', landing: 'landing-1' })

    assert.deepEqual((await copy(A)).state, { kind: 'open' })
    assert.equal((await copy(A)).origin.base, point('5'))
    const end = { kind: 'landed', landing: 'landing-1' }
    assert.deepEqual(await ask(A, '1'), { kind: 'ended', end })
    assert.deepEqual(await ask(B, '1'), { kind: 'conflict' })
    const record = taken(await store.landing('landing-1'))
    assert.deepEqual(record, {
      spent: { turnAtMs: 10, takingInMs: 0, checkingMs: 0 },
      landing: 'landing-1',
      workspace: 'wsp_1',
      source: SOURCE,
      position: 1,
      tenant: 'alice',
      copy: A,
      line: `line-${A}`,
      name: '运费',
      about: '加运费',
      branch: 'main',
      undoes: null,
      root: null,
      now: null,
      tangle: null,
      couldNot: null,
      commits: 0,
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

  async 'what the source brings is known until it is in the copy, whatever becomes of the landing'({
    act,
    lay,
    ask,
    next,
    copy,
    close,
  }) {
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
    const known = async () => (await copy(A)).more.taking
    const noted = { ...taking, by: 'landing-1' }
    assert.deepEqual(await known(), noted)
    await act('call-away', { tenant: 'alice', copy: A, pass: pass('1'), atMs: 14 })
    assert.deepEqual(await known(), noted)
    await ask(A, '2')
    await next()
    assert.deepEqual(await known(), noted)
    assert.deepEqual(
      await act('taken-in', {
        ...of('landing-1'),
        taking,
        base: point('8'),
        clash: null,
        brought: null,
      }),
      { kind: 'acted' },
    )
    assert.equal(await known(), null)
    assert.equal((await copy(A)).origin.base, point('8'))
    assert.deepEqual(await note(), { kind: 'acted' })
    assert.equal((await close(A)).kind, 'closed')
    const late = { copy: A, taking, base: point('8'), clash: null, brought: null, atMs: 20 }
    assert.deepEqual(await act('took-in', late), { kind: 'stale' })
    assert.deepEqual(await known(), noted)
  },

  async 'a clash that came in with nobody told is known until its line is sent back for it'({
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    const met = { path: file, kind: 'whole-file', lines: null, with: [], putAside: null } as const
    const clash = {
      clashes: [{ ...met, inCopy: 'own' as const }],
      own: point('6'),
      source: point('8'),
    }
    const taking = {
      left: point('6'),
      into: point('7'),
      base: point('2'),
      rework: null,
      brought: null,
    }
    const comesIn = async (from: string) => {
      await act('take-in', { copy: A, from: point(from), taking, atMs: 5 })
      const base = point('2')
      await act('took-in', { copy: A, taking, base, clash, brought: null, atMs: 6 })
    }
    const untold = async () => {
      const { more } = await copy(A)
      return [more.isClashUntold === true, more.clash?.clashes.length, more.settling.length]
    }
    await comesIn('0')
    assert.deepEqual(await untold(), [true, 1, 1])
    const told = await ask(A, '1', { marked: MARKED })
    assert.equal(
      told.kind === 'ended' && told.end.kind === 'sent-back' && told.end.rework.kind,
      'clashing',
    )
    assert.deepEqual(await untold(), [false, 1, 1])
    await comesIn('2')
    await ask(A, '2')
    await next()
    const rework = { kind: 'clashing', ...clash, count: 1 } as const
    const back = { cause: 'clash', rework, base: point('2'), clash, taking: null, brought: null }
    const sent = await act('send-back', { ...of('landing-1'), ...back })
    assert.equal(sent.kind, 'sent-back')
    assert.deepEqual(await untold(), [false, 1, 1])
  },

  async 'what is sent back is in the copy whole, also where that gives it up'({
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    const taking = {
      left: point('6'),
      into: point('7'),
      base: point('8'),
      rework: null,
      brought: null,
    }
    const back = { cause: 'clash', rework: CLASH, base: point('8'), ...NO_CLASH, taking }
    const ends: unknown[] = []
    for (const name of ['1', '2']) {
      await ask(A, name)
      await next()
      await act('note-taking', { ...of('landing-1'), taking })
      const sent = await act('send-back', { ...of('landing-1'), ...back })
      ends.push(sent.kind === 'sent-back' && sent.end.kind)
      assert.equal((await copy(A)).more.taking, null)
    }
    assert.deepEqual(ends, ['sent-back', 'stopped'])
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
    await act('end-landing', { ...of('landing-1'), stop: GONE, commits: 0 })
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
        operation: null,
        atMs: 9,
      })
    assert.deepEqual(await close(changedAtMs - 1), { kind: 'changed-since' })
    assert.equal((await close(changedAtMs)).kind, 'closed')
  },

  async 'the directory of a copy is owed until it is cleared'({ store, act, lay, close, copy }) {
    await lay(A)
    await lay(B)
    const went = (token = 'later') => act('copy-went', { copy: A, token })
    const laidOut = async (limit = 5) =>
      taken(await store.copiesLaidOut(limit)).map(each => each.copy)
    assert.deepEqual(await went(), { kind: 'not-closed' })
    const why = {
      kind: 'discarded',
      repositoriesNotKept: { count: 1, first: ['sub' as never] },
    } as const
    const go = (checkpoint: string, asOfMs?: number, token = 'later') =>
      copy(A).then(({ changedAtMs, more }) =>
        act('copy-going', {
          copy: A,
          token,
          seen: more.lodging,
          last: point(checkpoint),
          why,
          notBrought: [],
          asOfMs: asOfMs ?? changedAtMs,
          sinceMs: 29,
        }),
      )
    assert.deepEqual(await go('8'), { kind: 'not-closed' })
    await close(A)
    assert.deepEqual(await went(), { kind: 'superseded' })
    assert.deepEqual(await go('8', 1), { kind: 'changed-since' })
    assert.deepEqual(await go('8', undefined, 'first'), { kind: 'going' })
    assert.deepEqual(await go('9'), { kind: 'going' })
    assert.deepEqual(await went('first'), { kind: 'superseded' })
    assert.equal((await copy(A)).last, point('8'))
    assert.deepEqual((await copy(A)).why, why)
    assert.deepEqual(await laidOut(), [A, B])
    assert.deepEqual(await laidOut(1), [A])
    assert.deepEqual(await went(), { kind: 'cleared' })
    assert.deepEqual(await went(), { kind: 'cleared' })
    assert.deepEqual(await go('9'), { kind: 'gone' })
    assert.deepEqual(await laidOut(), [B])
  },

  async 'a copy that comes back is one again by whoever asked last, and counts as none on the way'({
    store,
    act,
    lay,
    close,
    copy,
  }) {
    await lay(A)
    await close(A)
    const asRead = async () => {
      const { more, changedAtMs: asOfMs } = await copy(A)
      return { copy: A, seen: more.lodging, asOfMs }
    }
    const by = { tenant: 'alice', most: 9, operation: null }
    const back = async (token: string | null, atMs = 40) =>
      act('bring-back', { ...(await asRead()), ...by, token, atMs })
    const came = (token: string) =>
      act('came-back', {
        copy: A,
        tenant: 'alice',
        token,
        occupancy: '/a',
        material: { root: '/a' },
        operation: null,
        atMs: 41,
      })
    const go = async (sinceMs: number) =>
      act('copy-going', {
        ...(await asRead()),
        token: 'away',
        last: point('9'),
        why: null,
        notBrought: [],
        sinceMs,
      })
    const { last } = await copy(A)
    const early = { ...(await asRead()), ...by, token: 'early', atMs: 40 }
    assert.deepEqual(await act('bring-back', { ...early, tenant: 'bob' }), {
      kind: 'not-permitted',
    })
    assert.deepEqual(await back('one'), { kind: 'begun' })
    assert.deepEqual(await back(null), { kind: 'not-there' })
    assert.deepEqual(await go(41), { kind: 'coming-back' })
    assert.deepEqual(await act('copy-went', { copy: A, token: 'away' }), { kind: 'superseded' })
    assert.deepEqual(await back('two'), { kind: 'begun' })
    assert.deepEqual(await act('bring-back', early), { kind: 'not-there' })
    assert.deepEqual(await came('one'), { kind: 'superseded' })
    assert.equal((await copy(A)).state.kind, 'closed')
    assert.deepEqual(await go(40 + LAID_WITHIN_MS), { kind: 'going' })
    assert.equal((await copy(A)).last, last)
    assert.deepEqual(await came('two'), { kind: 'superseded' })
    assert.deepEqual(await back('three'), { kind: 'begun' })
    assert.deepEqual(await came('three'), { kind: 'open' })
    const { state, why, more } = await copy(A)
    assert.deepEqual([state, why, more.lodging], [{ kind: 'open' }, null, { kind: 'whole' }])
    assert.deepEqual(await back('four'), { kind: 'not-discarded' })
    await close(A)
    assert.deepEqual(await back(null), { kind: 'open' })
    assert.equal(taken(await store.copiesLaidOut(5)).length, 1)
  },

  async 'one goes back only for whoever has it and from where it was read, and stands in line no more'({
    store,
    act,
    lay,
    ask,
    next,
    copy,
  }) {
    await lay(A)
    await ask(A, '1')
    await next()
    const rework = { kind: 'markers-left', files: { count: 1, first: [file] } } as const
    const back = { cause: 'marks', rework, base: point('2'), clash: null, taking: null }
    await act('send-back', { ...of('landing-1'), ...back, brought: null })
    const inLine = async () => taken(await store.sourceAt(SOURCE)).standing?.asks.length ?? 0
    assert.equal(await inLine(), 1)
    const taking = {
      left: point('6'),
      into: point('7'),
      base: point('0'),
      rework: null,
      brought: null,
    }
    const asked = { copy: A, tenant: 'alice', from: point('2'), taking, atMs: 15 }
    assert.deepEqual(await act('go-back', { ...asked, tenant: 'bob' }), { kind: 'not-permitted' })
    assert.deepEqual(await act('go-back', { ...asked, from: point('0') }), { kind: 'stale' })
    assert.equal(await inLine(), 1)
    assert.deepEqual(await act('go-back', asked), { kind: 'begun' })
    assert.equal(await inLine(), 0)
    const { state, why, more } = await copy(A)
    assert.deepEqual([state, why, more.taking], [{ kind: 'open' }, null, taking])
    assert.deepEqual(more.wentBack, { checkpoint: point('6'), base: point('2') })
    assert.deepEqual(await act('go-back', { ...asked, from: point('2') }), { kind: 'stale' })
  },

  async 'another line goes on in a copy only for whoever has it'({ act, lay, copy }) {
    await lay(A)
    const line = 'line-next' as LineOfWork
    const from = `line-${A}` as LineOfWork
    const asked = { copy: A, tenant: 'alice', from, line, operation: null, atMs: 9 }
    assert.deepEqual(await act('continue-copy', { ...asked, tenant: 'bob' }), {
      kind: 'not-permitted',
    })
    assert.notEqual((await copy(A)).origin.line, line)
    assert.equal((await act('continue-copy', asked)).kind, 'done')
    assert.equal((await copy(A)).origin.line, line)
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
    await act('end-landing', { ...of('landing-3', 310), stop: GONE, commits: 0 })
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
    await act('end-landing', { ...of('landing-b'), stop: null, commits: 0 })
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

  ...LANDED_CASES,
}

export const copyConformanceCases: readonly StoreConformanceCase[] = Object.entries(CASES).map(
  ([name, run]) => ({ name, run: async make => run(await shop(make)) }),
)
