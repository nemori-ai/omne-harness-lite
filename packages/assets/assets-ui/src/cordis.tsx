import { assetsProtocol, type AssetsProtocol } from '@omne-harness/assets-protocol'
import { CONNECTION_SERVER_POINTS, type ServerPoints } from '@omne-harness/client-assembly'
import { needPoint, needProtocol, type AttachedLayout } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import type { ClientOf } from '@omne-harness/sdk/core'
import { Fragment } from 'react'
import { generalValuesKey } from './general-values-key.ts'
import { createGeneralValues } from './model/general-values.ts'
import { assetGovernanceKey, governancePort } from './governance-port.ts'
import { createCategoryNames } from './model/category-names.ts'
import { createGovernance } from './model/governance.ts'
import { holdingClaims } from './model/holding-claims.ts'
import {
  assetsCategory,
  assetsCategoryPage,
  assetsControl,
  assetsCreateForm,
  assetsHolding,
  assetsPersonalSettings,
} from './model/points.ts'
import { assetsParts } from './parts.ts'
import { AssetsPage } from './view/assets-page.tsx'
import { PageLeavesContext, type PageLeaves } from './view/category-head.tsx'
import { ControlDrawContext } from './view/control-draw.ts'
import { boundRow } from './view/setting-row.tsx'
import { SettingsPage } from './view/settings-page.tsx'

export const ASSETS_PAGE_ORDER = 15
export const ASSETS_PAGE = 'assets'

function leavesOf(page: ShellService['page']): PageLeaves & Readonly<{ stop: () => void }> {
  let count = 0
  let was = page.get()
  const listeners = new Set<() => void>()
  const stop = page.subscribe(now => {
    const left = was === ASSETS_PAGE && now !== ASSETS_PAGE
    was = now
    if (!left) return
    count += 1
    for (const listener of listeners) listener()
  })
  return {
    stop,
    count: () => count,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Where the page of one category is, and of one of it when named: the shell's navigate takes these two. */
export function assetsPageTarget(
  category: string,
  name?: string,
): Readonly<{ page: string; subject: string }> {
  return { page: ASSETS_PAGE, subject: name === undefined ? category : `${category}:${name}` }
}
export const SETTINGS_PAGE_ORDER = 20

const inOrder: AttachedLayout = entries =>
  entries.map(entry => <Fragment key={entry.id}>{entry.node}</Fragment>)

export const assetsUiModule = defineUiModule({
  name: 'assets-ui',
  needs: {
    assets: needProtocol<ClientOf<AssetsProtocol>>(assetsProtocol),
    server: needPoint<ServerPoints>(CONNECTION_SERVER_POINTS),
  },
  apply(shell, { assets: client, server }, provide) {
    for (const part of assetsParts) part.declare(shell)
    for (const point of [
      assetsCategoryPage,
      assetsPersonalSettings,
      assetsCategory,
      assetsCreateForm,
      assetsHolding,
      assetsControl,
    ])
      point.declare(shell)
    const governance = createGovernance({ client })
    const categoryNames = createCategoryNames(client, server.get())
    const claims = holdingClaims(shell)
    const leaves = leavesOf(shell.page)
    provide(generalValuesKey, createGeneralValues(client))
    provide(assetGovernanceKey, governancePort(governance, boundRow(shell)))
    shell.contribute(
      'pages',
      {
        id: ASSETS_PAGE,
        title: '资产',
        order: ASSETS_PAGE_ORDER,
        icon: 'resource',
        render: request => {
          const { scope, subject } = request
          return scope === undefined ? null : (
            <ControlDrawContext.Provider value={shell}>
              <PageLeavesContext.Provider value={leaves}>
                <AssetsPage
                  governance={governance}
                  tenant={scope}
                  pointRequest={request}
                  {...(subject === undefined ? {} : { pointAt: subject })}
                  categoryNames={categoryNames}
                  categorySlot={category =>
                    assetsCategory.slot(shell, category, { category }, inOrder)
                  }
                  createFormSlot={(category, generic) =>
                    assetsCreateForm.slot(shell, category, { category }, entries =>
                      entries.length === 0 ? generic : inOrder(entries),
                    )
                  }
                  holdingSlot={(category, name) =>
                    assetsHolding.slot(shell, category, { category, name }, inOrder)
                  }
                  claims={claims}
                  open={(category, name) => {
                    const { page, subject } = assetsPageTarget(category, name)
                    shell.navigate(page, subject)
                  }}
                  pages={(layout, asset) =>
                    assetsCategoryPage.slot(shell, asset === undefined ? {} : { asset }, layout)
                  }
                />
              </PageLeavesContext.Provider>
            </ControlDrawContext.Provider>
          )
        },
      },
      { lock: true },
    )
    shell.contribute('pages', {
      id: 'settings',
      title: '设置',
      order: SETTINGS_PAGE_ORDER,
      icon: 'settings',
      group: 'utility',
      render: ({ scope }) =>
        scope === undefined ? null : (
          <ControlDrawContext.Provider value={shell}>
            <SettingsPage
              client={client}
              tenant={scope}
              personal={layout => assetsPersonalSettings.slot(shell, {}, layout)}
            />
          </ControlDrawContext.Provider>
        ),
    })
    shell.contribute('actions', {
      id: 'assets.settings',
      title: '打开设置',
      group: '页面',
      kind: 'ui',
      order: 0,
      keys: [{ chord: 'Mod+,', layer: 'global' }],
      available: () => true,
      run: () => shell.navigate('settings'),
    })
    return leaves.stop
  },
})

export { assetsParts } from './parts.ts'
export { generalValuesKey } from './general-values-key.ts'
export type { GeneralSetting, GeneralValues } from './model/general-values.ts'
export { assetGovernanceKey, type AssetGovernance, type CategoryView } from './governance-port.ts'
export type {
  AssetEntry,
  CategoryAssets,
  CategoryGovernance,
  CategorySnapshot,
} from './model/governance.ts'
export type { Holding } from './model/holdings.ts'
export {
  ASSETS_CATEGORY,
  ASSETS_CATEGORY_PAGE,
  ASSETS_CONTROL,
  ASSETS_CREATE_FORM,
  ASSETS_HOLDING,
  ASSETS_PERSONAL_SETTINGS,
  assetsCategory,
  assetsCategoryPage,
  assetsControl,
  assetsCreateForm,
  assetsHolding,
  assetsPersonalSettings,
  type AssetsControlSubject,
  type AssetsPageSubject,
  type CategorySubject,
  type HoldingSubject,
  type PersonalSettingsSubject,
} from './model/points.ts'
export {
  createAssetReferenceUiModule,
  type AssetReferenceControlOptions,
} from './reference-module.tsx'
