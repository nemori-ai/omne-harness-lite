import type { LineChange } from '@omne-harness/line-changes'
import { fail } from '@omne-harness/operation-result'
import {
  deriveSessionOperation,
  type ProducerFact,
  type SessionCommand,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  createMemoryInitializationSource,
  createMemorySessionHistorySource,
  createMemorySessionTransactions,
  createPolicySessionAccessCheck,
  creation,
  evidence,
  guard,
  initializationFixtureFacts,
  initializationFixtureGuard,
  memoryAccess,
  operationId,
  ordinaryInput,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { array, assert as property, asyncProperty, constantFrom } from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  createOthersChanged,
  type AttachedInstance,
  type NewsOfInstance,
  type OthersChangedPorts,
} from '../src/others-changed.ts'
import type { NewsChange } from '../src/others-changed-words.ts'

const SHOP: AttachedInstance = { workspace: 'wsp_1', instance: 'wsi_1', name: 'shop' }
const DOCS: AttachedInstance = { workspace: 'wsp_2', instance: 'wsi_2', name: 'docs' }

/** A session of the real rules in memory, with a run, that touched `cart.ts` in each instance. */
async function working(instances: readonly AttachedInstance[] = [SHOP]) {
  const access = memoryAccess<string>('coordinator')
  const initialization = createMemoryInitializationSource()
  const port = createMemorySessionTransactions<string>({
    initialization,
    history: createMemorySessionHistorySource(),
    accessCheck: createPolicySessionAccessCheck<string>(() => ({
      kind: 'allowed',
      evidence: evidence('access'),
    })),
  })
  const base = { tenant: access.tenant, session: access.session }
  const login = guard('login', 'login-entry', 'present')
  const create = {
    kind: 'create',
    input: { ...base, operation: operationId('create'), creation: creation() },
  } satisfies SessionCommand
  const facts = initializationFixtureFacts(create, null, adoptedInitializationFixture(create))
  initialization.controls.register(create, initializationFixtureGuard(facts))
  const prepared = succeeded(await initialization.prepare(create), 'prepared')
  succeeded(await port.commit({ access, command: create, guards: [login, ...prepared] }), 'create')
  const accept: SessionCommand = {
    kind: 'accept',
    input: { ...base, operation: operationId('accept'), value: ordinaryInput('begin') },
  }
  succeeded(await port.commit({ access, command: accept, guards: [login] }), 'accept')
  const start: SessionCommand = {
    kind: 'startRun',
    input: {
      ...base,
      operation: operationId('start'),
      entry: 'interactive',
      candidate: creation().definition.candidate,
      instance: { owner: 'agent', id: 'start' },
    },
  }
  succeeded(await port.commit({ access, command: start, guards: [login] }), 'start')
  const receive = (fact: ProducerFact) =>
    port.commit({
      access,
      command: {
        kind: 'receive',
        input: { ...base, operation: deriveSessionOperation({ kind: 'fact', fact }), fact },
      },
      guards: [login],
    })
  succeeded(
    await receive({
      kind: 'files-touched',
      producer: { kind: 'tool', call: 'call-1' },
      source: evidence('touched'),
      fileTouches: instances.map(({ workspace, instance }) => ({
        workspace,
        instance,
        files: [{ kind: 'seen', atMs: 1, path: 'cart.ts', version: 'v0', stamp: null }],
      })),
    }),
    'touched',
  )
  const read = async (): Promise<WorkSnapshot> => succeeded(await port.readWork(access), 'read')
  return { access, read, receive }
}

