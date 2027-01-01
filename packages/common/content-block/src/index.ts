export const CONTENT_BLOCK_KINDS = ['text', 'thinking', 'voice', 'image', 'file'] as const

export type ContentBlockKind = (typeof CONTENT_BLOCK_KINDS)[number]

declare const blockIdBrand: unique symbol
export type BlockId = string & { readonly [blockIdBrand]: true }

export interface Visibility {
  readonly toHuman: boolean
  readonly toModel: boolean
}

/** Where a text came from when the person did not type it: the full name of what was named, and the version taken. */
export type TextOrigin = Readonly<{ name: string; layer: string; version: string; digest: string }>

export interface TextContentBlock {
  readonly kind: 'text'
  readonly id: BlockId
  readonly visibility: Visibility
  readonly text: string
  readonly origin?: TextOrigin
}

export interface ThinkingContentBlock {
  readonly kind: 'thinking'
  readonly id: BlockId
  readonly visibility: Visibility
  readonly text: string
}

export interface MediaContentBlock {
  readonly kind: 'voice' | 'image'
  readonly id: BlockId
  readonly visibility: Visibility
  readonly mediaType: string
  readonly inline: string
}

export interface FileContentBlock {
  readonly name?: string
  readonly presentation?: 'preview'
  readonly kind: 'file'
  readonly id: BlockId
  readonly visibility: Visibility
  readonly storage: string
  readonly key: string
  readonly mediaType: string
}

export type ContentReference = Readonly<{
  storage: string
  key: string
  mediaType: string
  bytes: string
  digest: string
}>

export type SliceOrigin = Readonly<{
  of: ContentReference
  at: Readonly<{ start: number; end: number }>
}>

/** What the bytes of a referenced medium are, measured when it was taken into custody. */
export type MediaFacts =
  | Readonly<{ kind: 'image'; widthPixels: number; heightPixels: number }>
  | Readonly<{ kind: 'voice'; durationMs: number; sampleRate: number; channels: number }>
  | Readonly<{ kind: 'file' }>

export type Provenance = Readonly<{ name: string; revision: string }>

export const INCONVERTIBLE_REASONS = ['encrypted', 'damaged', 'no-text', 'too-large'] as const
export type InconvertibleReason = (typeof INCONVERTIBLE_REASONS)[number]
export const isInconvertibleReason = (value: unknown): value is InconvertibleReason =>
  INCONVERTIBLE_REASONS.some(reason => reason === value)

/** What a medium was made into, by which definition and engine. The inline text is the block's `transcript`. */
export type RepresentationSnapshot = Readonly<{ definition: Provenance; engine: Provenance }> &
  (
    | Readonly<{
        outcome: 'converted'
        text: ContentReference | null
        others: readonly ContentReference[]
      }>
    | Readonly<{ outcome: 'inconvertible'; reason?: InconvertibleReason }>
  )

export type ReferenceContentBlock = Readonly<{
  kind: 'voice' | 'image' | 'file'
  id: BlockId
  visibility: Visibility
  ref: ContentReference
  transcript: string | null
  /** Given by whoever took the medium into custody; a block from a caller does not bring its own. */
  facts?: MediaFacts
  snapshot?: RepresentationSnapshot
  slice?: SliceOrigin
}> &
  (
    | Readonly<{ name?: never; presentation?: never }>
    | Readonly<{ kind: 'file'; name: string; presentation?: 'preview' }>
  )

export type ContentBlock =
  | TextContentBlock
  | ThinkingContentBlock
  | MediaContentBlock
  | FileContentBlock
  | ReferenceContentBlock

export type ContentBlockRejection =
  | 'kind'
  | 'extra'
  | 'id'
  | 'visibility'
  | 'text'
  | 'media'
  | 'file'
  | 'ref'
  | 'storage'
  | 'key'
  | 'mediaType'
  | 'bytes'
  | 'digest'
  | 'transcript'
  | 'facts'
  | 'snapshot'
  | 'slice'
  | 'origin'
  | 'name'
  | 'presentation'

export type ContentBlockJudgment =
  | { readonly ok: ContentBlock }
  | { readonly rejected: ContentBlockRejection }

interface BlockRule {
  readonly keys: readonly string[]
  readonly optional?: readonly string[]
  readonly body?: 'text' | 'inline'
  readonly admit: (
    value: Record<string, unknown>,
    id: BlockId,
    visibility: Visibility,
  ) => ContentBlockJudgment
}

