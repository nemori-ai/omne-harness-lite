import type { TenantId } from '@omne-harness/public-contract'
import {
  AudioIcon,
  CloseIcon,
  DownloadIcon,
  FileIcon,
  ImageIcon,
  IconButton,
  LoadingState,
  Picture as ZoomPicture,
  PlayIcon,
  ViewIcon,
  type PictureSize,
} from '@omne-harness/ui-kit'
import type { ContentBlockKind } from '@omne-harness/content-block'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PrintDocument } from '../model/preview-document.ts'
import { FilePreview } from './preview/file-preview.tsx'
import type { PdfData } from './preview/pdf-pages.tsx'
import type { RunDocument } from './preview/previewers.ts'
import { IMAGE_TYPES } from '../model/attachment-tray.ts'
import { mediaFile, mediaPicture, mediaRead } from '../parts.ts'
import { UNREADABLE, unreadableOf, type Unreadable } from '../model/prepare.ts'
import { kindName, videoTypeOf } from '../model/document-types.ts'
import { saveName } from '../model/save-name.ts'
import { readWhole, type DisplayTarget, type MediaClient, type Reference } from '../model/upload.ts'

/** The kinds of block that are not words, as both ends name them. */
export type MediaBlockKind = Exclude<ContentBlockKind, 'text' | 'thinking'>

export type MediaBlockProps = Readonly<{
  client: MediaClient
  tenant: TenantId
  content: unknown
  modelRead?: string | undefined
  preview?: true | undefined
  delivered?: true | undefined
  runDocument?: RunDocument | undefined
  openPreview?: (() => void) | undefined
  openWeb?: ((url: string) => void) | undefined
  printDocument?: PrintDocument | undefined
  pdfData?: PdfData | undefined
}>

const THUMBNAIL: DisplayTarget = {
  mediaTypes: [...IMAGE_TYPES],
  maxBytes: 262_144,
  maxWidth: 480,
  maxHeight: 360,
}
const REFERENCE_FIELDS = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const

type Read = Readonly<{ kind: string; ref: Reference; size: PictureSize | null }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function referenceOf(value: unknown): Reference | null {
  if (!isRecord(value)) return null
  const fields = REFERENCE_FIELDS.map(name => value[name])
  if (!fields.every(field => typeof field === 'string')) return null
  const [storage, key, mediaType, bytes, digest] = fields as string[]
  return { storage, key, mediaType, bytes, digest } as Reference
}

function readBlock(content: unknown): Read | string {
  const kind = isRecord(content) && typeof content['kind'] === 'string' ? content['kind'] : '内容'
  const ref = isRecord(content) ? referenceOf(content['ref']) : null
  if (ref === null) return kind
  const facts = isRecord(content) ? content['facts'] : undefined
  const width = isRecord(facts) ? facts['widthPixels'] : undefined
  const height = isRecord(facts) ? facts['heightPixels'] : undefined
  const sized = typeof width === 'number' && typeof height === 'number' ? { width, height } : null
  return { kind, ref, size: sized }
}

function sizeText(bytes: string): string {
  const count = Number(bytes)
  if (!Number.isFinite(count)) return bytes
  if (count < 1024) return `${String(count)} B`
  return count < 1024 * 1024
    ? `${(count / 1024).toFixed(1)} KB`
    : `${(count / 1024 / 1024).toFixed(1)} MB`
}

type Shown =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'shown'; url: string }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

const READING: Shown = { kind: 'reading' }

/** The address of the bytes of a medium, read anew each time `asks` grows; zero reads nothing. */
function useAddress(
  props: MediaBlockProps,
  ref: Reference,
  whole: boolean,
  asks = 1,
  playsAs?: string,
): Shown {
  const { client, tenant } = props
  const of = `${ref.storage} ${ref.key} ${ref.digest}`
  const [read, setRead] = useState<{ of: string; shown: Shown }>({ of, shown: READING })
  useEffect(() => {
    if (asks === 0) return undefined
    let live = true
    setRead(was => (was.shown.kind === 'unreadable' ? { of, shown: READING } : was))
    void readWhole({ client, tenant, ref, target: whole ? null : THUMBNAIL }).then(answer => {
      if (!live) return
      if (answer.kind === 'unreadable') return setRead({ of, shown: answer })
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(answer.bytes)], { type: playsAs ?? answer.mediaType }),
      )
      setRead({ of, shown: { kind: 'shown', url } })
    })
    return () => {
      live = false
    }
  }, [client, tenant, of, whole, asks, playsAs])
  const url = read.shown.kind === 'shown' ? read.shown.url : null
  useEffect(
    () => () => {
      if (url !== null) URL.revokeObjectURL(url)
    },
    [url],
  )
  return read.of === of ? read.shown : READING
}