const line = (start: number, removed: string[], added: string[]): LineChange => ({
  before: { start, count: removed.length },
  after: { start, count: added.length },
  text: { removed, added },
})
const change = (id: string, over: Partial<NewsChange> = {}): NewsChange => ({
  id,
  by: { kind: 'named', reference: 'person', name: 'person' },
  files: [
    { path: 'cart.ts', how: 'changed', from: null, version: null, lines: [line(9, ['a'], ['b'])] },
  ],
  besides: { count: 0, first: [] },
  ...over,
})
const news = (position: number, changes: readonly NewsChange[]): NewsOfInstance => ({
  position,
  changes,
  found:
    changes.length === 0
      ? []
      : [
          {
            path: 'cart.ts',
            from: null,
            version: `v${position}`,
            stamp: { sizeBytes: 1, modifiedMs: position },
            isGone: false,
            isCompared: false,
          },
        ],
})

type World = Awaited<ReturnType<typeof working>>
function portsOf(
  { read, receive }: World,
  over: Partial<OthersChangedPorts<string>> = {},
): OthersChangedPorts<string> {
  return {
    // The coordinator hands an input in as soon as it is there.
    readWork: async () => {
      const work = await read()
      return { ok: { ...work, handed: work.pending } }
    },
    attached: async () => [SHOP],
    news: async () => news(0, []),
    receive:
      async () =>
      ({ fact }) =>
        receive(fact),
    limitMs: async () => 3_000,
    now: () => 100,
    pause: (_ms, signal) =>
      new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true })),
    warn: () => undefined,
    ...over,
  }
}
const running = () => new AbortController().signal

