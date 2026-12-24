import {
  createChangeObservation,
  type AccessContribution,
  type FrameOf,
} from '@omne-harness/access-cordis-contract'
import type { KeepOutView } from '@omne-harness/computer-contract'
import type { ComputerProtocol, KeepOutAnswer } from '@omne-harness/computer-protocol'
import type { ComputerPrincipals, DesktopPeople, HandoffCards, WindowSessions } from './ports.ts'
import { windowSights } from './sights.ts'
import {
  DENIED,
  DONE,
  reached,
  UNAVAILABLE,
  undone,
  windowOperations,
  type WindowsInput,
} from './windows.ts'

export type ComputerContributionInput = Readonly<{
  principals: ComputerPrincipals
  people: () => DesktopPeople | undefined
  sessions: () => WindowSessions | undefined
  cards: () => HandoffCards | undefined
}>

type Desktop = ComputerProtocol['observations']['observe-desktop']
const CHANGED: FrameOf<Desktop> = Object.freeze({ kind: 'changed' })

function answerOf({ apps, given, denied, lookOnly }: KeepOutView): KeepOutAnswer {
  return {
    apps: [...apps],
    lookOnly: [...lookOnly],
    given: given.map(({ key, kind, name }) => ({
      key,
      kind,
      ...(name === null ? {} : { name }),
    })),
    denied: denied.map(({ key, name, site }) => ({
      key,
      name,
      ...(site === null ? {} : { site }),
    })),
  }
}

export function createComputerContribution(
  input: ComputerContributionInput,
): Omit<AccessContribution<ComputerProtocol>, 'protocol'> {
  /** The login acts for the tenant, the principal is issued now, the desktop is here. */
  const prepare: WindowsInput['prepare'] = async (login, tenant) => {
    const issued = await input.principals
      .actingFor(login, tenant)
      .catch(() => ({ refused: 'basis-unavailable' }) as const)
    if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
    const people = input.people()
    return people === undefined ? UNAVAILABLE : { principal: issued.ok, people }
  }
  return {
    operations: {
      ...windowOperations({ prepare, sessions: input.sessions, cards: input.cards }),
      async 'list-ways-off'(call, { tenant }) {
        const ready = await prepare(call.principal, tenant)
        if ('outcome' in ready) return ready
        const reach = await reached(() => ready.people.waysOff(tenant))
        if (reach.kind !== 'answered' || reach.answer.kind !== 'given') return UNAVAILABLE
        const ways = reach.answer.value.map(({ way, app }) => ({ way, ...(app && { app }) }))
        return { outcome: 'succeeded', body: { ways } }
      },
      async 'reopen-way'(call, { tenant, way, app = null }) {
        const ready = await prepare(call.principal, tenant)
        if ('outcome' in ready) return ready
        const not = undone(await reached(() => ready.people.reopen(tenant, way, app)))
        return not === undefined ? DONE : not.outcome === 'not-found' ? UNAVAILABLE : not
      },
      async 'read-keep-out'(call, { tenant }) {
        const ready = await prepare(call.principal, tenant)
        if ('outcome' in ready) return ready
        const reach = await ready.people.keepOut(tenant).catch(() => undefined)
        if (reach?.kind !== 'answered') return UNAVAILABLE
        const { answer } = reach
        if (answer.kind === 'given') return { outcome: 'succeeded', body: answerOf(answer.value) }
        const { refusal } = answer
        return refusal.why === 'away'
          ? { outcome: 'conflict', body: { reason: refusal.because } }
          : UNAVAILABLE
      },
    },
    observations: {
      'observe-window': windowSights(prepare),
      'observe-desktop': createChangeObservation({
        async admits(login, open) {
          const ready = await prepare(login, open.tenant)
          return 'outcome' in ready ? ready.outcome : 'admitted'
        },
        subscribe: (open, listener) => input.people()?.subscribe(open.tenant, listener),
        frame: CHANGED,
      }),
    },
  }
}
