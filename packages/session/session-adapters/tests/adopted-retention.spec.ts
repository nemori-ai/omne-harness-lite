import { afterEach, describe, expect, it, vi } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import type { SessionAdoptedRequests } from '@omne-harness/session-cordis-contract'
import { sessionAdoptedRequestsKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  EXECUTION_RECORD_HANDLERS,
  SESSION_FORK_CALL_HANDLER,
} from '@omne-harness/session-storage-sql/participants'
import { createSessionJournalInterpretationPlugin } from '../src/cordis/journal-interpretation.ts'
import { invocation } from './fixtures/adopted-request.ts'
import { adopt, endAndSettle, openHanded } from './fixtures/adopted-settled.ts'
import { ok } from './fixtures/common-journal.ts'
import { endOpened, refusedByModel } from './fixtures/finish.ts'
import { cordisScene, nextRun, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const scenes: SqlScene[] = []
const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  for (const s of scenes.splice(0)) await s.close()
})

const representation = (tag: string, choice = 'derived') => ({
  message: `msg_${tag.repeat(22).slice(0, 22)}`,
  block: `block-${tag}`,
  choice,
  source: null,
  mediaType: 'image/png',
})
const choiceOf = (tag: string, choice = 'derived') => ({
  message: `msg_${tag.repeat(22).slice(0, 22)}`,
  block: `block-${tag}`,
  choice,
  mediaType: 'image/png',
})

async function mounted(s: SqlScene) {
  const c = await cordisScene(s)
  disposers.push(() => c.dispose())
  const interpretation = createSessionJournalInterpretationPlugin<string>({
    coordinator: async () => succeed(s.access.principal),
  })
  await c.mount(interpretation.plugin)
  const requests = () => c.ctx.get(sessionAdoptedRequestsKey) as SessionAdoptedRequests<unknown>
  return {
    c,
    // The Session takes in what the execution recorded; once it has all of it, it acknowledges.
    interpret: async (at: SqlScene) =>
      ok(
        await interpretation.interpret({
          tenant: at.access.tenant,
          session: at.access.session,
          execution: at.execution,
        }),
      ),
    ports: () => c.ports(),
    latest: () => requests().readAdoptedRequest({ access: s.access, session: s.access.session }),
    // The rows are counted as the session counts them: one more than Request Context does.
    byPoint: (reply: string, previous: string | null) =>
      s.journals.readAdopted({
        tenant: s.access.tenant,
        session: s.access.session,
        point: { epoch: 'epoch:1', reply, previous },
      }),
    byCall: (tag: string) =>
      s.journals.readAdopted({
        tenant: s.access.tenant,
        session: s.access.session,
        call: `mcall_${tag}`,
      }),
    choices: (tag: string) =>
      requests().readRequestChoices({
        access: s.access,
        session: s.access.session,
        reference: invocation(s.access.tenant, tag),
      }),
  }
}

async function settled(at: SqlScene) {
  await vi.waitFor(
    () => {
      const row = at.controls?.select(
        `SELECT settled FROM er_execution WHERE execution = '${at.execution}'`,
      ).rows[0]
      expect(row?.[0] ?? null).not.toBeNull()
    },
    { timeout: 5000 },
  )
}

async function world(name: string) {
  const s = await sqlScene(name)
  scenes.push(s)
  const target = { tenant: s.access.tenant, scope: { ref: `scope:${name}` } as never }
  return { s, target, m: await mounted(s) }
}

