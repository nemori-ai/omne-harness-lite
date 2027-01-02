import {
  askedBy,
  capabilityId,
  digestBytes,
  type AskedCategories,
  type CapabilityId,
  type HeldFiles,
  type HoldingOutcome,
  type JsonValue,
  type PackageReader,
  type ManagedAsset,
  type RecalledOperation,
  type PublishContent,
  type TenantPublishOutcome,
} from '@omne-harness/assets'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { given } from '@omne-harness/tool-contract/provider'
import type { CallFaces, ExtensionsCallSource, Placed } from './port.ts'
import {
  BRINGS,
  limits,
  type ArgumentsOf,
  type Brings,
  type ExtensionsCommandName,
} from './protocol.ts'
import { configure, settings } from './settings-commands.ts'
import { install, listStocked, newerInStock } from './stock-commands.ts'
import {
  changed,
  closed,
  columns,
  denied,
  done,
  silent,
  TOOL,
  unsettled,
  wrong,
  type Answer,
} from './results.ts'
import {
  HOW,
  NEXT_STEP,
  assetHead,
  fileCount,
  impactBody,
  namedPaths,
  noCategory,
  notHeld,
  originText,
  placedLines,
  publishedLine,
  reused,
  sourceLines,
} from './text.ts'

type Asset = Extract<ManagedAsset, Readonly<{ kind: 'asset' }>>

/** What one call has: the source the binding gave, and the faces of the assets read at this call. */
export type Ready = Readonly<{
  source: ExtensionsCallSource
  faces: CallFaces
  scope: Readonly<{ tenant: string; principal: unknown }>
}>

export type Handler<K extends ExtensionsCommandName> = (
  ready: Ready,
  params: ArgumentsOf<K>['params'],
) => Promise<Answer>

export function facesOf(source: ExtensionsCallSource): CallFaces | undefined {
  try {
    const faces = source.faces()
    return faces === undefined
      ? undefined
      : { ...faces, categories: askedBy(faces.categories, source.tenant) }
  } catch {
    return undefined
  }
}

export function revisionOf(source: ExtensionsCallSource): string | null {
  try {
    return source.revision()
  } catch {
    return null
  }
}

const settle = async <T>(ask: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await ask()
  } catch {
    return undefined
  }
}

function capabilityOf(category: string, name: string): CapabilityId {
  const made = capabilityId(category, name)
  if (!made.ok) throw new TypeError('the parameters give a category and a name')
  return made.id
}

const categories: Handler<'categories'> = async ({ source, faces }) => {
  const listed = faces.categories.list()
  const rows = listed.map(({ category, creation, display }) => [
    category,
    HOW[creation],
    display.when ?? `${display.title} — ${display.summary}`,
  ])
  const count = `${listed.length} ${listed.length === 1 ? 'category' : 'categories'} now.`
  return done('categories', [...columns(rows), count], revisionOf(source))
}

const LIST_LIMIT = 50
const CATEGORIES_SAY = `${TOOL} categories names those there are`

const list: Handler<'list'> = async (ready, params) => {
  const { source, faces, scope } = ready
  const { category, after, limit, key, available } = params
  if (available === true) return listStocked(ready, params)
  if (category === undefined)
    return wrong('category', undefined, `it is missing; ${CATEGORIES_SAY}`)
  if (key !== undefined)
    return wrong('key', key, 'give it with available true: it finds what can be installed')
  const read = await settle(() =>
    faces.management.list({ ...scope, category, after: after ?? null, limit: limit ?? LIST_LIMIT }),
  )
  if (read === undefined) return silent()
  switch (read.kind) {
    case 'denied':
      return denied()
    case 'unavailable':
      return silent()
    case 'unknown-category':
      return noCategory(faces.categories, category)
    case 'invalid':
      return wrong('after', after, 'the name the last list gave to go on after')
  }
  const newer = await newerInStock(ready, category)
  const rows = columns(
    read.items.map(row => [
      row.capability.name,
      row.version,
      row.enabled ? 'enabled' : 'disabled',
      newer.has(row.capability.name)
        ? `${originText(row.origin)}; this deployment carries another version of it`
        : originText(row.origin),
    ]),
  )
  const count =
    read.next === null
      ? `${read.items.length} in all.`
      : `${read.items.length} shown; more after them: give after=${JSON.stringify(read.next)}.`
  const partial = read.completeness === 'partial' ? [' Some of it could not be read.'] : []
  return done('list', [...rows, `${count}${partial.join('')}`], revisionOf(source))
}

