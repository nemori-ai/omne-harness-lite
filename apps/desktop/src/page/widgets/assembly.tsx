import type { Plugin } from '@deepseek-ai/cordis'
import { identityProtocol } from '@omne-harness/identity-protocol'
import { createAccountModel, type TenantQuery } from '@omne-harness/identity-ui'
import { pluginOfFiber } from '@omne-harness/plugin-protocol'
import { createPluginUiModule } from '@omne-harness/plugin-ui/cordis'
import { needProtocol } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import * as ui from '@omne-harness/ui-kit'
import { GIVEN_ENTRIES } from '../handed.ts'
import { handedReact } from '../surface/handed-react.ts'
import { pluginFilePath } from '../../shared/plugin-path.ts'
import { LOOK_KEY, storedTenantTexts } from '../shell/tenant-text.ts'

/** Reads the tenant once logged in, the way the account block of the main window does. */
const tenantFollower = defineUiModule({
  name: 'widget-tenant',
  needs: { identity: needProtocol<TenantQuery>(identityProtocol) },
  apply(shell, { identity }) {
    const model = createAccountModel({ query: identity, login: shell.login, scope: shell.scope })
    return () => model.dispose()
  },
})

/** Which plugin put an entry, from the scope it was put in. */
export const pluginOf = (fiber: string): string | undefined => pluginOfFiber(fiber)

/** The modules of the widget host page: who the tenant is, and the loader of plugins. */
export function widgetModules(store: () => Storage): readonly Plugin.Object[] {
  return [
    tenantFollower,
    createPluginUiModule({
      looks: storedTenantTexts(store, LOOK_KEY),
      code: {
        given: { React: handedReact, ui },
        entries: GIVEN_ENTRIES,
        load: (name, version, path) =>
          import(/* @vite-ignore */ pluginFilePath(name, version, path)),
        files: (name, version) => pluginFilePath(name, version, ''),
      },
    }),
  ]
}
