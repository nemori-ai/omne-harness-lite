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
        held: [{ mark: 'm1', name: 'old', directories: ['/srv/old'], attached: false }],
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
      held: [{ mark: 'm1', attached: false, why: null, instead: null }],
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
    ['missing', 'the instance is not available: gone', 'unusable', '现在用不了'],
    ['unavailable', '目录不在了', 'unusable', '目录不在了'],
    ['unread', 'it threw', 'unread', '现在读不出它在哪'],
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
    [refused('odd', 'something odd'), { kind: 'refused', text: '这次没有做成' }],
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
