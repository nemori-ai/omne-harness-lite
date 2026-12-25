import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  readsOnly,
  type Actor,
  type Attached,
  type AttachOperation,
  type DrbId,
  type NewMember,
  type Outcome,
  type ResourceKind,
  type ResourceRef,
  type Way,
} from '@omne-harness/drb-contract'
import { directoryKind, storeOnlyFor } from '../src/testing/index.ts'
import { AGENT, ASKER, codeOf, dir, inner, PERSON, role, TENANT, valueOf, world } from './world.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb.idle-check' }
const HERE = 'session-1'
const THERE = 'session-2'
const reads = (path: string) => markReadonly(dir(path), true)
const [A, B, C, D] = [dir('/a'), dir('/b'), dir('/c'), dir('/d')]

type Holding =
  | 'nothing'
  | 'resource'
  | 'own'
  | 'own-shared'
  | 'named'
  | 'named-shared'
  | 'of-another'

/** A session that holds what the row says: `/a` alone, or `/a` and `/b` in a DRB of that sort. */
async function standing(holding: Holding, kinds: Readonly<Record<string, ResourceKind>> = {}) {
  const w = world([], { kinds })
  for (const whole of ['/a', '/b', '/c', '/d']) w.ports.whole.add(whole)
  const members: NewMember[] = [
    { ref: A, role: role('a') },
    { ref: B, role: role('b') },
  ]
  let drb: DrbId | null = null
  const only = async (session: string) => {
    const id = 'drb_only0001' as DrbId
    const placed = members.map(each => ({ ...each, directory: true as const }))
    return (await storeOnlyFor(w.store, TENANT, id, session, placed)).id
  }
  if (holding === 'resource') w.ports.resources.set(HERE, A)
  if (holding === 'own' || holding === 'own-shared') drb = await only(HERE)
  if (holding === 'of-another') drb = await only(THERE)
  if (holding === 'named' || holding === 'named-shared')
    drb = await w.make('Site', [
      ['a', A],
      ['b', B],
    ])
  if (drb !== null) {
    w.ports.selected.set(HERE, drb)
    if (holding.endsWith('shared') || holding === 'of-another') w.ports.selected.set(THERE, drb)
  }
  let keys = 0
  const read = async (session = HERE) => valueOf(await w.services.attached.read(ASKER, session))
  const change = async (
    operation: AttachOperation,
    more: Readonly<{ way?: Way; by?: Actor; request?: string; seen?: Attached['seen'] }> = {},
  ) => {
    const { by = PERSON, request = `r${String((keys += 1))}`, way } = more
    const seen = more.seen ?? (await read()).seen
    const input = { operation, request, seen, ...(way === undefined ? {} : { way }) }
    return w.services.attached.change(ASKER, by, HERE, input)
  }
  const shown = async (session = HERE) =>
    (await read(session)).places.map(
      ({ ref, readonly }) => `${ref.identity}${readonly ? ' (read)' : ''}`,
    )
  const sort = async (session = HERE) => {
    const { seen } = await read(session)
    if (seen.kind !== 'drb') return seen.kind
    if (seen.drb === drb) return 'the same DRB'
    const kept = await w.store.get(TENANT, seen.drb)
    return kept.kind === 'read' ? `one only for ${kept.value?.definition.onlyFor ?? 'nobody'}` : ''
  }
  return { ...w, drb, read, change, shown, sort }
}

const OPERATIONS = {
  attach: { kind: 'attach', what: C },
  detach: { kind: 'detach', what: A },
  'make-main': { kind: 'make-main', what: B },
  replace: { kind: 'replace', what: C },
  'set-readonly': { kind: 'set-readonly', what: A, readonly: true },
} as const satisfies Record<AttachOperation['kind'], AttachOperation>
type Operation = keyof typeof OPERATIONS

const OWN = 'one only for session-1'
const SAME = 'the same DRB'
const REFUSED = 'not-attached'
/** For each row and operation: what is attached after, and what the session selects. */
const TABLE: Readonly<
  Record<Holding, Readonly<Record<Operation, readonly [string, string] | string>>>