describe('what others changed, brought into a session before a step', () => {
  it('is asked with the files it touched and how it last knew them, and told as one reminder', async () => {
    const w = await working()
    const asked: unknown[] = []
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: async (_at, place, { signal: _signal, here: _here, ...given }) => {
          const { execution, ...rest } = given
          const { run } = await w.read()
          expect(run).toMatchObject({ execution: { execution } })
          asked.push({ ...place, ...rest })
          return given.after === null ? news(4, [change('c3'), change('c4')]) : news(4, [])
        },
      }),
    )
    expect(await bringIn(w.access, running())).toBe('told')
    expect(await bringIn(w.access, running())).toBe('nothing')
    const known = { path: 'cart.ts', sinceMs: 1, isGone: false, isCompared: false }
    expect(asked).toEqual([
      {
        workspace: SHOP.workspace,
        instance: SHOP.instance,
        reader: `session:${w.access.session}`,
        after: null,
        files: [{ ...known, isTold: false, knownMs: 1, version: 'v0', stamp: null }],
      },
      {
        workspace: SHOP.workspace,
        instance: SHOP.instance,
        reader: `session:${w.access.session}`,
        after: 4,
        files: [
          {
            ...known,
            isTold: true,
            knownMs: 100,
            version: 'v4',
            stamp: { sizeBytes: 1, modifiedMs: 4 },
          },
        ],
      },
    ])
    const work = await w.read()
    expect(work.pending.filter(input => input.startsWith('oc_'))).toHaveLength(1)
  })

  it('keeps who did it only as far as this tenant may know: another participant has no name and no session', async () => {
    const w = await working()
    const bys: NewsChange['by'][] = [
      { kind: 'another-participant' },
      { kind: 'named', reference: 'session:ses_other', name: 'agent' },
      { kind: 'named', reference: 'session:ses_coupon', name: '优惠券', isLandedLine: true },
      { kind: 'named', reference: 'program', name: 'a program' },
      { kind: 'unknown' },
    ]
    const facts: ProducerFact[] = []
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: async () =>
          news(
            4,
            bys.map((by, at) => change(`c${at}`, { by })),
          ),
        receive:
          async () =>
          ({ fact }) => (facts.push(fact), w.receive(fact)),
      }),
    )
    expect(await bringIn(w.access, running())).toBe('told')
    const [fact] = facts
    expect(fact?.kind === 'others-changed' && fact.changes.map(({ by }) => by)).toEqual([
      { kind: 'participant' },
      { kind: 'agent', session: 'ses_other' },
      { kind: 'agent', session: 'ses_coupon', landedLine: '优惠券' },
      { kind: 'agent', session: null },
      { kind: 'unknown' },
    ])
  })

  it('tells nothing of a workspace that is not attached any more, and does not count it as told', async () => {
    const w = await working([DOCS])
    const attached: AttachedInstance[] = [SHOP]
    const here: unknown[] = []
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        attached: async () => attached,
        news: async (_at, _place, given) => (
          here.push(await given.here()),
          news(4, [change('c4')])
        ),
      }),
    )
    expect(await bringIn(w.access, running())).toBe('nothing')
    expect((await w.read()).heardPlaces).toBeUndefined()
    attached.push(DOCS)
    expect(await bringIn(w.access, running())).toBe('told')
    expect(here).toEqual([null, DOCS])
  })

  it('asks what is attached only where something changed, and nothing at all of a session that touched no file', async () => {
    const attached = async () => {
      throw new Error('not to be asked')
    }
    const w = await working()
    const quiet = createOthersChanged(portsOf(w, { attached }))
    expect(await quiet.bringIn(w.access, running())).toBe('nothing')
    const none = await working([])
    const asked = async () => {
      throw new Error('not to be asked')
    }
    const untouched = createOthersChanged(portsOf(none, { attached, news: asked }))
    expect(await untouched.bringIn(none.access, running())).toBe('nothing')
  })

  it('keeps a place for each instance, and names the workspace where several are attached', async () => {
    const w = await working([SHOP, DOCS])
    let texts: string[] = []
    const facts: Extract<ProducerFact, { kind: 'others-changed' }>[] = []
    const ports = portsOf(w, {
      attached: async () => [SHOP, DOCS],
      news: async (_at, { instance }, { after }) =>
        after !== null
          ? news(after, [])
          : instance === SHOP.instance
            ? news(4, [change('c4')])
            : news(9, [change('d9')]),
      receive:
        async () =>
        ({ fact }) => {
          if (fact.kind === 'others-changed') facts.push(fact)
          return w.receive(fact)
        },
    })
    const { bringIn } = createOthersChanged(ports)
    expect(await bringIn(w.access, running())).toBe('told')
    expect(await bringIn(w.access, running())).toBe('nothing')
    texts = facts.flatMap(({ reminder }) =>
      (reminder?.blocks ?? []).flatMap(block => ('text' in block ? [block.text] : [])),
    )
    expect(texts).toHaveLength(1)
    expect(texts[0]).toContain('- shop: cart.ts, changed by the person you work for: line 10:')
    expect(texts[0]).toContain('- docs: cart.ts, changed by the person you work for: line 10:')
    expect(facts[0]?.changes.map(({ id, name, by, files }) => [id, name, by.kind, files])).toEqual([
      [
        'c4',
        'shop',
        'person',
        [{ path: 'cart.ts', how: 'changed', lines: [{ start: 9, count: 1 }] }],
      ],
      [
        'd9',
        'docs',
        'person',
        [{ path: 'cart.ts', how: 'changed', lines: [{ start: 9, count: 1 }] }],
      ],
    ])
    expect((await w.read()).heardPlaces).toMatchObject([
      { instance: 'wsi_1', position: 4 },
      { instance: 'wsi_2', position: 9 },
    ])
  })

  it('does not hold a step past the limit, and what comes later is told once to whoever asks next', async () => {
    const w = await working()
    const slow = Promise.withResolvers<NewsOfInstance>()
    let isOver = false
    const asked: (number | null)[] = []
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: async (_at, _here, { after }) => {
          asked.push(after)
          return slow.promise
        },
        pause: async () => {
          if (isOver) await new Promise(() => undefined)
        },
      }),
    )
    expect(await bringIn(w.access, running())).toBe('not-asked')
    expect((await w.read()).heardPlaces).toBeUndefined()
    isOver = true
    const next = bringIn(w.access, running())
    slow.resolve(news(4, [change('c4')]))
    expect(await next).toBe('told')
    expect(asked).toEqual([null])
    expect((await w.read()).pending.filter(input => input.startsWith('oc_'))).toHaveLength(1)
  })

  it('answers told once the reminder was handed to the round, for only then the step takes it', async () => {
    const w = await working()
    let checks = 0
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: async () => news(4, [change('c4')]),
        async readWork() {
          const work = await w.read()
          return { ok: { ...work, handed: checks < 2 ? [] : work.pending } }
        },
        async pause(ms, signal) {
          if (ms === 10) checks += 1
          else await new Promise(resolve => signal.addEventListener('abort', resolve))
        },
      }),
    )
    expect(await bringIn(w.access, running())).toBe('told')
    expect(checks).toBe(2)
  })

  it('reads how long it may take only once it took a while, and counts all of it', async () => {
    const w = await working()
    const unread = () => Promise.reject(new Error('not to be read'))
    const quick = createOthersChanged(portsOf(w, { limitMs: unread }))
    expect(await quick.bringIn(w.access, running())).toBe('nothing')

    const paused: number[] = []
    const clock = { now: 100 }
    const never = createOthersChanged(
      portsOf(w, {
        news: () => new Promise(() => undefined),
        now: () => clock.now,
        limitMs: async () => ((clock.now += 400), 5_000),
        async pause(ms) {
          paused.push(ms)
          if (ms === 3_000) await new Promise(() => undefined)
          clock.now += ms
        },
      }),
    )
    expect(await never.bringIn(w.access, running())).toBe('not-asked')
    expect(paused).toEqual([1_000, 3_000, 3_600])
  })

  it('holds up nothing and moves no place where it cannot be told', async () => {
    const w = await working()
    for (const over of [
      { news: async () => null },
      { attached: async () => null },
      { readWork: async () => fail({ kind: 'unavailable', owner: 'x', diagnostic: 'x' }) },
      { receive: async () => null, news: async () => news(4, [change('c4')]) },
      { news: async () => Promise.reject(new Error('broken')) },
    ] as Partial<OthersChangedPorts<string>>[]) {
      const answer = await createOthersChanged(portsOf(w, over)).bringIn(w.access, running())
      expect(answer === 'told').toBe(false)
    }
    expect((await w.read()).heardPlaces).toBeUndefined()
  })

  it('puts the place alone into the log only once it is far behind', async () => {
    const w = await working()
    const answers = [news(4, [change('c4')]), news(100, []), news(300, []), news(300, [])]
    const after: (number | null)[] = []
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: async (_at, _here, given) => {
          after.push(given.after)
          return answers.shift() ?? news(300, [])
        },
      }),
    )
    const places: (number | undefined)[] = []
    for (let step = 0; step < 4; step += 1) {
      await bringIn(w.access, running())
      places.push((await w.read()).heardPlaces?.[0]?.position)
    }
    expect(after).toEqual([null, 4, 100, 300])
    expect(places).toEqual([4, 4, 300, 300])
  })
})