function admitWritten(
  kind: 'text' | 'thinking',
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  if (typeof value.text !== 'string') return { rejected: 'text' }
  return { ok: { kind, id, visibility, text: value.text } }
}

const ORIGIN_KEYS = ['name', 'layer', 'version', 'digest'] as const

function originOf(value: unknown): TextOrigin | undefined {
  if (!isRecord(value) || hasUnknownKey(value, ORIGIN_KEYS)) return undefined
  if (!ORIGIN_KEYS.every(key => typeof value[key] === 'string') || value.name === '')
    return undefined
  return {
    name: value.name as string,
    layer: value.layer as string,
    version: value.version as string,
    digest: value.digest as string,
  }
}

function admitText(
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  const written = admitWritten('text', value, id, visibility)
  if (!Object.hasOwn(value, 'origin') || !('ok' in written)) return written
  const origin = originOf(value.origin)
  return origin === undefined
    ? { rejected: 'origin' }
    : { ok: { ...(written.ok as TextContentBlock), origin } }
}

function admitThinking(
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  return admitWritten('thinking', value, id, visibility)
}

function admitMedia(
  kind: 'voice' | 'image',
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  if (typeof value.mediaType !== 'string' || typeof value.inline !== 'string')
    return { rejected: 'media' }
  return { ok: { kind, id, visibility, mediaType: value.mediaType, inline: value.inline } }
}

function admitVoice(
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  return admitMedia('voice', value, id, visibility)
}

function admitImage(
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  return admitMedia('image', value, id, visibility)
}

function validFileName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !value.includes('/') &&
    !value.includes('\\') &&
    !Array.from(value).some(character => character.charCodeAt(0) < 32)
  )
}

function validPresentation(value: Record<string, unknown>, visibility: Visibility): boolean {
  return (
    !Object.hasOwn(value, 'presentation') ||
    (value.presentation === 'preview' && validFileName(value.name) && visibility.toHuman)
  )
}

function admitFile(
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  if (
    typeof value.storage !== 'string' ||
    typeof value.key !== 'string' ||
    typeof value.mediaType !== 'string'
  ) {
    return { rejected: 'file' }
  }
  if (Object.hasOwn(value, 'name') && !validFileName(value.name)) return { rejected: 'name' }
  if (!validPresentation(value, visibility)) return { rejected: 'presentation' }
  return {
    ok: {
      kind: 'file',
      id,
      visibility,
      storage: value.storage,
      key: value.key,
      mediaType: value.mediaType,
      ...(typeof value.name === 'string' ? { name: value.name } : {}),
      ...(value.presentation === 'preview' ? { presentation: value.presentation } : {}),
    },
  }
}

const BLOCKS: Readonly<Record<ContentBlockKind, BlockRule>> = {
  text: {
    keys: ['kind', 'id', 'visibility', 'text'],
    optional: ['origin'],
    body: 'text',
    admit: admitText,
  },
  thinking: { keys: ['kind', 'id', 'visibility', 'text'], body: 'text', admit: admitThinking },
  voice: {
    keys: ['kind', 'id', 'visibility', 'mediaType', 'inline'],
    body: 'inline',
    admit: admitVoice,
  },
  image: {
    keys: ['kind', 'id', 'visibility', 'mediaType', 'inline'],
    body: 'inline',
    admit: admitImage,
  },
  file: {
    keys: ['kind', 'id', 'visibility', 'storage', 'key', 'mediaType'],
    optional: ['name', 'presentation'],
    admit: admitFile,
  },
}

function headKeys(kind: ContentBlockKind): readonly string[] {
  const { keys, body } = BLOCKS[kind]
  return Object.freeze(keys.filter(key => key !== body))
}

export const CONTENT_BLOCK_HEAD_KEYS: Readonly<Record<ContentBlockKind, readonly string[]>> =
  Object.freeze({
    text: headKeys('text'),
    thinking: headKeys('thinking'),
    voice: headKeys('voice'),
    image: headKeys('image'),
    file: headKeys('file'),
  })

const VISIBILITY_KEYS = ['toHuman', 'toModel'] as const

type ReferenceKind = ReferenceContentBlock['kind']

