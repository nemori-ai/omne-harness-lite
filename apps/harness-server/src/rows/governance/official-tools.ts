import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import { OfficialToolsService, type BindOfficialTool } from '@omne-harness/plugin-official/cordis'
import { toolGenerationsKey, toolToolsPoint } from '@omne-harness/tool-cordis-contract/cordis'
import type { ToolGenerations } from '@omne-harness/tool-cordis-contract/cordis'
import { officialItem } from '../../assets/official-holdings.ts'
import { standOfficialTool } from '../../entry/official-tools.ts'
import { registrantOf, type ToolRelease } from '../../entry/tool-release.ts'
import type { ToolReleaseEntry } from '../../entry/tool-release-manifest.ts'
import { pauseAfterFailures } from '../../retry-pause.ts'
import { toolAssetPublication } from './tool-assets.ts'

/** A tool of the release as its point holds it. */
export const officialToolItem = (entry: ToolReleaseEntry) => ({
  name: entry.asset.name,
  item: officialItem('tool', entry.asset.name, entry.asset.adoption.digest),
  body: toolAssetPublication(entry).pinned.body,
})

const official = { kind: 'official' } as const

/** Loads the tool for as long as the scope lives, and again when the host of tools is replaced. One whose last calls still go is let go of when they end, and loaded then. */
function keepLoaded(ctx: Context, entry: ToolReleaseEntry): void {
  const { asset, holding, publication } = entry
  const key = { layer: official, asset }
  ctx.inject([toolGenerationsKey], function officialToolLoaded(child) {
    const generations = child[toolGenerationsKey] as ToolGenerations<unknown, unknown, never>
    const logger = child.logger('official-tools')
    const over = new AbortController()
    const attempt = async (): Promise<string | undefined> => {
      const access = registrantOf(child)
      if (access === undefined) return 'the release registrant is absent'
      const authority = { layer: official, asset, holding, publication }
      const loaded = await generations.ensureLoaded({ authority, access })
      if ('ok' in loaded) return undefined
      if (loaded.failure.kind === 'draining') await generations.unload({ key })
      return loaded.failure.kind
    }
    const load = async (): Promise<void> => {
      for (let failures = 1; !over.signal.aborted; failures += 1) {
        const why = await attempt().catch((error: unknown) => String(error))
        if (why === undefined) return
        logger.warn('%s was not loaded, it is tried again: %s', asset.name, why)
        await delay(pauseAfterFailures(failures), undefined, { signal: over.signal }).catch(
          () => undefined,
        )
      }
    }
    child.effect(() => {
      const loading = load()
      return async () => {
        over.abort()
        await loading
        await generations.unload({ key }).catch(() => undefined)
      }
    }, `official tool ${asset.name} loaded`)
  })
}

/** Puts the tools the official Plugins bring, each checked against the release it was built with. */
export class ReleaseOfficialTools extends OfficialToolsService {
  private readonly entries: ReadonlyMap<string, ToolReleaseEntry>

  constructor(ctx: Context, release: Extract<ToolRelease, { kind: 'trusted' }>) {
    super(ctx)
    this.entries = new Map(release.manifest.entries.map(entry => [entry.asset.name, entry]))
  }

  bring(name: string, bind: BindOfficialTool): void {
    const { ctx } = this
    const entry = this.entries.get(name)
    if (entry === undefined) throw new Error(`the release was built without the tool ${name}`)
    ctx.assetCategories.bring(toolToolsPoint.name, [officialToolItem(entry)])
    standOfficialTool(ctx, name, bind)
    keepLoaded(ctx, entry)
  }
}
