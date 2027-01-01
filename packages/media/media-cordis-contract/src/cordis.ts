import { heldPoint } from '@omne-harness/assets'
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
  type Scope,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  holdEngine,
  type ByteStore,
  type ConverterDefinitions,
  type ConverterEngine,
  type Custody,
  type EngineAccess,
  type EngineLease,
  type Engines,
  type HeldEngine,
  type ImageCodec,
  type InPlace,
  type Media,
  type MediaIndex,
  type Reads,
  type Representations,
  type Uploads,
  type Variants,
} from '@omne-harness/media-contract'

export const MEDIA_STORES_POINT = 'media.stores'
export const MEDIA_ENGINES_POINT = 'media.engines'

/** The scope the engines are read in for the tenant a conversion is for. */
export type ScopeOf = (tenant: EngineAccess['tenant']) => Scope

const STORE_EXAMPLE = [
  '{ "point": "media.stores", "key": "shelf", "module": "store.js", "export": "store" }',
  'store.js:',
  'export const store = () => ({',
  '  name: "shelf",',
  '  begin: async () => ({ handle: "w1" }),',
  '  append: async () => ({}),',
  '  seal: async () => ({ key: "k1", digest: "sha256:…", bytes: 12 }),',
  '  open: async () => ({ data: "…" }),',
  '  remove: async () => ({}),',
  '  abort: async () => ({}),',
  '})',
].join('\n')

const ENGINE_EXAMPLE = [
  '{ "point": "media.engines", "key": "shrink", "module": "engine.js", "export": "engine" }',
  'engine.js:',
  'export const engine = () => ({',
  '  engine: { name: "shrink", from: ["image/png"], to: ["image/webp"] },',
  '  lend: async use => use({ convert: async medium => medium }),',
  '})',
].join('\n')

const storesContract: Contract = Object.freeze({
  name: MEDIA_STORES_POINT,
  title: '字节存储',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the store, as a content reference names its storage',
  gives: 'the keys, parts and ranges of the bytes of every tenant',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      name: 'string',
      begin: 'function',
      append: 'function',
      seal: 'function',
      open: 'function',
      remove: 'function',
      abort: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one place media bytes are kept',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name a reference writes to reach this store',
        }),
        begin: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'opens a write and answers the handle the rest take',
        }),
        append: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'adds bytes to an open write',
        }),
        seal: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'closes the write and answers the key and the digest',
        }),
        open: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'reads the bytes of a key back',
        }),
        remove: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'takes a key away',
        }),
        abort: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'gives up an open write and leaves nothing',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then put a file through Files: a reference that names this store reads back from it.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a name with two stores is no store: new objects bound for it and references that name it answer unavailable',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: Object.freeze({
    only: 'deployment',
    why: 'one-per-process',
    note: 'A byte store is one for the whole process and keeps the bytes of every tenant.',
  }),
  summary:
    'The byte stores of the deployment by name: new objects go to the one the assembly chose, and a reference finds its own by the name it carries.',
  example: STORE_EXAMPLE,
})

const enginesContract: Contract = Object.freeze({
  name: MEDIA_ENGINES_POINT,
  title: '转换引擎',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the engine, as a converter definition names it',
  gives:
    'one medium to convert: a handle to read it, the parameters, the access and an abort signal',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ engine: 'object', lend: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one converter engine, lent to one conversion at a time',
      fields: Object.freeze({
        engine: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'what this engine is: its name and what it converts from and to',
        }),
        lend: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({
                name: 'use',
                shape: Object.freeze({
                  kind: 'function',
                  takes: [
                    Object.freeze({ name: 'engine', shape: Object.freeze({ kind: 'json' }) }),
                  ],
                  gives: Object.freeze({ kind: 'json' }),
                }),
              }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'hands the engine to one conversion and takes it back when that one is done',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then publish a converter definition that names this engine and hand it a file of the kind it reads.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a name with two engines lends none: a conversion that needs it answers that the engine is unavailable',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'The converter engines by name, lent to one conversion at a time and drained when withdrawn. Read in the scope of the tenant the conversion is for; an engine of the deployment is locked.',
  example: ENGINE_EXAMPLE,
})

function entryOf(point: string, key: string, item: object, by: Instance): Entry {
  const digest = `${key}@${by.fiber}#${by.generation}`
  return { point, key, id: '', scope: deployment, rank: 0, digest, item, lock: true }
}

/**
 * The custody of media in this tree.
 * @owner packages/media/media-cordis-contract
 */
export abstract class MediaService extends Service implements Media {
  static readonly provide = 'media'

  constructor(ctx: Context) {
    super(ctx, MediaService.provide)
  }

  abstract readonly uploads: Uploads
  abstract readonly custody: Custody
  abstract readonly variants: Variants
  abstract readonly reads: Reads
  abstract readonly representations: Representations
  abstract readonly inPlace: InPlace
}
export const mediaKey = MediaService.provide

/**
 * The point `media.stores`, closed: byte stores by name, of the whole deployment. Registering is the effect of the caller.
 * @owner packages/media/media-cordis-contract
 */
export class MediaStoresService extends Service {
  static readonly provide = 'mediaStores'
  protected readonly tree: DynamisService

  constructor(ctx: Context) {
    super(ctx, MediaStoresService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(storesContract)])
  }

  register(store: ByteStore): void {
    // Read from `this`, not captured: Cordis gives the caller its own view, so the item is put as the caller.
    const { tree } = this
    this.ctx.effect(
      () => tree.put(by => [entryOf(MEDIA_STORES_POINT, store.name, store, by)]),
      'mediaStores.register',
    )
  }

  /** The stores of the deployment now: a name with two stores is none, a point that cannot be read gives none. */
  current(): readonly ByteStore[] {
    const read = list<ByteStore>(this.tree.registry(), MEDIA_STORES_POINT, null, deployment)
    return read.kind === 'read' ? read.items.map(({ entry }) => entry.item) : []
  }
}
export const mediaStoresKey = MediaStoresService.provide