async function heldAsset(
  { faces, scope }: Ready,
  capability: CapabilityId,
): Promise<Asset | Readonly<{ kind: 'absent' }> | Answer> {
  const read = await settle(() => faces.management.describe({ ...scope, capability }))
  if (read === undefined || read.kind === 'unavailable') return silent()
  if (read.kind === 'denied') return denied()
  return read.kind === 'asset' ? read : { kind: 'absent' }
}

const show: Handler<'show'> = async (ready, { category, name }) => {
  const { source, faces, scope } = ready
  const listing = faces.categories.describe(category)
  if (listing === undefined) return noCategory(faces.categories, category)
  const capability = capabilityOf(category, name)
  const asset = await heldAsset(ready, capability)
  if (!('kind' in asset)) return asset
  if (asset.kind === 'absent') return notHeld(category, name)
  const placed = (await settle(() =>
    source.placement.of({ tenant: scope.tenant, capability }),
  )) ?? { kind: 'unavailable' as const, reason: 'the placement did not answer' }
  const creation = 'creation' in listing ? listing.creation : 'data'
  const kept = category === PLUGIN ? await keptLines(ready, name) : []
  return done(
    'show',
    [...assetHead(asset), ...placedLines(placed), ...kept, ...sourceLines(asset, creation)],
    revisionOf(source),
  )
}

const PLUGIN = 'plugin'
const sizeOf = (bytes: number) =>
  bytes < 1024 ? `${String(bytes)} bytes` : `${(bytes / 1024).toFixed(1)} KiB`

async function keptLines(ready: Ready, name: string): Promise<readonly string[]> {
  const data = ready.source.pluginData()
  const kept = data === undefined ? undefined : await settle(() => data.describe(name))
  if (kept === undefined || kept.kind !== 'done') return ['data: cannot be read now']
  if (kept.entries === 0) return ['data: keeps nothing']
  const last = kept.updated === null ? '' : `, last written ${new Date(kept.updated).toISOString()}`
  return [`data: ${String(kept.entries)} keys, ${sizeOf(kept.bytes)}${last}`]
}

const clearData: Handler<'clear-data'> = async (ready, { category, name }) => {
  if (category !== PLUGIN)
    return wrong('category', category, 'only plugin keeps data that can be cleared')
  const data = ready.source.pluginData()
  if (data === undefined) return silent()
  const cleared = await settle(() => data.clear(name))
  if (cleared === undefined) return unsettled('clear-data')
  if (cleared.kind === 'unavailable') return silent()
  if (cleared.kind === 'unknown') return unsettled('clear-data')
  const said = `cleared: ${String(cleared.deleted)} keys that ${name} kept in this tenant are gone; it starts again with nothing kept`
  return done('clear-data', [said], revisionOf(ready.source))
}

const BODY_FILE = 'body.json'

function bodyPackage(body: JsonValue): PackageReader {
  const bytes = new TextEncoder().encode(`${writeJsonText(body)}\n`)
  const digest = digestBytes(bytes)
  return {
    manifest: async () =>
      succeed({ entries: [{ path: BODY_FILE, bytes: bytes.byteLength, digest }] }),
    open: async (path, expected) =>
      path === BODY_FILE && expected === digest ? succeed(bytes) : fail('entry-not-found'),
  }
}

type Held = Extract<HeldFiles, Readonly<{ kind: 'files' | 'body' }>>

