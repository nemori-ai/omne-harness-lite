import { tenantEquals, type OrganizationId, type TenantId } from '@omne-harness/legal-identity'
import type { Duration } from '@omne-harness/utc-instant'
import type { IdentityGovernance } from '../governance.ts'
import type { IdentityOperations, IssuedLogin } from '../operations.ts'
import type { OutsideAccounts } from '../outside-accounts.ts'
import { DEFAULT_TEAM_ROLES } from '../qualification.ts'
import type { Tools } from './governance-preferences.ts'

/** The suite gives its provider these terms: a code lives for the short time, and five wrong ones rest it for the long. */
export const SUITE_TRIES = 5

type Person = Readonly<{ login: IssuedLogin; current: TenantId; account: TenantId['account'] }>
type Team = Readonly<{ organization: OrganizationId; tenant: TenantId }>
export type IdentityProviders = Readonly<{
  operations: IdentityOperations
  governance: IdentityGovernance
  outside: OutsideAccounts
}>
type Context<P extends Person> = Readonly<{
  providers(): IdentityProviders
  options: Readonly<{ short: Duration; long: Duration }>
  clock: Readonly<{ advanceBy(duration: Duration): void }>
  faults: Readonly<{
    makeUnavailable(store: 'accounts', diagnostic: string): void
    restore(): void
  }>
  fixture: Readonly<{ restart?: unknown; injectsRecordFaults?: boolean }>
  restart(): Promise<void>
  person(name: string): Promise<P>
  team(admin: P): Promise<Team>
  join(team: Team, admin: P, member: P): Promise<TenantId>
  switchTo(person: P, target: TenantId): Promise<void>
}>
type OutsideCase<P extends Person> = Readonly<{
  id: string
  rule: string
  run(context: Context<P>): Promise<'passed' | 'not-applicable'>
}>

const SLACK = 'slack:T1'
const acting = (person: Person) => ({ login: person.login.login, actingTenant: person.current })

function stepsOf<P extends Person>(tools: Tools) {
  const check: Tools['check'] = tools.check
  const kindIs: Tools['kindIs'] = tools.kindIs
  const ask = async (context: Context<P>, person: P, platform = SLACK) =>
    kindIs(
      await context.providers().outside.begin({ ...acting(person), platform }),
      'succeeded',
      'asking for a code',
    ).code
  const send = async (context: Context<P>, account: string, code: string, platform = SLACK) =>
    (await context.providers().outside.complete({ platform, account, code })).kind
  const ownerOf = async (context: Context<P>, account: string, platform = SLACK) => {
    const known = await context.providers().outside.recognize({ platform, account })
    check(known.kind !== 'basis-unavailable', 'recognizing was unavailable')
    return known.kind === 'bound' ? known.tenant : undefined
  }
  const isOf = async (context: Context<P>, account: string, tenant: TenantId, what: string) => {
    const owner = await ownerOf(context, account)
    check(owner !== undefined && tenantEquals(owner, tenant), what)
  }
  const isNobodys = async (context: Context<P>, account: string, what: string) =>
    check((await ownerOf(context, account)) === undefined, what)
  const bind = async (context: Context<P>, person: P, account: string) =>
    check(
      (await send(context, account, await ask(context, person))) === 'bound',
      'a fresh code from its platform did not bind',
    )
  return { kindIs, ask, send, ownerOf, isOf, isNobodys, bind }
}

