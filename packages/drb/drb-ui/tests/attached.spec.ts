import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAttached, type AttachedAsked } from '../src/model/attached.ts'
import { scriptedClient, type Script } from './fixtures/fake-client.ts'
import { refusal, TENANT } from './fixtures/samples.ts'

afterEach(() => vi.restoreAllMocks())

const ref = (name: string, more: object = {}) => ({
  kind: 'workspace',
  identity: `wsp_${name}`,
  scope: { instance: `wsi_${name}`, ...more },
})
const place = (name: string, more: object = {}) => ({
  ref: ref(name),
  name,
  role: { name, purpose: '' },
  main: false,
  readonly: false,
  writable: true,
  brought: null,
  standing: { state: 'usable', directory: `/srv/${name}` },
  ...more,
})
const SEEN = { kind: 'drb', drb: 'drb_1', revision: 3 } as const
const attached = (more: object = {}) => ({ seen: SEEN, drb: null, places: [], held: [], ...more })
const answer = (more: object = {}) => ({
  changed: true,
  along: [],
  unfinished: [],
  freed: [],
  still: [],
  attached: null,
  ...more,
})
const on = (script: Script) => {
  const fake = scriptedClient(script)
  return { ...fake, kept: createAttached(fake.client) }
}
const reading = (body: object | null) =>
  on({ attached: () => ({ outcome: 'succeeded', body: answer({ attached: body }) }) })
const SHOP = { kind: 'workspace', workspace: 'wsp_shop', instance: 'wsi_shop' } as const
const asked = (more: Partial<AttachedAsked>): AttachedAsked => ({
  request: 'request-1',
  seen: SEEN,
  change: { kind: 'attach', resource: SHOP },
  way: null,
  frees: [],
  ...more,
})

describe('what is attached to a session', () => {
  it('tells each place as whoever draws it needs it: one key whether or not it is marked, and only a directory when it is one', async () => {
    const drb = { drb: 'drb_1', title: 'shop、docs', named: false }
    const { kept, last } = reading(
      attached({
        drb,
        places: [
          place('shop', { main: true }),
          place('docs', {
            ref: ref('docs', { directory: 'guide', readonly: true }),
            readonly: true,
            writable: false,
          }),
        ],
        held: [
          { mark: 'm1', name: 'old', directories: ['/srv/old'], attached: false },
          { mark: 'm2', name: 'was', directories: [], attached: false, ref: ref('was') },
        ],
      }),
    )
    const read = await kept.read(TENANT, 'ses_a')
    expect(last('attached')).toEqual({ tenant: expect.anything(), session: 'ses_a' })
    if (read.kind !== 'read') throw new Error('not read')
    expect(read.here).toMatchObject({
      seen: SEEN,
      drb,
      places: [
        {
          at: { workspace: 'wsp_shop', instance: 'wsi_shop', subdirectory: null },
          standing: { kind: 'usable', directory: '/srv/shop' },
        },
        { at: { workspace: 'wsp_docs', subdirectory: 'guide' }, readonly: true, writable: false },
      ],
      held: [
        { mark: 'm1', attached: false, why: null, instead: null, ref: null },
        { mark: 'm2', ref: { kind: 'workspace', identity: 'wsp_was' } },
      ],
    })
    const unmarked = reading(
      attached({ places: [place('docs', { ref: ref('docs', { directory: 'guide' }) })] }),
    )
    const again = await unmarked.kept.read(TENANT, 'ses_a')
    if (again.kind !== 'read') throw new Error('not read')
    expect(again.here.places[0]?.key).toBe(read.here.places[1]?.key)
    expect(again.here.places[0]?.key).not.toBe(read.here.places[0]?.key)
  })

  it.each([
    ['missing', 'the instance is not available: missing', 'unusable', '它的目录不在了'],
    [
      'missing',
      'the instance is not available: not-found; make the instance available again, or name another instance of the workspace',
      'unusable',
      '它的目录不在了',
    ],
    ['missing', 'the instance is not available: replaced', 'unusable', '那里已经换成了别的目录'],
    ['missing', 'the instance is not available: no-access', 'unusable', '服务没有读它的权限'],
    ['missing', 'the instance is not available: odd-code', 'unusable', '给了原因，这里认不出'],
    [
      'unavailable',
      'no such workspace instance, or you may not see it',
      'unusable',
      '找不到，或者没有在它里面工作的权限',
    ],
    [
      'unavailable',
      '/srv/目录/x goes through a link, which is not followed; it leads to /srv/y: attach that one',
      'unusable',
      '它的路径经过一个链接，这里不跟进去。它指向 /srv/y，可以挂那一个',
    ],
    [
      'unavailable',
      '/srv/目录/x goes through a link, which is not followed',
      'unusable',
      '它的路径经过一个链接，这里不跟进去',
    ],
    [
      'unavailable',
      'the DRB it is in was released, so it gives nothing here; hold it in a DRB that is in use',
      'unusable',
      '它所在的那份 DRB 已经释放',
    ],
    [
      'unavailable',
      'this DRB is no longer there; take it out of the DRB that holds it',
      'unusable',
      '那份 DRB 已经不在了',
    ],
    ['unavailable', '目录不在了', 'unusable', '目录不在了'],
    ['unavailable', '', 'unusable', '原因没有给出'],
    ['unread', 'the workspace could not be asked: 目录 threw', 'unread', '现在问不到它'],
    ['unread', 'it says it is ready and gave no directory', 'unread', '它没有给出目录'],
    ['unread', 'it threw', 'unread', '给了原因，这里认不出'],
  ])(
    'one %s says why in words for a person, never those for the model',
    async (state, reason, kind, said) => {
      const { kept } = reading(
        attached({ places: [place('shop', { standing: { state, reason } })] }),
      )
      expect(await kept.read(TENANT, 'ses_a')).toMatchObject({
        here: { places: [{ standing: { kind, reason: said } }] },
      })
    },
  )

  it('what cannot be read is not told as nothing', async () => {
    expect(await reading(null).kept.read(TENANT, 'ses_a')).toEqual({
      kind: 'unreadable',
      reason: '现在读不出',
    })
    const away = on({ attached: () => ({ outcome: 'unavailable' }) })
    expect(await away.kept.read(TENANT, 'ses_a')).toEqual({
      kind: 'unreadable',
      reason: '连不上服务',
    })
  })
})