/** A file a program writes to at every ask, and no record tells of it. */
const written = (version: string, { knownMs }: Readonly<{ knownMs: number }>): NewsOfInstance => ({
  position: 0,
  changes: [
    change(`found:cart.ts:${knownMs}:${version}`, {
      by: { kind: 'unknown' },
      files: [{ path: 'cart.ts', how: 'changed', from: null, version, lines: null }],
    }),
  ],
  found: [
    {
      path: 'cart.ts',
      from: null,
      version,
      stamp: { sizeBytes: 1, modifiedMs: 1 },
      isGone: false,
      isCompared: true,
    },
  ],
})

describe('a file that changes and no record tells of it', () => {
  it('is told of each time, though it comes back to what it was before and the clock stands still', async () => {
    const w = await working()
    const lines: string[] = []
    let version = ''
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: async (_at, _place, { files: [file] }) =>
          file!.version === version ? news(0, []) : written(version, file!),
        warn: line => void lines.push(line),
      }),
    )
    for (version of ['B', 'A', 'B', 'A', 'B']) {
      expect(await bringIn(w.access, running())).toBe('told')
      expect(await bringIn(w.access, running())).toBe('nothing')
    }
    expect((await w.read()).pending.filter(input => input.startsWith('oc_'))).toHaveLength(5)
    expect(lines).toEqual([])
  })

  it('makes the end of a round wait once; what comes after goes with the next round, and what is on record always counts', async () => {
    const w = await working()
    let run = 'run-1'
    let made = 0
    let isRecorded = false
    const asked: boolean[] = []
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        async readWork() {
          const work = await w.read()
          if (work.run.kind !== 'active') throw new Error('no run')
          return { ok: { ...work, handed: work.pending, run: { ...work.run, run: run as never } } }
        },
        async news(_at, _place, { files: [file] }) {
          asked.push(file!.onlyRecorded === true)
          made += 1
          const { position, changes, found } = written(`v${made}`, file!)
          const recorded = isRecorded ? [change(`c${made}`)] : []
          return file!.onlyRecorded === true
            ? { ...news(position, recorded), position }
            : { position, found, changes: [...recorded, ...changes] }
        },
      }),
    )
    const end = () => bringIn(w.access, running(), 'end')
    expect(await end()).toBe('told')
    expect(await bringIn(w.access, running())).toBe('told')
    expect(await end()).toBe('nothing')
    isRecorded = true
    expect(await end()).toBe('told')
    isRecorded = false
    expect(await end()).toBe('nothing')
    run = 'run-2'
    expect(await end()).toBe('told')
    expect(asked).toEqual([false, false, true, true, true, false])
  })

  it('makes it wait once more for another file', async () => {
    const w = await working([SHOP, DOCS])
    let changing: AttachedInstance = SHOP
    let made = 0
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        attached: async () => [SHOP, DOCS],
        news: async (_at, { instance }, { files: [file] }) =>
          instance !== changing.instance || file!.onlyRecorded === true
            ? news(0, [])
            : written(`v${(made += 1)}`, file!),
      }),
    )
    const end = () => bringIn(w.access, running(), 'end')
    expect(await end()).toBe('told')
    expect(await end()).toBe('nothing')
    changing = DOCS
    expect(await end()).toBe('told')
    expect(await end()).toBe('nothing')
  })

  it('does not make it wait again when the end joins an ask that was under way before a step', async () => {
    const w = await working()
    const came: PromiseWithResolvers<NewsOfInstance>[] = []
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: (_at, _place, { files: [file] }) => {
          const next = Promise.withResolvers<NewsOfInstance>()
          came.push(next)
          return next.promise.then(({ changes }) => written(changes[0]!.id, file!))
        },
      }),
    )
    for (const [version, answer] of [
      ['B', 'told'],
      ['C', 'nothing'],
    ] as const) {
      const step = bringIn(w.access, running())
      const end = bringIn(w.access, running(), 'end')
      await expect.poll(() => came.length).toBe(1)
      came.pop()!.resolve(news(0, [change(version)]))
      expect([await step, await end]).toEqual(['told', answer])
    }
  })
})