async function heldFiles(
  { faces, scope, source }: Ready,
  capability: CapabilityId,
): Promise<Held | Readonly<{ kind: 'exemplar'; from: PackageReader }> | Answer> {
  const read = await settle(() => faces.management.files({ ...scope, capability }))
  if (read === undefined) return silent()
  switch (read.kind) {
    case 'files':
    case 'body':
      return read
    case 'denied':
      return denied()
    case 'absent': {
      const exemplar =
        capability.category === PLUGIN ? source.exemplar?.(capability.name) : undefined
      return exemplar !== undefined
        ? { kind: 'exemplar', from: exemplar }
        : notHeld(capability.category, capability.name)
    }
    default:
      return silent()
  }
}

export type HeldPackage = Readonly<{
  kind: 'package'
  version: string
  from: PackageReader
  isBody: boolean
}>

/** The files of one held, official or exemplar, as export writes them: a body is one file of it. */
export async function heldPackage(
  source: ExtensionsCallSource,
  asked: Readonly<{ category: string; name: string }>,
): Promise<HeldPackage | Answer> {
  const faces = facesOf(source)
  if (faces === undefined) return silent()
  if (faces.categories.describe(asked.category) === undefined)
    return noCategory(faces.categories, asked.category)
  const scope = { tenant: source.tenant, principal: source.principal }
  const held = await heldFiles({ source, faces, scope }, capabilityOf(asked.category, asked.name))
  if (!('kind' in held)) return held
  return {
    kind: 'package',
    version: held.kind === 'exemplar' ? 'exemplar' : held.version,
    from: held.kind === 'body' ? bodyPackage(held.body) : held.from,
    isBody: held.kind === 'body',
  }
}

function placedAnswer(
  params: ArgumentsOf<'export'>['params'],
  version: string,
  placed: Placed,
  paths: readonly string[],
  body: boolean,
  revision: string | null,
): Answer {
  const { category, name, dir } = params
  const head = `export ${category} ${name}`
  switch (placed.kind) {
    case 'same':
      return done(
        head,
        [`${dir} already holds exactly version ${version}; nothing was written.`],
        revision,
      )
    case 'differs': {
      const more = placed.more > 0 ? ` and ${placed.more} more` : ''
      return wrong(
        'dir',
        dir,
        `it is not empty and differs from the held version in ${placed.paths.join(', ')}${more}; give a directory that does not exist yet, or, if this one is the newer work, ask impact with it and publish it`,
      )
    }
    case 'absent':
      return wrong('dir', dir, 'it is not a place for a directory')
    case 'outside':
      return outside(dir, 'writing')
    case 'unavailable':
      return silent('the workspace cannot be written now')
    case 'written':
      return done(
        head,
        [
          `${version}   wrote ${fileCount(placed.files)} (${placed.bytes} bytes) to ${dir}`,
          `files: ${namedPaths(paths)}`,
          body
            ? 'Edit body.json there, then publish its content as data.'
            : `Edit them there, then: impact with dir ${dir}, then publish from it.`,
        ],
        revision,
      )
  }
}

const exportHeld: Handler<'export'> = async (ready, params) => {
  const { source } = ready
  const held = await heldPackage(source, params)
  if (!('kind' in held)) return held
  const { from, version, isBody } = held
  const manifest = await settle(() => from.manifest())
  if (manifest === undefined || 'failure' in manifest)
    return silent('the held files cannot be read now')
  const paths = manifest.ok.entries.map(entry => entry.path)
  const placed = (await settle(() => source.place(params.dir, from))) ?? { kind: 'unavailable' }
  return placedAnswer(params, version, placed, paths, isBody, revisionOf(source))
}

const lastSegment = (path: string) =>
  path
    .split('/')
    .filter(part => part !== '')
    .at(-1) ?? path

const outside = (dir: string, doing: 'reading' | 'writing'): Answer =>
  fail({
    kind: 'denied',
    why: `dir ${given(dir)} is outside the workspace of this session, and the setting for files outside the workspace keeps this call from ${doing} there`,
    change: 'Give a directory inside the workspace; the setting is for the person to change',
  })