describe('each change of it', () => {
  const kept = { key: 'k', ref: { kind: 'workspace', identity: 'wsp_docs' } } as const
  it.each([
    ['attach', { kind: 'attach', resource: SHOP }, { readonly: false }],
    ['replace', { kind: 'replace', resource: SHOP }, { readonly: false }],
    ['detach', { kind: 'detach', place: kept }, {}],
    ['make-main', { kind: 'make-main', place: kept }, {}],
    ['set-read-only', { kind: 'set-read-only', place: kept, readonly: true }, { readonly: true }],
  ] as const)(
    '%s goes with the request, the version seen and the marks let go of',
    async (name, change, more) => {
      const fake = on({ [name]: () => ({ outcome: 'succeeded', body: answer() }) })
      expect(
        await fake.kept.change(TENANT, 'ses_a', asked({ change, way: 'copy', frees: ['m1'] })),
      ).toEqual({ kind: 'done', unfinished: [], still: [] })
      expect(fake.last(name)).toEqual({
        tenant: expect.anything(),
        session: 'ses_a',
        controlId: 'request-1',
        seen: SEEN,
        what: 'place' in change ? kept.ref : expect.objectContaining({ identity: 'wsp_shop' }),
        way: 'copy',
        frees: ['m1'],
        ...more,
      })
    },
  )

  it('a DRB is attached by what it is; with no way said and no mark, neither is sent', async () => {
    const fake = on({ attach: () => ({ outcome: 'succeeded', body: answer() }) })
    const change = { kind: 'attach', resource: { kind: 'drb', drb: 'drb_2' } } as const
    await fake.kept.change(TENANT, 'ses_a', asked({ change }))
    const body = fake.last('attach')
    expect(body.what).toEqual({ kind: 'drb', identity: 'drb_2' })
    expect(Object.keys(body)).not.toContain('way')
    expect(Object.keys(body)).not.toContain('frees')
  })

  it('what is left for the person to know comes with it', async () => {
    const still = [{ place: 'docs', mark: 'm1', marked: 'docs', why: '这是源' }]
    const fake = on({
      attach: () => ({
        outcome: 'succeeded',
        body: answer({ unfinished: ['还有 3 个文件没合'], still }),
      }),
    })
    expect(await fake.kept.change(TENANT, 'ses_a', asked({}))).toEqual({
      kind: 'done',
      unfinished: ['还有 3 个文件没合'],
      still: [{ place: 'docs', marked: 'docs', why: '这是源', instead: null }],
    })
  })

  it.each([
    ['done', { outcome: 'succeeded', body: answer({ attached: attached() }) }],
    ['changed', { outcome: 'conflict', body: { kind: 'changed', attached: attached() } }],
    [
      'shared',
      { outcome: 'conflict', body: { kind: 'shared', sessions: ['ses_b'], attached: attached() } },
    ],
  ])('%s: what is attached now comes with it, so it need not be read', async (kind, wire) => {
    const fake = on({ attach: () => wire })
    expect(await fake.kept.change(TENANT, 'ses_a', asked({}))).toMatchObject({
      kind,
      here: { seen: SEEN, places: [], held: [] },
    })
  })

  const refused = (code: string, reason: string) => ({
    outcome: 'invalid',
    body: refusal(code, reason, 'do something'),
  })
  it.each([
    [{ outcome: 'conflict', body: { kind: 'changed', attached: null } }, { kind: 'changed' }],
    [
      { outcome: 'conflict', body: { kind: 'shared', sessions: ['ses_b'], attached: null } },
      { kind: 'shared', sessions: ['ses_b'] },
    ],
    [{ outcome: 'unknown' }, { kind: 'unknown' }],
    [{ outcome: 'uncertain' }, { kind: 'unknown' }],
    [
      refused('inside-another', 'that comes from the DRB drb_2'),
      { kind: 'refused', text: '它是里层的 DRB 带来的，要去那一份里改' },
    ],
    [refused('odd', 'something odd'), { kind: 'refused', text: '给了原因，这里认不出' }],
    [refused('odd', ''), { kind: 'refused', text: '原因没有给出' }],
    [
      refused('cannot-be-used', 'it cannot be used now: the instance is not available: missing'),
      { kind: 'refused', text: '现在用不了：它的目录不在了' },
    ],
    [
      refused('cannot-be-used', '/srv/目录 goes through a link, which is not followed'),
      { kind: 'refused', text: '现在用不了：它的路径经过一个链接，这里不跟进去' },
    ],
    [
      refused('refused-by-consumer', 'the session answered archived'),
      { kind: 'refused', text: '会话已归档' },
    ],
    [
      refused('refused-by-consumer', 'the session answered frozen'),
      { kind: 'refused', text: '会话已冻结' },
    ],
    [
      refused('refused-by-consumer', 'the session answered denied'),
      { kind: 'refused', text: '没有权限' },
    ],
    [
      refused('refused-by-consumer', 'the session answered invalid'),
      { kind: 'refused', text: '会话没有接受' },
    ],
    [refused('changed-since', 'x'), { kind: 'refused', text: '刚才别处改过，再看一眼' }],
    [
      refused('released', 'this DRB was released: nothing is done through it any more'),
      { kind: 'refused', text: '这份 DRB 已经释放' },
    ],
    [refused('cycle', 'x'), { kind: 'refused', text: '这样挂会绕成一个圈' }],
    [refused('unknown-kind', 'x'), { kind: 'refused', text: '这里认不出这一类东西' }],
    [refused('invalid-operation', 'x'), { kind: 'refused', text: '服务认不出这次的请求' }],
    [refused('odd', '目录太深'), { kind: 'refused', text: '目录太深' }],
    [{ outcome: 'basis-unavailable' }, { kind: 'refused', text: '服务暂时不可用，稍后再试' }],
    [{ outcome: 'unavailable' }, { kind: 'refused', text: '连不上服务' }],
  ])('%j is told as %j', async (wire, told) => {
    const fake = on({})
    vi.spyOn(fake.client, 'attach').mockResolvedValue(wire as never)
    expect(await fake.kept.change(TENANT, 'ses_a', asked({}))).toEqual(told)
  })

  it('one that never left was not done', async () => {
    expect(await on({}).kept.change(TENANT, 'ses_a', asked({}))).toEqual({
      kind: 'refused',
      text: '请求没有发出',
    })
  })
})

