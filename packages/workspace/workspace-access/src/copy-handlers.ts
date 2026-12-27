import type { AccessContribution, FrameSource } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { prepare, UNAVAILABLE, type Login, type WorkspaceContributionInput } from './prepare.ts'

type Operations = AccessContribution<WorkspaceProtocol>['operations']
type Moves = 'undo-landing' | 'redo-landing' | 'sort-out-landing'
type Acts = Moves | 'discard-copy' | 'bring-back-copy' | 'continue-copy'
type Reads = 'list-copies' | 'look-at-copy' | 'list-landings' | 'read-landing' | 'read-landed-file'
type Handlers = Pick<Operations, Acts | `query-${Acts}` | Reads>
type ObserveCopies = WorkspaceProtocol['observations']['observe-copies']

/** Nothing behind them tells of copies yet, so whoever may ask is told that they cannot be read now. */
export function createCopyHandlers(input: WorkspaceContributionInput): Handlers {
  const notHere = async (
    { principal }: Readonly<{ principal: Login }>,
    { tenant }: Readonly<{ tenant: TenantId }>,
  ) => {
    const ready = await prepare(input, principal, tenant)
    return ready.outcome === null ? UNAVAILABLE : ready
  }
  return {
    'list-copies': notHere,
    'look-at-copy': notHere,
    'list-landings': notHere,
    'read-landing': notHere,
    'read-landed-file': notHere,
    'undo-landing': notHere,
    'query-undo-landing': notHere,
    'redo-landing': notHere,
    'query-redo-landing': notHere,
    'sort-out-landing': notHere,
    'query-sort-out-landing': notHere,
    'discard-copy': notHere,
    'query-discard-copy': notHere,
    'bring-back-copy': notHere,
    'query-bring-back-copy': notHere,
    'continue-copy': notHere,
    'query-continue-copy': notHere,
  }
}

export const createCopyObservation =
  (input: WorkspaceContributionInput): FrameSource<ObserveCopies> =>
  async ({ principal }, { tenant }) => {
    const ready = await prepare(input, principal, tenant)
    return ready.outcome === null ? UNAVAILABLE : ready
  }