async function directoryContent(
  source: ExtensionsCallSource,
  dir: string,
): Promise<PublishContent | Answer> {
  const found = await settle(() => source.directory(dir))
  if (found === undefined || found === 'unavailable')
    return silent('the workspace cannot be read now')
  if (found === 'absent') return wrong('dir', dir, 'it is not a directory')
  if (found === 'outside') return outside(dir, 'reading')
  return { kind: 'directory', from: found }
}

type ImpactParams = ArgumentsOf<'impact'>['params']
type Impacted = Readonly<{
  told: Extract<Awaited<ReturnType<ExtensionsCallSource['impact']['of']>>, { kind: 'changes' }>
  name: string
  status: string
}>

const ALL = 'the arguments'
const IMPACT_AWAY = 'the impact cannot be read now'

export async function impactOf(ready: Ready, params: ImpactParams): Promise<Impacted | Answer> {
  const { source, faces, scope } = ready
  const change = params.change ?? 'publish'
  if (params.dir === undefined && params.name === undefined)
    return wrong(
      ALL,
      undefined,
      'give dir for a directory not yet published, or name for a held one',
    )
  if (params.dir !== undefined && change !== 'publish')
    return wrong('dir', params.dir, `leave it out: ${change} is asked by the name of a held one`)
  const listing = faces.categories.describe(params.category)
  if (listing === undefined) return noCategory(faces.categories, params.category)
  if (params.dir === undefined && change === 'publish')
    return 'creation' in listing && listing.creation === 'data'
      ? closed(
          `a ${params.category} is made from a body, so there is nothing to read before it is published`,
          'publish it with data; the person is asked first when the category asks',
        )
      : wrong('dir', undefined, 'it is missing; it takes the directory that would be published')
  const name = params.name ?? lastSegment(params.dir as string)
  const capability = capabilityOf(params.category, name)
  const asset = await heldAsset(ready, capability)
  if (!('kind' in asset)) return asset
  if (change !== 'publish' && asset.kind === 'absent') return notHeld(params.category, name)
  let content: PublishContent | undefined
  if (params.dir !== undefined) {
    const read = await directoryContent(source, params.dir)
    if (!('kind' in read)) return read
    content = read
  }
  const asked = await settle(() =>
    source.impact.of({
      tenant: scope.tenant,
      capability,
      change,
      ...(content === undefined ? {} : { content }),
    }),
  )
  if (asked === undefined) return silent(IMPACT_AWAY)
  if (asked.kind === 'unavailable') {
    return content === undefined
      ? silent(`${IMPACT_AWAY}: ${asked.reason}`)
      : refusedByCategory(faces.categories, params.category, asked.reason)
  }
  const status = asset.kind === 'asset' ? 'published' : 'not published'
  return { told: asked, name, status }
}

const impact: Handler<'impact'> = async (ready, params) => {
  const read = await impactOf(ready, params)
  if (!('told' in read)) return read
  const { told, name, status } = read
  return done(
    'impact',
    [
      `${params.category} ${name} (${status}), ${params.change ?? 'publish'}:`,
      ...impactBody(told.lines, told.loads, told.advice),
    ],
    revisionOf(ready.source),
  )
}

/** The operation under an id as the assets recall it, or the failure that stops the call. */
async function earlier(
  { faces, scope }: Ready,
  id: string,
): Promise<RecalledOperation | Readonly<{ kind: 'absent' }> | Answer> {
  const read = await settle(() => faces.management.recallById({ ...scope, operationId: id }))
  if (read === undefined || read.kind === 'unavailable') return silent()
  if (read.kind === 'denied') return denied()
  return read.kind === 'publish' || read.kind === 'setEnabled' || read.kind === 'remove'
    ? read
    : { kind: 'absent' }
}

const receipt = (value: Readonly<Record<string, unknown>>) => JSON.stringify(value)

