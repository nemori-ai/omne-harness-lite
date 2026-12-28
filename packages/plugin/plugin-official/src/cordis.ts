import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis'
import {
  judgePackageContent,
  officialAssetRef,
  packageBody,
  packageDigest,
  withinDirectory,
  type BodyContract,
} from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { BroughtDefinition } from '@omne-harness/assets-cordis-contract/cordis'
import { deployment } from '@omne-harness/dynamis'
import { dynamisKey, type Drain } from '@omne-harness/dynamis-cordis/cordis'
import { PLUGIN_CATEGORY, dataBody, pluginPluginsPoint } from '@omne-harness/plugin-host-local'
import {
  MANIFEST_FILE,
  MANIFEST_SCHEMA,
  readManifest,
  type DirectoryMember,
  type Member,
  type ModuleMember,
  type PluginManifest,
} from '@omne-harness/plugin-protocol'
import { OFFICIAL_TOOLS_POINT, type OfficialDeclares } from './declares.ts'
import { filesIn, packageOf } from './package.ts'

export { OFFICIAL_TOOLS_POINT, OfficialToolsService, officialToolsKey } from './declares.ts'
export type {
  BindOfficialTool,
  OfficialActor,
  OfficialDeclares,
  OfficialModelConsumer,
  OfficialTool,
} from './declares.ts'

export type OfficialDirectory = DirectoryMember & Readonly<{ contract: BodyContract }>

type Made = Readonly<{
  make(ctx: Context, config: unknown): Readonly<{ digest: string; item: unknown }>
  drain?: Drain
}>
/** Put through the service of the point itself, as its other contributors do: `put` is called on the fiber of the members, so it shows and goes with them. */
type Put = Readonly<{ put(ctx: Context, config: unknown): void }>
export type OfficialItem = ModuleMember &
  Readonly<{
    needs?: readonly string[]
    /** The needs of Runtime Context this member answers. */
    supplies?: readonly string[]
  }> &
  (Made | Put)

export type OfficialMember = OfficialDirectory | OfficialItem

export type OfficialPluginDefinition = Readonly<{
  name: string
  summary: string
  root: URL
  members: readonly OfficialMember[]
  inside?: readonly Plugin[]
  needs?: readonly string[]
  declares?: OfficialDeclares
  ui?: OfficialUi
  Config?: NonNullable<Plugin.Object['Config']>
}>

export type OfficialPlugin = Readonly<{
  manifest: PluginManifest
  needs: readonly string[]
  supplies: readonly string[]
  declares?: OfficialDeclares
  works: boolean
  plugin: Plugin.Object
}>

/** The module the client lists, and the protocol of this plugin it works over. */
export type OfficialUi = Readonly<{ module: string; protocol: string }>

type Brought = Readonly<{ member: Member; point: string; held: BroughtDefinition }>

const PROTOCOLS_POINT = 'access.protocols'

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const isMade = (member: OfficialMember): member is OfficialItem =>
  'make' in member || 'put' in member
const isDirectory = (member: OfficialMember): member is OfficialDirectory => !isMade(member)

function writtenAs(member: OfficialMember): Member {
  if (isMade(member)) {
    const { point, key, id, rank, title, module, export: name } = member
    return {
      point,
      key,
      ...(id !== undefined && { id }),
      ...(rank !== undefined && { rank }),
      ...(title !== undefined && { title }),
      module,
      export: name,
    }
  }
  const { contract: _contract, ...written } = member
  return written
}

function manifestOf(definition: OfficialPluginDefinition): PluginManifest {
  const { name, summary, members, declares, ui } = definition
  const served = (key: string) =>
    members.some(member => member.point === PROTOCOLS_POINT && member.key === key)
  if (ui !== undefined && !served(ui.protocol))
    throw new Error(
      `the official plugin ${name} has an interface over ${ui.protocol} and serves none`,
    )
  const bare = declares?.tools?.find(
    tool => !members.some(({ point, key }) => point === OFFICIAL_TOOLS_POINT && key === tool.name),
  )
  if (bare !== undefined)
    throw new Error(`the official plugin ${name} declares the tool ${bare.name} and puts none`)
  const written = {
    schema: MANIFEST_SCHEMA,
    name,
    summary,
    server: { members: members.map(writtenAs) },
  }
  const read = readManifest(JSON.stringify(written))
  if (read.kind === 'refused') throw new Error(`the official plugin ${name}: ${read.reason}`)
  return read.manifest
}

const refused = (name: string, { point, key }: Member, why: unknown): Error =>
  new Error(`the official plugin ${name} cannot put (${point}, ${key}): ${messageOf(why)}`, {
    cause: why,
  })

