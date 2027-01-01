import { accountEquals, tenantEquals, type LoginStateId } from '@omne-harness/legal-identity'
import type { IdentityGovernance } from '../governance.ts'
import type { IdentityOperations } from '../operations.ts'
import { withPreferenceCases, type Tools } from './governance-preferences.ts'
import { outsideAccountCases } from './outside-accounts-contract.ts'

type Login = Readonly<{ login: LoginStateId; loginProof: string }>
type Person = Readonly<{ login: Login }>
type Context = Readonly<{
  providers(): Readonly<{ governance: IdentityGovernance; operations: IdentityOperations }>
  person(name: string): Promise<Person>
  another(person: Person): Promise<Login>
}>

const own = (person: Person) => ({ login: person.login.login })

type DelegationCase = Readonly<{
  id: string
  rule: string
  run(context: Context): Promise<'passed'>
}>

function delegationCases(tools: Tools): readonly DelegationCase[] {
  const check: Tools['check'] = tools.check
  const kindIs: Tools['kindIs'] = tools.kindIs
  return [
    {
      id: 'delegate-named-and-ends-alone',
      rule: 'a delegated login is of the same account, says whom it was given to, and ends without its issuer',
      async run(context: Context) {
        const ada = await context.person('ada')
        const { governance, operations } = context.providers()
        const given = await governance.delegateLogin({ ...own(ada), delegate: '外部 agent' })
        check(given.kind === 'succeeded', `delegating gave ${given.kind}`)
        const known = await operations.recognizeLogin({ loginProof: given.loginProof })
        const plain = await operations.recognizeLogin({ loginProof: ada.login.loginProof })
        check(known.kind === 'recognized', `a delegated login gave ${known.kind}`)
        check(plain.kind === 'recognized', `the issuer gave ${plain.kind}`)
        check(known.delegate === '外部 agent', 'the login does not say whom it was given to')
        check(!('delegate' in plain), 'a login of the person names a delegate')
        check(accountEquals(known.account, plain.account), 'the account is another')
        check(tenantEquals(known.tenant, plain.tenant), 'the tenant is another')
        for (const delegate of ['', '  ', 'a\nb', 'x'.repeat(65)])
          kindIs(await governance.delegateLogin({ ...own(ada), delegate }), 'denied', 'no name')
        kindIs(
          await governance.revokeLogin({ ...own(ada), target: given.login }),
          'succeeded',
          'revoking',
        )
        const ended = await operations.recognizeLogin({ loginProof: given.loginProof })
        kindIs(ended, 'invalid', 'a revoked delegated login')
        const still = await operations.recognizeLogin({ loginProof: ada.login.loginProof })
        check(still.kind === 'recognized', 'the issuer ended')
        return 'passed'
      },
    },
    {
      id: 'delegate-by-live-login-only',
      rule: 'a login that ended gives none, and a login proof with another name in it is no login',
      async run(context: Context) {
        const ada = await context.person('ada')
        const second = await context.another(ada)
        const { governance, operations } = context.providers()
        const given = await governance.delegateLogin({ ...own(ada), delegate: 'one' })
        check(given.kind === 'succeeded', `delegating gave ${given.kind}`)
        const parts = given.loginProof.split('.')
        const renamed = [parts[0], Buffer.from('two').toString('base64url'), parts[2]].join('.')
        for (const loginProof of [renamed, parts[2] ?? ''])
          kindIs(await operations.recognizeLogin({ loginProof }), 'invalid', 'a changed proof')
        await governance.revokeLogin({ ...own(ada), target: second.login })
        const late = await governance.delegateLogin({ login: second.login, delegate: 'one' })
        kindIs(late, 'denied', 'a revoked login delegating')
        return 'passed'
      },
    },
  ]
}

/** The cases of what an account does with its own preferences, logins and accounts elsewhere, after the given ones. */
export function withOwnAccountCases<C>(tools: Tools, cases: readonly C[]): readonly C[] {
  return withPreferenceCases(tools, [
    ...cases,
    ...(delegationCases(tools) as readonly C[]),
    ...(outsideAccountCases(tools) as readonly C[]),
  ])
}
