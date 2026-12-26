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
  MentionIcon,
  Picture,
  PictureGroup,
  RetryIcon,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import {
  known,
  type At,
  type Known,
  type Dropped,
  type OutsideDirectory,
  type Pointing,
  type Writing,
} from '../model/dropped-files.ts'
import { documentType, pictureType } from '../model/document-types.ts'
import {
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
  /** The tenant as the page names it. */
  scope: string
  session: string
  draft: string
  drafts: () => Drafts | null
  microphone: Microphone
  screen?: ScreenSource
  pointing?: () => Pointing | null
  pathOf?: ((file: File) => string | null) | undefined
}>

const NONE: readonly Attachment[] = []
const idle = () => () => undefined

/** The words a chip says: why it failed, that no words came out of it, or the few words a voice was made into. */
export function statusOf(item: Attachment): string | null {
  const { state } = item
  if (state.kind === 'locating') return '正在认'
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
  return said === null ? null : (
    <span
      className="omne-media-chip-status"
      {...(state.kind === 'locating' ? { role: 'status' } : {})}
    >
      {said}
    </span>
  )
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
    const letGo = drafts()?.holds({
      session,
      draft,
      attach: ({ bytes, ...file }, from) =>
        made.attach({
          ...file,
          size: bytes,
          type: documentType(file.name) ?? pictureType(file.name) ?? '',
          from,
        }),
      keep: (id, isAttached) => made.keep(id, isAttached),
    })
    return () => {
      letGo?.()
      made.dispose()
    }
  }, [client, tenant, session, draft, drafts])
  return tray
}

export const pickedOf = (file: File, from: string | null = null): PickedFile => ({
  name: file.name,
  type:
    file.type === '' || file.type === 'application/octet-stream'
      ? (documentType(file.name) ?? file.type)
      : file.type,
  ...(from === null ? {} : { from }),
  size: file.size,
  read: async to => new Uint8Array(await file.slice(0, to).arrayBuffer()),
  blob: file,
})

type PathOf = AttachmentTrayProps['pathOf']

function attach(
  tray: AttachmentTray | null,
  files: Iterable<File> | null | undefined,
  pathOf: PathOf,
): boolean {
  const list = [...(files ?? [])]
  if (tray === null || list.length === 0) return false
  tray.add(list.map(file => pickedOf(file, pathOf?.(file) ?? null)))
  return true
}

function droppedIn(data: DataTransfer | null): readonly Dropped<File>[] {
  const entries = [...(data?.items ?? [])]
    .filter(({ kind }) => kind === 'file')
    .map(item => item.webkitGetAsEntry?.() ?? null)
  return [...(data?.files ?? [])].map((file, at) => ({
    file,
    name: file.name,
    path: null,
    isDirectory: entries[at]?.isDirectory === true,
  }))
}

type Late = Parameters<Pointing['point']>[1]
type Said = Readonly<{ outside: readonly OutsideDirectory[]; said: string | null }>
const NOTHING_SAID: Said = { outside: [], said: null }

function useDrops(tray: AttachmentTray | null, props: AttachmentTrayProps) {
  const { scope, session, draft, pointing, pathOf } = props
  const here = { tenant: scope, session }
  const [saidIn, setSaid] = useState<ReadonlyMap<string, Said>>(new Map())
  const say = (to: string, next: (now: Said) => Partial<Said>): void =>
    setSaid(all => {
      const now = all.get(to) ?? NOTHING_SAID
      return new Map([...all, [to, { ...now, ...next(now) }]])
    })
  const pointAt = (late: Late, things: readonly unknown[]): void => {
    const done = things.length === 0 ? true : pointing?.()?.point(things as readonly never[], late)
    say(late.session, () => ({ said: typeof done === 'string' ? done : null }))
  }
  const pick = ({ file, path }: Dropped<File>): PickedFile => pickedOf(file, path)
  const take = (all: readonly Known<File>[], at: At): void => {
    const outside = all.filter(({ kind }) => kind === 'outside')
    say(at.session, () => ({ outside: outside.map(({ name, path }) => ({ name, path })) }))
    const things = all.flatMap(each => (each.kind === 'thing' ? [each] : []))
    const names = things.map(({ name }) => name)
    pointAt(
      { ...at, names },
      things.map(({ thing }) => thing),
    )
  }
  const drop = (dropped: readonly Dropped<File>[]): void => {
    if (tray === null) return
    const at = here
    const placed = dropped.map(each => ({ ...each, path: pathOf?.(each.file) ?? null }))
    const now = pointing?.() ?? null
    const ids = tray.hold(placed.map(pick))
    void Promise.all(placed.map(each => known(each, at, now))).then(all =>
      take(
        all.filter((each, which) =>
          tray.letGo(ids[which] ?? '', each.kind === 'file' ? pick(each) : null),
        ),
        at,
      ),
    )
  }
  const attachDirectory = async (path: string): Promise<void> => {
    const writing = { ...here, draft }
    const now = pointing?.() ?? null
    if (now === null || !(await now.attach(path))) return
    say(session, ({ outside }) => ({ outside: outside.filter(each => each.path !== path) }))
    const thing = await now.locate(path, writing)
    if (thing != null) pointAt(writing, [thing])
  }
  return { drop, attachDirectory, ...(saidIn.get(session) ?? NOTHING_SAID) }
}

