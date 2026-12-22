import type { TenantId } from '@omne-harness/legal-identity'
import { fail, type Outcome, succeed } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import { createSessionCommandSource } from '../src/commands.ts'

const tenant = { name: 'TenantId' } as unknown as TenantId
const asker = { principal: 'p', tenant, session: 's-1' }
const signal = new AbortController().signal
const SESSION = { name: 'session', major: 1 }

type Ports = Parameters<typeof createSessionCommandSource<string>>[0]

function source(
  revision: Outcome<string, 'unavailable'> = succeed('7'),
  more: Partial<Ports> = {},
) {
  const asked: unknown[] = []
  const commands = createSessionCommandSource<string>({
    async permissionRevision(who) {
      asked.push(who)
      return revision
    },
    models: async () => succeed([]),
    selectedModel: async () => fail('unavailable'),
    loops: async () => succeed([]),
    selectedLoop: async () => fail('unavailable'),
    ...more,
  })
  const take = (name: string, args = '') =>
    commands.take(asker, { name, args, request: 'accept-op-1' }, signal)
  return { commands, take, asked }
}

describe('the commands the session brings', () => {
  it('are seven in the reserved space, the most used first and archive last, each saying its arguments in words, what it does while a run goes on and when it takes effect', async () => {
    const { commands } = source()
    expect(commands.space).toBe('omne-official')
    expect(commands.name).toBe('session-commands')
    const listed = await commands.list(asker, signal)
    expect(
      'ok' in listed &&
        listed.ok.map(entry => [
          entry.name,
          entry.kind,
          entry.params,
          entry.whileRunning,
          entry.takesEffect,
        ]),
    ).toEqual([
      ['model', 'system', [{ name: '模型名', candidates: true }], 'now', 'next-request'],
      ['effort', 'system', [{ name: '档位', candidates: true }], 'now', 'next-request'],
      ['permission', 'system', [{ name: '模式', candidates: true }], 'now', 'now'],
      ['loop', 'system', [{ name: '名字', candidates: true }], 'now', 'next-run'],
      ['reload', 'system', undefined, 'now', 'next-request'],
      ['compact', 'system', undefined, 'now', 'next-request'],
      ['archive', 'system', undefined, 'now', 'now'],
    ])
    expect('ok' in listed && listed.ok.find(entry => entry.name === 'permission')?.hint).toBe(
      '<模式>',
    )
  })

  it('/loop names one loop for the next runs; default is the official loop, selected like any other (D6)', async () => {
    const { take, commands } = source()
    const listed = await commands.list(asker, signal)
    expect('ok' in listed && listed.ok.find(entry => entry.name === 'loop')).toMatchObject({
      title: '换这段会话往后各轮用的环',
      hint: '<名字 | default>',
    })
    const target = { tenant, session: 's-1' }
    const selecting = (loop: string | null) => ({
      ok: {
        kind: 'operation',
        protocol: SESSION,
        operation: 'select-loop',
        fields: { ...target, controlId: 'command:accept-op-1', loop },
      },
    })
    expect(await take('loop', ' careful ')).toEqual(selecting('careful'))
    expect(await take('loop', 'default')).toEqual(selecting('default'))
    for (const args of ['', '  ', 'two words'])
      expect(await take('loop', args)).toEqual({
        ok: { kind: 'invalid', reason: 'name one loop, or default' },
      })
  })

  it('reads the arguments into the fields of the session operation, targeting the asker and with a control identity from the request', async () => {
    const { take, asked } = source()
    const target = { tenant, session: 's-1' }
    expect(await take('model', ' openai/gpt ')).toEqual({
      ok: {
        kind: 'operation',
        protocol: SESSION,
        operation: 'select-model',
        fields: { ...target, controlId: 'command:accept-op-1', model: 'openai/gpt' },
      },
    })
    expect(await take('permission', 'never')).toEqual({
      ok: {
        kind: 'operation',
        protocol: SESSION,
        operation: 'change-permission-mode',
        fields: { ...target, mode: 'never', expectedRevision: '7' },
      },
    })
    expect(asked).toEqual([asker])
    expect(await take('archive')).toEqual({
      ok: {
        kind: 'operation',
        protocol: SESSION,
        operation: 'archive-session',
        fields: { ...target, controlId: 'command:accept-op-1' },
      },
    })
    expect(await take('reload')).toEqual({
      ok: {
        kind: 'operation',
        protocol: SESSION,
        operation: 'reload-session',
        fields: { ...target, controlId: 'command:accept-op-1' },
      },
    })
  })

  it('says what is wrong with the arguments without reading anything, and names nothing else', async () => {
    const { take, asked } = source()
    expect(await take('model')).toEqual({ ok: { kind: 'invalid', reason: 'name one model' } })
    expect(await take('model', 'a b')).toEqual({
      ok: { kind: 'invalid', reason: 'name one model' },
    })
    expect(await take('permission', 'loud')).toEqual({
      ok: { kind: 'invalid', reason: 'name one mode: never, auto_permission, bypass-permissions' },
    })
    expect(await take('archive', 'now')).toEqual({
      ok: { kind: 'invalid', reason: 'it takes no arguments' },
    })
    expect(asked).toEqual([])
    expect(await take('reload', 'now')).toEqual({
      ok: { kind: 'invalid', reason: 'it takes no arguments' },
    })
    expect(await take('compact', 'now')).toEqual({
      ok: { kind: 'invalid', reason: 'it takes no arguments' },
    })
    expect(asked).toEqual([])
    for (const name of ['tidy', 'toString', '__proto__'])
      expect(await take(name)).toEqual({ failure: 'not-listed' })
  })

  describe('/effort', () => {
    const models = async () =>
      succeed([
        { name: 'a/one', reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high' },
        { name: 'b/plain' },
      ])
    const at = (model: string, reasoningEffort?: string) => ({
      models,
      selectedModel: async () =>
        succeed({ model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) }),
    })

    it('selects the model in use again with the effort named: the model stays as it is', async () => {
      const { take } = source(succeed('7'), at('a/one', 'low'))
      expect(await take('effort', ' high ')).toEqual({
        ok: {
          kind: 'operation',
          protocol: SESSION,
          operation: 'select-model',
          fields: {
            tenant,
            session: 's-1',
            controlId: 'command:accept-op-1',
            model: 'a/one',
            reasoningEffort: 'high',
          },
        },
      })
    })

    it('says what is wrong: no effort named, one the model in use does not offer, or a model with none', async () => {
      const read: string[] = []
      const counted = {
        models: async () => {
          read.push('models')
          return models()
        },
      }
      expect(await source(succeed('7'), { ...at('a/one'), ...counted }).take('effort')).toEqual({
        ok: { kind: 'invalid', reason: 'name one effort' },
      })
      expect(read).toEqual([])
      expect(await source(succeed('7'), at('a/one')).take('effort', 'medium')).toEqual({
        ok: { kind: 'invalid', reason: 'name one effort a/one offers: low, high' },
      })
      expect(await source(succeed('7'), at('b/plain')).take('effort', 'high')).toEqual({
        ok: { kind: 'invalid', reason: 'the model in use, b/plain, has no reasoning efforts' },
      })
    })

    it('cannot be taken while the model in use or the models cannot be read', async () => {
      expect(await source(succeed('7'), { models }).take('effort', 'high')).toEqual({
        failure: 'unavailable',
      })
      expect(
        await source(succeed('7'), {
          ...at('a/one'),
          models: async () => fail('unavailable'),
        }).take('effort', 'high'),
      ).toEqual({ failure: 'unavailable' })
    })
  })

  it('cannot take /permission while the revision it changes at cannot be read', async () => {
    const { take } = source(fail('unavailable'))
    expect(await take('permission', 'never')).toEqual({ failure: 'unavailable' })
  })

  describe('the candidates of an argument', () => {
    const offered = (name: string, param: number, more: Partial<Ports> = {}) =>
      source(succeed('7'), more).commands.candidates!(asker, name, param, signal)

    it('of /loop are the loops the asker can select and the official loops, marking the one selected', async () => {
      const loops = async () =>
        succeed([
          { name: 'careful', summary: 'Reviews before it replies.' },
          { name: 'broken', unavailable: '两份同名' },
        ])
      const offer = (more: Partial<Ports>) => offered('loop', 0, { loops, ...more })
      expect(await offer({ selectedLoop: async () => succeed('careful') })).toStrictEqual({
        ok: [
          { value: 'careful', title: 'Reviews before it replies.', current: true },
          { value: 'broken', unavailable: '两份同名' },
          { value: 'default', title: '官方环' },
          { value: 'live', title: '通话' },
        ],
      })
      expect(await offer({ selectedLoop: async () => succeed('default') })).toStrictEqual({
        ok: [
          { value: 'careful', title: 'Reviews before it replies.' },
          { value: 'broken', unavailable: '两份同名' },
          { value: 'default', title: '官方环', current: true },
          { value: 'live', title: '通话' },
        ],
      })
      expect(await offer({ selectedLoop: async () => succeed('live') })).toStrictEqual({
        ok: [
          { value: 'careful', title: 'Reviews before it replies.' },
          { value: 'broken', unavailable: '两份同名' },
          { value: 'default', title: '官方环' },
          { value: 'live', title: '通话', current: true },
        ],
      })
      const none = await offer({ selectedLoop: async () => succeed(null) })
      expect('ok' in none && none.ok.some(each => 'current' in each)).toBe(false)
      const unread = await offer({})
      expect('ok' in unread && unread.ok.some(each => 'current' in each)).toBe(false)
      expect(await offer({ loops: async () => fail('unavailable') })).toEqual({
        failure: 'unavailable',
      })
    })

    it('of /model are the models the owner lists for the asker, the one in use marked', async () => {
      const models = async () =>
        succeed([
          { name: 'a/one' },
          { name: 'b/two', note: '还没有凭据' },
          { name: 'c/three', unavailable: '被锁定' },
        ])
      expect(
        await offered('model', 0, {
          models,
          selectedModel: async () => succeed({ model: 'b/two' }),
        }),
      ).toEqual({
        ok: [
          { value: 'a/one' },
          { value: 'b/two', title: '还没有凭据', current: true },
          { value: 'c/three', unavailable: '被锁定' },
        ],
      })
      expect(await offered('model', 0, { models })).toEqual({
        ok: [
          { value: 'a/one' },
          { value: 'b/two', title: '还没有凭据' },
          { value: 'c/three', unavailable: '被锁定' },
        ],
      })
    })

    it('of /effort are the efforts the model in use offers; the one in force is marked, the default when none was chosen', async () => {
      const models = async () =>
        succeed([
          { name: 'a/one', reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high' },
          { name: 'b/plain' },
        ])
      const selectedAt = (model: string, reasoningEffort?: string) => async () =>
        succeed({ model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) })
      expect(
        await offered('effort', 0, { models, selectedModel: selectedAt('a/one', 'low') }),
      ).toEqual({ ok: [{ value: 'low', current: true }, { value: 'high' }] })
      expect(await offered('effort', 0, { models, selectedModel: selectedAt('a/one') })).toEqual({
        ok: [{ value: 'low' }, { value: 'high', current: true }],
      })
      const none = '这个型号不能调推理档位'
      expect(await offered('effort', 0, { models, selectedModel: selectedAt('b/plain') })).toEqual({
        ok: ['low', 'medium', 'high', 'xhigh', 'max'].map(value => ({ value, unavailable: none })),
      })
      expect(await offered('effort', 0, { models })).toEqual({ failure: 'unavailable' })
    })

    it('of /model are not to be had while the models cannot be listed: not an empty list', async () => {
      expect(await offered('model', 0, { models: async () => fail('unavailable') })).toEqual({
        failure: 'unavailable',
      })
    })

    it('of /permission are the three modes, each with a line', async () => {
      const read = await offered('permission', 0)
      expect('ok' in read && read.ok.map(each => each.value)).toEqual([
        'never',
        'auto_permission',
        'bypass-permissions',
      ])
      expect('ok' in read && read.ok.every(each => (each.title ?? '') !== '')).toBe(true)
    })

    it('are none for an argument that has none, or a name the source does not list', async () => {
      for (const [name, param] of [
        ['archive', 0],
        ['model', 1],
        ['permission', 1],
        ['reload', 0],
        ['effort', 1],
        ['__proto__', 0],
      ] as const)
        expect(await offered(name, param)).toEqual({ failure: 'not-listed' })
    })
  })
})
