import { act, render } from '@testing-library/react'
import { imProtocol } from '@omne-harness/im-protocol'
import { serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { createImUiModule } from '../../src/cordis.ts'
import type { Bindings } from '../../src/model/bindings.ts'
import type { Permissions, Workspaces } from '../../src/model/lent.ts'
import { fakeClient, SCOPE, turns } from './client.ts'
import { startShell } from './reference-shell.ts'

const OWN = serviceKey<Bindings>('test.bound-accounts')
const PLACES = serviceKey<Workspaces>('test.workspaces')
const ALLOWED = serviceKey<Permissions>('test.permissions')
export type LentInTest = Readonly<{
  own?: Bindings
  workspaces?: Workspaces
  permissions?: Permissions
}>
/** What the assembly lends of the accounts the person bound, in the hands of the test. */
export function fakeBindings(accounts: { platform: string; account: string }[] = []) {
  let state: ReturnType<Bindings['getState']> = { read: 'read', accounts, code: null, failed: null }
  const listeners = new Set<() => void>()
  const enters = (change: Partial<typeof state>) => {
    state = { ...state, ...change }
    for (const listener of listeners) listener()
  }
  const until = '2027-01-01T00:05:00.000Z'
  const bindings: Bindings = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    asks: async platform => enters({ code: { platform, code: 'ACDE3467', until } }),
    takesOff: async platform =>
      enters({ accounts: state.accounts.filter(each => each.platform !== platform) }),
  }
  return { bindings, enters }
}

export async function started(
  prepare: (fake: ReturnType<typeof fakeClient>) => void = () => {},
  { own, workspaces, permissions }: LentInTest = {},
) {
  const { root, shell } = await startShell()
  await root.plugin(
    defineUiModule({
      name: 'lends',
      needs: {},
      apply(_shell, _bound, provide) {
        if (own !== undefined) provide(OWN, own)
        if (workspaces !== undefined) provide(PLACES, workspaces)
        if (permissions !== undefined) provide(ALLOWED, permissions)
      },
    }),
  )
  const fake = fakeClient()
  prepare(fake)
  const served = await serveProtocol(root, imProtocol, fake.client)
  await root.plugin(
    createImUiModule({
      account: name => ({ page: `assets/${name}` }),
      conversation: session => ({ page: `conversation/${session}` }),
      bindings: OWN,
      workspaces: PLACES,
      permissions: ALLOWED,
    }),
  )
  await turns()
  const pages = () => shell.items('pages').map(({ id }) => id)
  return {
    ...fake,
    shell,
    served,
    pages,
    async shows(subject?: string) {
      const page = shell.items('pages').find(({ id }) => id === 'im')
      render(<>{page?.render({ scope: SCOPE, subject } as never)}</>)
      await act(turns)
    },
  }
}
