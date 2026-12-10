import type { TenantId } from '@omne-harness/public-contract'
import {
  AttachIcon,
  AudioIcon,
  Button,
  DeleteIcon,
  DeviceIcon,
  IconButton,
  Input,
  LoadingIndicator,
  Picture,
  PictureGroup,
  RetryIcon,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { documentType } from '../model/document-types.ts'
import {
  ACCEPTED_TYPES,
  AttachmentTray,
  type Attachment,
  type Drafts,
  type PickedFile,
} from '../model/attachment-tray.ts'
import { Recorder, type Microphone, type RecorderState } from '../model/recorder.ts'
import { Snapper, type ScreenSource, type SnapperState } from '../model/snapper.ts'
import { NO_WORDS, UNREADABLE } from '../model/prepare.ts'
import type { MediaClient } from '../model/upload.ts'
import {
  mediaTray,
  mediaTrayAttach,
  mediaTrayChip,
  mediaTrayRecord,
  mediaTrayScreenshot,
} from '../parts.ts'

export type AttachmentTrayProps = Readonly<{
  client: MediaClient
  tenant: TenantId
  session: string
  draft: string
  drafts: () => Drafts | null
  microphone: Microphone
  screen?: ScreenSource
}>

const NONE: readonly Attachment[] = []
const idle = () => () => undefined

/** The words a chip says: why it failed, that no words came out of it, or the few words a voice was made into. */
export function statusOf(item: Attachment): string | null {
  const { state } = item
  if (state.kind === 'failed') return state.reason
  if (state.kind !== 'ready') return null
  if (state.outcome === 'converted') return state.text
  if (state.outcome === 'none') return null
  return state.reason === undefined ? NO_WORDS : UNREADABLE[state.reason]
}

const percentOf = (item: Attachment, sent: number): number =>
  item.bytes === 0 ? 0 : Math.floor((sent / item.bytes) * 100)

/** How far one attachment has come: its upload as a line filling under it, its preparing as the loading ink, else words. */
export function ChipStatus({ item }: Readonly<{ item: Attachment }>) {
  const { state } = item
  if (state.kind === 'uploading')
    return (
      <span
        className="omne-media-chip-progress"
        role="progressbar"
        aria-label={`上传 ${item.name}`}
        aria-valuenow={percentOf(item, state.sent)}
        style={{ inlineSize: `${String(percentOf(item, state.sent))}%` }}
      />
    )
  if (state.kind === 'preparing')
    return (
      <span className="omne-media-chip-busy" role="status" aria-label={`在读 ${item.name}`}>
        <LoadingIndicator size="sm" />
      </span>
    )
  const said = statusOf(item)
  return said === null ? null : <span className="omne-media-chip-status">{said}</span>
}

function useTray(props: AttachmentTrayProps): AttachmentTray | null {
  const { client, tenant, session, draft, drafts } = props
  const [tray, setTray] = useState<AttachmentTray | null>(null)
  useEffect(() => {
    const made = new AttachmentTray({
      client,
      tenant,
      session,
      draft,
      drafts,
      newId: () => crypto.randomUUID(),
      preview: file => (file.blob === undefined ? null : URL.createObjectURL(file.blob)),
      release: url => URL.revokeObjectURL(url),
    })
    setTray(made)
    return () => made.dispose()
  }, [client, tenant, session, draft, drafts])
  return tray
}

export const pickedOf = (file: File): PickedFile => ({
  name: file.name,
  type:
    file.type === '' || file.type === 'application/octet-stream'
      ? (documentType(file.name) ?? file.type)
      : file.type,
  size: file.size,
  read: async () => new Uint8Array(await file.arrayBuffer()),
  blob: file,
})

function attach(tray: AttachmentTray | null, files: Iterable<File> | null | undefined): boolean {
  const list = [...(files ?? [])]
  if (tray === null || list.length === 0) return false
  tray.add(list.map(pickedOf))
  return true
}

const DROP_MARK = 'data-media-drop'

/** Pictures pasted into or dropped on the form this element stands in are attached too; while files are dragged over it the form is marked, and its line darkens. */
function useFormDrops(root: RefObject<HTMLElement | null>, tray: AttachmentTray | null): void {
  useEffect(() => {
    const form = root.current?.closest('form')
    if (form === null || form === undefined) return undefined
    const onPaste = (event: ClipboardEvent) => {
      if (attach(tray, event.clipboardData?.files)) event.preventDefault()
    }
    const over = (on: boolean) => form.toggleAttribute(DROP_MARK, on)
    const onDrop = (event: DragEvent) => {
      over(false)
      if (attach(tray, event.dataTransfer?.files)) event.preventDefault()
    }
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files') !== true) return
      event.preventDefault()
      over(true)
    }
    const onDragLeave = (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node && form.contains(event.relatedTarget))) over(false)
    }
    form.addEventListener('paste', onPaste)
    form.addEventListener('drop', onDrop)
    form.addEventListener('dragover', onDragOver)
    form.addEventListener('dragleave', onDragLeave)
    return () => {
      over(false)
      form.removeEventListener('paste', onPaste)
      form.removeEventListener('drop', onDrop)
      form.removeEventListener('dragover', onDragOver)
      form.removeEventListener('dragleave', onDragLeave)
    }
  }, [root, tray])
}

