import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import type { KeepOutView } from '@omne-harness/computer-contract'
import type { ComputerProtocol, KeepOutAnswer } from '@omne-harness/computer-protocol'
import type { ComputerPrincipals, KeepOutSource } from './ports.ts'

export type ComputerContributionInput = Readonly<{
  principals: ComputerPrincipals
  source: () => KeepOutSource | undefined
}>

const UNAVAILABLE = { outcome: 'basis-unavailable' } as const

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
  return {
    operations: {
      async 'read-keep-out'(call, { tenant }) {
        try {
          const issued = await input.principals.actingFor(call.principal, tenant)
          if ('refused' in issued) return { outcome: issued.refused }
          const answer = await input.source()?.keepOut(tenant)
          if (answer === undefined) return UNAVAILABLE
          if (answer.kind === 'given') return { outcome: 'succeeded', body: answerOf(answer.value) }
          const { refusal } = answer
          return refusal.why === 'away'
            ? { outcome: 'conflict', body: { reason: refusal.because } }
            : UNAVAILABLE
        } catch {
          return UNAVAILABLE
        }
      },
    },
    observations: {},
  }
}
