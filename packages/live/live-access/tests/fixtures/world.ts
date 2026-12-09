import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { IntakeRunner, LegRegistry } from '@omne-harness/live'
import { createLiveContribution, type LiveFaces } from '@omne-harness/live-access'
import type { IntakeListing, IntakeSource, SessionInputPort } from '@omne-harness/live-contract'
import { liveProtocol, type LiveProtocol } from '@omne-harness/live-protocol'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}

const tenantText = (account: string) =>
  JSON.stringify({ organization: 'org_00000000000000000000000000', account })
export const TENANT = tenantText('acc_00000000000000000000000000')
export const OTHER = tenantText('acc_00000000000000000000000001')
export const SESSION = 'a'.repeat(64)
export const OFFER = 'v=0 offer of the device'
export const ABSENCE = 10_000

type Operations = LiveProtocol['operations']
export type Name = keyof Operations
type Handlers = AccessContribution<LiveProtocol>['operations']

function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}

function bodyOf(name: Name, sample: unknown) {
  const read = liveProtocol.operations[name].body.read(tree(sample), limits)
  if (!read.ok) throw new Error(`${name} sample did not read`)
  return read.value as never
}

function openOf(sample: unknown) {
  const read = liveProtocol.observations.leg.open.read(tree(sample), limits)
  if (!read.ok) throw new Error('open sample did not read')
  return read.value
}

/** Writes an answer by the codec of its outcome: an answer the protocol cannot carry fails here. */
function wire(name: Name, answer: { outcome: string; body?: unknown }) {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const codec = (liveProtocol.operations[name].outcomes as Record<string, unknown>)[
    answer.outcome
  ] as { write(value: unknown, limits: JsonLimits): { ok: boolean; value?: never } }
  const written = codec.write(answer.body, limits)
  if (!written.ok || written.value === undefined) throw new Error(`${answer.outcome} did not write`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) as unknown }
}

/** A login as the entry hands it to the plugin: opaque; the application maps it to a principal. */
export type Login = Readonly<{ login: string; tenant: string }>
export const ME: Login = { login: 'login-1', tenant: TENANT }
export const ANOTHER: Login = { login: 'login-2', tenant: TENANT }
export const STRANGER: Login = { login: 'login-3', tenant: OTHER }

/** The real legs of Live behind the plugin, with the session port and the principals as doubles. */
export function world() {
  const state = {
    session: (async () => ({ kind: 'accepted' })) as SessionInputPort,
    legs: true,
    identity: 'ok' as 'ok' | 'down' | 'throws',
    asked: [] as string[],
    listing: { kind: 'read', items: new Map(), conflicts: [] } as IntakeListing,
  }
  const runner = new IntakeRunner({
    read: () => state.listing,
    session: { entry: async () => 'accepted', stopped: async () => 'accepted' },
    caller: async () => ({ account: 'acc_00000000000000000000000000', principal: {} }),
  })
  const registry = new LegRegistry({ sessionInput: input => state.session(input), watch: runner })
  const faces: LiveFaces = {
    offer: input => registry.offer(input),
    recognize: input => registry.recognize(input),
    leave: input => registry.leave(input),
    lose: input => registry.lose(input),
    subscribe: (input, listener) => registry.subscribe(input, listener),
    sources: input => runner.sources(input),
    switch: input => runner.switch(input),
  }
  const away = new Set<{ due: number; run: () => void }>()
  const clock = { at: 0 }
  const timers = {
    after(ms: number, run: () => void) {
      const timer = { due: clock.at + ms, run }
      away.add(timer)
      return () => void away.delete(timer)
    },
  }
  /** Moves the plugin's clock: every absence that came due runs. */
  const advance = async (ms: number) => {
    clock.at += ms
    for (const timer of [...away].filter(each => each.due <= clock.at)) {
      away.delete(timer)
      timer.run()
    }
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  const { contribution, held } = createLiveContribution({
    absenceMs: ABSENCE,
    timers,
    principals: {
      async actingFor(login, tenant) {
        state.asked.push(tenant)
        if (state.identity === 'throws') throw new Error('identity is down')
        if (state.identity === 'down') return { refused: 'basis-unavailable' }
        const given = login as unknown as Login
        return given.tenant === tenant
          ? { ok: { of: given.login } as never }
          : { refused: 'denied' }
      },
      loginOf: principal => (principal as unknown as { of: string }).of,
    },
    legs: () => (state.legs ? faces : undefined),
  })
  async function call(name: Name, who: Login, sample: unknown) {
    const handler = contribution.operations[name] as Handlers[Name]
    const context = { principal: who, messageId: 'm-1', signal: new AbortController().signal }
    return wire(name, await handler(context as never, bodyOf(name, sample)))
  }
  async function observe(who: Login, sample: unknown) {
    const controller = new AbortController()
    const context = { principal: who, messageId: 'm-2', revision: 1, signal: controller.signal }
    const opened = await contribution.observations.leg(context as never, openOf(sample))
    return { opened, abort: () => controller.abort() }
  }
  const offer = (who: Login, request = 'press-1', tenant = TENANT) =>
    call('offer', who, { tenant, session: SESSION, request, offer: OFFER })
  return { state, registry, runner, contribution, held, call, observe, offer, advance }
}

/** A source as a domain puts it: it starts nothing in these tests. */
export const sourceNamed = (name: string, enabled: boolean): IntakeSource => ({
  name,
  label: `Label of ${name}`,
  enabled,
  start: async () => () => undefined,
})