/** What a category says against what was written, in its words, then where the layout it asks for is said. */
function refusedByCategory(categories: AskedCategories, category: string, words: string): Answer {
  const listing = categories.describe(category)
  const said = listing !== undefined && 'display' in listing && listing.display.authoring
  return fail({
    kind: 'refused',
    by: `the category ${category}`,
    words,
    next: said
      ? `How a ${category} is written: OmneExtensions help with name publish and category ${category}`
      : null,
  })
}

function refusedPublish(
  faces: CallFaces,
  params: ArgumentsOf<'publish'>['params'],
  outcome: Exclude<TenantPublishOutcome, Readonly<{ kind: 'published' }>>,
): Answer {
  const { id, category, name } = params
  switch (outcome.kind) {
    case 'denied':
      return denied()
    case 'unavailable':
      return silent()
    case 'unknown':
      return unsettled('publish')
    case 'unknown-category':
      return noCategory(faces.categories, category)
    case 'conflict':
      return changed(
        `another operation has just published ${category} ${name}; a new try takes a new id`,
        'show',
      )
    case 'operation-conflict':
      return reused(id)
    case 'invalid':
      return publishRefusal(faces.categories, params, outcome.reason)
  }
}

/** The general entry's own refusals say how this category is made; the category's refusals pass as it wrote them. */
function publishRefusal(
  categories: AskedCategories,
  { category, name }: ArgumentsOf<'publish'>['params'],
  reason: string,
): Answer {
  switch (reason) {
    case 'creation-closed':
      return closed(
        `a ${category} is not made through here`,
        'OmneExtensions categories says how each is made',
      )
    case 'held-by-deployment':
      return closed(
        `${category} ${name} came with the deployment, and nothing takes its place`,
        'publish it under another name',
      )
    case 'not-a-directory-category':
      return wrong('dir', undefined, `a ${category} is made from a body: give data in its place`)
    case 'a-directory-category':
      return wrong(
        'data',
        undefined,
        `a ${category} is made from a directory: write it in the workspace and give dir in its place`,
      )
    default:
      return reason.startsWith('irreplaceable-official')
        ? closed(reason, 'publish it under another name')
        : refusedByCategory(categories, category, reason)
  }
}

const SOURCES = 'notification.sources'
const BROUGHT: Readonly<Record<Brings, string>> = {
  leave: 'what the user let it do unasked',
  source: 'a notification source',
  code: 'code that runs',
  data: 'only data',
}
type Bringing = Readonly<{
  category: string
  capability: CapabilityId
  change: 'publish' | 'enable'
  content?: PublishContent
}>

async function broughtBy({ source, scope, faces }: Ready, asked: Bringing): Promise<Brings> {
  const { category, ...input } = asked
  const listed = faces.categories.describe(category)
  if (listed !== undefined && 'brings' in listed && listed.brings !== undefined)
    return listed.brings
  const told = await settle(() => source.impact.of({ tenant: scope.tenant, ...input }))
  if (told === undefined || told.kind !== 'changes') return category === PLUGIN ? 'source' : 'data'
  const code = told.code ?? []
  const placed = [...told.lines.filter(line => line.of === null && line.mark !== '-'), ...code]
  if (placed.some(each => each.point === SOURCES)) return 'source'
  return code.length > 0 ? 'code' : 'data'
}

/** Whether a person opened on this asset what only a person may open; undefined when that cannot be told. */
async function isLetThrough(
  { source }: Ready,
  asset: Readonly<{ category: string; name: string }>,
): Promise<boolean | undefined> {
  const read = await settle(async () => source.settings()?.list(asset))
  if (read === undefined || read === 'unavailable' || read === 'denied') return undefined
  if (read === 'not-held') return false
  if (read.some(({ kind }) => kind === 'unsettled')) return undefined
  return read.some(
    item =>
      item.kind === 'ordinary' &&
      item.writable === 'by-person' &&
      item.effective.kind === 'set' &&
      item.effective.value === true,
  )
}

