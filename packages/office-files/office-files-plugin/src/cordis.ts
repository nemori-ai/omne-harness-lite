import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import {
  MEDIA_ENGINES_POINT,
  mediaConvertersPoint,
  mediaEnginesKey,
} from '@omne-harness/media-cordis-contract/cordis'
import {
  createOfficeComparer,
  createOfficeTextEngine,
  OFFICE_TEXT_ENGINE,
} from '@omne-harness/office-files-engine'
import {
  officialPlugin,
  type OfficialItem,
  type OfficialPlugin,
} from '@omne-harness/plugin-official/cordis'
import type { TimeSource } from '@omne-harness/time-source'
import { TOOL_FILE_COMPARERS_POINT } from '@omne-harness/tool-contract/provider'
import { toolFileComparersKey } from '@omne-harness/tool-cordis-contract/cordis'
import { OFFICE_EXTENSIONS, officeFileComparer } from './comparers.ts'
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

const comparers = (host: OfficeHost) =>
  OFFICE_EXTENSIONS.map((each): OfficialItem => ({
    point: TOOL_FILE_COMPARERS_POINT,
    key: each[0],
    ...here,
    needs: [toolFileComparersKey],
    put(ctx: Context, config) {
      const { comparing } = config as OfficeFilesConfig
      const comparer = createOfficeComparer(comparing, host.time(ctx))
      ctx.effect(() => () => comparer.close(), 'office-files.comparing-threads')
      ctx.toolFileComparers.contribute(officeFileComparer(each, comparing.fileBytes, comparer))
    },
  }))

/** Word, Excel and PowerPoint files, for any agent. Without it they are kept and handed over as before, and nobody reads them. */
export const officeFiles = (host: OfficeHost): OfficialPlugin =>
  officialPlugin({
    name: 'office-files',
    summary:
      'Word, Excel and PowerPoint files: what they say and where, for the agent that is given one and for a search by content; and what else changed in one that is handed over.',
    root: new URL('../', import.meta.url),
    Config: officeFilesConfigSchema as never,
    members: [engine(host), ...converters, ...comparers(host)],
  })