async function broughtBy(
  { name, root, members }: OfficialPluginDefinition,
  manifest: PluginManifest,
): Promise<readonly Brought[]> {
  const directories = members.filter(isDirectory)
  const files = new Map(
    await filesIn(
      root,
      directories.map(member => member.directory),
    ),
  )
  files.set(MANIFEST_FILE, new TextEncoder().encode(JSON.stringify(manifest)))
  const pkg = packageOf(files)
  const brought: Brought[] = []
  for (const member of directories) {
    const { point, key, directory, contract } = member
    const content = withinDirectory(pkg, directory)
    const judged = await judgePackageContent(contract, content, key)
    if (!('ok' in judged)) throw refused(name, member, JSON.stringify(judged.failure))
    const item = {
      asset: officialAssetRef(contract.category, key),
      version: judged.ok.version,
    }
    const at = join(fileURLToPath(root), directory)
    const held = { name: key, item, body: judged.ok.body, files: content, directory: at }
    brought.push({ member, point, held })
  }
  return [...brought, await ownEntry(name, manifest, pkg)]
}

async function ownEntry(
  name: string,
  manifest: PluginManifest,
  pkg: ReturnType<typeof packageOf>,
): Promise<Brought> {
  const { name: point } = pluginPluginsPoint
  const member: Member = { point, key: name, data: null }
  const listed = await pkg.manifest()
  const read = dataBody(manifest)
  if (!('ok' in listed) || read.kind !== 'ok') throw refused(name, member, 'it cannot be read')
  const body = packageBody(read.value, listed.ok)
  if (!('ok' in body)) throw refused(name, member, JSON.stringify(body.failure))
  const item = {
    asset: officialAssetRef(PLUGIN_CATEGORY, name),
    version: packageDigest(listed.ok.entries),
  }
  return { member, point, held: { name, item, body: body.ok, files: pkg } }
}

function membersPlugin(
  { name, members }: OfficialPluginDefinition,
  needs: readonly string[],
  brought: readonly Brought[],
  inside: readonly Fiber[],
  config: unknown,
  failed: () => void,
): Plugin.Object {
  const made = members.filter(isMade)
  return {
    name: `${name}-members`,
    inject: [...new Set([...needs, ...made.flatMap(member => member.needs ?? [])])],
    async apply(ctx: Context) {
      for (const fiber of inside) await fiber.await()
      const putting = (member: Member, put: () => void): void => {
        try {
          put()
        } catch (error) {
          failed()
          throw refused(name, member, error)
        }
      }
      for (const { member, point, held } of brought)
        putting(member, () => ctx.assetCategories.bring(point, [held]))
      for (const member of made)
        putting(member, () => {
          if ('put' in member) return member.put(ctx, config)
          const { point, key, id = '', rank = 0, drain } = member
          const entry = { point, key, id, rank, scope: deployment, ...member.make(ctx, config) }
          ctx.dynamis.put([{ ...entry, lock: true }], drain === undefined ? {} : { drain })
        })
    },
  }
}

export function officialPlugin(definition: OfficialPluginDefinition): OfficialPlugin {
  const { name, inside = [], Config } = definition
  const manifest = manifestOf(definition)
  const needs = [...new Set([dynamisKey, assetCategoriesKey, ...(definition.needs ?? [])])]
  const plugin: Plugin.Object = {
    name,
    inject: needs,
    ...(Config !== undefined && { Config }),
    async apply(ctx: Context, config: unknown) {
      const brought = await broughtBy(definition, manifest)
      const fibers: Fiber[] = []
      let stands = false
      // What a member needs may come after this plugin stands: one that cannot be put then takes back all of it as well.
      const failed = () => {
        if (stands) queueMicrotask(() => void takeBack())
      }
      // The disposers of one effect run one after another, the last first: the members go before what is inside.
      // The generator is not async: an async one awaits what it yields, and a disposer that is awaited is another one.
      const takeBack = ctx.effect(function* () {
        const load = (each: Plugin, given?: unknown): Fiber['dispose'] => {
          const fiber = ctx.plugin(each, given)
          fibers.push(fiber)
          return fiber.dispose
        }
        for (const each of inside) yield load(each, config)
        yield load(membersPlugin(definition, needs, brought, [...fibers], config, failed))
      }, `official plugin ${name}`)
      try {
        for (const fiber of fibers) await fiber.await()
        stands = true
      } catch (error) {
        await takeBack()
        throw error
      }
    },
  }
  const supplies = definition.members.flatMap(member =>
    isMade(member) ? (member.supplies ?? []) : [],
  )
  const { declares } = definition
  return Object.freeze({
    manifest,
    needs,
    supplies,
    ...(declares !== undefined && { declares }),
    works: inside.length > 0,
    plugin,
  })
}