const altOf = (read: Read): string =>
  read.size === null ? '图片' : `图片 ${String(read.size.width)}×${String(read.size.height)}`

function Unshown({ shown }: Readonly<{ shown: Exclude<Shown, { kind: 'shown' }> }>) {
  if (shown.kind === 'reading') return <LoadingState label="正在读图片…" />
  return <p className="omne-media-line">图片读不出来：{shown.reason}</p>
}

function Picture(props: MediaBlockProps & { readonly read: Read }) {
  const { read } = props
  const [asked, setAsked] = useState(0)
  const thumbnail = useAddress(props, read.ref, false)
  const original = useAddress(props, read.ref, true, asked)
  if (thumbnail.kind !== 'shown') return <Unshown shown={thumbnail} />
  return (
    <span className="omne-media-picture" {...mediaPicture.props}>
      <ZoomPicture
        src={thumbnail.url}
        alt={altOf(read)}
        original={asked === 0 ? undefined : original}
        size={read.size ?? undefined}
        onOpen={() => {
          if (asked === 0 || original.kind === 'unreadable') setAsked(asked + 1)
        }}
      >
        <Retrieve
          client={props.client}
          tenant={props.tenant}
          medium={read.ref}
          name={nameOf(props.content, null)}
        />
      </ZoomPicture>
    </span>
  )
}

const READ: Readonly<Record<string, string>> = {
  original: '原件',
  fitted: '缩小的图',
  derived: '另一种表示',
  'slice-note': '一行说明',
  'media-note': '一行说明',
}

/** What the model read of a block, in words; null when it is not known. */
function readText(read: string | undefined, kind: string, note: Unreadable | null): string | null {
  if (read === 'transcript' && note !== null) return `一句说明（${UNREADABLE[note]}）`
  if (read === 'transcript') return kind === 'voice' ? '转写' : '提取的文字'
  return read === undefined ? null : (READ[read] ?? null)
}

type Described = Extract<
  Awaited<ReturnType<MediaClient['describe-media']>>,
  { outcome: 'succeeded' }
>['body']

function useDescription(
  props: Pick<MediaBlockProps, 'client' | 'tenant'>,
  ref: Reference | null,
  asks: boolean,
): Described | null {
  const { client, tenant } = props
  const [described, setDescribed] = useState<Described | null>(null)
  const key = ref === null ? null : JSON.stringify(ref)
  useEffect(() => {
    if (!asks || ref === null) return undefined
    let live = true
    void client['describe-media']({ tenant, ref }).then(
      answer => live && answer.outcome === 'succeeded' && setDescribed(answer.body),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, tenant, key, asks])
  return described
}

/** The words a voice was made into: inline, or a sentence when they were kept aside. */
function transcriptOf(content: unknown, described: Described | null): string | null {
  if (isRecord(content) && typeof content['transcript'] === 'string') return content['transcript']
  const preprocess = described?.preprocess
  if (preprocess?.kind !== 'done' || preprocess.representation.outcome !== 'converted') return null
  const { text } = preprocess.representation
  return typeof text === 'string' ? text : '转写较长，已另存'
}

type Said = Readonly<{
  kind: MediaBlockKind
  modelRead: string | undefined
  note?: Unreadable | null
  children: ReactNode
}>

function WithRead({ kind, modelRead, note = null, children }: Said) {
  const said = readText(modelRead, kind, note)
  if (said === null) return children
  return (
    <div className="omne-media-block">
      {children}
      <p className="omne-media-read" {...mediaRead.props}>
        模型读的是{said}
      </p>
    </div>
  )
}

const KIND_GLYPHS: Readonly<Record<string, typeof FileIcon>> = {
  image: ImageIcon,
  voice: AudioIcon,
}

function KindGlyph({ kind }: Readonly<{ kind: string }>) {
  const Glyph = KIND_GLYPHS[kind] ?? FileIcon
  return <Glyph className="omne-media-kind" />
}

const unread = (kind: string) => (
  <p className="omne-media-line" {...mediaFile.props}>
    <KindGlyph kind={kind} />
    这一块的内容读不懂
  </p>
)

function ImageBlock(props: MediaBlockProps) {
  const read = readBlock(props.content)
  return (
    <WithRead kind="image" modelRead={props.modelRead}>
      {typeof read === 'string' ? unread(read) : <Picture {...props} read={read} />}
    </WithRead>
  )
}

type Retrieving =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'failed'; reason: string }>