> = {
  nothing: {
    attach: ['/c', 'resource'],
    detach: REFUSED,
    'make-main': REFUSED,
    replace: ['/c', 'resource'],
    'set-readonly': REFUSED,
  },
  resource: {
    attach: ['/a /c', OWN],
    detach: ['', 'none'],
    'make-main': REFUSED,
    replace: ['/c', 'resource'],
    'set-readonly': ['/a (read)', OWN],
  },
  own: {
    attach: ['/a /b /c', SAME],
    detach: ['/b', 'resource'],
    'make-main': ['/b /a', SAME],
    replace: ['/c /b', SAME],
    'set-readonly': ['/a (read) /b', SAME],
  },
  'own-shared': {
    attach: ['/a /b /c', SAME],
    detach: ['/b', 'resource'],
    'make-main': ['/b /a', OWN],
    replace: ['/c /b', OWN],
    'set-readonly': ['/a (read) /b', OWN],
  },
  named: {
    attach: ['/a /b /c', SAME],
    detach: ['/b', SAME],
    'make-main': ['/b /a', SAME],
    replace: ['/c /b', SAME],
    'set-readonly': ['/a (read) /b', SAME],
  },
  'named-shared': {
    attach: 'shared',
    detach: 'shared',
    'make-main': 'shared',
    replace: 'shared',
    'set-readonly': 'shared',
  },
  'of-another': {
    attach: ['/a /b /c', OWN],
    detach: ['/b', 'resource'],
    'make-main': ['/b /a', OWN],
    replace: ['/c /b', OWN],
    'set-readonly': ['/a (read) /b', OWN],
  },
}
const ROWS = Object.entries(TABLE).flatMap(([holding, row]) =>
  Object.entries(row).map(
    ([operation, expected]) => [holding as Holding, operation as Operation, expected] as const,
  ),
)

describe('changing what is attached to a session, for every way it is kept and every operation', () => {
  it.each(ROWS)('%s, %s: %j', async (holding, operation, expected) => {
    const w = await standing(holding)
    const before = await w.shown()
    const others = await w.shown(THERE)
    const answer = await w.change(OPERATIONS[operation])
    if (typeof expected === 'string') {
      expect(codeOf(answer)).toBe(expected)
      expect([await w.shown(), await w.shown(THERE)]).toEqual([before, others])
      return
    }
    expect(valueOf(answer)).toMatchObject({ changed: true })
    expect([(await w.shown()).join(' '), await w.sort()]).toEqual(expected)
    // The one thing that reaches the others: what is attached to a DRB of this session they work in too.
    const more = holding === 'own-shared' && operation === 'attach' ? ['/c'] : []
    expect(await w.shown(THERE)).toEqual([...others, ...more])
  })

  it.each(['resource', 'own', 'own-shared', 'named', 'named-shared', 'of-another'] as const)(
    'changes nothing where %s already is what is asked, asks nobody and copies nothing',
    async holding => {
      const w = await standing(holding)
      const commits = (await w.store.live(TENANT)) as { value: readonly unknown[] }
      for (const operation of [
        { kind: 'attach', what: A },
        { kind: 'make-main', what: A },
        { kind: 'set-readonly', what: A, readonly: false },
      ] as const)
        expect(valueOf(await w.change(operation))).toEqual({
          changed: false,
          stands: null,
          along: [],
          unfinished: [],
          freed: [],
          still: [],
        })
      const live = (await w.store.live(TENANT)) as { value: readonly unknown[] }
      expect(live.value).toEqual(commits.value)
      expect(w.ports.selecting).toEqual([])
    },
  )
})

