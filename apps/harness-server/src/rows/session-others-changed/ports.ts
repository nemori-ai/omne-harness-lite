import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { withinScope } from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import { decodeAgentExecutionId } from '@omne-harness/agent-contract'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { sleep, type TimeSource } from '@omne-harness/time-source'
import type {
  AttachedInstance,
  FilesReach,
  OthersChangedPorts,
  WorkingDirectory,
} from '@omne-harness/session-adapters'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  instanceId,
  type ContentVersion,
  type RelativePath,
  type TouchedHere,
} from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { runTimeOf } from '../../entry/time.ts'
import { sessionFileReadingKey, type ReadingNow } from '../authorization/file-reading.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { beforeStepLimitReader } from '../workspace/before-step.ts'

type Attached = AttachedInstance & Readonly<{ root: string; files: FilesReach }>

/** The instances a session stands in, each with its root and how far its file tools read. */
export function instancesOf(value: WorkingDirectory): readonly Attached[] {
  if (value.state === 'attached') {
    const { workspace, instance, directory: root, files } = value
    return [{ workspace, instance, root, files, name: workspace }]
  }
  if (value.state !== 'drb') return []
  return value.places.flatMap(place => {
    if (place.state !== 'usable' || place.ref?.kind !== 'workspace') return []
    const { identity: workspace, scope } = place.ref
    const instance =
      typeof scope === 'object' && scope !== null && 'instance' in scope ? scope['instance'] : null
    if (typeof instance !== 'string') return []
    return [{ workspace, instance, root: place.directory, files: value.files, name: place.name }]
  })
}

export function othersChangedPorts(ctx: Context): OthersChangedPorts<unknown, Attached> {
  const coordinator = ctx.intercept(sessionKey, { caller: 'coordinator' })
  const session = () => coordinator.get(sessionKey, false)
  const time = runTimeOf(ctx)
  const waits: TimeSource = {
    ...time,
    after: (ms, fire) => time.after(ms, fire, { background: true }),
  }
  const limitMs = beforeStepLimitReader(() => ctx.get(tenantIndependentSettingsKey, false))

  return {
    async readWork(at) {
      return (
        session()?.work.readWork(at) ?? {
          failure: { kind: 'unavailable', owner: 'session', diagnostic: 'not here now' },
        }
      )
    },

    async attached({ principal, tenant }, snapshot) {
      const value = await ctx
        .get(sessionWorkingDirectoryKey, false)
        ?.inForce({ principal, tenant, snapshot })
      return value === undefined || 'unavailable' in value ? null : instancesOf(value)
    },

    async news({ principal, tenant }, place, { here, execution, ...asked }) {
      const changes = ctx.get(workspaceContentsKey, false)?.changes
      const workspace = workspaceCodec.parse(place.workspace)
      const instance = instanceId(place.instance)
      const acting = sessionWorkOf(principal, tenant)?.principal
      const running = decodeAgentExecutionId(execution)
      if (changes === undefined || !workspace.ok || instance === null) return null
      if (acting === undefined || 'failure' in running) return null
      let gate: Promise<ReadingNow> | undefined
      const answer = await changes.unheard(
        { principal, tenant },
        { workspace: workspace.value, instance },
        {
          ...asked,
          files: asked.files.map((file): TouchedHere => ({
            ...file,
            path: file.path as RelativePath,
            version: file.version as ContentVersion | null,
          })),
          async mayRead(path) {
            const { root, files } = (await here()) ?? {}
            if (!root || !files || !withinScope(files, 'read', join(root, path), hostPathStyle()))
              return false
            const asked = { principal: acting, tenant, execution: running.ok }
            gate ??= ctx.get(sessionFileReadingKey, false)?.mayRead(asked)
            const may = (await gate) ?? 'unavailable'
            if (may === 'unavailable')
              throw new Error('whether it may read files cannot be told now')
            return may === true
          },
        },
      )
      return answer.kind === 'read' ? answer : null
    },

    async receive({ principal }) {
      const faces = session()
      return faces === undefined
        ? null
        : input => faces.reconciliation.receive({ principal, ...input })
    },

    limitMs,
    now: () => time.now(),
    pause: async (ms, signal) => void (await sleep(waits, ms, signal)),
    warn: line => ctx.logger('session-others-changed').warn(line),
  }
}
