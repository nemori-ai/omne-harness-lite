import type {
  AnswerOf,
  BodyOf,
  ChangeListener,
  LoginIdentity,
} from '@omne-harness/access-cordis-contract'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { createLongRuns } from '@omne-harness/long-run'
import { createWorld, LINE, TENANT as BOOKS } from '@omne-harness/long-run/testing'
import { createLongRunContribution, type LongRunEntry } from '@omne-harness/long-run-access'
import { longRunProtocol } from '@omne-harness/long-run-protocol'

type Operations = (typeof longRunProtocol)['operations']
type Name = keyof Operations & string
const limits: JsonLimits = {
  maxBytes: 200_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 200,
  maxStringLength: 20_000,
  maxNumberLength: 100,
}
export const TENANT = JSON.stringify({
  organization: 'org_00000000000000000000000000',
  account: 'acc_00000000000000000000000000',
})
export const SESSION = '0123456789abcdef'.repeat(4)
export const WHERE = { tenant: TENANT, session: SESSION }
const LOGIN = { login: 'alice' } as unknown as LoginIdentity
export const SUBJECT = Object.freeze({ kind: 'the person who looks' })

/** A body as it arrives, and an answer as it leaves: both go through the protocol. */
export function bodyOf<K extends Name>(name: K, sample: unknown): BodyOf<Operations[K]> {
  const tree = readJsonText(JSON.stringify(sample), limits)
  if (tree.kind !== 'ok') throw new Error('sample is not JSON')
  const read = longRunProtocol.operations[name].body.read(tree.value, limits)
  if (!read.ok) throw new Error(`${name}: the protocol does not take this body`)
  return read.value as BodyOf<Operations[K]>
}
function wireOf<K extends Name>(name: K, answer: AnswerOf<Operations[K]>): unknown {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const outcomes = longRunProtocol.operations[name].outcomes as Record<string, unknown>
  const codec = outcomes[answer.outcome] as {
    write(value: unknown, limits: JsonLimits): { ok: true; value: never } | { ok: false }
  }
  const written = codec.write(answer.body, limits)
  if (!written.ok) throw new Error(`${name}: ${answer.outcome} does not fit the protocol`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) }
}

/** The handlers over real books: only who gets in, and what there is to read, is made up. */
export function world() {
  const around = createWorld()
  const registry = createLongRuns(around.deps)
  const asked: { tenant: string; subject: unknown; session: string }[] = []
  const script = {
    entry: { kind: 'admitted', subject: SUBJECT } as LongRunEntry | Error,
    mounted: true,
    fed: true,
    broken: false,
  }
  /** The books know one tenant and one line; who asked, and for which conversation, is kept beside it. */
  const seen = (caller: { tenant: string; subject: unknown }, session: string) => {
    asked.push({ ...caller, session })
    if (script.broken) throw new Error('the books are gone')
    return { ...around.caller, tenant: BOOKS }
  }
  const { longRuns } = registry
  const listeners = new Map<string, ChangeListener>()
  const contribution = createLongRunContribution({
    longRuns: () =>
      script.mounted
        ? {
            open: async (caller, given) =>
              longRuns.open(seen(caller, given.session), { ...given, session: LINE }),
            page: async (caller, session) => longRuns.page(seen(caller, session), LINE),
            said: async (caller, given) =>
              longRuns.said(seen(caller, given.session), { ...given, session: LINE }),
          }
        : undefined,
    entrance: {
      async admit() {
        if (script.entry instanceof Error) throw script.entry
        return script.entry
      },
    },
    changes: () =>
      script.fed
        ? {
            subscribe(tenant, thing, listener) {
              listeners.set(`${tenant}/${thing}`, listener)
              return () => void listeners.delete(`${tenant}/${thing}`)
            },
          }
        : undefined,
  })
  const call = { principal: LOGIN, messageId: 'm-1', signal: new AbortController().signal }
  return {
    ...around,
    registry,
    asked,
    script,
    listeners,
    contribution,
    async run<K extends Name>(name: K, sample: unknown = WHERE): Promise<unknown> {
      const handler = contribution.operations[name] as unknown as (
        context: unknown,
        body: BodyOf<Operations[K]>,
      ) => Promise<AnswerOf<Operations[K]>>
      return wireOf(name, await handler(call, bodyOf(name, sample)))
    },
    observe: (signal = new AbortController().signal) =>
      contribution.observations['observe-line'](
        { principal: LOGIN, messageId: 'm-1', revision: 1, signal } as never,
        bodyOf('read-line', WHERE),
      ),
  }
}
export { LINE, BOOKS }