describe('what a new session starts with', () => {
  const ITEMS = [
    { workspace: 'wsp_shop', instance: 'wsi_shop', name: 'shop' },
    {
      workspace: 'wsp_docs',
      instance: 'wsi_docs',
      name: 'guide',
      subdirectory: 'guide',
      readonly: true,
    },
    { drb: 'drb_2', name: '草稿' },
  ] as const
  const start = async (wire: object) => {
    const fake = on({})
    const call = vi.spyOn(fake.client, 'for-new-session').mockResolvedValue(wire as never)
    return {
      told: await fake.kept.forNew(TENANT, 'create-1', ITEMS),
      sent: call.mock.calls[0]?.[0],
    }
  }
  const invalid = (code: string, more: object = {}) => ({
    outcome: 'invalid',
    body: { ...refusal(code, 'for the model', 'x'), ...more },
  })

  it('goes under the id of the session to be made, in their order, each as it was', async () => {
    const fake = on({
      'for-new-session': () => ({ outcome: 'succeeded', body: { drb: 'drb_new' } }),
    })
    expect(await fake.kept.forNew(TENANT, 'create-1', ITEMS)).toEqual({
      kind: 'ready',
      drb: 'drb_new',
    })
    const scope = (entries: Record<string, string>) => ({
      kind: 'object',
      entries: Object.entries(entries).map(([key, value]) => ({
        key,
        value: { kind: 'string', value },
      })),
    })
    expect(fake.last('for-new-session')).toEqual({
      tenant: expect.anything(),
      createCallId: 'create-1',
      places: [
        {
          what: { kind: 'workspace', identity: 'wsp_shop', scope: scope({ instance: 'wsi_shop' }) },
          readonly: false,
        },
        {
          what: {
            kind: 'workspace',
            identity: 'wsp_docs',
            scope: scope({ instance: 'wsi_docs', directory: 'guide' }),
          },
          readonly: true,
        },
        { what: { kind: 'drb', identity: 'drb_2' }, readonly: false },
      ],
    })
  })

  it.each([
    [
      { outcome: 'no-change', body: { drb: 'drb_new' } },
      { kind: 'ready', drb: 'drb_new' },
    ],
    [{ outcome: 'unknown' }, { kind: 'unknown' }],
    [{ outcome: 'uncertain' }, { kind: 'unknown' }],
    [
      invalid('request-conflict'),
      { kind: 'refused', places: [], text: '这次的请求和之前的对不上，再做一次' },
    ],
    [invalid('nothing-to-attach'), { kind: 'refused', places: [], text: '没有给出要挂哪一个' }],
    [
      { outcome: 'basis-unavailable' },
      { kind: 'refused', places: [], text: '服务暂时不可用，稍后再试' },
    ],
    [{ outcome: 'denied' }, { kind: 'refused', places: [], text: '没有权限，或登录已失效' }],
  ])('%j is told as %j', async (wire, told) => {
    expect((await start(wire)).told).toEqual(told)
  })

  it.each([
    ['member-not-found', '找不到，或者没有在它里面工作的权限', false],
    ['cannot-be-used', '现在用不了', false],
    ['cannot-be-told', '现在核实不了，不等于用不了', true],
    ['released', '已经释放了', false],
    ['not-found', '找不到，或者没有在它里面工作的权限', false],
    ['no-directory', '不是一个能挂的地方', false],
    ['unknown-kind', '不是一个能挂的地方', false],
    ['attached-otherwise', '带了两遍，一遍只读、一遍能写', false],
    ['cycle', '这样挂会绕成一个圈', false],
    ['odd', '给了原因，这里认不出', false],
  ])('one that is %s says so, by where it is in the list', async (code, reason, untold) => {
    const places = [{ at: 1, code, reason: 'for the model', next: 'x' }]
    expect((await start(invalid('places-refused', { places }))).told).toMatchObject({
      kind: 'refused',
      places: [{ at: 1, reason, untold }],
    })
  })

  it.each([
    ['cannot-be-used', '目录不在了', '现在用不了：目录不在了'],
    [
      'cannot-be-used',
      'it cannot be used now: the instance is not available: gone',
      '现在用不了：这个工作区已经不在了',
    ],
    [
      'cannot-be-told',
      'it cannot be told now: the workspace could not be asked: 数据库断了',
      '现在核实不了，不等于用不了：现在问不到它',
    ],
    [
      'cannot-be-told',
      'member 1 "店 (旧)" (workspace) cannot be checked now: the workspace could not be asked: x',
      '现在核实不了，不等于用不了：现在问不到它',
    ],
  ])('%s because %s: the reason is said with it', async (code, reason, said) => {
    const places = [{ at: 0, code, reason, next: 'x' }]
    expect((await start(invalid('places-refused', { places }))).told).toMatchObject({
      places: [{ reason: said }],
    })
  })
})