describe('a DRB with a name that other sessions work with too', () => {
  it('is left alone until the asker says which: the refusal names the two ways and the sessions', async () => {
    const w = await standing('named-shared')
    expect(await w.change(OPERATIONS.detach)).toMatchObject({
      kind: 'refused',
      refusal: { code: 'shared', detail: { ways: ['together', 'copy'], sessions: [THERE] } },
    })
  })

  it('changes for all of them together, or is copied for this session alone and stays as it is for them', async () => {
    const together = await standing('named-shared')
    const done = valueOf(await together.change(OPERATIONS.detach, { way: 'together' }))
    expect(done.along).toEqual([THERE])
    expect([await together.shown(), await together.shown(THERE)]).toEqual([['/b'], ['/b']])
    expect(await together.sort()).toBe(SAME)
    const copy = await standing('named-shared')
    valueOf(await copy.change(OPERATIONS.attach, { way: 'copy' }))
    expect([await copy.shown(), await copy.shown(THERE)]).toEqual([
      ['/a', '/b', '/c'],
      ['/a', '/b'],
    ])
    const made = (await copy.read()).seen as { drb: DrbId }
    const kept = await copy.store.get(TENANT, made.drb)
    expect(kept.kind === 'read' && kept.value).toMatchObject({
      derivedFrom: { drb: copy.drb, revision: 1 },
      definition: { title: '', onlyFor: HERE, purpose: 'for Site' },
    })
  })

  it('counts those that reach it through a DRB that holds it', async () => {
    const w = await standing('named')
    const outer = await w.make('Outer', [['site', inner(w.drb!)]])
    w.ports.selected.set(THERE, outer)
    expect(codeOf(await w.change(OPERATIONS['make-main']))).toBe('shared')
  })

  it('is copied when the asker says so though nobody else works with it any more', async () => {
    const w = await standing('named')
    valueOf(await w.change(OPERATIONS.attach, { way: 'copy' }))
    expect(await w.sort()).toBe(OWN)
  })

  it('reads who works with it once for one change: that reads every session', async () => {
    const w = await standing('named-shared')
    const real = w.ports.ports().consumers!
    let read = 0
    const using: typeof real.using = (...asked) => {
      read += 1
      return real.using(...asked)
    }
    w.ports.over({ consumers: { ...real, using } })
    valueOf(await w.change(OPERATIONS.attach, { way: 'together' }))
    valueOf(await w.change(OPERATIONS.detach, { way: 'together' }))
    expect(read).toBe(2)
  })

  it('answers that it cannot tell when who works with it cannot be read, unless nobody would mind', async () => {
    const w = await standing('own')
    const { ports } = w.ports
    const silent = {
      ...ports().consumers!,
      using: async () => ({ kind: 'unavailable', reason: 'x' }),
    }
    w.ports.over({ consumers: silent as never })
    expect((await w.change(OPERATIONS.detach)).kind).toBe('basis-unavailable')
    expect(valueOf(await w.change(OPERATIONS.attach)).changed).toBe(true)
  })
})

