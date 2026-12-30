import { describe, expect, it } from 'vitest'
import type { SessionSetting } from '../src/index.ts'
import {
  DEFINITION,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const ALICE = fixtureLogin('a')
const login = { principal: loginIdentity(ALICE), messageId: 'm-1', signal }

async function created(world: World): Promise<string> {
  const answer = await ops(world)['create-session'](
    { ...login, principal: world.issue(ALICE) },
    { createCallId: 'create-1', definition: DEFINITION, purpose: 'hello' },
  )
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session
}

const SETTING = { providerId: 'notes', definitionId: 'tone', item: 'loud' }
const setting = (more: Partial<SessionSetting> = {}): SessionSetting => ({
  name: { providerId: 'notes', definitionId: 'tone', itemId: 'loud' },
  title: '大声',
  purpose: '说得大声一点。',
  appliesAt: '下一句话起。',
  consequence: '会吵。',
  valueSchema: { type: 'boolean' },
  own: { kind: 'unset' },
  outer: { kind: 'set', value: false },
  effective: { value: { kind: 'set', value: false }, source: 'default' },
  locked: false,
  takes: value => typeof value === 'boolean',
  ...more,
})
const on = { kind: 'set', value: { kind: 'boolean', value: true } } as const

async function world(held: readonly SessionSetting[] = [setting()]) {
  const made = createWorld()
  const session = await created(made)
  made.holdSettings(held)
  const at = { tenant: ALICE.tenant, session }
  type Sent = Parameters<ReturnType<typeof ops>['set-session-setting']>[1]
  return {
    made,
    list: () => ops(made)['list-session-settings'](login, at),
    set: (value: Sent['value'], more: Partial<Sent> = {}) =>
      ops(made)['set-session-setting'](login, {
        ...at,
        controlId: 'control-1',
        setting: SETTING,
        value,
        ...more,
      }),
    changes: () =>
      made.session.controls
        .calls()
        .filter(({ method }) => method === 'change')
        .map(({ input }) => input),
  }
}

describe('list-session-settings', () => {
  it('is each setting open to a session, as it is presented and with what holds without its own', async () => {
    const { list } = await world()
    expect(await list()).toEqual({
      outcome: 'succeeded',
      body: {
        settings: [
          {
            setting: SETTING,
            title: '大声',
            purpose: '说得大声一点。',
            appliesAt: '下一句话起。',
            consequence: '会吵。',
            valueSchema: {
              kind: 'object',
              entries: [{ key: 'type', value: { kind: 'string', value: 'boolean' } }],
            },
            own: { kind: 'unset' },
            outer: { kind: 'set', value: { kind: 'boolean', value: false } },
            effective: {
              value: { kind: 'set', value: { kind: 'boolean', value: false } },
              source: 'default',
            },
            locked: false,
          },
        ],
      },
    })
  })

  it('carries what is told where a session begins, for a setting that has it', async () => {
    const { list } = await world([setting({ opening: '这样更贵。' }), setting()])
    const answer = await list()
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    expect(answer.body.settings.map(each => 'opening' in each && each.opening)).toEqual([
      '这样更贵。',
      false,
    ])
  })

  it('is not an empty list while the settings, or the session, cannot be read', async () => {
    for (const held of [undefined, 'throw'] as const) {
      const { made, list } = await world()
      made.holdSettings(held)
      expect(await list()).toEqual({ outcome: 'basis-unavailable' })
    }
    for (const port of ['openedWork', 'sessionSettings'] as const) {
      const { made, list } = await world()
      made.remove(port)
      expect(await list()).toEqual({ outcome: 'basis-unavailable' })
    }
  })
})

describe('who may read and set them', () => {
  it('is nobody who cannot act for the tenant, and nobody whose login is not known sets one', async () => {
    const denied = await world()
    denied.made.refuseTargets('denied')
    expect(await denied.list()).toEqual({ outcome: 'denied' })
    expect(await denied.set(on)).toEqual({ outcome: 'denied' })
    const unknown = await world()
    unknown.made.breakFacts('undescribed')
    expect(await unknown.set(on)).toEqual({ outcome: 'basis-unavailable' })
    expect([...denied.changes(), ...unknown.changes()]).toEqual([])
  })

  it('is told what Session answers where it does not open the work, or does not take the change', async () => {
    const shut = await world()
    shut.made.holdWork({ failure: { kind: 'not-found' } } as never)
    expect(await shut.list()).toEqual({ outcome: 'not-found', body: {} })
    expect(await shut.set(on)).toEqual({ outcome: 'not-found', body: {} })
    expect(shut.changes()).toEqual([])
    const refused = await world()
    refused.made.session.controls.failNext({ kind: 'conflict' } as never)
    expect(await refused.set(on)).toEqual({ outcome: 'conflict', body: {} })
  })
})

describe('set-session-setting', () => {
  it('writes a declaration of the login into the log of the session, and clears it with null', async () => {
    const { set, changes } = await world([setting({ own: { kind: 'set', value: true } })])
    expect(await set(on)).toEqual({ outcome: 'succeeded', body: { controlId: 'control-1' } })
    await set({ kind: 'unset' }, { controlId: 'control-2' })
    const item = 'setting:["notes","tone","loud"]'
    const basis = expect.objectContaining({ owner: 'login-entry' })
    expect(changes()).toEqual([
      { kind: 'declaration', item, value: { kind: 'boolean', value: true }, basis },
      { kind: 'declaration', item, value: null, basis },
    ])
  })

  it('takes no value the item does not take, and no item that is not open to a session', async () => {
    const { set, changes } = await world()
    expect(await set({ kind: 'set', value: { kind: 'string', value: 'on' } })).toEqual({
      outcome: 'invalid',
      body: {},
    })
    expect(await set(on, { setting: { ...SETTING, item: 'other' } })).toEqual({
      outcome: 'not-found',
      body: {},
    })
    expect(changes()).toEqual([])
  })

  it('is held back where the tenant locked it, though what was set before can still be cleared', async () => {
    const { set, changes } = await world([setting({ locked: true })])
    expect(await set(on)).toEqual({ outcome: 'not-writable', body: { reason: 'locked' } })
    expect(changes()).toEqual([])
    expect(await set({ kind: 'unset' })).toMatchObject({ outcome: 'succeeded' })
    expect(changes()).toHaveLength(1)
  })

  it('says it is not known whether an unconfirmed commit took, and writes nothing on settings it cannot read', async () => {
    const open = await world()
    open.made.session.controls.throwOn('change', new Error('connection lost'))
    expect(await open.set(on)).toEqual({ outcome: 'unknown' })
    const shut = await world()
    shut.made.holdSettings(undefined)
    expect(await shut.set(on)).toEqual({ outcome: 'basis-unavailable' })
    expect(shut.changes()).toEqual([])
  })
})