const STILL: RecorderState = { kind: 'idle', problem: null }
const SAYING: Readonly<Partial<Record<RecorderState['kind'], string>>> = {
  opening: '松开结束',
  recording: '松开结束',
  encoding: '在存录音…',
}
const HOLD_KEYS = new Set([' ', 'Enter'])

function useRecorder(tray: AttachmentTray | null, microphone: Microphone) {
  const [recorder, setRecorder] = useState<Recorder | null>(null)
  useEffect(() => {
    if (tray === null) return undefined
    const made = new Recorder({ microphone, deliver: file => tray.add([file]) })
    setRecorder(made)
    return () => made.dispose()
  }, [tray, microphone])
  const state = useSyncExternalStore(recorder?.subscribe ?? idle, recorder?.read ?? (() => STILL))
  return { recorder, state }
}

function RecordButton({
  tray,
  microphone,
}: {
  tray: AttachmentTray | null
  microphone: Microphone
}) {
  const { recorder, state } = useRecorder(tray, microphone)
  const press = () => void recorder?.press()
  const release = () => void recorder?.release()
  const holding = state.kind === 'opening' || state.kind === 'recording'
  useEffect(() => {
    if (!holding || recorder === null) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      recorder.discard()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [holding, recorder])
  return (
    <>
      <IconButton
        type="button"
        size="icon-compact"
        label="按住录音"
        {...mediaTrayRecord.props}
        aria-pressed={holding}
        disabled={recorder === null || state.kind === 'encoding'}
        onPointerDown={press}
        onPointerUp={release}
        onPointerLeave={release}
        onPointerCancel={release}
        onKeyDown={event => {
          if (!HOLD_KEYS.has(event.key) || event.repeat) return
          event.preventDefault()
          press()
        }}
        onKeyUp={event => {
          if (HOLD_KEYS.has(event.key)) release()
        }}
      >
        <AudioIcon />
      </IconButton>
      {state.kind === 'idle' && state.problem !== null ? (
        <span role="status">{state.problem}</span>
      ) : null}
      {SAYING[state.kind] === undefined ? null : <span role="status">{SAYING[state.kind]}</span>}
    </>
  )
}

const RESTING: SnapperState = { kind: 'idle' }

function useSnapper(tray: AttachmentTray | null, source: ScreenSource | undefined) {
  const [snapper, setSnapper] = useState<Snapper | null>(null)
  useEffect(() => {
    if (tray === null || source === undefined) return undefined
    let live = true
    const made = new Snapper({ source, deliver: file => tray.add([file]) })
    void source.available().then(
      can => live && can && setSnapper(made),
      () => undefined,
    )
    return () => {
      live = false
      made.dispose()
      setSnapper(null)
    }
  }, [tray, source])
  const state = useSyncExternalStore(snapper?.subscribe ?? idle, snapper?.read ?? (() => RESTING))
  return { snapper, state }
}

/** One press takes one screenshot of the person's screen as a picture attachment; shown only where the host can read the screen. */
function ScreenshotButton({
  tray,
  source,
}: {
  tray: AttachmentTray | null
  source?: ScreenSource
}) {
  const { snapper, state } = useSnapper(tray, source)
  if (snapper === null) return null
  const capturing = state.kind === 'capturing'
  return (
    <>
      <IconButton
        type="button"
        size="icon-compact"
        label="截一张屏幕，作为图片附件"
        {...mediaTrayScreenshot.props}
        aria-busy={capturing || undefined}
        disabled={capturing}
        onClick={() => void snapper.press()}
      >
        <DeviceIcon />
      </IconButton>
      {state.kind === 'needs-permission' ? (
        <>
          <span role="status">还没有屏幕录制的权限</span>
          {state.canOpenSettings ? (
            <Button type="button" variant="link" onClick={() => snapper.openSettings()}>
              打开系统设置
            </Button>
          ) : null}
        </>
      ) : null}
      {state.kind === 'failed' ? <span role="status">{`没截到屏幕：${state.reason}`}</span> : null}
    </>
  )
}

type ChipProps = Readonly<{ item: Attachment; onRemove: () => void; onRetry: () => void }>

function Chip({ item, onRemove, onRetry }: ChipProps) {
  const { state } = item
  const retryable = state.kind === 'failed' && (state.ref !== undefined || state.again === true)
  return (
    <li className="omne-media-chip" {...mediaTrayChip.props} data-state={state.kind}>
      {item.preview === null ? null : (
        <Picture src={item.preview} alt={`${item.name} 的预览`} quiet />
      )}
      <span className="omne-media-chip-name">{item.name}</span>
      <ChipStatus item={item} />
      {retryable ? (
        <IconButton type="button" size="icon-compact" label={`重试 ${item.name}`} onClick={onRetry}>
          <RetryIcon />
        </IconButton>
      ) : null}
      <IconButton type="button" size="icon-compact" label={`去掉 ${item.name}`} onClick={onRemove}>
        <DeleteIcon />
      </IconButton>
    </li>
  )
}

/** The attachments of the message being written: pick, paste or drop a picture, speech or a PDF; each uploads at once. */
export function AttachmentTrayView(props: AttachmentTrayProps) {
  const tray = useTray(props)
  const items = useSyncExternalStore(tray?.subscribe ?? idle, tray?.read ?? (() => NONE))
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  useFormDrops(root, tray)
  return (
    <div className="omne-media-tray" {...mediaTray.props} ref={root}>
      {items.length === 0 ? null : (
        <PictureGroup>
          <ul className="omne-media-chips">
            {items.map(item => (
              <Chip
                key={item.id}
                item={item}
                onRemove={() => {
                  tray?.remove(item.id)
                  picker.current?.focus()
                }}
                onRetry={() => tray?.retry(item.id)}
              />
            ))}
          </ul>
        </PictureGroup>
      )}
      <Input
        ref={input}
        type="file"
        hidden
        multiple
        aria-label="选择附件"
        accept={ACCEPTED_TYPES.join(',')}
        onChange={event => {
          attach(tray, event.target.files)
          event.target.value = ''
        }}
      />
      <IconButton
        type="button"
        size="icon-compact"
        label="选择会话附件"
        ref={picker}
        {...mediaTrayAttach.props}
        onClick={() => input.current?.click()}
      >
        <AttachIcon />
      </IconButton>
      <RecordButton tray={tray} microphone={props.microphone} />
      <ScreenshotButton
        tray={tray}
        {...(props.screen === undefined ? {} : { source: props.screen })}
      />
    </div>
  )
}
