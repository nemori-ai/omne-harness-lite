import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { fileSavingSettings } from '@omne-harness/file-view-contract'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { principalVerifierKey, tenantStandingKey } from '@omne-harness/identity/cordis'
import { combinationManifest, manifestDigest, type SqlStorage } from '@omne-harness/sql-contract'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import {
  workspaceCatalogKey,
  workspaceContentsKey,
  workspaceConventionsKey,
  workspaceCopiesKey,
  workspaceGovernanceKey,
  workspaceInstancesKey,
  workspaceSourcesKey,
  workspaceTypesKey,
  workspaceTypesPlugin,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { assetDigests } from '@omne-harness/workspace-asset-source'
import { DirectoryType, localSourceFiles } from '@omne-harness/workspace-filesystem'
import { GitType } from '@omne-harness/workspace-git'
import {
  createDomainBinding,
  workspacePersistenceParticipant,
  type WorkspaceBinding,
} from '@omne-harness/workspace-local'
import { SettingDefinitionsSchema } from '@omne-harness/settings'
import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import {
  changeKeepMsOf,
  DEFAULT_CHANGE_KEEP_MS,
  workspaceBeforeStepSettings,
  workspaceChangeKeepingSettings,
  workspaceCopiesSettings,
  workspaceMentionSearchSettings,
  workspaceOutsideFilesSettings,
  workspaceTellingConventionsSettings,
} from '@omne-harness/workspace-local'
import { createWorkspaceLocalPlugin } from '@omne-harness/workspace-local/cordis'
import {
  sessionContextBlocksKey,
  sessionMentionSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  WORKSPACE_MENTION_SOURCE,
  workspaceMentionSource,
} from '@omne-harness/workspace-mention-source'
import { runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { hostSetAside } from '../execution-host/offers.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { createWorkspaceAuthority } from './authority.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { conventionPorts } from './conventions.ts'
import { RULES_AWAY_BLOCK, rulesAwayBlockOf } from './rules-away-block.ts'
import { conventionsBlockOf, WORKSPACE_CONVENTIONS_BLOCK } from './conventions-block.ts'
import { recipeBoxExemplar } from './exemplar.ts'
import { workspaceFilesPortEntry } from './files-port.ts'
import { pluginReachPorts } from './plugin-reach-ports.ts'
import { readingInTurn } from './reading-turns.ts'
import { mentionPorts } from './mentions.ts'
import { settingReader } from './setting-reader.ts'
import { createHostContents } from './contents.ts'
import { hostCopies } from './copies.ts'
import { clearStoppedMerges } from './stopped-merges.ts'
import { writesAtHolder } from './writes-at-holder.ts'
import { offerFileNews, tellElsewhere } from './file-news.ts'

const absolutePath = z.string().refine(isAbsolute)
const amount = z.number().int().positive().safe()

export const workspaceConfig = z.strictObject({
  /** The name of this node. A position belongs to at most one active instance of a node. */
  node: z.string().min(1),
  /** Of this process alone: what a process before it left here is cleared when it starts. */
  mergeDirectory: absolutePath,
  /** Of all processes together: the checkpoints of every workspace, and the copies that are laid out. */
  checkpointsDirectory: absolutePath,
  copiesDirectory: absolutePath,
  /** The parts of files still being sent: how many bytes at once, and how long after the last of a file. */
  sentParts: z.strictObject({ heldBytes: amount, keepMs: amount }),
  pluginReads: z.strictObject({
    maxConcurrent: amount,
    perTenant: amount,
    perCall: amount,
    waitMs: amount,
  }),
})

/** The storage combination of the workspace participant, from the catalogue of the running code. */
export async function workspaceCombination(): Promise<WorkspaceBinding> {
  const catalog = await productionStorageCatalog()
  const participants = [workspacePersistenceParticipant]
  const manifest = combinationManifest({ catalog, participants })
  if (manifest.kind !== 'manifest') throw new Error('workspace combination is not registrable')
  const digest = manifestDigest(manifest.manifest)
  return { combinationVersion: `harness-workspace/${digest.slice(0, 16)}`, manifestDigest: digest }
}

export const workspaceRow = defineRow({
  row: 'workspace',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      workspaceGovernanceKey,
      workspaceInstancesKey,
      workspaceCatalogKey,
      workspaceSourcesKey,
      workspaceContentsKey,
      workspaceConventionsKey,
      workspaceCopiesKey,
      workspaceTypesKey,
    ],
    injects: [storageKey, dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: workspaceConfig,
  async body(ctx, raw) {
    const { node, sentParts, pluginReads, ...places } = workspaceConfig.parse(raw)
    const { mergeDirectory } = places
    await clearStoppedMerges(mergeDirectory)
    const time = runTimeOf(ctx)
    const logger = ctx.logger('workspace')
    ctx.plugin(workspaceTypesPlugin)
    const copies = await hostCopies(ctx, places)
    const contents = createHostContents({
      now: () => time.now(),
      setAside: () => hostSetAside(ctx),
      diagnose: found => logger.warn(found),
    })
    const provider = ctx.plugin(createWorkspaceLocalPlugin(), {
      node,
      sql: {
        bind: createDomainBinding({
          storage: ctx.get(storageKey) as SqlStorage,
          combination: workspaceCombination,
          report: reason => logger.warn('no workspace storage: %s', reason),
        }),
      },
      authority: createWorkspaceAuthority({
        verifier: () => ctx.get(principalVerifierKey) as PrincipalVerifier | undefined,
        standing: () => ctx.get(tenantStandingKey) as TenantStandingSource | undefined,
      }),
      sources: { files: localSourceFiles, digests: assetDigests },
      contents,
      merger: copies.store,
      copies,
      clock: {
        now: () => time.now(),
        after: (ms: number, run: () => void) => time.after(ms, run, { background: true }),
      },
      keepChangesMs: settingReader(
        () => ctx.get(tenantIndependentSettingsKey, false),
        workspaceChangeKeepingSettings,
        changeKeepMsOf,
        DEFAULT_CHANGE_KEEP_MS,
      ),
      parts: sentParts,
      atHolder: writesAtHolder(ctx),
      tellElsewhere: instance => tellElsewhere(ctx, instance),
      diagnose: found => logger.warn(found),
      conventions: conventionPorts(ctx),
    })
    await provider.await()
    offerFileNews(ctx)
    ;(ctx.get(dynamisKey) as DynamisService).put([
      recipeBoxExemplar,
      workspaceFilesPortEntry({
        ...pluginReachPorts(ctx),
        reading: readingInTurn(contents, pluginReads, time),
      }),
    ])
    // Whoever has a setting declares it; the assembly hands it to the independent settings point.
    ctx.plugin(
      independentSettingsPlugin('workspace-outside-files-settings', workspaceOutsideFilesSettings),
    )
    ctx.plugin(
      independentSettingsPlugin(
        'workspace-change-keeping-settings',
        workspaceChangeKeepingSettings,
      ),
    )
    ctx.plugin(independentSettingsPlugin('workspace-copies-settings', workspaceCopiesSettings))
    ctx.plugin(
      independentSettingsPlugin('workspace-before-step-settings', workspaceBeforeStepSettings),
    )
    ctx.plugin(
      independentSettingsPlugin(
        'workspace-mention-search-settings',
        workspaceMentionSearchSettings,
      ),
    )
    ctx.plugin(
      independentSettingsPlugin(
        'file-view-saving-settings',
        SettingDefinitionsSchema.parse(fileSavingSettings),
      ),
    )
    ctx.plugin(
      independentSettingsPlugin(
        'workspace-telling-conventions-settings',
        workspaceTellingConventionsSettings,
      ),
    )
    ctx.inject([sessionContextBlocksKey], child => {
      child[sessionContextBlocksKey].register(
        WORKSPACE_CONVENTIONS_BLOCK,
        conventionsBlockOf(child),
      )
      child[sessionContextBlocksKey].register(RULES_AWAY_BLOCK, rulesAwayBlockOf(child))
    })
    ctx.inject([sessionMentionSourcesKey], child => {
      child.sessionMentionSources.register(
        WORKSPACE_MENTION_SOURCE,
        workspaceMentionSource(mentionPorts(child)),
      )
    })
    ctx.inject([workspaceTypesKey], child => {
      child.workspaceTypes.contribute(new DirectoryType())
      child.workspaceTypes.contribute(new GitType())
    })
    return {
      async stop() {
        await provider.dispose()
        return { kind: 'settled' }
      },
    }
  },
})