describe('what is attached or taken away', () => {
  it('is made by itself again when only a whole workspace that may be written is left, and not otherwise', async () => {
    const w = await standing('own')
    valueOf(await w.change({ kind: 'set-readonly', what: B, readonly: true }))
    valueOf(await w.change(OPERATIONS.detach))
    expect([await w.shown(), await w.sort()]).toEqual([['/b (read)'], SAME])
    valueOf(await w.change({ kind: 'set-readonly', what: reads('/b'), readonly: false }))
    expect([await w.shown(), await w.sort()]).toEqual([['/b'], 'resource'])
    w.ports.whole.delete('/c')
    valueOf(await w.change(OPERATIONS.replace))
    expect([await w.shown(), await w.sort()]).toEqual([['/c'], OWN])
  })

  it('leaves nothing within reach once the last is taken away: that is not the same as none chosen', async () => {
    const w = await standing('resource')
    expect(valueOf(await w.change(OPERATIONS.detach)).stands).toEqual({ kind: 'emptied' })
    expect((await w.read()).seen).toEqual({ kind: 'none', emptied: true })
  })

  it('takes the place of the main one, and only comes first when it was attached before', async () => {
    const w = await standing('own')
    valueOf(await w.change({ kind: 'attach', what: C }))
    valueOf(await w.change({ kind: 'replace', what: C }))
    expect(await w.shown()).toEqual(['/c', '/a', '/b'])
    valueOf(await w.change({ kind: 'replace', what: D }))
    expect(await w.shown()).toEqual(['/d', '/a', '/b'])
  })

  it('is attached for reading only when it is written so, and one that is attached otherwise is not changed by that', async () => {
    const w = await standing('resource')
    expect(codeOf(await w.change({ kind: 'attach', what: reads('/a') }))).toBe('attached-otherwise')
    valueOf(await w.change({ kind: 'attach', what: reads('/b') }))
    expect(await w.shown()).toEqual(['/a', '/b (read)'])
  })

  it('names each by the name its kind gives, whole when that is taken', async () => {
    const w = await standing('resource')
    valueOf(await w.change({ kind: 'attach', what: dir('/srv/a') }))
    expect((await w.read()).places.map(each => each.role.name)).toEqual(['a', '/srv/a'])
  })

  it.each([
    ['is not there', dir('/hidden'), 'member-not-found'],
    ['cannot be used', dir('/offline/x'), 'cannot-be-used'],
    ['gives no directory', { kind: 'note', identity: 'n' }, 'no-directory'],
    ['is of a kind nobody knows', { kind: 'nope', identity: 'n' }, 'unknown-kind'],
    ['cannot be told', { kind: 'silent', identity: '/x' }, 'basis-unavailable'],
  ] as const)(
    'is not attached while it %s, and nothing is left behind',
    async (_why, what, code) => {
      const { directory: _directory, ...plain } = directoryKind()
      const note: ResourceKind = { ...plain, contributes: async () => ({ roots: [], layer: [] }) }
      const silent: ResourceKind = {
        ...directoryKind(),
        contributes: async () => Promise.reject(new Error('away')),
      }
      const workspace: ResourceKind = {
        ...directoryKind(new Set(['/hidden'])),
        contributes: async (ref, asker) =>
          ref.identity.startsWith('/offline')
            ? { roots: [], layer: [] }
            : directoryKind().contributes(ref, asker),
      }
      const w = await standing('own', { note, silent, workspace })
      const before = await w.store.live(TENANT)
      const answer = await w.change({ kind: 'attach', what })
      expect(answer.kind === 'refused' ? answer.refusal.code : answer.kind).toBe(code)
      expect(await w.store.live(TENANT)).toEqual(before)
    },
  )

  it('stays as it is when it is attached again while it cannot be used, and does not stand in the way of another', async () => {
    const workspace: ResourceKind = {
      ...directoryKind(),
      contributes: async (ref, asker) =>
        ref.identity === '/a' ? { roots: [], layer: [] } : directoryKind().contributes(ref, asker),
    }
    const w = await standing('own', { workspace })
    expect(valueOf(await w.change({ kind: 'attach', what: A })).changed).toBe(false)
    expect(valueOf(await w.change({ kind: 'attach', what: C })).changed).toBe(true)
    expect(await w.shown()).toEqual(['/a', '/b', '/c'])
  })

  it('is not marked for reading only when its kind does not take the mark', async () => {
    const base = directoryKind()
    const workspace: ResourceKind = {
      ...base,
      resolve: async (ref, asker) =>
        readsOnly(ref) ? { state: 'not-found' } : base.resolve(ref, asker),
    }
    const w = await standing('named', { workspace })
    const marks = { readonly: [{ id: 'm1' as never, readonly: true }] }
    expect([
      codeOf(await w.change(OPERATIONS['set-readonly'])),
      codeOf(await w.services.manage.adjust(ASKER, PERSON, w.drb!, 1, marks)),
    ]).toEqual(['cannot-be-marked', 'cannot-be-marked'])
    expect(await w.shown()).toEqual(['/a', '/b'])
  })

  it('is told with what is not done in it yet, and is taken away all the same', async () => {
    const base = directoryKind()
    const workspace: ResourceKind = {
      ...base,
      availability: async ref => ({
        state: 'ready',
        ...(ref.identity === '/a' ? { unfinished: '还有 3 个文件没合' } : {}),
      }),
    }
    const w = await standing('own', { workspace })
    expect(valueOf(await w.change(OPERATIONS.replace)).unfinished).toEqual(['还有 3 个文件没合'])
    expect(valueOf(await w.change({ kind: 'detach', what: B })).unfinished).toEqual([])
  })
})

