import { expect, it } from 'vitest'
import { Service } from '@deepseek-ai/cordis'
import * as entry from '@omne-harness/workspace-cordis-contract/cordis'

const services = [
  [entry.WorkspaceGovernanceService, entry.workspaceGovernanceKey, 'workspaceGovernance'],
  [entry.WorkspaceInstancesService, entry.workspaceInstancesKey, 'workspaceInstances'],
  [entry.WorkspaceCatalogService, entry.workspaceCatalogKey, 'workspaceCatalog'],
  [entry.WorkspaceSourcesService, entry.workspaceSourcesKey, 'workspaceSources'],
  [entry.WorkspaceContentsService, entry.workspaceContentsKey, 'workspaceContents'],
  [entry.WorkspaceCopiesService, entry.workspaceCopiesKey, 'workspaceCopies'],
  [entry.WorkspaceTypesService, entry.workspaceTypesKey, 'workspaceTypes'],
  [entry.WorkspaceConventionsService, entry.workspaceConventionsKey, 'workspaceConventions'],
] as const

it('gives each face and each extension point one service identity', () => {
  for (const [service, key, name] of services) {
    expect(key).toBe(name)
    expect(service.provide).toBe(key)
    expect(service.prototype).toBeInstanceOf(Service)
  }
  expect(new Set(services.map(([, key]) => key)).size).toBe(services.length)
  expect(Object.keys(entry).sort()).toEqual(
    [
      ...services.flatMap(([service, key]) => [service.name, `${key}Key`]),
      'CONVENTION_EXAMPLE',
      'WORKSPACE_CONVENTIONS_POINT',
      'WORKSPACE_TYPES_POINT',
      'conventionsOnPoint',
      'workspaceTypesPlugin',
    ].sort(),
  )
})
