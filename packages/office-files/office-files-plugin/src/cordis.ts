import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import {
  MEDIA_ENGINES_POINT,
  mediaConvertersPoint,
  mediaEnginesKey,
} from '@omne-harness/media-cordis-contract/cordis'
import { createOfficeTextEngine, OFFICE_TEXT_ENGINE } from '@omne-harness/office-files-engine'
import {
  officialPlugin,
  type OfficialItem,
  type OfficialPlugin,
} from '@omne-harness/plugin-official/cordis'
import type { TimeSource } from '@omne-harness/time-source'
import { officeFilesConfigSchema, type OfficeFilesConfig } from './config.ts'
import { OFFICE_KINDS, officeConverter } from './converters.ts'

const here = { module: 'dist/cordis.js', export: 'officeFiles' } as const

/** What this Plugin asks of the application. */
export type OfficeHost = Readonly<{ time(ctx: Context): Pick<TimeSource, 'after'> }>

const engine = (host: OfficeHost): OfficialItem => ({
  point: MEDIA_ENGINES_POINT,
  key: OFFICE_TEXT_ENGINE,
  ...here,
  needs: [mediaEnginesKey],
  put(ctx: Context, config) {
    const made = createOfficeTextEngine((config as OfficeFilesConfig).reading, host.time(ctx))
    ctx.effect(() => () => made.close(), 'office-files.reading-threads')
    ctx.mediaEngines.register(made.engine)
  },
})

const converters = OFFICE_KINDS.map((kind): OfficialItem => ({
  point: mediaConvertersPoint.name,
  key: kind,
  ...here,
  needs: [assetCategoriesKey],
  put(ctx, config) {
    const { pageCharacters } = (config as OfficeFilesConfig).reading
    ctx.assetCategories.bring(mediaConvertersPoint.name, [officeConverter(kind, pageCharacters)])
  },
}))

/** Word, Excel and PowerPoint files, for any agent. Without it they are kept and handed over as before, and nobody reads them. */
export const officeFiles = (host: OfficeHost): OfficialPlugin =>
  officialPlugin({
    name: 'office-files',
    summary:
      'Word, Excel and PowerPoint files: what they say and where, for the agent that is given one and for a search by content.',
    root: new URL('../', import.meta.url),
    Config: officeFilesConfigSchema as never,
    members: [engine(host), ...converters],
  })