type RetrieveProps = Readonly<{
  client: MediaClient
  tenant: TenantId
  medium: Reference
  name: string | undefined
}>

function Retrieve({ client, tenant, medium, name }: RetrieveProps) {
  const [state, setState] = useState<Retrieving>({ kind: 'idle' })
  const live = useRef(true)
  const kept = useRef<string | null>(null)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      if (kept.current !== null) URL.revokeObjectURL(kept.current)
    }
  }, [])
  const retrieve = async () => {
    setState({ kind: 'reading' })
    const read = await readWhole({ client, tenant, ref: medium, target: null })
    if (!live.current) return
    if (read.kind === 'unreadable') return setState({ kind: 'failed', reason: read.reason })
    if (kept.current !== null) URL.revokeObjectURL(kept.current)
    kept.current = URL.createObjectURL(
      new Blob([new Uint8Array(read.bytes)], { type: read.mediaType }),
    )
    const link = document.createElement('a')
    link.href = kept.current
    link.download = saveName(name, medium.mediaType)
    link.click()
    setState({ kind: 'idle' })
  }
  return (
    <>
      <IconButton
        type="button"
        size="icon-compact"
        label="取回"
        aria-busy={state.kind === 'reading' || undefined}
        disabled={state.kind === 'reading'}
        onClick={() => void retrieve()}
      >
        <DownloadIcon />
      </IconButton>
      {state.kind === 'failed' ? <span role="status">取回失败：{state.reason}</span> : null}
    </>
  )
}

const nameOf = (content: unknown, described: Described | null): string | undefined =>
  isRecord(content) && typeof content['name'] === 'string' ? content['name'] : described?.name

function FileLine(
  props: MediaBlockProps & { readonly read: Read; readonly described: Described | null },
) {
  const { ref } = props.read
  const name = nameOf(props.content, props.described)
  const retrieve = <Retrieve client={props.client} tenant={props.tenant} medium={ref} name={name} />
  if (props.preview)
    return (
      <FilePreview
        key={JSON.stringify([props.tenant, ref.storage, ref.key, ref.digest])}
        client={props.client}
        tenant={props.tenant}
        medium={ref}
        name={saveName(name, ref.mediaType)}
        openWeb={props.openWeb}
        print={props.printDocument}
        pdfData={props.pdfData}
        delivered={props.delivered === true}
        runDocument={props.runDocument}
        actions={retrieve}
      />
    )
  return (
    <div className="omne-media-row">
      <p className="omne-media-line" title={ref.mediaType} {...mediaFile.props}>
        <KindGlyph kind={props.read.kind} />
        {name === undefined ? '' : `${name} · `}
        {kindName(videoTypeOf(ref.mediaType, name) ?? ref.mediaType)} · {sizeText(ref.bytes)}
      </p>
      {props.openPreview && (
        <IconButton label="预览文件" size="icon-compact" onClick={props.openPreview}>
          <ViewIcon />
        </IconButton>
      )}
      {retrieve}
    </div>
  )
}

export function FileName(props: Pick<MediaBlockProps, 'client' | 'tenant' | 'content'>) {
  const read = readBlock(props.content)
  const described = useDescription(props, typeof read === 'string' ? null : read.ref, true)
  return typeof read === 'string' ? null : (
    <>{saveName(nameOf(props.content, described), read.ref.mediaType)}</>
  )
}