function bindingCases<P extends Person>(tools: Tools): readonly OutsideCase<P>[] {
  const check: Tools['check'] = tools.check
  const { kindIs, ask, send, ownerOf, isOf, isNobodys, bind } = stepsOf<P>(tools)
  return [
    {
      id: 'bind-recognize-reverse',
      rule: 'ID-65: a code sent in its time from its platform binds that account, which is then read both ways',
      async run(context) {
        const ada = await context.person('ada')
        await isNobodys(context, 'U1', 'an account was bound before any code')
        await bind(context, ada, 'U1')
        await isOf(context, 'U1', ada.current, 'the account is not the one of who asked')
        const { outside } = context.providers()
        const there = await outside.accountOf({ tenant: ada.current, platform: SLACK })
        check(there.kind === 'bound' && there.account === 'U1', 'it is not read from the tenant')
        const other = await outside.accountOf({ tenant: ada.current, platform: 'other' })
        kindIs(other, 'not-bound', 'another platform')
        const listed = kindIs(await outside.list(acting(ada)), 'succeeded', 'listing')
        check(
          listed.accounts.length === 1 && listed.accounts[0]?.account === 'U1',
          'the list is not what was bound',
        )
        return 'passed'
      },
    },
    {
      id: 'code-once',
      rule: 'ID-65: a code binds one account, once',
      async run(context) {
        const ada = await context.person('ada')
        const code = await ask(context, ada)
        check((await send(context, 'U1', code)) === 'bound', 'the first use did not bind')
        check((await send(context, 'U2', code)) === 'not-bound', 'a used code bound another')
        await isNobodys(context, 'U2', 'the second sender is somebody')
        await isOf(context, 'U1', ada.current, 'the first binding went')
        return 'passed'
      },
    },
    {
      id: 'code-late',
      rule: 'ID-65: a code out of its time binds nothing',
      async run(context) {
        const ada = await context.person('ada')
        const code = await ask(context, ada)
        context.clock.advanceBy(context.options.short)
        check((await send(context, 'U1', code)) === 'not-bound', 'a late code bound')
        await isNobodys(context, 'U1', 'the sender of a late code is somebody')
        return 'passed'
      },
    },
    {
      id: 'code-of-its-platform',
      rule: 'ID-65: a code binds on the platform it was asked for, and nowhere else',
      async run(context) {
        const ada = await context.person('ada')
        const code = await ask(context, ada)
        check(
          (await send(context, 'U1', code, 'slack:T2')) === 'not-bound',
          'it bound on another platform',
        )
        check((await ownerOf(context, 'U1', 'slack:T2')) === undefined, 'somebody is there')
        return 'passed'
      },
    },
    {
      id: 'code-asked-anew',
      rule: 'ID-65: asking again voids the code before',
      async run(context) {
        const ada = await context.person('ada')
        const before = await ask(context, ada)
        const after = await ask(context, ada)
        check((await send(context, 'U1', before)) === 'not-bound', 'the void code bound')
        check((await send(context, 'U1', after)) === 'bound', 'the new code did not bind')
        return 'passed'
      },
    },
    {
      id: 'bound-is-not-taken-over',
      rule: 'ID-65: an account of one person is not bound to another, and the second of a person replaces the first',
      async run(context) {
        const ada = await context.person('ada')
        const bob = await context.person('bob')
        await bind(context, ada, 'U1')
        const code = await ask(context, bob)
        check((await send(context, 'U1', code)) === 'not-bound', 'a bound account changed hands')
        await isOf(context, 'U1', ada.current, 'the account is no longer of the first')
        await bind(context, ada, 'U3')
        await isNobodys(context, 'U1', 'the replaced account is still somebody')
        await isOf(context, 'U3', ada.current, 'the new account is nobody')
        return 'passed'
      },
    },
  ]
}