async function understated(
  ready: Ready,
  brings: Brings | undefined,
  asked: Bringing,
): Promise<Answer | undefined> {
  if (asked.change === 'publish' && brings !== 'leave') {
    const { category, capability } = asked
    const standing = await isLetThrough(ready, { category, name: capability.name })
    if (standing === undefined) return silent()
    if (standing)
      return wrong(
        'brings',
        brings,
        `the user let this ${category} do something unasked, and that would go on for what you publish: it takes "leave", and the user is asked first`,
      )
  }
  if (brings === undefined || brings === 'source' || brings === 'leave') return undefined
  const actual = await broughtBy(ready, asked)
  if (BRINGS.indexOf(brings) <= BRINGS.indexOf(actual)) return undefined
  return wrong(
    'brings',
    brings,
    `this ${asked.category} brings ${BROUGHT[actual]}, so it takes "${actual}"`,
  )
}

const publish: Handler<'publish'> = async (ready, params) => {
  const { source, faces, scope } = ready
  const { id, category, name, dir, data } = params
  if ((dir === undefined) === (data === undefined))
    return wrong(ALL, undefined, 'give dir or data, one of the two: what is published')
  if (faces.categories.describe(category) === undefined)
    return noCategory(faces.categories, category)
  const before = await earlier(ready, id)
  if (!('kind' in before)) return before
  let content: PublishContent
  if (dir !== undefined) {
    const read = await directoryContent(source, dir)
    if (!('kind' in read)) return read
    content = read
  } else {
    const body = readJsonText(JSON.stringify(data), limits)
    if (body.kind !== 'ok') return wrong('data', undefined, 'it is no JSON value within the limits')
    content = { kind: 'data', body: body.value }
  }
  const capability = capabilityOf(category, name)
  const refused = await understated(ready, params.brings, {
    category,
    capability,
    change: 'publish',
    content,
  })
  if (refused !== undefined) return refused
  const operationId = id
  const outcome = (await settle(() =>
    faces.publishing.publish({ ...scope, operationId, capability, content }),
  )) ?? { kind: 'unknown', operationId }
  if (outcome.kind !== 'published') return refusedPublish(faces, params, outcome)
  const recalled = before.kind === 'publish'
  const held = await settle(() => faces.management.describe({ ...scope, capability }))
  const enabled = held?.kind === 'asset' ? held.row.enabled : undefined
  const placed = recalled
    ? undefined
    : await settle(() => source.placement.of({ tenant: scope.tenant, capability }))
  const { version } = outcome
  const changed = recalled ? false : outcome.changed
  return done(
    'publish',
    [
      receipt({ id, category, name, version, changed, enabled, recalled }),
      ...(recalled ? [] : publishedLine(enabled, placed)),
      ...(recalled || enabled === false ? [] : [NEXT_STEP]),
    ],
    revisionOf(source),
  )
}

type Changing = 'enable' | 'disable' | 'remove'

function refusedChange(
  command: Changing,
  params: ArgumentsOf<Changing>['params'],
  outcome: HoldingOutcome,
): Answer | undefined {
  const { id, category, name } = params
  switch (outcome.kind) {
    case 'changed':
    case 'no-change':
      return undefined
    case 'denied':
      return denied()
    case 'unavailable':
      return silent()
    case 'unknown':
      return unsettled(command)
    case 'absent':
      return notHeld(category, name)
    case 'conflict':
      return changed(`${category} ${name} changed while this ran; a new try takes a new id`, 'show')
    case 'operation-conflict':
      return reused(id)
    case 'not-writable':
      return outcome.reason === 'official'
        ? closed(`${category} ${name} came with the deployment, so it stays as it is`, null)
        : closed(`${category} ${name} was removed`, 'publish it to hold it again')
  }
}

const AFTER: Readonly<Record<Changing, string>> = {
  enable: 'in effect from now.',
  disable: 'no longer in effect. What it had replaced is back.',
  remove: 'removed; no longer in effect.',
}

