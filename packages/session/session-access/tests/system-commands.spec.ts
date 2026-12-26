import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import {
  commandControlOf,
  ingressOperations,
  type SessionFailure,
} from '@omne-harness/session-contract'
import { tenantTextOf } from '../src/derivation.ts'
import {
  DEFINITION,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })
const MODEL = 'anthropic/claude-sonnet-5'
const LIMITS = {
  maxBytes: 65536,
  maxDepth: 16,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: 65536,
  maxNumberLength: 32,
}

function said(text: string) {
  const read = readJsonText(
    JSON.stringify({
      id: 'msg_abcdefghijklmnopqrstuv',
      role: 'user',
      blocks: [{ kind: 'text', id: 'block-1', visibility: { toHuman: true, toModel: true }, text }],
    }),
    LIMITS,
  )
  if (read.kind !== 'ok' || read.value.kind !== 'object')
    throw new Error('fixture message did not read')
  return read.value
}

async function opened(): Promise<Readonly<{ world: World; session: string }>> {
  const world = createWorld()
  const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
    createCallId: 'create-1',
    definition: DEFINITION,
    purpose: 'hello',
  })
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return { world, session: answer.body.session }
}

type Asked =
  | Readonly<{ operation: string; fields: Readonly<Record<string, unknown>> }>
  | Readonly<{ invalid: string }>

/** The request as the session's own command source gives it: the fields target the session and carry a control identity. */
const requested = (name: string, args: string, asked: Asked, session: string): SessionFailure => {
  const { message } = ingressOperations(tenantTextOf(ALICE.tenant), session, 'accept-1')
  const target = { tenant: ALICE.tenant, session, controlId: commandControlOf(message) }
  const operation =
    'invalid' in asked
      ? asked
      : {
          protocol: { name: 'session', major: 1 },
          operation: asked.operation,
          fields: { ...target, ...asked.fields },
        }
  return { kind: 'unsupported', request: { name, args, asked: operation } } as SessionFailure
}

async function command(name: string, args: string, asked: Asked, before?: (world: World) => void) {
  const { world, session } = await opened()
  before?.(world)
  world.session.controls.failNext(requested(name, args, asked, session))
  const answer = await ops(world)['send-input'](as(loginIdentity(ALICE)), {
    tenant: ALICE.tenant,
    session,
    acceptId: 'accept-1',
    inputId: 'input-1',
    message: said(`/${name} ${args}`),
  })
  const methods = world.session.controls.calls().map(call => call.method)
  return { answer, methods, world, session }
}

const asked = async ({ world, session }: Readonly<{ world: World; session: string }>) =>
  ops(world)['query-send-input'](as(loginIdentity(ALICE)), {
    tenant: ALICE.tenant,
    session,
    acceptId: 'accept-1',
  })

const refused = (reason: string) => ({
  outcome: 'invalid',
  body: { field: 'value.message', reason },
})