function FileBlock(props: MediaBlockProps) {
  const read = readBlock(props.content)
  const described = useDescription(props, typeof read === 'string' ? null : read.ref, true)
  const note = described === null ? null : unreadableOf(described.preprocess)
  const playsAs =
    typeof read === 'string'
      ? null
      : videoTypeOf(read.ref.mediaType, nameOf(props.content, described))
  const video = typeof read === 'string' || playsAs === null ? null : read
  return (
    <WithRead kind="file" modelRead={props.modelRead} note={note}>
      {typeof read === 'string' ? (
        unread(read)
      ) : (
        <>
          <FileLine
            {...props}
            preview={video === null ? props.preview : undefined}
            read={read}
            described={described}
          />
          {video === null || playsAs === null ? null : (
            <Video {...props} medium={video.ref} playsAs={playsAs} />
          )}
        </>
      )}
    </WithRead>
  )
}

function durationText(content: unknown): string | null {
  const facts = isRecord(content) ? content['facts'] : undefined
  const ms = isRecord(facts) ? facts['durationMs'] : undefined
  if (typeof ms !== 'number') return null
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${String(seconds)} 秒`
  return `${String(Math.floor(seconds / 60))} 分 ${String(seconds % 60)} 秒`
}

function Player(props: MediaBlockProps & { readonly medium: Reference }) {
  const shown = useAddress(props, props.medium, true)
  if (shown.kind === 'reading') return <LoadingState label="正在读语音…" />
  if (shown.kind === 'unreadable')
    return <p className="omne-media-line">语音读不出来：{shown.reason}</p>
  return <audio className="omne-media-player" controls autoPlay src={shown.url} />
}

function Video(props: MediaBlockProps & { readonly medium: Reference; readonly playsAs: string }) {
  const shown = useAddress(props, props.medium, true, 1, props.playsAs)
  if (shown.kind === 'reading') return <LoadingState label="正在读视频…" />
  if (shown.kind === 'unreadable')
    return <p className="omne-media-line">视频读不出来：{shown.reason}</p>
  return <video className="omne-media-player" controls preload="metadata" src={shown.url} />
}

function Voice(props: MediaBlockProps & { readonly read: Read }) {
  const { ref } = props.read
  const [playing, setPlaying] = useState(false)
  const inline = isRecord(props.content) && typeof props.content['transcript'] === 'string'
  const described = useDescription(props, ref, !inline)
  const transcript = transcriptOf(props.content, described)
  const length = durationText(props.content) ?? kindName(ref.mediaType)
  return (
    <div className="omne-media-voice">
      <div className="omne-media-row">
        <p className="omne-media-line" title={ref.mediaType} {...mediaFile.props}>
          <KindGlyph kind={props.read.kind} />
          {length} · {sizeText(ref.bytes)}
        </p>
        {playing ? (
          <IconButton
            type="button"
            size="icon-compact"
            label="收起播放器"
            onClick={() => setPlaying(false)}
          >
            <CloseIcon />
          </IconButton>
        ) : (
          <IconButton
            type="button"
            size="icon-compact"
            label="播放"
            onClick={() => setPlaying(true)}
          >
            <PlayIcon />
          </IconButton>
        )}
      </div>
      {playing ? <Player {...props} medium={ref} /> : null}
      {transcript === null ? null : <p className="omne-media-transcript">{transcript}</p>}
    </div>
  )
}

function VoiceBlock(props: MediaBlockProps) {
  const read = readBlock(props.content)
  return (
    <WithRead kind="voice" modelRead={props.modelRead}>
      {typeof read === 'string' ? unread(read) : <Voice {...props} read={read} />}
    </WithRead>
  )
}

/** How each kind of block that is not words is drawn: a picture as a thumbnail, a file as a line, a voice as a line that plays. */
export const MEDIA_BLOCKS: Readonly<Record<MediaBlockKind, (props: MediaBlockProps) => ReactNode>> =
  {
    image: ImageBlock,
    file: FileBlock,
    voice: VoiceBlock,
  }
