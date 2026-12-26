import { mkdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { anyWorkingBelow } from '@omne-harness/execution-environment-host-local'
import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  CopyTermsReader,
  CopyUses,
  InstanceId,
  LandingPermits,
} from '@omne-harness/workspace-contract'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { localCopyDirectories } from '@omne-harness/workspace-filesystem'
import {
  copyTermsIn,
  workspaceCopiesSettings,
  type CopiesOptions,
} from '@omne-harness/workspace-local'
import {
  tenantIndependentSettingsKey,
  type TenantIndependentSettingsService,
} from '../governance/independent-settings-service.ts'

/** What whoever knows the sessions mounts for the copies: read at each call, absent while its row is not started. */
export type CopiesHolder = {
  uses: CopyUses | null
  permits: LandingPermits | null
  landingAsked: ((source: InstanceId) => void) | null
}

const holders = new WeakMap<Context, CopiesHolder>()

export function copiesHolder(ctx: Context): CopiesHolder {
  const known = holders.get(ctx.root) ?? { uses: null, permits: null, landingAsked: null }
  holders.set(ctx.root, known)
  return known
}

/** A tenant whose settings cannot be read now lands nothing by the ones they would be by default. */
export const copyTermsReader =
  (settings: () => TenantIndependentSettingsService | undefined): CopyTermsReader =>
  async tenant => {
    const service = settings()
    const text = tenantCodec.encode(tenant)
    if (service === undefined || !text.ok) return null
    const set = await service.valuesOf(text.value, workspaceCopiesSettings).catch(() => 'unknown')
    return set === 'unknown' ? null : copyTermsIn(set as Readonly<Record<string, unknown>>)
  }

/** What whoever writes files on this host has beside them for an instant. */
const NAMES_LEFT_OUT = ['.omne-held-*', '.omne-new-*', '.omne-copy-*']
const NOT_MOUNTED = 'whoever knows the sessions is not here now'

export type CopiesPlaces = Readonly<{
  mergeDirectory: string
  checkpointsDirectory: string
  copiesDirectory: string
}>

async function realDirectory(path: string): Promise<string> {
  await mkdir(path, { recursive: true, mode: 0o700 })
  return realpath(path)
}

export async function hostCopies(ctx: Context, places: CopiesPlaces): Promise<CopiesOptions> {
  const holder = copiesHolder(ctx)
  const copiesDirectory = await realDirectory(places.copiesDirectory)
  const settingsDirectory = process.env['XDG_CONFIG_HOME']
  return {
    store: createGitCheckpoints({
      scratchDirectory: places.mergeDirectory,
      repositoriesDirectory: await realDirectory(places.checkpointsDirectory),
      copiesDirectory,
      person: { home: homedir(), ...(settingsDirectory && { settingsDirectory }) },
      namesLeftOut: NAMES_LEFT_OUT,
    }),
    copiesDirectory,
    directories: localCopyDirectories,
    processes: { anyBelow: anyWorkingBelow },
    uses: { isInUse: async of => holder.uses?.isInUse(of) ?? 'unavailable' },
    terms: copyTermsReader(() => ctx.get(tenantIndependentSettingsKey, false)),
    landingAsked: source => holder.landingAsked?.(source),
    permits: {
      mayWrite: async asked =>
        holder.permits?.mayWrite(asked) ?? { kind: 'unavailable', diagnostic: NOT_MOUNTED },
    },
    // A project that names a check is given no copies yet, so this is asked only of one that came to name it since.
    checks: {
      check: async () => ({ kind: 'unchecked', reason: 'checks are not run before a landing yet' }),
    },
  }
}