function endingCases<P extends Person>(tools: Tools): readonly OutsideCase<P>[] {
  const check: Tools['check'] = tools.check
  const { kindIs, ask, send, isOf, isNobodys, bind } = stepsOf<P>(tools)
  return [
    {
      id: 'unbind-at-once',
      rule: 'ID-66: what a person takes off is nobody at once; nobody takes off what another bound',
      async run(context) {
        const ada = await context.person('ada')
        const bob = await context.person('bob')
        await bind(context, ada, 'U1')
        const { outside } = context.providers()
        const platform = SLACK
        kindIs(await outside.remove({ ...acting(bob), platform }), 'no-change', 'taking off none')
        check(
          kindIs(await outside.list(acting(bob)), 'succeeded', 'listing').accounts.length === 0,
          'another sees it',
        )
        await isOf(context, 'U1', ada.current, 'another took it off')
        kindIs(await outside.remove({ ...acting(ada), platform }), 'succeeded', 'taking off')
        await isNobodys(context, 'U1', 'it is still somebody')
        kindIs(await outside.remove({ ...acting(ada), platform }), 'no-change', 'taking off again')
        return 'passed'
      },
    },
    {
      id: 'unbind-with-membership',
      rule: 'ID-66: a membership that ends takes the binding and the open code with it, and joining again brings neither back',
      async run(context) {
        const [ada, bob, eve] = [
          await context.person('ada'),
          await context.person('bob'),
          await context.person('eve'),
        ]
        await bind(context, bob, 'P1')
        const personal = bob.current
        const team = await context.team(ada)
        const joined = await context.join(team, ada, bob)
        await context.join(team, ada, eve)
        await bind(context, bob, 'U1')
        await bind(context, eve, 'U2')
        const open = await ask(context, bob)
        const { governance } = context.providers()
        const gone = await governance.removeMember({
          ...acting(ada),
          organization: team.organization,
          account: bob.account,
          expectedRole: DEFAULT_TEAM_ROLES.member,
        })
        kindIs(gone, 'succeeded', 'removing a member')
        await isNobodys(context, 'U1', 'a removed member is still known')
        check((await send(context, 'U9', open)) === 'not-bound', 'a code outlived the membership')
        const denied = await context.providers().outside.begin({ ...acting(bob), platform: SLACK })
        kindIs(denied, 'denied', 'asking for a code in a tenant that was lost')
        kindIs(await governance.leaveOrganization(acting(eve)), 'succeeded', 'leaving')
        await isNobodys(context, 'U2', 'who left is still known')
        await context.switchTo(bob, personal)
        await isOf(context, 'P1', personal, 'the binding of another tenant went too')
        check(tenantEquals(await context.join(team, ada, bob), joined), 'the tenant changed')
        await isNobodys(context, 'U1', 'joining again brought the binding back')
        return 'passed'
      },
    },
    {
      id: 'code-dies-with-who-asked',
      rule: 'ID-66: a code goes with the login that asked for it, and with what the person takes off',
      async run(context) {
        const ada = await context.person('ada')
        const bob = await context.person('bob')
        const { governance, outside } = context.providers()
        const taken = await ask(context, bob)
        kindIs(
          await outside.remove({ ...acting(bob), platform: SLACK }),
          'no-change',
          'taking off none',
        )
        check((await send(context, 'U2', taken)) === 'not-bound', 'a code outlived the taking off')
        const code = await ask(context, ada)
        await governance.revokeLogin({ login: ada.login.login, target: ada.login.login })
        check((await send(context, 'U1', code)) === 'not-bound', 'a code outlived its login')
        await isNobodys(context, 'U1', 'the sender is somebody')
        return 'passed'
      },
    },
    {
      id: 'code-seen-by-others',
      rule: 'ID-65: a code that others may have seen is void, and binds neither them nor the person',
      async run(context) {
        const ada = await context.person('ada')
        const { outside } = context.providers()
        const code = await ask(context, ada)
        kindIs(await outside.spoil({ code: 'ACDE3467' }), 'no-change', 'voiding a code of nobody')
        kindIs(await outside.spoil({ code }), 'spoiled', 'voiding a code')
        kindIs(await outside.spoil({ code }), 'no-change', 'voiding it again')
        for (const account of ['U2', 'U1'])
          check((await send(context, account, code)) === 'not-bound', 'a void code bound')
        check((await send(context, 'U1', await ask(context, ada))) === 'bound', 'a new one did not')
        return 'passed'
      },
    },
    {
      id: 'wrong-codes-rest',
      rule: 'ID-65: after so many wrong codes in a row an account there is not listened to for a while, and the answer stays the same',
      async run(context) {
        const ada = await context.person('ada')
        const wrong = async (account: string, times: number) => {
          for (let each = 0; each < times; each++)
            check((await send(context, account, 'ACDE3467')) === 'not-bound', 'a wrong code bound')
        }
        await wrong('U1', SUITE_TRIES - 1)
        await bind(context, ada, 'U1')
        await wrong('U2', SUITE_TRIES - 1)
        await wrong('U3', SUITE_TRIES)
        const code = await ask(context, ada)
        check((await send(context, 'U3', code)) === 'not-bound', 'a resting account was heard')
        check((await send(context, 'U2', code)) === 'bound', 'the rest is of every account')
        context.clock.advanceBy(context.options.long)
        check(
          (await send(context, 'U3', await ask(context, ada))) === 'bound',
          'the rest does not end',
        )
        return 'passed'
      },
    },
  ]
}

