import { describe, expect, it } from 'vitest'
import type { Dispatch, Landing, LandingNow } from '@omne-harness/dispatch-contract'
import type { ForeseenGate, LayAnswer } from '@omne-harness/dispatch'
import { attachedRoot, fakeIsolation, lackingRoot } from '@omne-harness/dispatch/testing'
import { PARENT, TENANT, read, valueOf, world } from './world.ts'

const ASK = {
  mode: 'delegate',
  agent: 'helper',
  instruction: 'add the freight',
  call: 'call-1',
  name: '运费',
  isolated: true,
} as const
const NONE = { count: 0, first: [] }
const landing = (kind: Landing['kind'], reason: string | null = null): Landing => ({
  kind,
  reason,
  parts: [
    {
      source: '/src/shop',
      copy: 'wsi_copy_shop',
      landed: kind === 'landed' ? { count: 1, first: ['cart.ts'] } : NONE,
      left: kind === 'landed' ? NONE : { count: 1, first: ['cart.ts'] },
      checked: null,
    },
  ],
})

function isolated() {
  const isolation = fakeIsolation()
  const w = world(4, undefined, isolation)
  w.sessions.work(TENANT, PARENT, { kind: 'usable', place: 'shop' })
  const ask = (over: object = {}) => w.registry.dispatch(w.ctx(), { ...ASK, ...over })
  const begun = async () => valueOf(await ask())
  const pass = () => w.rebuilt().reconcile(TENANT)
  return { ...w, isolation, ask, begun, pass }
}
type Isolated = ReturnType<typeof isolated>
const report = (w: Isolated, of: Dispatch, text = 'freight is in') =>
  w.registry.report(w.ctx(of.session), text)