describe('a DRB as a thing to attach', () => {
  it('takes the place of everything when it replaces, or when nothing is attached', async () => {
    for (const [holding, kind] of [
      ['own', 'replace'],
      ['nothing', 'attach'],
    ] as const) {
      const w = await standing(holding)
      const other = await w.make('Other', [['d', D]])
      const done = valueOf(await w.change({ kind, what: inner(other) }))
      expect(done.stands).toEqual({ kind: 'drb', drb: other })
      expect(await w.shown()).toEqual(['/d'])
    }
  })

  it('is attached whole beside the others: what it brings is changed in it alone, and goes with it', async () => {
    const w = await standing('resource')
    const other = await w.make('Other', [
      ['c', C],
      ['d', D],
    ])
    valueOf(await w.change({ kind: 'attach', what: inner(other) }))
    const { places } = await w.read()
    expect(places.map(each => [each.ref.identity, each.brought?.title ?? null])).toEqual([
      ['/a', null],
      ['/c', 'Other'],
      ['/d', 'Other'],
    ])
    for (const operation of [
      { kind: 'detach', what: C },
      { kind: 'make-main', what: C },
      { kind: 'replace', what: C },
      { kind: 'set-readonly', what: C, readonly: true },
    ] as const)
      expect(await w.change(operation)).toMatchObject({
        refusal: { code: 'inside-another', detail: { drb: other } },
      })
    valueOf(await w.change({ kind: 'make-main', what: inner(other) }))
    expect(await w.shown()).toEqual(['/c', '/d', '/a'])
    expect(await w.change({ kind: 'replace', what: B })).toMatchObject({
      refusal: { code: 'inside-another', detail: { drb: other } },
    })
    valueOf(await w.change({ kind: 'detach', what: inner(other) }))
    expect([await w.shown(), await w.sort()]).toEqual([['/a'], 'resource'])
  })

  it('is not attached when it was released, or is only for another session', async () => {
    const w = await standing('own')
    const other = await w.make('Other', [['d', D]])
    const { basis } = valueOf(await w.services.close.impact(ASKER, other, 'release'))
    valueOf(await w.services.close.release(ASKER, PERSON, other, basis))
    expect(codeOf(await w.change({ kind: 'attach', what: inner(other) }))).toBe('released')
    const only = await storeOnlyFor(w.store, TENANT, 'drb_only0002' as DrbId, THERE, [])
    expect(codeOf(await w.change({ kind: 'attach', what: inner(only.id) }))).toBe('unnamed-member')
  })

  it('holds nothing any more for a session whose DRB was released: the next one is attached alone', async () => {
    const w = await standing('named')
    w.ports.selected.set(HERE, null)
    const { basis } = valueOf(await w.services.close.impact(ASKER, w.drb!, 'release'))
    valueOf(await w.services.close.release(ASKER, PERSON, w.drb!, basis))
    w.ports.selected.set(HERE, w.drb)
    expect(await w.shown()).toEqual([])
    expect(codeOf(await w.change(OPERATIONS.detach))).toBe('not-attached')
    valueOf(await w.change(OPERATIONS.attach))
    expect([await w.shown(), await w.sort()]).toEqual([['/c'], 'resource'])
  })
})