const REFERENCE_KINDS: readonly ReferenceKind[] = ['voice', 'image', 'file']
const REFERENCE_BLOCK_KEYS = [
  'kind',
  'id',
  'visibility',
  'ref',
  'transcript',
  'facts',
  'snapshot',
  'slice',
] as const
const SLICE_KEYS = ['of', 'at'] as const
const INTERVAL_KEYS = ['start', 'end'] as const
const SOURCE_KEYS = ['definition', 'engine'] as const
const CONVERTED_KEYS = ['outcome', ...SOURCE_KEYS, 'text', 'others'] as const
const INCONVERTIBLE_KEYS = ['outcome', ...SOURCE_KEYS, 'reason'] as const
const FACT_KEYS = {
  image: ['widthPixels', 'heightPixels'],
  voice: ['durationMs', 'sampleRate', 'channels'],
  file: [],
} as const satisfies Record<MediaFacts['kind'], readonly string[]>
const REFERENCE_KEYS = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const
const DECIMAL = /^(0|[1-9][0-9]*)$/u

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isContentBlockKind(kind: string): kind is ContentBlockKind {
  return CONTENT_BLOCK_KINDS.some(known => known === kind)
}

function isBlockId(id: string): id is BlockId {
  return id.length > 0
}

function hasUnknownKey(value: Record<string, unknown>, legal: readonly string[]): boolean {
  const allowed = new Set<string>(legal)
  return Object.keys(value).some(key => !allowed.has(key))
}

function visibilityOf(value: unknown): Visibility | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.toHuman !== 'boolean' || typeof value.toModel !== 'boolean') return undefined
  return { toHuman: value.toHuman, toModel: value.toModel }
}

export type BlockIdentityRejection = 'extra' | 'id' | 'visibility'

export type BlockIdentityJudgment =
  | { readonly ok: { readonly id: BlockId; readonly visibility: Visibility } }
  | { readonly rejected: BlockIdentityRejection }

export function judgeBlockIdentity(value: unknown): BlockIdentityJudgment {
  if (!isRecord(value)) return { rejected: 'id' }
  if (isRecord(value.visibility) && hasUnknownKey(value.visibility, VISIBILITY_KEYS)) {
    return { rejected: 'extra' }
  }
  if (typeof value.id !== 'string' || !isBlockId(value.id)) return { rejected: 'id' }
  const visibility = visibilityOf(value.visibility)
  if (visibility === undefined) return { rejected: 'visibility' }
  return { ok: { id: value.id, visibility } }
}