const DROP_MARK = 'data-media-drop'

/** Pictures pasted into or dropped on the form this element stands in are attached too; while files are dragged over it the form is marked, and its line darkens. */
function useFormDrops(
  root: RefObject<HTMLElement | null>,
  tray: AttachmentTray | null,
  drop: (dropped: readonly Dropped<File>[]) => void,
): void {
  const latest = useRef(drop)
  useEffect(() => {
    latest.current = drop
  })
  useEffect(() => {
    const form = root.current?.closest('form')
    if (form === null || form === undefined) return undefined
    const onPaste = (event: ClipboardEvent) => {
      const pasted = droppedIn(event.clipboardData)
      if (tray === null || pasted.length === 0) return
      event.preventDefault()
      latest.current(pasted)
    }
    const over = (on: boolean) => form.toggleAttribute(DROP_MARK, on)
    const onDrop = (event: DragEvent) => {
      over(false)
      const dropped = droppedIn(event.dataTransfer)
      if (tray === null || dropped.length === 0) return
      event.preventDefault()
      latest.current(dropped)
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

type ChipProps = Readonly<{
  item: Attachment
  pointing: (() => Pointing | null) | undefined
  writing: Writing
  onRemove: () => void
  onRetry: () => void
}>

const isUnderWay = ({ kind }: Attachment['state']): boolean =>
  kind === 'locating' || kind === 'uploading' || kind === 'preparing'

function PointInstead({
  item: { id, name, from },
  pointing,
  writing,
}: Readonly<{ item: Attachment; pointing: () => Pointing | null; writing: Writing }>) {
  const [isThere, find] = useState(false)
  const [said, say] = useState<string | null>(null)
  const locate = async (): Promise<unknown> => {
    const thing = await pointing()
      ?.locate(from as never, writing)
      .catch(() => null)
    find(thing != null)
    return thing ?? null
  }
  const latest = useRef(locate)
  latest.current = locate
  useEffect(() => {
    void latest.current()
    const look = () => void latest.current()
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [from])
  const exchange = async (): Promise<void> => {
    const thing = await locate()
    const done =
      thing === null
        ? '它现在不在挂着的工作区里'
        : pointing()?.exchange(id, thing as never, writing)
    say(typeof done === 'string' ? done : null)
  }
  return (
    <>
      {isThere ? (
        <IconButton
          type="button"
          size="icon-compact"
          label={`把 ${name} 换成点名`}
          onClick={() => void exchange()}
        >
          <MentionIcon />
        </IconButton>
      ) : null}
      {said === null ? null : <span role="status">{said}</span>}
    </>
  )
}

function Chip({ item, pointing, writing, onRemove, onRetry }: ChipProps) {
  const { state } = item
  const retryable = state.kind === 'failed' && (state.ref !== undefined || state.again === true)
  return (
    <li className="omne-media-chip" {...mediaTrayChip.props} data-state={state.kind}>
      {item.preview === null ? null : (
        <Picture src={item.preview} alt={`${item.name} 的预览`} quiet />
      )}
      <span className="omne-media-chip-name">{item.name}</span>
      <ChipStatus item={item} />
      {item.from === undefined || pointing === undefined || isUnderWay(state) ? null : (
        <PointInstead item={item} pointing={pointing} writing={writing} />
      )}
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
  const { drop, outside, said, attachDirectory } = useDrops(tray, props)
  useFormDrops(root, tray, drop)
  return (
    <div className="omne-media-tray" {...mediaTray.props} ref={root}>
      {said === null ? null : <span role="status">{said}</span>}
      {outside.map(({ name, path }) => (
        <span role="status" className="omne-media-outside" key={path ?? name}>
          「{name}」这个目录没挂上
          {path === null ? null : (
            <Button type="button" variant="link" onClick={() => void attachDirectory(path)}>
              挂上它
            </Button>
          )}
        </span>
      ))}
      {items.length === 0 ? null : (
        <PictureGroup>
          <ul className="omne-media-chips">
            {items.map(item => (
              <Chip
                key={item.id}
                item={item}
                pointing={props.pointing}
                writing={{ tenant: props.scope, session: props.session, draft: props.draft }}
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
        onChange={event => {
          attach(tray, event.target.files, props.pathOf)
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