describe('the request key of a change and the version it was asked over', () => {
  it.each(Object.keys(TABLE) as Holding[])(
    'answers %s the same again under the same key, does it once, and takes the key for nothing else',
    async holding => {
      const w = await standing(holding)
      const { seen } = await w.read()
      const again = { request: 'key', seen, way: 'copy' } as const
      const first = await w.change(OPERATIONS.attach, again)
      const [after, drbs] = [await w.shown(), await w.store.live(TENANT)]
      expect(await w.change(OPERATIONS.attach, again)).toEqual(first)
      expect([await w.shown(), await w.store.live(TENANT)]).toEqual([after, drbs])
      expect(codeOf(await w.change(OPERATIONS.replace, again))).toBe('request-conflict')
    },
  )

  it('is not done over a version that is no longer there, and says what is attached now', async () => {
    const w = await standing('own')
    const { seen } = await w.read()
    valueOf(await w.change(OPERATIONS.attach))
    const late = await w.change({ kind: 'attach', what: D }, { seen })
    expect(late).toMatchObject({ kind: 'refused', refusal: { code: 'changed-since' } })
    const detail = late.kind === 'refused' ? late.refusal.detail : undefined
    const attached = detail?.['attached'] as unknown as Attached
    expect(attached).toEqual(await w.read())
    expect(attached.places).toHaveLength(3)
  })

  it('leaves a session as it is that selected something else between the two writes, and answers so from then on', async () => {
    const w = await standing('resource')
    const { seen } = await w.read()
    const real = w.ports.ports().consumers!
    w.ports.over({
      consumers: {
        ...real,
        async select(...asked) {
          w.ports.resources.set(HERE, D)
          return real.select(...asked)
        },
      },
    })
    const key = { request: 'key', seen }
    expect(codeOf(await w.change(OPERATIONS.attach, key))).toBe('changed-since')
    w.ports.over({})
    w.ports.resources.set(HERE, A)
    expect(codeOf(await w.change(OPERATIONS.attach, key))).toBe('changed-since')
    expect(await w.shown()).toEqual(['/a'])
  })

  it('asks the session no more once it answered: the same key says what it came to, whatever was selected since', async () => {
    const w = await standing('resource')
    const { seen } = await w.read()
    const key = { request: 'key', seen }
    const first = valueOf(await w.change(OPERATIONS.attach, key))
    w.ports.selected.delete(HERE)
    w.ports.resources.set(HERE, D)
    expect(valueOf(await w.change(OPERATIONS.attach, key))).toEqual(first)
    expect([await w.shown(), w.ports.selecting.length]).toEqual([['/d'], 1])
  })

  it('stays unknown while the session does not know, and comes to the one that was made when asked again', async () => {
    const w = await standing('resource')
    const { seen } = await w.read()
    const key = { request: 'key', seen }
    for (const lost of [{ kind: 'unknown' }, { kind: 'unavailable', reason: 'away' }] as const) {
      w.ports.answers.select = lost
      expect(await w.change(OPERATIONS.attach, key)).toEqual({ kind: 'unknown' })
    }
    w.ports.answers.select = { kind: 'done' }
    const done = valueOf(await w.change(OPERATIONS.attach, key))
    const live = await w.store.live(TENANT)
    expect(live.kind === 'read' && live.value.map(each => each.id)).toEqual([
      (done.stands as { drb: DrbId }).drb,
    ])
    expect(await w.shown()).toEqual(['/a', '/c'])
  })

  it('is finished without the asker once the session answers, as who asked for it', async () => {
    const w = await standing('resource')
    const { seen } = await w.read()
    const key = { request: 'key', seen }
    w.ports.answers.select = { kind: 'unknown' }
    expect(await w.change(OPERATIONS.attach, key)).toEqual({ kind: 'unknown' })
    await w.drain()
    expect(await w.shown()).toEqual(['/a'])
    w.ports.answers.select = { kind: 'done' }
    await w.drain()
    expect(await w.shown()).toEqual(['/a', '/c'])
    expect(new Set(w.ports.selecting.map(each => each.by))).toEqual(new Set(['person']))
    const asked = w.ports.selecting.length
    await w.drain()
    expect(valueOf(await w.change(OPERATIONS.attach, key)).changed).toBe(true)
    expect(w.ports.selecting).toHaveLength(asked)
  })

  it('is one change though two finish it at once: the session knows its key', async () => {
    const w = await standing('resource')
    const { seen } = await w.read()
    const key = { request: 'key', seen }
    const real = w.ports.ports().consumers!
    let drained: Promise<unknown> | undefined
    w.ports.over({
      consumers: {
        ...real,
        async select(...asked) {
          drained ??= w.drain()
          await new Promise(resolve => setTimeout(resolve, 5))
          return real.select(...asked)
        },
      },
    })
    expect(valueOf(await w.change(OPERATIONS.attach, key)).changed).toBe(true)
    await drained
    expect(await w.shown()).toEqual(['/a', '/c'])
    expect(await w.services.outbox.pending(TENANT)).toEqual({ kind: 'read', value: [] })
  })

  const lifeOf = async (w: Awaited<ReturnType<typeof standing>>) => {
    const live = await w.store.live(TENANT)
    return live.kind === 'read' ? live.value[0]?.life : live.kind
  }
  const UNUSED = { state: 'open', sleep: 'sleeping', unused: true }

  it.each([
    ['refuses', 'refused-by-consumer'],
    ['selects something else since', 'changed-since'],
  ])('leaves what was made asleep and out of every list when the session %s', async (how, code) => {
    const w = await standing('resource')
    const { seen } = await w.read()
    w.ports.answers.select = { kind: 'unknown' }
    await w.change(OPERATIONS.attach, { request: 'key', seen })
    expect(await lifeOf(w)).toEqual({ state: 'open', sleep: 'awake' })
    w.ports.answers.select =
      how === 'refuses' ? { kind: 'refused', reason: 'it is archived' } : { kind: 'done' }
    if (how !== 'refuses') w.ports.resources.set(HERE, D)
    await w.drain()
    expect(await lifeOf(w)).toEqual(UNUSED)
    const query = { state: 'open', text: '', limit: 9 } as const
    expect(valueOf(await w.services.manage.list(ASKER, { ...query, unnamed: true }))).toEqual({
      drbs: [],
      unnamed: 0,
    })
    expect(valueOf(await w.services.manage.list(ASKER, query)).unnamed).toBe(0)
    expect(codeOf(await w.change(OPERATIONS.attach, { request: 'key', seen }))).toBe(code)
  })

  it('leaves what was made as it is when others use it by then, or who does cannot be read, for the next pass', async () => {
    for (const silent of [false, true]) {
      const w = await standing('resource')
      const { seen } = await w.read()
      w.ports.answers.select = { kind: 'unknown' }
      await w.change(OPERATIONS.attach, { request: 'key', seen })
      const live = await w.store.live(TENANT)
      const made = live.kind === 'read' ? live.value[0]!.id : ('' as DrbId)
      const real = w.ports.ports().consumers!
      if (silent)
        w.ports.over({
          consumers: { ...real, using: async () => ({ kind: 'unavailable', reason: 'away' }) },
        })
      else w.ports.selected.set(THERE, made)
      w.ports.answers.select = { kind: 'refused', reason: 'it is archived' }
      await w.drain()
      expect(await lifeOf(w)).toEqual({ state: 'open', sleep: 'awake' })
      w.ports.over({})
      w.ports.selected.delete(THERE)
      valueOf(await w.services.close.idle(ASKER, SYSTEM))
      expect(await lifeOf(w)).toEqual(UNUSED)
    }
  })

  it('says the session refused, and why, and answers that again', async () => {
    const w = await standing('nothing')
    const { seen } = await w.read()
    w.ports.answers.select = { kind: 'refused', reason: 'the session is archived' }
    const first = await w.change(OPERATIONS.attach, { request: 'key', seen })
    expect(first).toMatchObject({
      refusal: { code: 'refused-by-consumer', reason: 'the session is archived' },
    })
    w.ports.answers.select = { kind: 'done' }
    expect(await w.change(OPERATIONS.attach, { request: 'key', seen })).toEqual(first)
  })
})

