import { Service, type Context } from '@deepseek-ai/cordis'
import type { JsonValue } from '@omne-harness/json-text'
import type { WorkspaceTargets } from '@omne-harness/session-access'
import {
  createStepDirectory,
  directoryInForce,
  heldNow,
  type StepDirectory,
  type StepDirectoryInput,
  type StepDirectoryPorts,
  type WorkingDirectoryTargets,
} from '@omne-harness/session-adapters/cordis'
import { sourcesKept } from '@omne-harness/workspace-drb'
import { filesScopeOf } from '../workspace-outside-files/reach.ts'
import type { WorkspaceOutsideFilesService } from '../workspace-outside-files/service.ts'

export const sessionWorkingDirectoryKey = 'sessionWorkingDirectory'

type InForceInput = Pick<StepDirectoryInput<unknown>, 'principal' | 'tenant' | 'snapshot'>

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionWorkingDirectory: SessionWorkingDirectory
  }
}

/**
 * The step action that settles the working directory of a session.
 * @owner apps/harness-server/src/rows/session-ad03
 */
export class SessionWorkingDirectory extends Service implements StepDirectory<unknown> {
  readonly refresh: StepDirectory<unknown>['refresh']
  readonly attachedNow: NonNullable<StepDirectory<unknown>['attachedNow']> | undefined
  readonly inspectHistory: NonNullable<StepDirectory<unknown>['inspectHistory']>
  readonly qualifyHistory: NonNullable<StepDirectory<unknown>['qualifyHistory']>
  /** The directory a step beginning on this snapshot stands at, worked out as the step does. */
  readonly inForce: (input: InForceInput) => ReturnType<typeof directoryInForce<unknown>>

  /** The marks for reading only the session carries at this snapshot. */
  readonly held: (input: InForceInput) => ReturnType<typeof heldNow<unknown>>

  constructor(ctx: Context, sources: StepDirectoryPorts<unknown>) {
    super(ctx, sessionWorkingDirectoryKey)
    const step = createStepDirectory<unknown>(sources)
    this.refresh = step.refresh
    this.attachedNow = step.attachedNow
    this.qualifyHistory = step.qualifyHistory
    this.inspectHistory = step.inspectHistory
    this.inForce = input => directoryInForce(sources, input)
    this.held = input => heldNow(sources, input)
  }
}

/** The marks for reading only a session carries now, for a session that is started from it: what its creation keeps of them. Null: they cannot be told now. */
export async function marksCarriedBy(
  ctx: Context,
  { principal, tenant }: Pick<InForceInput, 'principal' | 'tenant'>,
  snapshot: InForceInput['snapshot'],
): Promise<readonly JsonValue[] | null> {
  const read = await ctx
    .get(sessionWorkingDirectoryKey, false)
    ?.held({ principal, tenant, snapshot })
  return read?.kind === 'read' ? (read.value as readonly unknown[] as readonly JsonValue[]) : null
}

type Verifying = Readonly<{
  check(
    input: Parameters<WorkingDirectoryTargets<unknown>['check']>[0],
  ): ReturnType<WorkspaceTargets['check']>
}>

/** The workspace's verification, and how far file requests reach from the instance under the tenant's setting, read now. */
export function reachingTargets(
  targets: Verifying | undefined,
  outsideFiles: () => Pick<WorkspaceOutsideFilesService, 'read'> | undefined,
): WorkingDirectoryTargets<unknown> | undefined {
  if (targets === undefined) return undefined
  return {
    async check(input) {
      const checked = await targets.check(input)
      switch (checked.kind) {
        case 'refused':
          return checked
        case 'unavailable':
          return {
            kind: 'unavailable',
            diagnostic: 'the workspace owner could not verify the selected instance',
          }
        case 'attachable':
          break
      }
      const reader = outsideFiles()
      if (reader === undefined)
        return {
          kind: 'unavailable',
          diagnostic: 'the row that reads the setting for files outside the workspace is not there',
        }
      const outside = await reader.read(input.tenant)
      if ('failure' in outside)
        return {
          kind: 'unavailable',
          diagnostic: `the setting for files outside the workspace is not readable: ${outside.failure}`,
        }
      return {
        kind: 'attachable',
        directory: checked.directory,
        ...(checked.rootIdentity === undefined ? {} : { rootIdentity: checked.rootIdentity }),
        ...(checked.rules === undefined ? {} : { rules: checked.rules }),
        files: {
          ...filesScopeOf(outside.ok, checked.directory),
          ...sourcesKept(checked.directory, checked.copiedFrom),
        },
      }
    },
  }
}