describe('work that asks for copies of its own (DP-16)', () => {
  it('has a session only once every copy is there, at the place that has them', async () => {
    const w = isolated()
    const dispatch = await w.begun()
    expect(dispatch).toMatchObject({ state: 'started', name: '运费' })
    expect(w.isolation.laid).toMatchObject([
      { operation: dispatch.id, line: dispatch.session, name: '运费', roots: [{ at: 'shop' }] },
    ])
    expect(w.isolation.placed).toMatchObject([
      { operation: dispatch.id, place: 'shop', laid: [{ root: '/copies/shop' }], without: [] },
    ])
    expect(w.sessions.created[0]?.creation.dispatch.isolation?.copies).toMatchObject({
      kind: 'laid',
      place: 'shop in copies',
    })
  })

  it('is refused when one copy cannot be laid: all are discarded, no session is made, and the name is free again', async () => {
    const w = isolated()
    w.isolation.layNext({ kind: 'refused', reason: 'no room left' })
    expect(await w.ask()).toEqual({
      kind: 'refused',
      reason: 'copies-not-laid',
      detail: 'no room left',
    })
    expect(w.sessions.created).toEqual([])
    expect(w.isolation.dropped).toHaveLength(1)
    expect(valueOf(await w.ask({ call: 'call-2' })).state).toBe('started')
  })

  it('is refused when a root to write has no copy among those laid', async () => {
    const w = isolated()
    w.isolation.attach(attachedRoot('shop', { main: true }), attachedRoot('docs'))
    const only = [{ at: 'shop', source: '/src/shop', root: '/copies/1', copy: 'wsi_1' }]
    w.isolation.layNext({ kind: 'laid', roots: only })
    expect(await w.ask()).toMatchObject({ reason: 'copies-not-laid', detail: 'no copy of docs' })
    expect(w.isolation.dropped).toHaveLength(1)
  })

  it.each<LayAnswer>([{ kind: 'unknown' }, { kind: 'unavailable' }])(
    'waits when it is not known whether they were laid (%j): the same operation is asked again after a restart',
    async answer => {
      const w = isolated()
      w.isolation.layNext(answer, answer, answer)
      const dispatch = await w.begun()
      expect([dispatch.state, w.sessions.created.length]).toEqual(['accepted', 0])
      await w.pass()
      await w.pass()
      await w.pass()
      expect((await read(w, dispatch.id)).state).toBe('started')
      expect(new Set(w.isolation.laid.map(({ operation }) => operation)).size).toBe(1)
      expect(w.sessions.created).toHaveLength(1)
    },
  )

  it('gives up when they are not laid ten minutes after it was taken on', async () => {
    const w = isolated()
    const never: LayAnswer[] = Array.from({ length: 9 }, () => ({ kind: 'unavailable' }))
    w.isolation.layNext(...never)
    const { id } = await w.begun()
    w.clock.advance(9 * 60_000)
    await w.pass()
    expect((await read(w, id)).state).toBe('accepted')
    w.clock.advance(60_000)
    await w.pass()
    expect(await read(w, id)).toMatchObject({
      state: 'failed',
      failure: { cause: 'copies-not-laid' },
    })
    expect(w.sessions.created).toEqual([])
  })

  it('discards the copies when the place or the session cannot be made, and keeps asking until they are gone', async () => {
    const w = isolated()
    w.isolation.placeNext({ kind: 'refused', reason: 'the DRB changed' })
    expect(await w.ask()).toMatchObject({ reason: 'copies-not-laid', detail: 'the DRB changed' })
    w.sessions.createNext('failed')
    w.isolation.dropNext('unknown')
    const failed = valueOf(await w.ask({ call: 'call-2' }))
    expect(failed).toMatchObject({ state: 'failed', failure: { cause: 'session-not-created' } })
    await w.pass()
    expect(w.isolation.dropped).toContain(failed.session)
    expect((await read(w, failed.id)).isolation?.copies).toEqual({ kind: 'dropped' })
  })

  it('discards what may be laid when it is taken back before its session was made', async () => {
    const w = isolated()
    w.isolation.layNext({ kind: 'unknown' }, { kind: 'unknown' })
    const dispatch = await w.begun()
    await w.registry.withdraw(w.ctx(), dispatch.id)
    expect(w.isolation.dropped).toEqual([dispatch.session])
    expect(w.sessions.created).toEqual([])
  })

  it('leaves out what cannot be used now and says so, but not the main place', async () => {
    const w = isolated()
    const away = lackingRoot('docs', 'the disk is away')
    w.isolation.attach(
      attachedRoot('shop', { main: true }),
      away,
      attachedRoot('ref', { writable: false }),
    )
    const dispatch = await w.begun()
    expect(dispatch.isolation?.without).toEqual([
      { at: 'docs', name: 'docs', reason: 'the disk is away' },
    ])
    expect(w.isolation.placed[0]?.without).toEqual(['docs'])
    expect(w.isolation.laid[0]?.roots.map(({ at }) => at)).toEqual(['shop', 'ref'])
    w.isolation.attach(lackingRoot('docs', 'the disk is away', true), attachedRoot('shop'))
    expect(await w.ask({ call: 'c-2', name: '别的' })).toMatchObject({
      reason: 'main-place-unusable',
      detail: 'docs cannot be used now: the disk is away',
    })
  })

  it('is refused where there is nothing to copy, and is not judged when what is attached cannot be read', async () => {
    const w = isolated()
    w.isolation.attach(attachedRoot('ref', { main: true, writable: false }))
    expect(await w.ask()).toMatchObject({ kind: 'refused', reason: 'nothing-to-copy' })
    w.isolation.attach()
    expect(await w.ask()).toMatchObject({ kind: 'refused', reason: 'nothing-to-copy' })
    w.isolation.readable(false)
    expect(await w.ask()).toEqual({ kind: 'basis-unavailable' })
    expect(w.isolation.laid).toEqual([])
  })

  it('is refused where no copies are laid at all', async () => {
    const w = world()
    w.sessions.work(TENANT, PARENT, { kind: 'usable', place: 'shop' })
    expect(await w.registry.dispatch(w.ctx(), ASK)).toMatchObject({
      kind: 'refused',
      reason: 'isolation-not-here',
    })
  })
})

