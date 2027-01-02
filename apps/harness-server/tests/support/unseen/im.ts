import { createIm } from '@omne-harness/im'
import { createMemoryImStore } from '@omne-harness/im/testing'
import type { Heard, ImProvider } from '@omne-harness/im-contract'
import { createTalks } from '@omne-harness/im-session'
import { plain } from './goals.ts'
import type { Domain, MakesDomain } from './play.ts'
import { TENANT } from './sessions.ts'

const ACCOUNT = { account: 'a', platform: 'p', options: {}, keys: {}, person: '王宁' }
const PEOPLE = ['li', 'chen'].map(id => ({ id, name: `同事 ${id}`, title: null, outside: false }))
const read = <T>(value: T) => ({ kind: 'read', value }) as const
const timeOf = (step: number) => new Date(1_800_000_000_000 + step * 60_000).toISOString()

/** A work that asked colleagues something: what they say comes back to it, wherever it has got to meanwhile. */
export const imDomain: MakesDomain = async (sessions): Promise<Domain> => {
  const work = await sessions.open('the work')
  const store = createMemoryImStore()
  const posted: string[] = []
  const told: string[] = []
  const provider: ImProvider = {
    about: {
      hearsUnaddressed: true,
      topics: false,
      history: false,
      startsTalks: true,
      buttons: false,
      speaksAs: 'assistant',
      maxChars: 500,
      carriesId: true,
    },
    form: { title: 'p', keys: [], steps: [] },
    check: async () => ({ kind: 'ready', self: { id: 'bot', name: 'bot', bot: null, team: null } }),
    connect: async () => ({ cursor: () => null, close: async () => {} }),
    async send({ text, to }) {
      posted.push(`${to.person ?? ''}: ${text}`)
      return {
        kind: 'sent',
        id: `m${String(posted.length)}`,
        place: `dm-${to.person ?? ''}`,
        topic: null,
      }
    },
    find: async () => ({ kind: 'cannot' }),
    people: async ({ find }) => ({
      kind: 'read',
      people: PEOPLE.filter(({ id }) => 'id' in find && id === find.id),
      groups: [],
    }),
  }
  let marks = 0
  const im = createIm({
    store,
    talks: createTalks(sessions.work, async () => 'refused', {
      waitsForPerson: async () => false,
      letsLand: async () => 'let',
    }),
    accounts: { inUse: async () => read([ACCOUNT]) },
    providers: { of: () => provider, isOfDeployment: () => true },
    services: { list: async () => read([]), ask: async () => ({ kind: 'away' }) },
    person: {
      isThem: async () => read(false),
      readsAs: async () => read(null),
      takes: async () => read(null),
    },
    notices: {
      async tell(_tenant, { kind, text }) {
        told.push(`${kind}: ${text}`)
        return 'settled'
      },
    },
    changes: { changed: () => {} },
    mayLeave: async () => {},
    clock: { now: () => timeOf(sessions.state.step), wait: async () => {} },
    mark: () => `mark-${String((marks += 1))}`,
    wake: () => {},
    limits: {
      gatherMs: 1,
      gather: 20,
      quietMs: 1e12,
      lateMs: 1e12,
      hourly: 1_000,
      looks: 3,
      lookMs: 1,
      waitMs: 1,
      givenUpMs: 1,
      keptMs: 1e12,
      jobMs: 1e12,
      beginsWithinMs: 1e12,
    },
  })
  const { exchanges, hearing } = im
  const whom = (pick: number) => PEOPLE[pick % PEOPLE.length]!
  const talkOf = (pick: number) => `a/private/${whom(pick).id}`
  const on = { use: ACCOUNT, self: 'bot', asPerson: false, boundAs: null, says: () => {} }
  await sessions.says(work, '问下他们')
  await sessions.takesUp(work)
  return {
    work,
    acts: {
      answers: {
        by: 'other',
        async does({ pick, step }) {
          const { id, name } = whom(pick)
          const heard: Heard = {
            id: `w${String(step)}`,
            kind: 'said',
            of: null,
            place: { id: `dm-${id}`, name, kind: 'private' },
            topic: null,
            quotes: null,
            from: { id, name, kind: 'colleague' },
            addressed: 'yes',
            text: `第 ${String(step)} 句`,
            files: [],
            at: timeOf(step),
          }
          await hearing.taken(TENANT, on, heard, null)
          await im.reconcile(TENANT)
        },
      },
      asks: {
        by: 'agent',
        async does({ at, pick, step }) {
          await sessions.takesUp(at)
          const said = { id: `ask-${String(step)}`, session: at, text: `问 ${String(step)}` }
          const target = { person: whom(pick).id }
          return plain(await exchanges.send(TENANT, { ...said, target }))
        },
      },
      goesOnTalking: {
        by: 'agent',
        async does({ at, pick, step }) {
          await sessions.takesUp(at)
          const said = { id: `say-${String(step)}`, session: at, text: `再说 ${String(step)}` }
          return plain(await exchanges.follow(TENANT, { ...said, exchange: talkOf(pick) }))
        },
      },
      ends: {
        by: 'agent',
        async does({ at, pick }) {
          await sessions.takesUp(at)
          return plain(await exchanges.finish(TENANT, talkOf(pick), at))
        },
      },
      takesOver: {
        by: 'other',
        does: async ({ pick }) => plain(await exchanges.takeOver(TENANT, talkOf(pick))),
      },
      handsBack: {
        by: 'other',
        does: async ({ pick }) => plain(await exchanges.handBack(TENANT, talkOf(pick))),
      },
      looks: { by: 'other', does: async ({ at }) => plain(await exchanges.mine(TENANT, at)) },
    },
    async goesOn() {
      await im.reconcile(TENANT)
    },
    kept: () => ({ posted, told }),
  }
}
