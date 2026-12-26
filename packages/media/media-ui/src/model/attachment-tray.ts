import { bytesAreText, SNIFFED_BYTES } from '@omne-harness/file-view-contract'
import type { TenantId } from '@omne-harness/public-contract'
import { DOCUMENT_TYPES } from './document-types.ts'
import { prepareMedium, type Failed, type Ready } from './prepare.ts'
import {
  uploadMedium,
  type Committed,
  type FailedUpload,
  type MediaClient,
  type Reference,
} from './upload.ts'

export type PickedFile = Readonly<{
  name: string
  type: string
  size: number
  read: (upTo?: number) => Promise<Uint8Array>
  /** The file as the browser holds it, when there is one: what a local preview is made of. */
  blob?: Blob
  from?: unknown
}>

/** What the composer of a session takes back from this module; the shape is this module's own. */
export type DraftOffer = Readonly<{
  session: string
  draft: string
  source: string
  attachments: readonly Readonly<{ kind: AttachmentKind; ref: Reference }>[]
  ready: boolean
  unfinished: readonly string[]
}>
export type FileCopy = Readonly<{
  name: string
  bytes: number
  read: (to?: number) => Promise<Uint8Array>
}>
export type FileHolder = Readonly<{
  session: string
  draft: string
  attach: (
    file: FileCopy,
    from: unknown,
  ) => Promise<Readonly<{ id: string }> | Readonly<{ reason: string | null }>>
  keep: (id: string, isAttached: boolean) => void
}>
export type Drafts = Readonly<{
  offer(offer: DraftOffer): void
  holds(holder: FileHolder): () => void
}>

export type AttachmentKind = 'image' | 'voice' | 'file'

export type AttachmentState =
  | Readonly<{ kind: 'locating' }>
  | Readonly<{ kind: 'uploading'; sent: number }>
  | Readonly<{ kind: 'preparing'; ref: Reference }>
  | Ready
  | Failed

export type Attachment = Readonly<{
  id: string
  name: string
  bytes: number
  preview: string | null
  state: AttachmentState
  facts?: Committed['facts']
  from?: unknown
}>

type DraftOf =
  | Readonly<{
      session: string
      draft: string
      drafts: () => Drafts | null
    }>
  | Readonly<{ session?: never; draft?: never; drafts?: never }>

export type TrayDeps = Readonly<{
  client: MediaClient
  tenant: TenantId
  newId: () => string
  preview: (file: PickedFile) => string | null
  release: (preview: string) => void
  notTaken?: string
}> &
  DraftOf

export const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
export const ACCEPTED_TYPES: readonly string[] = [
  ...IMAGE_TYPES,
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/webm',
  'audio/flac',
  'audio/aac',
  'video/mp4',
  ...DOCUMENT_TYPES,
]
const SOURCE = 'media'
const UNREADABLE = { kind: 'failed', reason: '这个文件读不出来', again: true } as const
const NOT_ACCEPTED = '此格式不能作为会话附件'
const kindOf = (mediaType: string): AttachmentKind =>
  mediaType.startsWith('image/') ? 'image' : mediaType.startsWith('audio/') ? 'voice' : 'file'

export class AttachmentTray {
  readonly #deps: TrayDeps
  readonly #listeners = new Set<() => void>()
  readonly #files = new Map<string, PickedFile>()
  readonly #locating = new Set<string>()
  readonly #aside = new Map<string, Readonly<{ item: Attachment; at: number }>>()
  #items: readonly Attachment[] = []
  #disposed = false

  constructor(deps: TrayDeps) {
    this.#deps = deps
  }

  readonly read = (): readonly Attachment[] => this.#items

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  add(files: readonly PickedFile[]): readonly string[] {
    const ids = this.#put(files, { kind: 'uploading', sent: 0 })
    ids.forEach((id, at) => {
      const file = files[at]
      if (file !== undefined) void this.#upload(id, file)
    })
    return ids
  }

  /** Shows them, and holds the draft back, until each is let go of. */
  hold(files: readonly PickedFile[]): readonly string[] {
    const ids = this.#put(files, { kind: 'locating' })
    for (const id of ids) this.#locating.add(id)
    return ids
  }