describe('the gates work in copies comes to (DP-20)', () => {
  const SHELL = { capability: 'tool:Shell', key: 'tool.execute' }
  const gate = (use: ForeseenGate['use'], stands: ForeseenGate['stands']): ForeseenGate => ({
    use,
    stands,
    gate: { capability: 'tool:Files', key: 'tool.write' },
    about: 'pnpm test',
  })
  const asked = async (...gates: readonly ForeseenGate[]) => {
    const w = isolated()
    w.isolation.foresees({ kind: 'read', value: gates })
    return { w, answer: await w.ask() }
  }

  it('are all open: nothing is said of them', async () => {
    const { answer } = await asked(gate('change-copy', 'allowed'), gate('run-check', 'allowed'))
    expect(valueOf(answer).isolation?.notes).toEqual([])
  })

  it('are open to the session itself: carried to the work, each once, beside what was named', async () => {
    const w = isolated()
    const check = { ...gate('run-check', 'allowed'), gate: { ...SHELL, target: 'pnpm' } }
    const gates = [
      gate('change-copy', 'allowed'),
      gate('write-source', 'allowed'),
      check,
      { ...check, about: 'no gate stands before it', gate: null },
      { ...gate('run-prepare', 'denied'), gate: SHELL },
    ]
    w.isolation.foresees({ kind: 'read', value: gates })
    const named = Array.from({ length: 16 }, (_, index) => ({
      tool: 'Computer',
      command: `act-${String(index)}`,
      params: {},
    }))
    named.forEach(({ command }, index) =>
      w.permissions.answer(command, {
        stands: 'allowed',
        gate: index === 0 ? gates[0]!.gate : { capability: 'app', key: `k${String(index)}` },
      }),
    )
    const { allow } = valueOf(await w.ask({ allow: named }))
    expect(allow).toHaveLength(17)
    expect(allow).toContainEqual({ capability: 'tool:Files', key: 'tool.write' })
    expect(allow).toContainEqual({ ...SHELL, target: 'pnpm' })
    expect(allow).not.toContainEqual(SHELL)
  })

  it('would ask a person: refused before any copy is laid, naming which', async () => {
    const { w, answer } = await asked(gate('change-copy', 'allowed'), gate('run-check', 'asks'))
    expect(answer).toEqual({
      kind: 'refused',
      reason: 'asks-a-person',
      detail: 'Running the check of the project (pnpm test; its gate is tool:Files tool.write)',
    })
    expect(w.isolation.laid).toEqual([])
  })

  it('do not let it: dispatched all the same and told so, but refused when the source could not be written', async () => {
    const { answer } = await asked(gate('run-check', 'denied'), gate('write-source', 'partly'))
    expect(valueOf(answer).isolation?.notes).toEqual([
      'Running the check of the project (pnpm test; its gate is tool:Files tool.write) is not allowed.',
      'Taking changes into the source is judged again for some paths: pnpm test.',
    ])
    const barred = await asked(gate('write-source', 'denied'))
    expect(barred.answer).toMatchObject({ kind: 'refused', reason: 'source-not-writable' })
  })

  it('cannot be told: not taken, and may be asked again', async () => {
    const w = isolated()
    w.isolation.foresees({ kind: 'unavailable' })
    expect(await w.ask()).toEqual({ kind: 'basis-unavailable' })
    w.isolation.foresees({ kind: 'read', value: [] })
    expect(valueOf(await w.ask()).state).toBe('started')
  })
})

