import type { Plugin } from '@deepseek-ai/cordis'
import type { Swap } from '@omne-harness/assembly'
import { rowDeclarationOf, type RowDeclaration } from './row.ts'
import { trustedScopes, visibility as s0Visibility } from './s0/rows.ts'
import { rowManifests as s0Manifests } from './s0/stubs.ts'
import type { RowId, RowManifest, ServiceName, Visibility } from './types.ts'

export const STUB_EXPORT = 'stubPlugin'

export const PLACEHOLDER_SWAP: Swap = {
  way: 'restart',
  why: 'a placeholder row that stands in for one not built yet',
}

export type Mode = 's0' | 'serve'

export type DeclaredExport = Readonly<{ plugin: Plugin.Object; declaration: RowDeclaration }>

export type Profile = Readonly<{
  mode: Mode
  allowlist: readonly string[]
  stubManifests: ReadonlyMap<RowId, RowManifest>
  visibility: Visibility
  declarations: ReadonlyMap<string, DeclaredExport>
}>

function isPluginObject(value: unknown): value is Plugin.Object {
  return (
    typeof value === 'object' &&
    value !== null &&
    'apply' in value &&
    typeof value.apply === 'function'
  )
}

const S0_PREFIX = 's0.'

function stripPrefix(name: ServiceName): ServiceName {
  return name.startsWith(S0_PREFIX) ? name.slice(S0_PREFIX.length) : name
}

export const s0Profile: Profile = {
  mode: 's0',
  allowlist: [STUB_EXPORT],
  stubManifests: s0Manifests,
  visibility: s0Visibility,
  declarations: new Map(),
}

const serveManifests: ReadonlyMap<RowId, RowManifest> = new Map(
  [...s0Manifests].map(([row, manifest]) => [
    row,
    {
      ...manifest,
      provides: manifest.provides.map(stripPrefix),
      injects: manifest.injects.map(stripPrefix),
    },
  ]),
)

export const serveVisibility: Visibility = new Map([
  ...trustedScopes.map(scope => [scope.row, [...scope.names]] as const),
  ...officialVisibility(),
])

import { officialVisibility } from './official-declared.ts'
import { RELEASE_ALLOWLIST } from './release-plugins.ts'

export function serveProfile(
  plugins?: Readonly<Record<string, unknown>>,
  extraAllowlist: readonly string[] = [],
): Profile {
  if (plugins === undefined) {
    return {
      mode: 'serve',
      allowlist: RELEASE_ALLOWLIST,
      stubManifests: serveManifests,
      visibility: serveVisibility,
      declarations: new Map(),
    }
  }
  const declarations = new Map<string, DeclaredExport>()
  const allowlist = new Set<string>(extraAllowlist)
  for (const [name, plugin] of Object.entries(plugins)) {
    if (name === STUB_EXPORT) {
      allowlist.add(name)
      continue
    }
    const declaration = rowDeclarationOf(plugin)
    if (declaration === undefined || !isPluginObject(plugin)) continue
    declarations.set(name, { plugin, declaration })
    allowlist.add(name)
  }
  return {
    mode: 'serve',
    allowlist: [...allowlist],
    stubManifests: serveManifests,
    visibility: serveVisibility,
    declarations,
  }
}