describe('the adopted request of a session outlives the settle of its execution', () => {
  it('the latest adoption reads the same before and after each settle, across a second execution and a restart', async () => {
    const { s, target, m } = await world('retained-latest')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1', { representations: [representation('a')] })
    const first = await m.latest()
    expect(first).toMatchObject({
      kind: 'value',
      value: { execution: s.execution, reference: invocation(s.access.tenant, '1') },
    })
    await endOpened(s, m.ports(), refusedByModel())
    await m.interpret(s)
    await settled(s)
    expect(await m.latest()).toEqual(first)

    const s2 = await nextRun(s, 2)
    await openHanded(s2, m.ports(), '2')
    expect(await m.latest()).toEqual(first)
    await adopt(s2, m.ports(), target, '2', { representations: [representation('b')] })
    const second = await m.latest()
    expect(second).toMatchObject({
      kind: 'value',
      value: { execution: s2.execution, reference: invocation(s.access.tenant, '2') },
    })
    if (first.kind !== 'value' || second.kind !== 'value') throw new Error('two values expected')
    expect(BigInt(second.value!.order) > BigInt(first.value!.order)).toBe(true)
    await endOpened(s2, m.ports(), refusedByModel())
    await m.interpret(s2)
    await settled(s2)
    expect(await m.latest()).toEqual(second)

    await m.c.dispose()
    const restarted = await mounted(s)
    expect(await restarted.latest()).toEqual(second)
  })

  it('the choices of each adopted request read the same while its execution lives, after it settles and after a restart; a call never adopted reads null', async () => {
    const { s, target, m } = await world('retained-choices')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1', { representations: [representation('a')] })
    const live = await m.choices('1')
    expect(live).toEqual({ kind: 'value', value: [choiceOf('a')] })
    await endAndSettle(s, m.ports())
    expect(await m.choices('1')).toEqual(live)
    expect(await m.choices('never')).toEqual({ kind: 'value', value: null })

    await m.c.dispose()
    const restarted = await mounted(s)
    expect(await restarted.choices('1')).toEqual(live)
    expect(await restarted.choices('never')).toEqual({ kind: 'value', value: null })
  })

  it('every form Request Context can choose reads back, a note of a slice and of a medium too', async () => {
    const { s, target, m } = await world('retained-every-choice')
    await openHanded(s, m.ports())
    const forms = ['original', 'derived', 'transcript', 'slice-note', 'media-note', 'heard-note']
    await adopt(s, m.ports(), target, '1', {
      representations: forms.map((form, index) => representation(String(index), form)),
    })
    expect(await m.choices('1')).toEqual({
      kind: 'value',
      value: forms.map((form, index) => choiceOf(String(index), form)),
    })
  })

  it('the request adopted for a call reads by its call while its execution is unsettled, and after it settles while it is the one kept', async () => {
    const { s, target, m } = await world('retained-by-call')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1')
    const one = await m.latest()
    expect(await m.byCall('1')).toEqual(one)
    // Nothing settled yet, so nothing kept: a call never adopted still reads null.
    expect(await m.byCall('never')).toEqual({ kind: 'value', value: null })
    await adopt(s, m.ports(), target, '2')
    const two = await m.latest()
    expect(await m.byCall('2')).toEqual(two)
    // A later request was adopted: the first left the open view, and the store still holds it.
    expect(await m.byCall('1')).toEqual(one)
    await endAndSettle(s, m.ports())
    expect(await m.byCall('2')).toEqual(two)
    expect(await m.byCall('1')).toEqual({ kind: 'value', value: null })
    expect(await m.byCall('never')).toEqual({ kind: 'value', value: null })
    // Asked by its reference, a settled request that is not the one kept is not taken for the kept one.
    expect(
      await s.journals.readAdopted({
        tenant: s.access.tenant,
        session: s.access.session,
        reference: invocation(s.access.tenant, '1') as never,
      }),
    ).toEqual({ kind: 'value', value: null })
    await m.c.dispose()
    const restarted = await mounted(s)
    expect(await restarted.byCall('2')).toEqual(two)
  })

  it('the request a fork point continues is the one whose boundary lies between the reply there and the reply before it', async () => {
    const { s, target, m } = await world('retained-by-point')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1', { upper: '2' })
    const one = await m.latest()
    await adopt(s, m.ports(), target, '2', { upper: '5' })
    const two = await m.latest()
    expect(await m.byPoint('7', '4')).toEqual(two)
    // The first left the open view; the store still holds it, and the later one lies past its point.
    expect(await m.byPoint('4', '2')).toEqual(one)
    expect(await m.byPoint('4', null)).toEqual(one)
    expect(await m.byPoint('9', '8')).toEqual({ kind: 'value', value: null })
    await endAndSettle(s, m.ports())
    expect(await m.byPoint('7', '4')).toEqual(two)
    // Settled and not the one kept: not read, and not taken for an older or a later one.
    expect(await m.byPoint('4', '2')).toEqual({ kind: 'value', value: null })
  })

  it('a fork point takes its own epoch and a boundary from the reply before it up to the reply there', async () => {
    const { s, target, m } = await world('retained-edges')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1', { upper: '2' })
    const one = await m.latest()
    await adopt(s, m.ports(), target, '2', { upper: '5' })
    expect(await m.byPoint('4', '3')).toEqual(one)
    expect(await m.byPoint('3', '2')).toEqual({ kind: 'value', value: null })
    expect(
      await s.journals.readAdopted({
        tenant: s.access.tenant,
        session: s.access.session,
        point: { epoch: 'epoch:2', reply: '4', previous: '2' },
      }),
    ).toEqual({ kind: 'value', value: null })
  })

  it('a fork point two requests bound is the newer of them', async () => {
    const { s, target, m } = await world('retained-newest')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1', { upper: '2' })
    await adopt(s, m.ports(), target, '2', { upper: '2', bytesOf: '1' })
    const two = await m.latest()
    expect(await m.byPoint('4', '2')).toEqual(two)
  })

  it('a request the store cannot read is unavailable, never no request', async () => {
    const { s, target, m } = await world('retained-unread')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1', { upper: '2' })
    await adopt(s, m.ports(), target, '2', { upper: '5' })
    const unavailable = { kind: 'unavailable', diagnostic: expect.stringContaining('injected') }
    for (const handler of [
      EXECUTION_RECORD_HANDLERS.requestKeys,
      EXECUTION_RECORD_HANDLERS.items,
      EXECUTION_RECORD_HANDLERS.sessionAdoption,
    ]) {
      s.rewriteReads.current = (request, answer) =>
        request.handler === handler
          ? ({ kind: 'unavailable', reason: 'injected' } as never)
          : answer
      expect(await m.byPoint('4', '2')).toEqual(unavailable)
      if (handler !== EXECUTION_RECORD_HANDLERS.sessionAdoption)
        expect(await m.byCall('1')).toEqual(unavailable)
    }
    s.rewriteReads.current = null
  })

  it('a session that was not forked continues nothing it inherited, and an unreadable fork is unavailable', async () => {
    const { s } = await world('retained-not-forked')
    const inherited = () =>
      s.journals.readAdopted({
        tenant: s.access.tenant,
        session: s.access.session,
        inherited: true,
      })
    expect(await inherited()).toEqual({ kind: 'value', value: null })
    s.rewriteReads.current = (request, answer) =>
      request.handler === SESSION_FORK_CALL_HANDLER
        ? ({ kind: 'unavailable', reason: 'injected' } as never)
        : answer
    expect(await inherited()).toEqual({
      kind: 'unavailable',
      diagnostic: expect.stringContaining('injected'),
    })
    s.rewriteReads.current = (request, answer) =>
      request.handler === SESSION_FORK_CALL_HANDLER
        ? ({ ...answer, output: { kind: 'point', epoch: 'epoch:1' } } as never)
        : answer
    expect(await inherited()).toEqual({
      kind: 'unavailable',
      diagnostic: 'the fork does not decode',
    })
    s.rewriteReads.current = null
  })

  it('a forked session continues the request its fork point names in the session it came from', async () => {
    const { s, target, m } = await world('retained-forked')
    await openHanded(s, m.ports())
    await adopt(s, m.ports(), target, '1', { upper: '2' })
    const one = await m.latest()
    await adopt(s, m.ports(), target, '2', { upper: '5' })
    const two = await m.latest()
    const place = { source: s.access.session, epoch: 'epoch:1', upper: '3' }
    const point = { ...place, reply: '4', previous: '2' }
    // The store of the fork holds the rows up to its point: what it tells of the reply there is of a row before it.
    const held = { ...place, reply: '2', previous: null, call: 'mcall_1' }
    const inputs: unknown[] = []
    const forkAt = (call: string | null) => {
      s.rewriteReads.current = (request, answer) => {
        if (request.handler !== SESSION_FORK_CALL_HANDLER) return answer
        inputs.push(request.input)
        const at = (request.input as { at?: unknown }).at
        const output = at === undefined ? held : { ...point, call }
        return { ...answer, output: { kind: 'point', ...output } } as never
      }
    }
    const inherited = () =>
      (
        m.c.ctx.get(sessionAdoptedRequestsKey) as SessionAdoptedRequests<unknown>
      ).readAdoptedRequest({ access: s.access, session: s.access.session, inherited: true })
    forkAt(null)
    expect(
      await s.journals.readAdopted({
        tenant: s.access.tenant,
        session: s.access.session,
        inherited: true,
      }),
    ).toEqual({ kind: 'forked', ...held })
    // The source is asked for the reply at that place. No call marked there: the boundary picks the request; a marked call names it.
    inputs.length = 0
    expect(await inherited()).toEqual(one)
    const scope = { tenant: s.domain.scope.tenant, session: s.access.session }
    expect(inputs).toEqual([scope, { ...scope, at: { epoch: 'epoch:1', upper: '3' } }])
    forkAt('mcall_2')
    expect(await inherited()).toEqual(two)
    // The fork holds no reply of its own (taken in the first round of its source): the source is asked all the same.
    const told = { ...held }
    Object.assign(held, { reply: null, call: null })
    expect(await inherited()).toEqual(two)
    Object.assign(held, told)
    // The source holds no reply at that place: the fork continues nothing.
    s.rewriteReads.current = (request, answer) => {
      if (request.handler !== SESSION_FORK_CALL_HANDLER) return answer
      const asked = (request.input as { at?: unknown }).at !== undefined
      return { ...answer, output: asked ? { kind: 'none' } : { kind: 'point', ...held } } as never
    }
    expect(await inherited()).toEqual({ kind: 'value', value: null })
    // The source cannot be read, or what it tells does not decode: the fork is unavailable, not a session that continues nothing.
    const fromSource = (output: unknown) => {
      s.rewriteReads.current = (request, answer) => {
        if (request.handler !== SESSION_FORK_CALL_HANDLER) return answer
        const asked = (request.input as { at?: unknown }).at !== undefined
        if (!asked) return { ...answer, output: { kind: 'point', ...held } } as never
        return (
          output === null ? { kind: 'unavailable', reason: 'injected' } : { ...answer, output }
        ) as never
      }
    }
    fromSource(null)
    expect(await inherited()).toEqual({
      kind: 'unavailable',
      diagnostic: expect.stringContaining('injected'),
    })
    fromSource({ kind: 'point', epoch: 'epoch:1' })
    expect(await inherited()).toEqual({
      kind: 'unavailable',
      diagnostic: 'the fork does not decode',
    })
    s.rewriteReads.current = null
  })

  it('two model calls of one execution that adopt byte-identical records each get their choices', async () => {
    const { s, target, m } = await world('retained-identical')
    await openHanded(s, m.ports())
    const values = { representations: [representation('a')] }
    await adopt(s, m.ports(), target, '1', values)
    const one = await m.latest()
    await adopt(s, m.ports(), target, '2', { ...values, bytesOf: '1' })
    const two = await m.latest()
    if (one.kind !== 'value' || two.kind !== 'value') throw new Error('two values expected')
    expect(two.value?.reference).not.toBe(one.value?.reference)
    expect(two.value?.record).toEqual(one.value?.record)
    expect(await m.choices('1')).toEqual({ kind: 'value', value: [choiceOf('a')] })
    expect(await m.choices('2')).toEqual({ kind: 'value', value: [choiceOf('a')] })
  })
})