it('goes on asking about a file that was moved, by its new name, and says of one put back that it is there again', async () => {
  const w = await working()
  const facts: Extract<ProducerFact, { kind: 'others-changed' }>[] = []
  const asked: string[][] = []
  const stamp = { sizeBytes: 1, modifiedMs: 1 }
  const moved = {
    path: 'shop.ts',
    how: 'moved',
    from: 'cart.ts',
    version: null,
    lines: null,
  } as const
  const returned = {
    ...moved,
    path: 'cart.ts',
    how: 'returned',
    from: null,
    version: 'v2',
  } as const
  const { bringIn } = createOthersChanged(
    portsOf(w, {
      news: async (_at, _place, { files }) => {
        asked.push(files.map(({ path }) => path))
        return {
          position: 4,
          changes: files.length > 1 ? [] : [change('c4', { files: [moved, returned] })],
          found: [
            { path: 'cart.ts', from: null, version: 'v2', stamp, isGone: false, isCompared: false },
            {
              path: 'shop.ts',
              from: 'cart.ts',
              version: 'v0',
              stamp,
              isGone: false,
              isCompared: false,
            },
          ],
        }
      },
      receive:
        async () =>
        ({ fact }) => {
          if (fact.kind === 'others-changed') facts.push(fact)
          return w.receive(fact)
        },
    }),
  )
  expect(await bringIn(w.access, running())).toBe('told')
  expect(await bringIn(w.access, running())).toBe('nothing')
  expect(asked).toEqual([['cart.ts'], ['cart.ts', 'shop.ts']])
  expect(facts[0]?.changes[0]?.files).toEqual([
    { path: 'shop.ts', how: 'moved', from: 'cart.ts', lines: null },
    { path: 'cart.ts', how: 'returned', version: 'v2', lines: null },
  ])
  expect(JSON.stringify(facts[0]?.reminder)).toContain(
    '- cart.ts, which was gone, was put there again by the person you work for: read it again.',
  )
})