/**
 * The metadata port, given by one provider.
 * @owner packages/media/media-cordis-contract
 */
export abstract class MediaIndexService extends Service implements MediaIndex {
  static readonly provide = 'mediaIndex'

  constructor(ctx: Context) {
    super(ctx, MediaIndexService.provide)
  }

  abstract readonly insertUploading: MediaIndex['insertUploading']
  abstract readonly attachWrite: MediaIndex['attachWrite']
  abstract readonly readUpload: MediaIndex['readUpload']
  abstract readonly advance: MediaIndex['advance']
  abstract readonly stageOrMerge: MediaIndex['stageOrMerge']
  abstract readonly holdIfLive: MediaIndex['holdIfLive']
  abstract readonly readLive: MediaIndex['readLive']
  abstract readonly markDeleting: MediaIndex['markDeleting']
  abstract readonly markDeletingIfExpired: MediaIndex['markDeletingIfExpired']
  abstract readonly listDeleting: MediaIndex['listDeleting']
  abstract readonly earliestExpiry: MediaIndex['earliestExpiry']
  abstract readonly dropRow: MediaIndex['dropRow']
  abstract readonly recordRepresentation: MediaIndex['recordRepresentation']
  abstract readonly readRepresentation: MediaIndex['readRepresentation']
}
export const mediaIndexKey = MediaIndexService.provide

/**
 * The image port, given by one provider.
 * @owner packages/media/media-cordis-contract
 */
export abstract class MediaImageService extends Service implements ImageCodec {
  static readonly provide = 'mediaImage'

  constructor(ctx: Context) {
    super(ctx, MediaImageService.provide)
  }

  abstract readonly probe: ImageCodec['probe']
  abstract readonly fit: ImageCodec['fit']
}
export const mediaImageKey = MediaImageService.provide

export type EngineRegistration = Readonly<{ release(): Promise<void> }>

/**
 * The point `media.engines`, open: converter engines by name, read as the tenant a conversion is for.
 * Registering is the effect of the caller; withdrawing lends no more and settles when the leases are back.
 * @owner packages/media/media-cordis-contract
 */
export class MediaEnginesService extends Service implements Engines {
  static readonly provide = 'mediaEngines'
  protected readonly tree: DynamisService
  private readonly scopeOf: ScopeOf

  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, MediaEnginesService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(enginesContract)])
    this.scopeOf = scopeOf
  }

  register(engine: ConverterEngine): EngineRegistration {
    const held = holdEngine(engine)
    const { tree } = this
    const take = this.ctx.effect(
      () =>
        tree.put(by => [entryOf(MEDIA_ENGINES_POINT, engine.declaration.name, held, by)], {
          drain: held.close,
        }),
      'mediaEngines.register',
    )
    return Object.freeze({
      release: () => Promise.all([take(), held.close()]).then(() => undefined),
    })
  }

  borrow(name: string, tenant: EngineAccess['tenant']): EngineLease | null {
    const scope = this.scopeOf(tenant)
    const read = list<HeldEngine>(this.tree.registry(), MEDIA_ENGINES_POINT, name, scope)
    const [one] = read.kind === 'read' && read.conflicts.length === 0 ? read.items : []
    return one === undefined ? null : one.entry.item.lend()
  }
}
export const mediaEnginesKey = MediaEnginesService.provide

/**
 * The port that says which converter definition is in force, given by one provider.
 * @owner packages/media/media-cordis-contract
 */
export abstract class MediaConverterDefinitionsService
  extends Service
  implements ConverterDefinitions
{
  static readonly provide = 'mediaConverterDefinitions'

  constructor(ctx: Context) {
    super(ctx, MediaConverterDefinitionsService.provide)
  }

  abstract readonly resolve: ConverterDefinitions['resolve']
}
export const mediaConverterDefinitionsKey = MediaConverterDefinitionsService.provide

export const mediaStoresPlugin: Plugin.Object = {
  name: 'media-stores',
  inject: [dynamisKey],
  apply(ctx: Context) {
    new MediaStoresService(ctx)
  },
}

export type MediaEnginesConfiguration = Readonly<{ scopeOf: ScopeOf }>

export const mediaEnginesPlugin: Plugin.Object = {
  name: 'media-engines',
  inject: [dynamisKey],
  apply(ctx: Context, config: MediaEnginesConfiguration) {
    new MediaEnginesService(ctx, config.scopeOf)
  },
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    media: MediaService
    mediaEngines: MediaEnginesService
    mediaConverterDefinitions: MediaConverterDefinitionsService
    mediaStores: MediaStoresService
    mediaIndex: MediaIndexService
    mediaImage: MediaImageService
  }
  interface Events {
    /**
     * A tenant may have something new for the maintainer of media to come back for: a row that
     * expires was written, or an object was left deleting. It is a wake-up only, not a source of
     * fact: the sweep reads what is due from the index.
     *
     * @mode parallel
     * @param tenant - the tenant, as the index names it.
     */
    'media-cordis-contract/maintenance'(tenant: string): void
  }
}

/** The point of the category: each layer's held definitions are its items. */
export const mediaConvertersPoint = heldPoint({
  name: 'media.converters',
  key: 'the converter name',
  summary: 'The converter definitions each layer holds, by name.',
})