  /** Whether it was still wanted. `file`: it is one to attach. */
  letGo(id: string, file: PickedFile | null): boolean {
    if (!this.#locating.delete(id)) return false
    if (file === null) this.remove(id)
    else if (this.#held(id)) {
      this.#set(id, { kind: 'uploading', sent: 0 })
      void this.#upload(id, file)
    }
    return true
  }

  #put(files: readonly PickedFile[], state: AttachmentState): readonly string[] {
    if (this.#disposed) return []
    const added = files.map((file): Attachment => ({
      id: this.#deps.newId(),
      name: file.name,
      bytes: file.size,
      preview: IMAGE_TYPES.includes(file.type) ? this.#deps.preview(file) : null,
      state,
      ...(file.from === undefined ? {} : { from: file.from }),
    }))
    this.#changed([...this.#items, ...added])
    return added.map(({ id }) => id)
  }

  async attach(
    file: PickedFile,
  ): Promise<Readonly<{ id: string }> | Readonly<{ reason: string | null }>> {
    const [id = ''] = this.add([file])
    const end = await new Promise<AttachmentState | undefined>(resolve => {
      let stop = (): void => undefined
      const look = (): void => {
        const state = this.#items.find(item => item.id === id)?.state
        if (state?.kind === 'uploading' || state?.kind === 'preparing') return
        stop()
        resolve(state)
      }
      stop = this.subscribe(look)
      look()
    })
    if (end?.kind === 'ready') return { id }
    this.remove(id)
    return { reason: end?.kind === 'failed' ? end.reason : null }
  }

  keep(id: string, isAttached: boolean): void {
    const at = this.#items.findIndex(item => item.id === id)
    const item = this.#items[at]
    const aside = this.#aside.get(id)
    if (!isAttached && item !== undefined) {
      this.#aside.set(id, { item, at })
      this.#changed(this.#items.toSpliced(at, 1))
    } else if (isAttached && item === undefined && aside !== undefined) {
      this.#aside.delete(id)
      this.#changed(this.#items.toSpliced(aside.at, 0, aside.item))
    }
  }

  remove(id: string): void {
    const gone = this.#items.find(item => item.id === id)
    if (gone === undefined) return
    this.#files.delete(id)
    this.#locating.delete(id)
    if (gone.preview !== null) this.#deps.release(gone.preview)
    this.#changed(this.#items.filter(item => item.id !== id))
  }

  /** Prepares again one that failed to be prepared, or uploads again, under a new name, one whose upload did not take. */
  retry(id: string): void {
    const item = this.#items.find(each => each.id === id)
    if (item?.state.kind !== 'failed') return
    if (item.state.ref !== undefined) {
      void this.#prepare(id, item.state.ref)
      return
    }
    const file = this.#files.get(id)
    if (item.state.again !== true || file === undefined) return
    this.#set(id, { kind: 'uploading', sent: 0 })
    void this.#upload(id, file, this.#deps.newId())
  }

  /** The draft is gone: uploads in flight stop, and nothing more is offered. */
  dispose(): void {
    this.#disposed = true
    this.#files.clear()
    const all = [...this.#items, ...[...this.#aside.values()].map(({ item }) => item)]
    for (const { preview } of all) if (preview !== null) this.#deps.release(preview)
    this.#items = []
    this.#aside.clear()
    for (const listener of this.#listeners) listener()
  }

  #held(id: string): boolean {
    return !this.#disposed && this.#items.some(item => item.id === id)
  }

  #set(id: string, state: AttachmentState): void {
    if (!this.#held(id)) return
    this.#changed(this.#items.map(item => (item.id === id ? { ...item, state } : item)))
  }

  async #upload(id: string, file: PickedFile, upload = id): Promise<void> {
    const { client, tenant } = this.#deps
    this.#files.set(id, file)
    const isTold = ACCEPTED_TYPES.includes(file.type)
    const refused: FailedUpload = { kind: 'failed', reason: this.#deps.notTaken ?? NOT_ACCEPTED }
    const read = async (to?: number) => {
      const bytes = await file.read(to).catch(() => null)
      if (bytes === null) return UNREADABLE
      const isText = isTold || bytesAreText(bytes, bytes.byteLength < file.size)
      return isText ? ({ kind: 'bytes', bytes } as const) : refused
    }
    if (!isTold) {
      const beginning = await read(SNIFFED_BYTES)
      if (beginning.kind === 'failed') return this.#set(id, beginning)
    }
    const outcome = await uploadMedium({
      client,
      tenant,
      upload,
      mediaType: isTold ? file.type : 'text/plain',
      size: file.size,
      read: () => read(),
      name: file.name,
      progress: sent => this.#set(id, { kind: 'uploading', sent }),
      cancelled: () => !this.#held(id),
    })
    if (outcome.kind === 'committed') {
      this.#files.delete(id)
      this.#noted(id, outcome.facts)
      await this.#prepare(id, outcome.ref)
    }
    if (outcome.kind === 'failed') this.#set(id, outcome)
  }

  #noted(id: string, facts: Committed['facts']): void {
    if (!this.#held(id)) return
    this.#items = this.#items.map(item => (item.id === id ? { ...item, facts } : item))
  }

  async #prepare(id: string, ref: Reference): Promise<void> {
    this.#set(id, { kind: 'preparing', ref })
    const { client, tenant } = this.#deps
    this.#set(id, await prepareMedium(client, tenant, ref))
  }

  #changed(items: readonly Attachment[]): void {
    this.#items = items
    const { session, draft, drafts } = this.#deps
    if (drafts !== undefined)
      drafts()?.offer({
        session,
        draft,
        source: SOURCE,
        attachments: items.flatMap(({ state }) =>
          state.kind === 'ready' ? [{ kind: kindOf(state.ref.mediaType), ref: state.ref }] : [],
        ),
        ready: items.every(item => item.state.kind === 'ready'),
        unfinished: items.flatMap(({ name, state }) => (state.kind === 'ready' ? [] : [name])),
      })
    for (const listener of this.#listeners) listener()
  }
}