describe('an ask that never comes back', () => {
  it('is waited for by one more ask and then no longer', async () => {
    const w = await working()
    let asks = 0
    let isInTime = false
    const { bringIn } = createOthersChanged(
      portsOf(w, {
        news: async () =>
          (asks += 1) === 1 ? new Promise(() => undefined) : news(4, [change('c4')]),
        pause: async (ms, signal) => {
          if (isInTime) await new Promise(resolve => signal.addEventListener('abort', resolve))
        },
      }),
    )
    expect(await bringIn(w.access, running())).toBe('not-asked')
    expect(await bringIn(w.access, running())).toBe('not-asked')
    expect(asks).toBe(1)
    isInTime = true
    expect(await bringIn(w.access, running())).toBe('told')
  })

  it.each(['what changed', 'the session'] as const)(
    'tells nothing once it wakes up, where a later one told how the file is by then: it waited for %s',
    async waited => {
      const w = await working()
      const woken = Promise.withResolvers<void>()
      let [version, asks, isInTime] = ['A', 0, true]
      const holds = async (what: typeof waited) => {
        if (waited === what && asks === 2) await woken.promise
      }
      const { bringIn } = createOthersChanged(
        portsOf(w, {
          news: async (_at, _place, { files: [file] }) => {
            const found = file!.version === version ? news(0, []) : written(version, file!)
            asks += 1
            await holds('what changed')
            return found
          },
          receive: async () => {
            await holds('the session')
            return ({ fact }) => w.receive(fact)
          },
          pause: async (_ms, signal) => {
            if (isInTime) await new Promise(resolve => signal.addEventListener('abort', resolve))
          },
        }),
      )
      expect(await bringIn(w.access, running())).toBe('told')
      ;[version, isInTime] = ['B', false]
      expect(await bringIn(w.access, running())).toBe('not-asked')
      expect(await bringIn(w.access, running())).toBe('not-asked')
      ;[version, isInTime] = ['C', true]
      expect(await bringIn(w.access, running())).toBe('told')
      woken.resolve()
      for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
      const { pending, touchedFiles } = await w.read()
      expect(pending.filter(input => input.startsWith('oc_'))).toHaveLength(2)
      expect(touchedFiles?.map(({ told }) => told?.version)).toEqual(['C'])
      expect(await bringIn(w.access, running())).toBe('nothing')
    },
  )

  it('holds up nobody who is told to stop, and leaves nothing on the signal it was given', async () => {
    const w = await working()
    const cancel = new AbortController()
    const on = new Set<unknown>()
    const { signal } = cancel
    const [add, remove] = [signal.addEventListener, signal.removeEventListener]
    Object.assign(signal, {
      addEventListener: (...args: Parameters<typeof add>) => {
        on.add(args[1])
        add.apply(signal, args)
      },
      removeEventListener: (...args: Parameters<typeof remove>) => {
        on.delete(args[1])
        remove.apply(signal, args)
      },
    })
    const quick = createOthersChanged(portsOf(w))
    expect(await quick.bringIn(w.access, signal)).toBe('nothing')
    expect(on.size).toBe(0)
    const never = createOthersChanged(portsOf(w, { news: () => new Promise(() => undefined) }))
    const asked = never.bringIn(w.access, signal)
    cancel.abort()
    expect(await asked).toBe('not-asked')
  })
})