it('says when it may have changed, until nobody listens', async () => {
  const fake = on({})
  let heard = 0
  const stop = fake.kept.watch(TENANT, () => (heard += 1))
  fake.change()
  await vi.waitFor(() => expect(heard).toBe(1))
  stop()
  fake.change()
  await new Promise(resolve => setTimeout(resolve, 5))
  expect(heard).toBe(1)
})

it.each(['ends', 'throws'])(
  'an observation that %s is opened again, each time after a longer pause, until nobody listens',
  async how => {
    vi.useFakeTimers()
    try {
      const opened: AbortSignal[] = []
      const changed = async function* (_open: unknown, { signal }: { signal: AbortSignal }) {
        opened.push(signal)
        if (opened.length === 3) yield { kind: 'changed' as const }
        if (how === 'throws') throw new Error('gone')
        return 'unavailable'
      }
      let heard = 0
      const client = { observe: { changed } } as unknown as Parameters<typeof createAttached>[0]
      const stop = createAttached(client).watch(TENANT, () => (heard += 1))
      const after = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms)
        return [opened.length, heard]
      }
      expect(await after(0)).toEqual([1, 0])
      expect(await after(999)).toEqual([1, 0])
      expect(await after(1)).toEqual([2, 0])
      expect(await after(1999)).toEqual([2, 0])
      expect(await after(1)).toEqual([3, 1])
      expect(await after(1000)).toEqual([4, 1])
      stop()
      expect(opened.at(-1)?.aborted).toBe(true)
      expect(await after(60_000)).toEqual([4, 1])
    } finally {
      vi.useRealTimers()
    }
  },
)