function boundaryCases<P extends Person>(tools: Tools): readonly OutsideCase<P>[] {
  const check: Tools['check'] = tools.check
  const { kindIs, ask, send, isOf, bind } = stepsOf<P>(tools)
  return [
    {
      id: 'bind-by-live-login',
      rule: 'ID-65: only a live login acting for its own tenant asks, lists and takes off',
      async run(context) {
        const ada = await context.person('ada')
        const bob = await context.person('bob')
        await bind(context, ada, 'U1')
        const { governance, outside } = context.providers()
        const all = async (
          who: Readonly<{ login: IssuedLogin['login']; actingTenant: TenantId }>,
        ) => {
          kindIs(await outside.begin({ ...who, platform: SLACK }), 'denied', 'asking')
          kindIs(await outside.list(who), 'denied', 'listing')
          kindIs(await outside.remove({ ...who, platform: SLACK }), 'denied', 'taking off')
        }
        await all({ login: bob.login.login, actingTenant: ada.current })
        kindIs(
          await outside.begin({ ...acting(ada), platform: '' }),
          'denied',
          'a platform without a name',
        )
        await governance.revokeLogin({ login: ada.login.login, target: ada.login.login })
        await all(acting(ada))
        await isOf(context, 'U1', ada.current, 'the binding went with a login')
        return 'passed'
      },
    },
    {
      id: 'bound-is-no-login',
      rule: 'ID-65: neither a code nor a bound account is recognized as a login, and an answer carries none',
      async run(context) {
        const ada = await context.person('ada')
        const code = await ask(context, ada)
        await bind(context, ada, 'U1')
        const { operations, outside } = context.providers()
        for (const loginProof of [code, 'U1', `${SLACK}/U1`])
          kindIs(await operations.recognizeLogin({ loginProof }), 'invalid', 'a login by binding')
        const known = await outside.recognize({ platform: SLACK, account: 'U1' })
        check(
          Object.keys(known).join() === 'kind,tenant',
          'recognizing answers more than the tenant',
        )
        return 'passed'
      },
    },
    {
      id: 'bound-unreadable',
      rule: 'ID-65: a record that cannot be read is no answer: neither bound nor not',
      async run(context) {
        if (context.fixture.injectsRecordFaults !== true) return 'not-applicable'
        const ada = await context.person('ada')
        const code = await ask(context, ada)
        const { outside } = context.providers()
        context.faults.makeUnavailable('accounts', 'down')
        const there = { platform: SLACK, account: 'U1' }
        kindIs(await outside.complete({ ...there, code }), 'basis-unavailable', 'sending a code')
        kindIs(await outside.recognize(there), 'basis-unavailable', 'recognizing')
        const reverse = await outside.accountOf({ tenant: ada.current, platform: SLACK })
        kindIs(reverse, 'basis-unavailable', 'reading it from the tenant')
        context.faults.restore()
        check((await send(context, 'U1', code)) === 'bound', 'the code was lost')
        return 'passed'
      },
    },
    {
      id: 'bound-after-restart',
      rule: 'ID-65: a binding, an open code and the count of wrong ones outlive the process',
      async run(context) {
        if (context.fixture.restart === undefined) return 'not-applicable'
        const ada = await context.person('ada')
        const bob = await context.person('bob')
        await bind(context, ada, 'U1')
        const code = await ask(context, bob)
        for (let each = 0; each < SUITE_TRIES; each++) await send(context, 'U3', 'ACDE3467')
        await context.restart()
        await isOf(context, 'U1', ada.current, 'the binding was lost')
        check((await send(context, 'U3', code)) === 'not-bound', 'the rest was forgotten')
        check((await send(context, 'U2', code)) === 'bound', 'the open code was lost')
        return 'passed'
      },
    },
  ]
}

/** ID-65, ID-66: whose own an account there is, who may bind and unbind it, and what ends it. */
export const outsideAccountCases = <P extends Person>(tools: Tools): readonly OutsideCase<P>[] => [
  ...bindingCases<P>(tools),
  ...endingCases<P>(tools),
  ...boundaryCases<P>(tools),
]
