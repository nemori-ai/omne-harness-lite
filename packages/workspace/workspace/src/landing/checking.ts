import type { CheckpointId, CopySettingsRead } from '@omne-harness/workspace-contract'
import { settingsIn } from '../copies/settings-of-copy.ts'
import type { Places } from '../copies/places.ts'
import { kept } from '../copies/trouble.ts'
import type { CheckedBy } from '../copy-txn.ts'
import { recordSide, type LandingDeps, type WithCopy } from './dependencies.ts'
import { asked, named, type Asked } from './rework.ts'
import { between } from './trees.ts'

export type Checked =
  | Readonly<{ kind: 'checked'; by: CheckedBy }>
  | Readonly<{ kind: 'sent-back'; rework: Asked }>
  | Readonly<{ kind: 'running'; forMs: number }>
  /** Something wrote in the copy meanwhile: what was checked is not what is there. */
  | Readonly<{ kind: 'changed'; rework: Asked }>

const sentBack = (rework: Asked): Checked => ({ kind: 'sent-back', rework })

export const createChecking = (
  deps: Pick<LandingDeps, 'store' | 'contents' | 'checks'> & Readonly<{ places: Places }>,
) => ({
  settings: ({ copy, checkpoints }: WithCopy, into: CheckpointId): Promise<CopySettingsRead> => {
    const { tenant, source } = copy.origin
    return settingsIn(deps, checkpoints, into, { tenant, workspace: copy.workspace, source })
  },

  async check(landing: WithCopy, into: CheckpointId, read: CopySettingsRead): Promise<Checked> {
    const { ask, copy, checkpoints, inCopy, line } = landing
    if (read.kind === 'unreadable') {
      const { file, reason } = read
      const rework = { kind: 'settings-unreadable', file, reason } as const
      return sentBack(asked(rework, rework))
    }
    const { check: command, prepare } = read.settings
    if (command === null) return { kind: 'checked', by: { kind: 'no-check' } }
    const { tenant, line: of } = copy.origin
    const { checkMs: timeoutMs } = ask.terms
    const run = { landing: ask.landing, copy: copy.copy, tenant, line: of, checkpoint: into }
    const end = await deps.checks.check({ ...run, prepare, command, timeoutMs })
    switch (end.kind) {
      case 'running':
        return { kind: 'running', forMs: timeoutMs }
      case 'failed': {
        const rework = { kind: 'check-failed', command, said: end.said } as const
        return sentBack(asked(rework, rework))
      }
      case 'unchecked': {
        const reason = ask.uncheckedFor
        if (reason !== null) return { kind: 'checked', by: { kind: 'unchecked', reason } }
        const rework = { kind: 'unchecked', command, reason: end.reason } as const
        return sentBack(asked(rework, rework))
      }
      case 'passed': {
        const { checkpoint } = kept(await recordSide(landing, inCopy, line, into))
        if (checkpoint === into) return { kind: 'checked', by: { kind: 'passed', command } }
        const files = await between(checkpoints, into, checkpoint)
        const paths = files.map(({ path }) => path)
        const rework = { kind: 'still-changing', files: named(paths) } as const
        return { kind: 'changed', rework: asked(rework, checkpoint) }
      }
    }
  },
})
