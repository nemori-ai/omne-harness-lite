import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import type { BodyContract, PackageReader } from '@omne-harness/assets'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import type { Registry } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { OfficialItem, OfficialPluginDefinition } from '@omne-harness/plugin-official/cordis'

/** A few turns of the event loop: enough for a fiber that is ready to load to have loaded. */
export async function settled(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

/** A category that takes a directory with one file, note.txt, and refuses one that is empty. */
export const noteContract = {
  category: 'note',
  judge: () => ({ ok: true }),
  deriveDeclarations: () => [],
  references: () => [],
  layout: {
    namespace: 'note',
    limits: { files: 4, fileBytes: 1000, totalBytes: 4000 },
    async inspect(pkg: PackageReader) {
      const listed = await pkg.manifest()
      if (!('ok' in listed)) return { failure: { kind: 'source-failed', failure: listed.failure } }
      const file = listed.ok.entries.find(entry => entry.path === 'note.txt')
      return file === undefined
        ? { failure: { kind: 'invalid-package', reason: 'no note.txt' } }
        : { ok: { kind: 'object', entries: [] } }
    },
  },
} as unknown as BodyContract

export async function noteRoot(...names: readonly string[]): Promise<URL> {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'plugin-official-')))
  for (const name of names) {
    await mkdir(join(root, 'notes', name), { recursive: true })
    await writeFile(join(root, 'notes', name, 'note.txt'), name)
  }
  await mkdir(join(root, 'notes', 'empty'), { recursive: true })
  return pathToFileURL(`${root}/`)
}

export const note = (name: string) => ({
  point: 'note.notes',
  key: name,
  directory: `notes/${name}`,
  contract: noteContract,
})

export const made = (key: string, more: Partial<OfficialItem> = {}): OfficialItem => ({
  point: 'host.items',
  key,
  module: 'dist/cordis.js',
  export: 'thing',
  make: () => ({ digest: key, item: key }),
  ...more,
})

/** A service that comes and goes, as a plugin of its own. */
export function serviceOf(name: string) {
  return class extends Service {
    static readonly provide = name
    constructor(ctx: Context) {
      super(ctx, name)
    }
  }
}

export type World = Readonly<{ ctx: Context; registry(): Registry; seen: Registry[] }>

export async function world(): Promise<World> {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(assetCategoriesPlugin)
  const seen: Registry[] = []
  ctx.on('dynamis-cordis/changed', registry => void seen.push(registry))
  return { ctx, registry: () => (ctx.get('dynamis') as DynamisService).registry(), seen }
}

/** Whatever is put on the points of a world, as point and key, whoever put it; the points themselves are left out. */
export const held = (registry: Registry): readonly string[] =>
  registry.placed
    .filter(({ point }) => point !== 'dynamis.points')
    .map(({ point, key }) => `${point}/${key}`)
    .sort()

export const listedBy = ({ name, members }: OfficialPluginDefinition): readonly string[] =>
  [...members.map(({ point, key }) => `${point}/${key}`), `plugin.plugins/${name}`].sort()
