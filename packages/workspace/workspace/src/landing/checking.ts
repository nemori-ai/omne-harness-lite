import type { CheckpointId, CopySettingsRead } from '@omne-harness/workspace-contract'
import { settingsIn } from '../copies/settings-of-copy.ts'
import type { Places } from '../copies/places.ts'
import type { CheckAsked, CheckedBy } from '../copy-txn.ts'
import { digestOf } from '../gate.ts'
import type { Commits } from './commits.ts'
import { type LandingDeps, type WithCopy } from './dependencies.ts'
import { asked, named, type Asked } from './rework.ts'
import { between } from './trees.ts'

export type Checked =
  | Readonly<{ kind: 'checked'; by: CheckedBy }>
  | Readonly<{ kind: 'sent-back'; rework: Asked }>
  | Readonly<{ kind: 'running'; untilMs: number }>
  /** Something wrote in the copy meanwhile: what was checked is not what is there. */
  | Readonly<{ kind: 'changed'; rework: Asked }>

const sentBack = (rework: Asked): Checked => ({ kind: 'sent-back', rework })

/** What a project lists the things it depends on in, by the names the usual tools give it. */
const MANIFESTS =
  /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-(?:lock|workspace)\.yaml|yarn\.lock|bun\.lockb?|deno\.(?:jsonc?|lock)|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|pyproject\.toml|(?:uv|poetry|pdm)\.lock|requirements[^/]*\.txt|Pipfile(?:\.lock)?|Gemfile(?:\.lock)?|composer\.(?:json|lock)|pom\.xml|build\.gradle(?:\.kts)?|gradle\.lockfile|libs\.versions\.toml|packages\.lock\.json|[^/]+\.csproj|mix\.(?:exs|lock)|pubspec\.(?:yaml|lock)|Package\.(?:swift|resolved)|Podfile(?:\.lock)?)$/u

/** Longer than the check, so that how the check ended is heard of first. */
const CHECK_GRACE_MS = 60_000

export const createChecking = (
  deps: Pick<LandingDeps, 'store' | 'contents' | 'now'> &
    Readonly<{ places: Places; commits: Pick<Commits, 'wantCheck'> }>,
) => {
  /** Only what the source brought or the line changed since asks for it: what a project depends on is there already. */
  async function needsPreparing({ copy, checkpoints }: WithCopy, into: CheckpointId) {
    const since = copy.more.prepared ?? copy.origin.start
    return (await between(checkpoints, since, into)).some(({ path }) => MANIFESTS.test(path))
  }

  /** The run of the check on what would be written now. A run of another content tells nothing of it. */
  async function runOf(
    landing: WithCopy,
    into: CheckpointId,
    { check: command, prepare }: Readonly<{ check: string; prepare: string | null }>,
  ): Promise<CheckAsked> {
    const { ask } = landing
    const known = ask.check
    if (known?.checkpoint === into && known.command === command) return known
    const prepares = prepare !== null && (await needsPreparing(landing, into))
    const [askedAtMs, runs] = [deps.now(), prepares ? 2 : 1]
    const asked = {
      id: digestOf([ask.landing, into, String(askedAtMs)]).slice(0, 32),
      checkpoint: into,
      prepare: prepares ? prepare : null,
      command,
      askedAtMs,
      untilMs: askedAtMs + runs * ask.terms.checkMs + CHECK_GRACE_MS,
    }
    await deps.commits.wantCheck(landing, asked)
    return { ...asked, end: null }
  }

  return {
    settings: ({ copy, checkpoints }: WithCopy, into: CheckpointId): Promise<CopySettingsRead> => {
      const { tenant, source } = copy.origin
      return settingsIn(deps, checkpoints, into, { tenant, workspace: copy.workspace, source })
    },

    async check(landing: WithCopy, into: CheckpointId, read: CopySettingsRead): Promise<Checked> {
      const { ask, checkpoints } = landing
      if (read.kind === 'unreadable') {
        const { file, reason } = read
        return sentBack(asked({ kind: 'settings-unreadable', file, reason }, into))
      }
      const { check: command, prepare } = read.settings
      if (command === null) return { kind: 'checked', by: { kind: 'no-check' } }
      const known = ask.check
      if (known?.end != null && known.checkpoint !== into) {
        const files = (await between(checkpoints, known.checkpoint, into)).map(({ path }) => path)
        return {
          kind: 'changed',
          rework: asked({ kind: 'still-changing', files: named(files) }, into),
        }
      }
      const run = await runOf(landing, into, { check: command, prepare })
      const { end } = run
      if (end === null) return { kind: 'running', untilMs: run.untilMs }
      switch (end.kind) {
        case 'failed': {
          const { brief, said } = end
          return sentBack(asked({ kind: 'check-failed', command, brief, said }, into))
        }
        case 'unchecked': {
          const reason = ask.uncheckedFor
          if (reason !== null) return { kind: 'checked', by: { kind: 'unchecked', reason } }
          return sentBack(asked({ kind: 'unchecked', command, reason: end.reason }, into))
        }
        case 'passed':
          return { kind: 'checked', by: { kind: 'passed', command } }
      }
    },
  }
}