describe('a server older than several attached', () => {
  const ask = async (peer: number | undefined, outcome: string) => {
    const fake = on({})
    vi.spyOn(fake.client, 'attached').mockResolvedValue({ outcome } as never)
    const kept = createAttached(fake.client, () => peer)
    const before = kept.several()
    await kept.read(TENANT, 'ses_a')
    return [before, kept.several()]
  }

  it.each([
    [5, 'unavailable', [false, false]],
    [6, 'unavailable', [true, true]],
    [7, 'unavailable', [true, true]],
    [undefined, 'unavailable', [true, true]],
    [undefined, 'protocol-rejected', [true, false]],
    [6, 'protocol-rejected', [true, true]],
  ])('at revision %s, answering %s: %j', async (peer, outcome, told) => {
    expect(await ask(peer, outcome)).toEqual(told)
  })

  it('that said nothing of its revision and refused what it does not know is known by the first refusal of a new session too', async () => {
    const fake = on({})
    vi.spyOn(fake.client, 'for-new-session').mockResolvedValue({
      outcome: 'protocol-rejected',
    } as never)
    expect(await fake.kept.forNew(TENANT, 'create-1', [{ drb: 'drb_2', name: '草稿' }])).toEqual({
      kind: 'refused',
      places: [],
      text: '这个服务端还不支持一个会话挂几个工作区',
    })
    expect(fake.kept.several()).toBe(false)
  })
})