describe('the name of work beside other open work', () => {
  it('is refused when another in a copy has it, and when it leaves open whether to share', async () => {
    const w = isolated()
    const first = await w.begun()
    expect(await w.ask({ call: 'c-2' })).toEqual({ kind: 'refused', reason: 'name-taken' })
    const unsaid = { call: 'c-3', name: '优惠券', isolated: undefined }
    expect(await w.ask(unsaid)).toEqual({ kind: 'refused', reason: 'isolation-unsaid' })
    expect(valueOf(await w.ask({ ...unsaid, isolated: false })).isolation).toBeNull()
    expect(valueOf(await w.ask()).id).toBe(first.id)
    expect(await w.ask({ isolated: false })).toEqual({ kind: 'refused', reason: 'conflict' })
  })
})

describe('a name alone beside other open work, where no copy could be laid', () => {
  const unsaid = { isolated: undefined }

  it.each([
    ['nothing is attached', []],
    ['what is attached is only read', [attachedRoot('ref', { main: true, writable: false })]],
  ])('is taken as shared when %s', async (_, roots) => {
    const w = isolated()
    w.isolation.attach(...roots)
    valueOf(await w.ask(unsaid))
    const beside = valueOf(await w.ask({ ...unsaid, call: 'c-2', name: '优惠券' }))
    expect([beside.state, beside.isolation]).toEqual(['started', null])
  })

  it('still has to say which while what is attached cannot be read', async () => {
    const w = isolated()
    valueOf(await w.ask(unsaid))
    w.isolation.readable(false)
    expect(await w.ask({ ...unsaid, call: 'c-2', name: '优惠券' })).toEqual({
      kind: 'refused',
      reason: 'isolation-unsaid',
    })
  })

  it('is taken as shared where no copies are laid at all', async () => {
    const w = world()
    w.sessions.work(TENANT, PARENT, { kind: 'usable', place: 'shop' })
    for (const call of ['c-1', 'c-2'])
      expect(
        valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, ...unsaid, call })).isolation,
      ).toBeNull()
  })
})

describe('a report of work in copies (DP-17)', () => {
  it('is kept while the run goes on, outlives a restart, and stands once the changes are in', async () => {
    const w = isolated()
    const dispatch = await w.begun()
    w.isolation.lands(landing('landed'))
    expect(valueOf(await report(w, dispatch))).toMatchObject({ state: 'started', report: null })
    expect(w.waits.handed).toEqual([])
    w.sessions.fate(dispatch.session, { kind: 'between' })
    w.isolation.lands({ kind: 'landing' })
    await w.pass()
    expect((await read(w, dispatch.id)).state).toBe('started')
    w.isolation.lands(landing('landed'))
    await w.pass()
    expect(await read(w, dispatch.id)).toMatchObject({
      state: 'reported',
      report: { text: 'freight is in', origin: 'report' },
      landing: { kind: 'landed' },
    })
  })

  it('is not there: the last reply stands for it once the session is at rest', async () => {
    const w = isolated()
    const dispatch = await w.begun()
    w.isolation.lands(landing('stopped', 'cart.ts overlaps'))
    w.sessions.fate(dispatch.session, { kind: 'between' })
    await w.pass()
    expect((await read(w, dispatch.id)).state).toBe('started')
    w.sessions.fate(dispatch.session, { kind: 'ended', reply: 'done here' })
    await w.pass()
    expect(await read(w, dispatch.id)).toMatchObject({
      state: 'reported',
      report: { text: 'done here', origin: 'final-reply' },
      landing: { kind: 'stopped', reason: 'cart.ts overlaps' },
    })
  })

  it.each<[LandingNow | 'unavailable', string]>([
    [{ kind: 'landing' }, 'started'],
    ['unavailable', 'started'],
    [landing('landed'), 'failed'],
    [landing('sent-back'), 'failed'],
    [landing('open'), 'failed'],
    [landing('unknown'), 'failed'],
  ])('ends with its run when that failed, unless %j', async (now, state) => {
    const w = isolated()
    const dispatch = await w.begun()
    await report(w, dispatch)
    w.isolation.lands(now)
    w.sessions.fate(dispatch.session, { kind: 'failed', detail: 'no answer' })
    await w.pass()
    const shown = await read(w, dispatch.id)
    expect([shown.state, shown.isolation?.kept]).toEqual([state, 'freight is in'])
  })

  it('goes into the dispatching session with what became of the changes, by the records and not by its own word', async () => {
    const w = isolated()
    const dispatch = await w.begun()
    w.waits.close(dispatch.call)
    await report(w, dispatch, 'everything is merged and tested')
    w.isolation.lands(landing('stopped', 'the check did not start'))
    w.sessions.fate(dispatch.session, { kind: 'ended', reply: 'bye' })
    await w.pass()
    const text = w.sessions.sent.at(-1)?.text ?? ''
    expect(text).toContain('everything is merged and tested')
    expect(text).toContain('Its changes were not taken into the source: the check did not start')
    expect(text).toContain('Still only in the copy wsi_copy_shop: 1 file: cart.ts')
  })
})