/** Whether an earlier operation under the id is this same command on this same extension. */
function sameChange(
  command: Changing,
  params: ArgumentsOf<Changing>['params'],
  before: RecalledOperation,
) {
  const kindFits =
    command === 'remove'
      ? before.kind === 'remove'
      : before.kind === 'setEnabled' && before.enabled === (command === 'enable')
  if (!kindFits) return false
  const capability = (before as Readonly<{ capability: CapabilityId | null }>).capability
  return (
    capability === null ||
    (capability.category === params.category && capability.name === params.name)
  )
}

function changeOf(command: Changing): Handler<Changing> {
  return async (ready, params) => {
    const { source, faces, scope } = ready
    const { id, category, name } = params
    if (faces.categories.describe(category) === undefined)
      return noCategory(faces.categories, category)
    const before = await earlier(ready, id)
    if (!('kind' in before)) return before
    let outcome: HoldingOutcome
    const recalled = before.kind !== 'absent'
    if (recalled) {
      if (!sameChange(command, params, before) || before.kind === 'publish') return reused(id)
      outcome = before.outcome
    } else {
      const capability = capabilityOf(category, name)
      const asset = await heldAsset(ready, capability)
      if (!('kind' in asset)) return asset
      if (asset.kind === 'absent') return notHeld(category, name)
      const brings = 'brings' in params ? params.brings : undefined
      const refused =
        command === 'enable'
          ? await understated(ready, brings, { category, capability, change: 'enable' })
          : undefined
      if (refused !== undefined) return refused
      const holding = asset.row.holding
      const operationId = id
      const write = () =>
        command === 'remove'
          ? faces.management.remove({ ...scope, operationId, holding })
          : faces.management.setEnabled({
              ...scope,
              operationId,
              holding,
              enabled: command === 'enable',
            })
      outcome = (await settle(write)) ?? { kind: 'unknown', operationId }
    }
    const refused = refusedChange(command, params, outcome)
    if (refused !== undefined) return refused
    const changed = !recalled && outcome.kind === 'changed'
    const enabled = command === 'remove' ? {} : { enabled: command === 'enable' }
    return done(
      command,
      [
        receipt({ id, category, name, ...enabled, changed, recalled }),
        ...(changed ? [AFTER[command]] : []),
        ...(changed && command === 'enable' ? [NEXT_STEP] : []),
      ],
      revisionOf(source),
    )
  }
}

/** What the operation under an id did: its receipt, recalled; one still not known is still a failure. */
const result: Handler<'result'> = async (ready, { id }) => {
  const before = await earlier(ready, id)
  if (!('kind' in before)) return before
  if (before.kind === 'absent')
    return done(
      'result',
      [`nothing was done under the id "${id}" for this tenant.`],
      revisionOf(ready.source),
    )
  const capability =
    before.capability === null
      ? {}
      : { category: before.capability.category, name: before.capability.name }
  const command =
    before.kind === 'publish'
      ? 'publish'
      : before.kind === 'remove'
        ? 'remove'
        : before.enabled
          ? 'enable'
          : 'disable'
  const outcome = before.outcome
  if (outcome.kind === 'unknown') return unsettled('result')
  let body: Record<string, unknown>
  if (outcome.kind === 'published') body = { version: outcome.version, changed: outcome.changed }
  else if (outcome.kind === 'changed' || outcome.kind === 'no-change')
    body = {
      ...(before.kind === 'setEnabled' ? { enabled: before.enabled } : {}),
      changed: outcome.kind === 'changed',
    }
  else body = { refused: outcome.kind, ...('reason' in outcome ? { reason: outcome.reason } : {}) }
  return done(
    'result',
    [receipt({ id, command, ...capability, ...body, recalled: true })],
    revisionOf(ready.source),
  )
}

export type Reaching = Exclude<ExtensionsCommandName, 'help'>
export const HANDLERS: { readonly [K in Reaching]: Handler<K> } = {
  categories,
  list,
  show,
  export: exportHeld,
  impact,
  publish,
  install,
  enable: changeOf('enable') as Handler<'enable'>,
  disable: changeOf('disable') as Handler<'disable'>,
  remove: changeOf('remove') as Handler<'remove'>,
  result,
  settings,
  configure,
  'clear-data': clearData,
}
