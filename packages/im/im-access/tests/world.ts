import type {
  AnswerOf,
  BodyOf,
  ChangeListener,
  LoginIdentity,
} from '@omne-harness/access-cordis-contract'
import {
  createImContribution,
  type AccountMaking,
  type ImEntry,
  type ImFace,
  type ShowingPlace,
} from '@omne-harness/im-access'
import type {
  Brief,
  Exchange,
  Found,
  ImBriefs,
  ImOutcome,
  ReadBack,
  Service,
} from '@omne-harness/im-contract'
import { imProtocol } from '@omne-harness/im-protocol'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'

type Operations = (typeof imProtocol)['operations']
export type Name = keyof Operations & string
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
export const WHERE = { tenant: TENANT }
const LOGIN = { login: 'alice' } as unknown as LoginIdentity
export const SUBJECT = Object.freeze({ kind: 'the person who looks' })
export const AT = '2027-01-01T00:00:00.000Z'
export const LI: Exchange = {
  id: 'e1',
  account: 'slack-1',
  place: { id: 'D1', name: '小李', kind: 'private' },
  with: { id: 'U1', name: '小李' },
  topic: null,
  state: 'talking',
  why: null,
  home: { kind: 'work', session: 's-1' },
  heard: 1,
  given: 1,
  batch: { from: 1, to: 1 },
  answered: 1,
  handing: null,
  noted: false,
  outsiders: false,
  onlyDrafts: false,
  introduced: true,
  sentAt: [AT],
  lastAt: AT,
  version: 4,
}

export const BRIEF: Brief = {
  id: 'slack-1/group/C1',
  account: 'slack-1',
  whom: { group: 'C1' },
  name: 'huadong',
  says: '问进度照台账答',
  shows: { workspace: 'wsp_1', instance: 'wsi_1', place: 'there' },
  looks: [],
  at: AT,
  version: 2,
}
const DAY = { field: 'day', says: 'as 2027-01-05', type: 'text', needed: true } as const
const CALENDAR = { field: 'calendar', says: '', type: 'text', needed: true } as const
export const AGENDA: Service = {
  tool: 'mcp__agenda',
  name: 'agenda',
  reach: 'ready',
  actions: [
    {
      action: 'free-busy',
      says: 'Tells the hours that are taken.',
      takes: [CALENDAR, DAY],
      gives: [{ field: 'busy', says: 'The hours that are taken.' }],
      seen: 'd1',
    },
  ],
}
/** A body as it arrives, and an answer as it leaves: both go through the protocol. */
export function bodyOf<K extends Name>(name: K, sample: unknown): BodyOf<Operations[K]> {
  const tree = readJsonText(JSON.stringify(sample), limits)
  if (tree.kind !== 'ok') throw new Error('sample is not JSON')
  const read = imProtocol.operations[name].body.read(tree.value, limits)
  if (!read.ok) throw new Error(`${name}: the protocol does not take this body`)
  return read.value as BodyOf<Operations[K]>
}
function wireOf<K extends Name>(name: K, answer: AnswerOf<Operations[K]>): unknown {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const outcomes = imProtocol.operations[name].outcomes as Record<string, unknown>
  const codec = outcomes[answer.outcome] as {
    write(value: unknown, limits: JsonLimits): { ok: true; value: never } | { ok: false }
  }
  const written = codec.write(answer.body, limits)
  if (!written.ok) throw new Error(`${name}: ${answer.outcome} does not fit the protocol`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) }
}

/** The handlers over a register that says what the script tells it to. */
export function world() {
  const asked: unknown[] = []
  const script = {
    entry: { kind: 'admitted', subject: SUBJECT } as ImEntry | Error,
    mounted: true,
    fed: true,
    broken: false,
    moved: { kind: 'done', value: LI } as ImOutcome<Exchange>,
    page: { exchanges: [LI] as readonly Exchange[], before: null as string | null },
    back: {
      kind: 'done',
      value: { exchange: LI, history: { kind: 'read', messages: [], more: null } },
    } as ImOutcome<ReadBack>,
    accounts: { kind: 'read', value: [] } as Awaited<ReturnType<ImFace['accounts']['list']>>,
    services: { kind: 'read', value: [AGENDA] } as
      | Awaited<ReturnType<ImBriefs['services']>>
      | Error,
    briefs: { kind: 'read', value: [BRIEF] } as Awaited<ReturnType<ImBriefs['list']>>,
    put: { kind: 'put', brief: BRIEF } as Awaited<ReturnType<ImBriefs['put']>>,
    removed: { kind: 'removed' } as Awaited<ReturnType<ImBriefs['remove']>>,
    hearsUnaddressed: true,
    goesTo: 'openai/gpt-5' as string | null | Error,
    mayShow: { kind: 'may', place: 'there' } as Awaited<ReturnType<ShowingPlace['mayShow']>>,
    found: {
      kind: 'done',
      value: { kind: 'read', people: [], groups: [] },
    } as ImOutcome<Found>,
    made: { kind: 'made', account: 'slack-1' } as Awaited<ReturnType<AccountMaking['make']>>,
  }
  const answers = <T>(what: string, given: readonly unknown[], answer: T): Promise<T> => {
    asked.push([what, ...given])
    return script.broken
      ? Promise.reject(new Error('the register is gone'))
      : Promise.resolve(answer)
  }
  const face: ImFace = {
    exchanges: {
      page: (...given) => answers('page', given, { kind: 'done', value: script.page }),
      read: (...given) => answers('read', given, script.back),
      takeOver: (...given) => answers('take over', given, script.moved),
      handBack: (...given) => answers('hand back', given, script.moved),
      people: (...given) => answers('people', given, script.found),
    },
    briefs: {
      services: (...given) =>
        script.services instanceof Error
          ? Promise.reject(script.services)
          : answers('services', given, script.services),
      list: (...given) => answers('briefs', given, script.briefs),
      put: (...given) => answers('put', given, script.put),
      remove: (...given) => answers('remove', given, script.removed),
    },
    accounts: {
      list: (...given) => answers('accounts', given, script.accounts),
      platforms: () => [
        {
          platform: 'slack',
          hearsUnaddressed: script.hearsUnaddressed,
          form: {
            title: 'Slack',
            keys: [{ item: 'botToken', title: '机器人的钥匙', hint: 'xoxb-' }],
            steps: [{ says: '建一个应用', link: null }],
          },
        },
      ],
    },
  }
  const listeners = new Map<string, ChangeListener>()
  const contribution = createImContribution({
    im: () => (script.mounted ? face : undefined),
    entrance: {
      async admit() {
        if (script.entry instanceof Error) throw script.entry
        return script.entry
      },
    },
    making: { make: given => answers('make', [given], script.made) },
    showing: {
      async mayShow(given) {
        asked.push(['may show', given.subject, given.workspace, given.instance])
        return script.mayShow
      },
      async goesTo() {
        if (script.goesTo instanceof Error) throw script.goesTo
        return script.goesTo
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
    asked,
    script,
    face,
    listeners,
    async run<K extends Name>(name: K, sample: unknown = WHERE): Promise<unknown> {
      const handler = contribution.operations[name] as unknown as (
        context: unknown,
        body: BodyOf<Operations[K]>,
      ) => Promise<AnswerOf<Operations[K]>>
      return wireOf(name, await handler(call, bodyOf(name, sample)))
    },
    observe: () =>
      contribution.observations['observe-im'](
        { principal: LOGIN, messageId: 'm-1', revision: 1, signal: call.signal } as never,
        bodyOf('read-accounts', WHERE),
      ),
  }
}
