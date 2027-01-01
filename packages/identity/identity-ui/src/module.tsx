import { useState } from 'react'
import type { Plugin } from '@deepseek-ai/cordis'
import { identityProtocol, type IdentityProtocol } from '@omne-harness/identity-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { needProtocol, serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import { createAccountModel } from './model/account.ts'
import { identityParts } from './parts.ts'
import { accountPreferences, type AccountPreferences } from './model/preferences.ts'
import { createBoundAccounts, type BoundAccounts } from './model/bound-accounts.ts'
import { createLoginModel, type LoginPorts } from './model/login.ts'
import { AccountBlock, AccountRail } from './view/account-block.tsx'
import { LoginCard } from './view/login-card.tsx'

export const GATE_ID = 'identity.login'
export const accountPreferencesKey = serviceKey<AccountPreferences>('identity.account-preferences')
export const boundAccountsKey = serviceKey<BoundAccounts>('identity.bound-accounts')
export const ACCOUNT_ID = 'identity.account'
export const ACCOUNT_ORDER = 1000

type IdentityClient = ClientOf<IdentityProtocol>

function Gate(props: { ports: LoginPorts }) {
  const [model] = useState(() => createLoginModel(props.ports))
  return <LoginCard model={model} />
}

function contribute(
  shell: ShellService,
  identity: IdentityClient,
  bound: BoundAccounts,
): () => void {
  const login: LoginPorts = {
    register: identity,
    login: credentials => shell.login.login(credentials),
  }
  const account = createAccountModel({ query: identity, login: shell.login, scope: shell.scope })
  const logout = (): void => void shell.login.logout()
  shell.contribute('gate', { id: GATE_ID, render: () => <Gate ports={login} /> })
  shell.contribute(
    'sidebar',
    {
      id: ACCOUNT_ID,
      order: ACCOUNT_ORDER,
      group: 'utility',
      render: () => <AccountBlock model={account} bound={bound} logout={logout} />,
      rail: () => <AccountRail model={account} bound={bound} logout={logout} />,
    },
    { lock: true },
  )
  return () => account.dispose()
}

export const identityUiModule: Plugin.Object = defineUiModule({
  name: 'identity-ui',
  needs: { identity: needProtocol<IdentityClient>(identityProtocol) },
  apply(shell, { identity }, provide) {
    for (const part of identityParts) part.declare(shell)
    const bound = createBoundAccounts({ client: identity })
    const stop = contribute(shell, identity, bound)
    provide(boundAccountsKey, bound)
    provide(accountPreferencesKey, accountPreferences(identity))
    return stop
  },
})