describe('work in copies that is taken back (DP-21)', () => {
  it('has no outcome until what is being written is in, and then tells it', async () => {
    const w = isolated()
    const dispatch = await w.begun()
    const taken = valueOf(await w.registry.withdraw(w.ctx(), dispatch.id))
    expect(taken).toMatchObject({ state: 'withdrawn', stop: 'requested', delivery: null })
    w.isolation.lands('unavailable')
    await w.pass()
    expect((await read(w, dispatch.id)).delivery).toBeNull()
    w.isolation.lands(landing('landed'))
    await w.pass()
    const settled = await read(w, dispatch.id)
    expect(settled).toMatchObject({ stop: 'confirmed', landing: { kind: 'landed' } })
    expect(settled.delivery).not.toBeNull()
    expect(w.isolation.dropped).toEqual([])
  })
})

describe('work in copies taken back when nobody heard whether its session was made (DP-21)', () => {
  it('keeps the copies while that is not known, and tells what had come into the source once the session stopped', async () => {
    const w = isolated()
    w.sessions.createNext('unknown-created')
    const dispatch = await w.begun()
    w.isolation.lands(landing('stopped', 'cart.ts overlaps'))
    w.sessions.makingKnown(false)
    await w.registry.withdraw(w.ctx(), dispatch.id)
    await w.pass()
    expect([w.isolation.dropped, w.waits.handed]).toEqual([[], []])
    w.sessions.makingKnown(true)
    await w.pass()
    expect(w.sessions.cancelled).toEqual([dispatch.session])
    expect(w.waits.answers.get(dispatch.call)).toMatchObject({
      stop: 'confirmed',
      landing: { kind: 'stopped', reason: 'cart.ts overlaps' },
    })
    expect(w.isolation.dropped).toEqual([])
  })

  it('discards them once it is known that no session was ever made', async () => {
    const w = isolated()
    w.sessions.createNext('unknown')
    const dispatch = await w.begun()
    await w.registry.withdraw(w.ctx(), dispatch.id)
    expect(w.isolation.dropped).toEqual([dispatch.session])
    expect(await read(w, dispatch.id)).toMatchObject({ stop: 'not-needed', landing: null })
  })
})

describe('a dispatch in copies, read (DP-18)', () => {
  it('tells how the changes stand at this moment, also after it ended, or that it cannot be read', async () => {
    const w = isolated()
    const dispatch = await w.begun()
    w.isolation.lands(landing('stopped', 'cart.ts overlaps'))
    w.sessions.fate(dispatch.session, { kind: 'ended', reply: 'done' })
    await w.pass()
    w.isolation.lands(landing('landed'))
    expect(await w.registry.show(w.ctx(), dispatch.id)).toMatchObject({
      value: { landing: { kind: 'stopped' }, now: { kind: 'landed' } },
    })
    w.isolation.lands('unavailable')
    expect(await w.registry.show(w.ctx(), dispatch.id)).toMatchObject({
      value: { now: { kind: 'unread' } },
    })
  })
})
