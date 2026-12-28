import { createDispatching } from '@omne-harness/dispatch'
import {
  createMemoryDispatchStore,
  fakeAuthority,
  fakeClock,
  fakeCopies,
  fakeDefinitions,
  fakeModels,
  fakePermissions,
  fakeWaits,
} from '@omne-harness/dispatch/testing'
import type { CallContext, Dispatch, SessionRef, TenantId } from '@omne-harness/dispatch-contract'
import { createDispatchSessions, type SessionCalls } from '@omne-harness/dispatch-session'
import type { Domain, MakesDomain } from './play.ts'
import { TENANT as TEXT, type SessionWorld } from './sessions.ts'

const TENANT = TEXT as TenantId
const ASKING = 'msg_asking-1'
const ref = (session: string) => session as SessionRef
const denied = { failure: { kind: 'denied', action: 'read' } } as const

function callsOver(sessions: SessionWorld): SessionCalls {
  const modes = { permission: 'auto_permission', collaboration: 'auto-drive' }
  return {
    send: sessions.work.send,
    async create({ session }) {
      await sessions.opens(session, `helper ${String(sessions.names.size)}`)
      return { ok: null }
    },
    fate: ({ session, input }) => sessions.fateOf(session, input),
    async work(at) {
      const work = await sessions.read(at)
      return { kind: 'read', value: work === 'none' ? null : work }
    },
    modes: async () => ({ kind: 'read', value: modes as never }),
    checkPlace: async ({ place }) => ({ kind: 'read', value: { kind: 'usable', place } }),
    modelSelection: async () => ({ kind: 'read', value: null }),
    archive: async () => ({ ok: null }),
    isThereAfterWritesSent: async at => ({
      kind: 'read',
      value: (await sessions.read(at)) !== 'none',
    }),
    cancelRun: async () => ({ ok: null }),
    history: async () => denied,
    forkPoint: async () => ({ kind: 'unavailable' }),
  }
}

const WRITTEN = /At$|^at$/u
/** When something was written is not compared. */
const plain = (value: unknown, left = WRITTEN): unknown =>
  JSON.parse(JSON.stringify(value, (key, item: unknown) => (left.test(key) ? undefined : item)))
/** A report may still be on its way while the next session is made; that it comes, and once, is compared at the end. */
const answered = (value: unknown) => plain(value, /At$|^at$|^delivery$/u)

/** An agent that hands work out, hears back, and talks with another work, over however many sessions. */
export const dispatchDomain: MakesDomain = async (sessions): Promise<Domain> => {
  const work = await sessions.open('the work')
  const stranger = await sessions.open('a stranger')
  const store = createMemoryDispatchStore()
  const waits = fakeWaits()
  const registry = createDispatching({
    authority: fakeAuthority(),
    store,
    sessions: createDispatchSessions(callsOver(sessions)),
    waits,
    copies: fakeCopies(),
    definitions: fakeDefinitions(),
    models: fakeModels(),
    permissions: fakePermissions(),
    clock: fakeClock(),
    limits: { maxOpen: 4 },
    hints: { wake: () => {} },
  })
  const as = (session: string): CallContext => ({
    tenant: TENANT,
    subject: { verified: session },
    session: ref(session),
    asking: ASKING,
  })
  const made: Dispatch[] = []
  const one = (pick: number) => made[pick % Math.max(made.length, 1)]
  await sessions.says(work, '开始')
  await sessions.takesUp(work)

  return {
    work,
    acts: {
      dispatches: {
        by: 'agent',
        async does({ at, step }) {
          const call = `call-${String(step)}`
          const instruction = `look into ${String(step)}`
          const asked = { mode: 'delegate', agent: 'helper', instruction, call } as const
          const answer = await registry.dispatch(as(at), asked)
          waits.close(call)
          if (answer.kind === 'done') {
            made.push(answer.value)
            sessions.names.set(answer.value.id, `dispatch ${String(made.length)}`)
          }
          return answered(answer)
        },
      },
      reports: {
        by: 'other',
        async does({ pick, step }) {
          const by = one(pick)
          if (by === undefined) return null
          return answered(await registry.report(as(by.session), `found ${String(step)}`))
        },
      },
      withdraws: {
        by: 'agent',
        async does({ at, pick }) {
          const which = one(pick)
          return which === undefined ? null : answered(await registry.withdraw(as(at), which.id))
        },
      },
      lists: {
        by: 'agent',
        does: async ({ at }) =>
          answered(await registry.list(as(at), { by: { dispatcher: ref(at) } })),
      },
      hears: {
        by: 'other',
        does: ({ at, step }) =>
          registry.message(as(stranger), {
            to: ref(at),
            text: `news ${String(step)}`,
            id: `m${String(step)}`,
          }),
      },
      tells: {
        by: 'agent',
        async does({ at, pick, step }) {
          const to = pick % 2 === 0 ? ref(stranger) : (one(pick)?.session ?? ref(stranger))
          const message = { to, text: `word ${String(step)}`, id: `m${String(step)}` }
          return registry.message(as(at), message)
        },
      },
    },
    goesOn: async () => void (await registry.reconcile(TENANT)),
    kept: () => plain(store.rows(TENANT)),
  }
}
