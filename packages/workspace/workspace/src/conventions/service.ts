import type { WorkspaceConventions } from '@omne-harness/workspace-contract'
import { createDeclaring } from './declaring.ts'
import type { ConventionsDependencies } from './dependencies.ts'
import { createLooking } from './looking.ts'

export const createConventions = <P>(
  deps: ConventionsDependencies<P>,
): WorkspaceConventions<P> => ({
  read: createLooking(deps),
  ...createDeclaring(deps),
})
