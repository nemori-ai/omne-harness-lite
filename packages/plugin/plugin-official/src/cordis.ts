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
import { filesIn, packageOf } from './package.ts'

/** A member that is a directory of the package: a definition of the category whose contract judges it. */
export type OfficialDirectory = DirectoryMember & Readonly<{ contract: BodyContract }>

/** A member the code of the plugin makes; the manifest says which export of which file makes it. */
export type OfficialItem = ModuleMember &
  Readonly<{
    /** The services of the plugins inside that `make` reads. */
    needs?: readonly string[]
    make(ctx: Context): Readonly<{ digest: string; item: unknown }>
    drain?: Drain
  }>

export type OfficialMember = OfficialDirectory | OfficialItem

export type OfficialPluginDefinition = Readonly<{
  name: string
  summary: string
  /** The directory the paths of the members start from. */
  root: URL
  members: readonly OfficialMember[]
  /** Its own services, stores and adapters. They put nothing on a point: what it puts is its members. */
  inside?: readonly Plugin[]
  /** The services of others that it needs; it waits for them as a whole. */
  needs?: readonly string[]
  /** The shape of its configuration, which the plugins inside are given. */
  Config?: NonNullable<Plugin.Object['Config']>
}>

export type OfficialPlugin = Readonly<{
  manifest: PluginManifest
  needs: readonly string[]
  plugin: Plugin.Object
}>

type Brought = Readonly<{ member: Member; point: string; held: BroughtDefinition }>

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const isMade = (member: OfficialMember): member is OfficialItem => 'make' in member
const isDirectory = (member: OfficialMember): member is OfficialDirectory => !isMade(member)

function writtenAs(member: OfficialMember): Member {
  if (isMade(member)) {
    const { needs: _needs, make: _make, drain: _drain, ...written } = member
    return written
  }
  const { contract: _contract, ...written } = member
  return written
}

function manifestOf({ name, summary, members }: OfficialPluginDefinition): PluginManifest {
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
    brought.push({ member, point, held: { name: key, item, body: judged.ok.body, files: content } })
  }
  return [...brought, await ownEntry(name, manifest, pkg)]
}

/** The manifest itself, as the plugin of this name on the official layer: that is how it is listed and its name is taken. */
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

/** All the members as the entries of one fiber: they show when it is ready and go when it leaves, never one without the others. */
function membersPlugin(
  { name, members }: OfficialPluginDefinition,
  needs: readonly string[],
  brought: readonly Brought[],
  inside: readonly Fiber[],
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
          throw refused(name, member, error)
        }
      }
      for (const { member, point, held } of brought)
        putting(member, () => ctx.assetCategories.bring(point, [held]))
      for (const member of made)
        putting(member, () => {
          const { point, key, id = '', rank = 0, drain } = member
          const entry = { point, key, id, rank, scope: deployment, ...member.make(ctx) }
          ctx.dynamis.put([entry], drain === undefined ? {} : { drain })
        })
    },
  }
}

/** One official Plugin: what it puts is its manifest, readable without running it, and the plugin installs it whole or not at all. */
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
      // The disposers of one effect run one after another, the last first: the members go before what is inside.
      // The generator is not async: an async one awaits what it yields, and a disposer that is awaited is another one.
      const takeBack = ctx.effect(function* () {
        const load = (each: Plugin, given?: unknown): Fiber['dispose'] => {
          const fiber = ctx.plugin(each, given)
          fibers.push(fiber)
          return fiber.dispose
        }
        for (const each of inside) yield load(each, config)
        yield load(membersPlugin(definition, needs, brought, [...fibers]))
      }, `official plugin ${name}`)
      try {
        for (const fiber of fibers) await fiber.await()
      } catch (error) {
        await takeBack()
        throw error
      }
    },
  }
  return Object.freeze({ manifest, needs, plugin })
}