describe('a system command does its own operation after it is written into the session (C11)', () => {
  it('/model names one model and selects it', async () => {
    const { answer, methods } = await command('model', ` ${MODEL} `, {
      operation: 'select-model',
      fields: { model: MODEL },
    })
    expect(answer).toMatchObject({
      outcome: 'succeeded',
      body: { operation: { name: 'model', outcome: 'succeeded' } },
    })
    expect(methods.filter(method => method === 'recordCommand' || method === 'change')).toEqual([
      'recordCommand',
      'change',
    ])
  })

  it('asked after by the id it was sent under, it is told to be a command that was done', async () => {
    const done = await command('model', MODEL, {
      operation: 'select-model',
      fields: { model: MODEL },
    })
    expect(await asked(done)).toEqual({ outcome: 'succeeded', body: { command: true } })
  })

  it('written into the session and not done, it is not told to be done: nobody can say', async () => {
    const loop = { operation: 'select-loop', fields: { loop: 'pass-mid' } }
    const refusal = await command('loop', 'pass-mid', loop, world =>
      world.loops.answer({ kind: 'refused', reason: 'unknown-name', detail: null }),
    )
    const wrong = await command('model', '', { invalid: 'name one model' })
    for (const each of [refusal, wrong]) {
      expect(each.methods).toContain('recordCommand')
      expect(await asked(each)).toEqual({ outcome: 'unknown' })
    }
  })

  it('/model with no model or with two is refused, written but not done', async () => {
    for (const args of ['', `${MODEL} other/model`]) {
      const { answer, methods } = await command('model', args, { invalid: 'name one model' })
      expect(answer).toEqual(refused('model: invalid: name one model'))
      expect(methods).toContain('recordCommand')
      expect(methods).not.toContain('change')
    }
  })

  it('/permission names one of the modes; another word is refused with the modes', async () => {
    const done = await command('permission', 'never', {
      operation: 'change-permission-mode',
      fields: { mode: 'never', expectedRevision: '0' },
    })
    expect(done.answer).toMatchObject({
      outcome: 'succeeded',
      body: { operation: { name: 'permission', outcome: 'succeeded' } },
    })
    expect(done.world.modes.calls().length).toBeGreaterThan(0)
    expect(done.methods).toContain('change')
    const wrong = await command('permission', 'loud', {
      invalid: 'name one mode: never, auto_permission, bypass-permissions',
    })
    expect(wrong.answer).toEqual(
      refused('permission: invalid: name one mode: never, auto_permission, bypass-permissions'),
    )
    expect(wrong.world.modes.calls()).toHaveLength(0)
  })

  it('/loop that the check refuses says why and what is missing, not the coarse reason of the protocol', async () => {
    const asked = { operation: 'select-loop', fields: { loop: 'pass-mid' } }
    const detail = 'the definition allows walk-chat, default'
    const { answer, methods } = await command('loop', 'pass-mid', asked, world =>
      world.loops.answer({ kind: 'refused', reason: 'not-allowed', detail }),
    )
    expect(answer).toEqual(refused(`loop: invalid: not-allowed: ${detail}`))
    expect(methods).toContain('recordCommand')
    expect(methods).not.toContain('change')
  })

  it('says the refusal alone when no more came with it, and the reason when the answer names no refusal', async () => {
    const loop = { operation: 'select-loop', fields: { loop: 'pass-mid' } }
    const plain = await command('loop', 'pass-mid', loop, world =>
      world.loops.answer({ kind: 'refused', reason: 'unknown-name', detail: null }),
    )
    expect(plain.answer).toEqual(refused('loop: invalid: unknown-name'))
    const model = { operation: 'select-model', fields: { model: MODEL } }
    const unknown = await command('model', MODEL, model, world =>
      world.targets.answer({ kind: 'refused', reason: 'unknown-name' }),
    )
    expect(unknown.answer).toEqual(refused('model: invalid: unknown-name'))
  })

  it('/archive takes no arguments', async () => {
    const wrong = await command('archive', 'now', { invalid: 'it takes no arguments' })
    expect(wrong.answer).toEqual(refused('archive: invalid: it takes no arguments'))
    const done = await command('archive', '', { operation: 'archive-session', fields: {} })
    expect(done.answer).toMatchObject({
      outcome: 'succeeded',
      body: { operation: { name: 'archive', outcome: 'succeeded' } },
    })
  })

  it('/reload asks the session to reload, as the person who said it', async () => {
    const done = await command('reload', '', { operation: 'reload-session', fields: {} })
    expect(done.answer).toMatchObject({
      outcome: 'succeeded',
      body: { operation: { name: 'reload', outcome: 'succeeded' } },
    })
    expect(done.methods).toContain('reloadSession')
  })

  it('/compact asks the session to compact, as the person who said it', async () => {
    const done = await command('compact', '', { operation: 'compact-session', fields: {} })
    expect(done.answer).toMatchObject({
      outcome: 'succeeded',
      body: { operation: { name: 'compact', outcome: 'succeeded' } },
    })
    expect(done.methods).toContain('compactSession')
  })

  it('an operation the release does not do is refused by its name', async () => {
    const { answer } = await command('tidy', '', { operation: 'tidy-session', fields: {} })
    expect(answer).toEqual(refused('tidy: unsupported: tidy-session'))
  })
})