function isReferenceKind(kind: ContentBlockKind): kind is ReferenceKind {
  return REFERENCE_KINDS.some(known => known === kind)
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function referenceOf(
  value: unknown,
): { readonly ok: ContentReference } | { readonly rejected: ContentBlockRejection } {
  if (!isRecord(value)) return { rejected: 'ref' }
  if (hasUnknownKey(value, REFERENCE_KEYS)) return { rejected: 'extra' }
  if (!isFilled(value.storage)) return { rejected: 'storage' }
  if (!isFilled(value.key)) return { rejected: 'key' }
  if (typeof value.mediaType !== 'string') return { rejected: 'mediaType' }
  if (typeof value.bytes !== 'string' || !DECIMAL.test(value.bytes)) return { rejected: 'bytes' }
  if (!isFilled(value.digest)) return { rejected: 'digest' }
  const { storage, key, mediaType, bytes, digest } = value
  return { ok: { storage, key, mediaType, bytes, digest } }
}

function sliceOf(value: unknown): SliceOrigin | undefined {
  if (!isRecord(value) || hasUnknownKey(value, SLICE_KEYS)) return undefined
  const of = referenceOf(value.of)
  const at = value.at
  if (!('ok' in of) || !isRecord(at) || hasUnknownKey(at, INTERVAL_KEYS)) return undefined
  const { start, end } = at
  if (typeof start !== 'number' || typeof end !== 'number') return undefined
  if (!Number.isFinite(end) || start < 0 || start > end) return undefined
  return { of: of.ok, at: { start, end } }
}

/** The facts of a medium: its kind and, for that kind, each measure as a whole number not below zero. */
function factsOf(value: unknown): MediaFacts | undefined {
  if (!isRecord(value) || typeof value.kind !== 'string' || !Object.hasOwn(FACT_KEYS, value.kind))
    return undefined
  const measures: readonly string[] = FACT_KEYS[value.kind as MediaFacts['kind']]
  if (hasUnknownKey(value, ['kind', ...measures])) return undefined
  const whole = (name: string) => Number.isSafeInteger(value[name]) && (value[name] as number) >= 0
  if (!measures.every(whole)) return undefined
  return Object.fromEntries(
    ['kind', ...measures].map(name => [name, value[name]]),
  ) as unknown as MediaFacts
}

function provenanceOf(value: unknown): Provenance | undefined {
  if (!isRecord(value) || hasUnknownKey(value, ['name', 'revision'])) return undefined
  const { name, revision } = value
  return isFilled(name) && isFilled(revision) ? { name, revision } : undefined
}

function referenceOrUndefined(value: unknown): ContentReference | undefined {
  const judged = referenceOf(value)
  return 'ok' in judged ? judged.ok : undefined
}

function convertedOf(value: Record<string, unknown>) {
  if (hasUnknownKey(value, CONVERTED_KEYS) || !Array.isArray(value.others)) return undefined
  const text = value.text === null ? null : referenceOrUndefined(value.text)
  const others = value.others.map(referenceOrUndefined)
  if (text === undefined || others.includes(undefined)) return undefined
  return { outcome: 'converted' as const, text, others: others as ContentReference[] }
}

/** The snapshot of a representation: one of its two outcomes, each with where it came from. */
function snapshotOf(value: unknown): RepresentationSnapshot | undefined {
  if (!isRecord(value)) return undefined
  const [definition, engine] = [provenanceOf(value.definition), provenanceOf(value.engine)]
  if (definition === undefined || engine === undefined) return undefined
  const { outcome } = value
  if (outcome === 'converted') {
    const converted = convertedOf(value)
    return converted === undefined ? undefined : { ...converted, definition, engine }
  }
  if (outcome !== 'inconvertible' || hasUnknownKey(value, INCONVERTIBLE_KEYS)) return undefined
  if (!Object.hasOwn(value, 'reason')) return { outcome, definition, engine }
  const { reason } = value
  return isInconvertibleReason(reason) ? { outcome, definition, engine, reason } : undefined
}

function admitReference(
  kind: ReferenceKind,
  value: Record<string, unknown>,
  id: BlockId,
  visibility: Visibility,
): ContentBlockJudgment {
  if (Object.hasOwn(value, 'name') && (kind !== 'file' || !validFileName(value.name)))
    return { rejected: 'name' }
  if (!validPresentation(value, visibility)) return { rejected: 'presentation' }
  const ref = referenceOf(value.ref)
  if ('rejected' in ref) return ref
  const transcript = value.transcript
  if (transcript !== null && typeof transcript !== 'string') return { rejected: 'transcript' }
  const facts = Object.hasOwn(value, 'facts') ? factsOf(value.facts) : null
  if (facts === undefined) return { rejected: 'facts' }
  const snapshot = Object.hasOwn(value, 'snapshot') ? snapshotOf(value.snapshot) : null
  if (snapshot === undefined) return { rejected: 'snapshot' }
  const slice = Object.hasOwn(value, 'slice') ? sliceOf(value.slice) : null
  if (slice === undefined) return { rejected: 'slice' }
  const block = {
    kind,
    id,
    visibility,
    ref: ref.ok,
    transcript,
    ...(facts === null ? {} : { facts }),
    ...(snapshot === null ? {} : { snapshot }),
    ...(slice === null ? {} : { slice }),
  }
  return {
    ok:
      kind === 'file' && typeof value.name === 'string'
        ? {
            ...block,
            kind,
            name: value.name,
            ...(value.presentation === 'preview' ? { presentation: value.presentation } : {}),
          }
        : block,
  }
}

export function judgeContentBlock(value: unknown): ContentBlockJudgment {
  if (!isRecord(value) || typeof value.kind !== 'string') return { rejected: 'kind' }
  if (!isContentBlockKind(value.kind)) return { rejected: 'kind' }
  if (Object.hasOwn(value, 'ref')) {
    if (!isReferenceKind(value.kind)) return { rejected: 'kind' }
    if (
      hasUnknownKey(
        value,
        value.kind === 'file'
          ? [...REFERENCE_BLOCK_KEYS, 'name', 'presentation']
          : REFERENCE_BLOCK_KEYS,
      )
    )
      return { rejected: 'extra' }
    const identity = judgeBlockIdentity(value)
    if ('rejected' in identity) return { rejected: identity.rejected }
    return admitReference(value.kind, value, identity.ok.id, identity.ok.visibility)
  }
  const rule = BLOCKS[value.kind]
  if (hasUnknownKey(value, [...rule.keys, ...(rule.optional ?? [])])) return { rejected: 'extra' }
  const identity = judgeBlockIdentity(value)
  if ('rejected' in identity) return { rejected: identity.rejected }
  return rule.admit(value, identity.ok.id, identity.ok.visibility)
}
