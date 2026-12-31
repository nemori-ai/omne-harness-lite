import type {
  OfficialDeclares,
  OfficialModelConsumer,
  OfficialTool,
} from '@omne-harness/plugin-official/cordis'
import { settingItem } from '@omne-harness/session-contract'
import { OFFICIAL_PLUGINS, type ListedPlugin } from './official-plugins.ts'
import { TOOL_RELEASE_OWNER } from './entry/tool-release-owner.ts'
import type { ReleasedSetting } from './rows/authorization/adapters.ts'
import type { SystemPurpose } from './rows/authorization/cells.ts'
import type { RowId, ServiceName } from './types.ts'

type Listed = Readonly<Record<string, ListedPlugin>>

/** What the listed official Plugins declare, put together into the tables the application reads before it starts. */
export const officialTools = (
  listed: Listed = OFFICIAL_PLUGINS,
): readonly (OfficialTool & Readonly<{ broughtBy: string }>)[] =>
  Object.values(listed).flatMap(({ declares }) =>
    (declares?.tools ?? []).map(tool => ({ ...tool, broughtBy: declares!.package })),
  )

export const officialPackages = (listed: Listed = OFFICIAL_PLUGINS): readonly string[] =>
  Object.values(listed).flatMap(({ declares }) =>
    declares === undefined ? [] : [declares.package],
  )

export const officialModelConsumers = (
  listed: Listed = OFFICIAL_PLUGINS,
): readonly OfficialModelConsumer[] =>
  Object.values(listed).flatMap(({ declares }) => declares?.modelConsumers ?? [])

/** Whether an official Plugin of this release looks at actions before a person is asked. Away for a while, it is still brought: then nobody looked. */
export const bringsReviewer = (listed: Listed = OFFICIAL_PLUGINS): boolean =>
  Object.values(listed).some(({ declares }) => declares?.reviewsActions === true)

export const officialStorage = (listed: Listed = OFFICIAL_PLUGINS) =>
  Object.values(listed).flatMap(({ declares }) => {
    const materials = declares?.storage?.()
    return materials === undefined ? [] : [materials]
  })

export const officialRules = (listed: Listed = OFFICIAL_PLUGINS) =>
  Object.values(listed).flatMap(({ rules }) => rules ?? [])

/** The settings a released call may write, each with the tool as its own definition names it. */
export const officialReleasedSettings = (
  listed: Listed = OFFICIAL_PLUGINS,
): readonly ReleasedSetting[] =>
  Object.values(listed).flatMap(({ declares, released = [] }) =>
    released.flatMap(({ tool: name, setting, value }) =>
      (declares?.tools ?? [])
        .filter(tool => tool.name === name)
        .map(() => ({
          tool: { owner: TOOL_RELEASE_OWNER, name },
          item: settingItem(setting),
          value,
        })),
    ),
  )

export const officialVisibility = (
  listed: Listed = OFFICIAL_PLUGINS,
): readonly (readonly [RowId, readonly ServiceName[]])[] =>
  Object.entries(listed).map(([name, { sees }]) => [name as RowId, sees ?? []])

/** The purposes each component is allowed: those its plugin asks for and the deployment wrote. Neither alone allows anything. */
export function officialGrants(
  listed: Listed = OFFICIAL_PLUGINS,
): Readonly<Record<string, readonly SystemPurpose[]>> {
  const allowed = Object.values(listed).flatMap(({ declares, grants = {} }) =>
    (declares?.actors ?? []).map(
      ({ component, purposes }) =>
        [
          component,
          (grants[component] ?? []).filter(purpose => purposes.includes(purpose)),
        ] as const,
    ),
  )
  const twice = allowed.find(([name], at) => allowed.findIndex(([other]) => other === name) !== at)
  if (twice !== undefined) throw new Error(`two official plugins act as ${twice[0]}`)
  return Object.fromEntries(allowed)
}

/** The purposes a plugin asks for and the deployment did not write, each with its component. */
export const ungranted = ({
  declares,
  grants = {},
}: Readonly<{
  declares: OfficialDeclares | undefined
  grants?: ListedPlugin['grants']
}>): readonly string[] =>
  (declares?.actors ?? []).flatMap(({ component, purposes }) =>
    purposes
      .filter(purpose => !(grants[component] ?? []).some(granted => granted === purpose))
      .map(purpose => `${purpose} for ${component}`),
  )