it('tells every change that comes while it works, and none twice, wherever the process stops', async () => {
  const step = constantFrom('change', 'ask', 'stop', 'lost-before', 'lost-after')
  await property(
    asyncProperty(array(step, { maxLength: 16 }), async steps => {
      const w = await working()
      const made: string[] = []
      const said: string[] = []
      let way: string = 'ask'
      const ports = portsOf(w, {
        news: async (_at, _here, { after }) =>
          news(
            made.length,
            made.slice(after ?? 0).map(id => change(id)),
          ),
        receive:
          async () =>
          async ({ fact }) => {
            const lost = fail({ kind: 'unavailable', owner: 'x', diagnostic: 'gone' } as const)
            if (way === 'lost-before') return lost
            const answer = await w.receive(fact)
            if ('ok' in answer && !answer.ok.recovered && fact.kind === 'others-changed')
              said.push(...fact.changes.map(({ id }) => id))
            return way === 'lost-after' ? lost : answer
          },
      })
      let othersChanged = createOthersChanged(ports)
      for (way of [...steps, 'ask']) {
        if (way === 'change') made.push(`c${made.length}`)
        else if (way === 'stop') othersChanged = createOthersChanged(ports)
        else await othersChanged.bringIn(w.access, running())
        const place = (await w.read()).heardPlaces?.[0]?.position ?? 0
        expect(said).toEqual(made.slice(0, place))
      }
      expect(said).toEqual(made)
    }),
    { numRuns: 60 },
  )
})

it('tells how a file is that no record tells of, and never goes back to how it was, whichever ask wakes up when', async () => {
  const step = constantFrom('write', 'ask', 'hang', 'hang', 'wake first', 'wake last')
  let overtaken = 0
  await property(
    asyncProperty(array(step, { maxLength: 16, size: 'max' }), async steps => {
      const w = await working()
      const said: number[] = []
      const asleep: (() => void)[] = []
      let [version, isHanging] = [1, false]
      const sleeps = () =>
        isHanging ? new Promise<void>(resolve => void asleep.push(resolve)) : Promise.resolve()
      const { bringIn } = createOthersChanged(
        portsOf(w, {
          news: async (_at, _place, { files: [file] }) => {
            const now = String(version)
            const found = file!.version === now ? news(0, []) : written(now, file!)
            if (version % 2 === 0) await sleeps()
            return found
          },
          async receive() {
            await sleeps()
            return async ({ fact }) => {
              const answer = await w.receive(fact)
              if (fact.kind !== 'others-changed') return answer
              if ('ok' in answer && !answer.ok.recovered)
                said.push(...fact.changes.map(({ files }) => Number(files[0]!.version)))
              else if ('failure' in answer) overtaken += 1
              return answer
            }
          },
          pause: async (_ms, signal) => {
            if (!isHanging) await new Promise(resolve => signal.addEventListener('abort', resolve))
          },
        }),
      )
      const turns = async () => {
        for (let turn = 0; turn < 40; turn += 1) await Promise.resolve()
      }
      for (const one of [...steps, 'wake all', 'ask'] as const) {
        if (one === 'write') version += 1
        else if (one === 'wake first') asleep.shift()?.()
        else if (one === 'wake last') asleep.pop()?.()
        else if (one === 'wake all') for (const wake of asleep.splice(0)) wake()
        else {
          isHanging = one === 'hang'
          for (let ask = 0; ask < 2; ask += 1) await bringIn(w.access, running())
          isHanging = false
        }
        await turns()
      }
      expect(said).toEqual([...new Set(said)].toSorted((left, right) => left - right))
      expect(said.at(-1)).toBe(version)
    }),
    { numRuns: 300 },
  )
  expect(overtaken).toBeGreaterThan(0)
})
