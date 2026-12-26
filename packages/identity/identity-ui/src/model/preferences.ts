import type { IdentityProtocol } from '@omne-harness/identity-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'

/** The preferences of the account signed in; each failure says in words what was not done. `unknown`: the answer to a
 * write never came, and only reading tells whether it was done. */
export type AccountPreferences = Readonly<{
  read(
    name: string,
  ): Promise<
    | Readonly<{ kind: 'read'; value: string | null; revision: string }>
    | Readonly<{ kind: 'failed'; why: string }>
  >
  write(
    name: string,
    value: string,
    expected: string,
  ): Promise<
    | Readonly<{ kind: 'written'; revision: string }>
    | Readonly<{ kind: 'conflict'; revision: string }>
    | Readonly<{ kind: 'unknown' }>
    | Readonly<{ kind: 'failed'; why: string }>
  >
}>

const why = (outcome: string): string =>
  outcome === 'denied' ? '没有权限读写账号上的偏好' : '账号上的偏好暂时读写不了'

export function accountPreferences(client: ClientOf<IdentityProtocol>): AccountPreferences {
  return {
    async read(name) {
      const answer = await client['read-account-preference']({ name }).catch(() => undefined)
      if (answer?.outcome !== 'succeeded')
        return { kind: 'failed', why: why(answer?.outcome ?? 'unavailable') }
      return { kind: 'read', value: answer.body.value, revision: answer.body.revision }
    },
    async write(name, value, expected) {
      const answer = await client['write-account-preference']({ name, value, expected }).catch(
        () => undefined,
      )
      if (answer?.outcome === 'succeeded')
        return { kind: 'written', revision: answer.body.revision }
      if (answer?.outcome === 'conflict')
        return { kind: 'conflict', revision: answer.body.revision }
      if (answer === undefined || answer.outcome === 'uncertain' || answer.outcome === 'unknown')
        return { kind: 'unknown' }
      return { kind: 'failed', why: why(answer.outcome) }
    },
  }
}
