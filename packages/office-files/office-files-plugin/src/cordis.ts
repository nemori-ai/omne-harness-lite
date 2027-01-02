import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import {
  MEDIA_ENGINES_POINT,
  mediaConvertersPoint,
  mediaEnginesKey,
} from '@omne-harness/media-cordis-contract/cordis'
import {
  createOfficeComparer,
  createOfficeLayout,
  createOfficeTextEngine,
  OFFICE_TEXT_ENGINE,
} from '@omne-harness/office-files-engine'
import { attachOfficeLayout } from '@omne-harness/office-files-tools'
import {
  officialPlugin,
  officialToolsKey,
  type OfficialItem,
  type OfficialPlugin,
} from '@omne-harness/plugin-official/cordis'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'
import type { TimeSource } from '@omne-harness/time-source'
import { TOOL_FILE_COMPARERS_POINT } from '@omne-harness/tool-contract/provider'
import { toolFileComparersKey } from '@omne-harness/tool-cordis-contract/cordis'
import { OFFICE_EXTENSIONS, officeFileComparer } from './comparers.ts'
import { officeFilesConfigSchema, type OfficeFilesConfig } from './config.ts'
import { OFFICE_KINDS, officeConverter } from './converters.ts'
import { officeDeclares, TOOLS_POINT } from './declares.ts'

const here = { module: 'dist/cordis.js', export: 'officeFiles' } as const

/** What this Plugin asks of the application. */
export type OfficeHost = Readonly<{ time(ctx: Context): TimeSource }>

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

const office = (host: OfficeHost): OfficialItem => ({
  point: TOOLS_POINT,
  key: 'Office',
  ...here,
  needs: [officialToolsKey],
  put(ctx: Context, config) {
    const layout = createOfficeLayout((config as OfficeFilesConfig).layout, host.time(ctx))
    ctx.effect(() => () => layout.close(), 'office-files.layout')
    ctx.officialTools.bring('Office', (_ctx, _call, scope) => attachOfficeLayout(scope, layout))
  },
})

/** Word, Excel and PowerPoint files, for any agent. Without it they are kept and handed over as before, and nobody reads them. */
export const officeFiles = (host: OfficeHost): OfficialPlugin =>
  officialPlugin({
    name: 'office-files',
    summary:
      'Word, Excel and PowerPoint files: what they say and where, for the agent that is given one and for a search by content; what else changed in one that is handed over; and how it looks once it is laid out.',
    root: new URL('../', import.meta.url),
    Config: officeFilesConfigSchema as never,
    declares: officeDeclares,
    members: [
      engine(host),
      ...converters,
      ...comparers(host),
      office(host),
      {
        point: skillSkillsPoint.name,
        key: 'office-files',
        directory: 'skills/office-files',
        contract: skillBodyContract(),
      },
    ],
  })