it('an agent changes only what is attached to its own session', async () => {
  const w = await standing('own')
  const another: Actor = { ...AGENT, consumer: THERE } as Actor
  expect(codeOf(await w.change(OPERATIONS.attach, { by: another }))).toBe('another-session')
  expect(valueOf(await w.change(OPERATIONS.attach, { by: AGENT })).changed).toBe(true)
})

it('tells what is attached with where each stands: the first is the main one, whatever it gives now', async () => {
  const workspace: ResourceKind = {
    ...directoryKind(),
    contributes: async (ref: ResourceRef, asker) =>
      ref.identity === '/a' ? { roots: [], layer: [] } : directoryKind().contributes(ref, asker),
    availability: async () => ({ state: 'missing', condition: 'not checked out', next: 'do it' }),
  }
  const w = await standing('own', { workspace })
  const answer: Outcome<Attached> = await w.services.attached.read(ASKER, HERE)
  expect(valueOf(answer)).toMatchObject({
    seen: { kind: 'drb', drb: w.drb, revision: 1 },
    drb: { drb: w.drb, title: 'a、b', named: false },
    places: [
      { ref: A, role: { name: 'a' }, brought: null, readonly: false, gave: { state: 'missing' } },
      { ref: B, role: { name: 'b' }, brought: null, readonly: false, gave: { state: 'given' } },
    ],
  })
})
