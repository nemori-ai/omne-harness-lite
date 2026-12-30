import {
  createImagePreviewController,
  CURSOR_ENTRY_ATTRIBUTE,
  getImageGallery,
  imageTransformStyle,
  lockImagePreviewScroll,
} from '@ai-markdown/core/components'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import {
  BackIcon,
  CloseIcon,
  CompareIcon,
  FailedIcon,
  ImageIcon,
  UndoIcon,
} from '../icons/index.ts'
import { EnlargeIcon, ReduceIcon } from '../icons/kit-only.ts'
import { useWords } from '../prose/words.ts'
import type { ProseTranslations } from '../prose/translations.ts'

const CLOSE_MS = 300
const PREVIEW = 'aimd-image-preview'
const PREVIEW_WIDTH = '90vw'
const PREVIEW_HEIGHT = '80vh'

export type PictureSize = Readonly<{ width: number; height: number }>

export type PictureOriginal =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'shown'; url: string }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

export interface PictureProps {
  readonly src: string
  readonly alt: string
  readonly original?: PictureOriginal | undefined
  readonly size?: PictureSize | undefined
  /** The picture has a proportion and no size of its own: it takes the width there is. */
  readonly fillsWidth?: boolean | undefined
  readonly onOpen?: (() => void) | undefined
  readonly quiet?: boolean | undefined
  readonly loading?: 'eager' | 'lazy' | undefined
  readonly referrerPolicy?: React.HTMLAttributeReferrerPolicy | undefined
  readonly className?: string | undefined
  readonly children?: ReactNode
}

type Controller = ReturnType<typeof createImagePreviewController>
type PreviewState = ReturnType<Controller['state']>
type Action = Parameters<Controller['action']>[0]
type Status = 'loading' | 'ready' | 'error'

const TOOLBAR = ['flipY', 'flipX', 'rotateLeft', 'rotateRight', 'zoomOut', 'zoomIn'] as const

const NESTED = 'a,button,[role="link"],[role="button"]'
const QUIET = { [CURSOR_ENTRY_ATTRIBUTE]: 'deny' }

const GroupContext = createContext<object | null>(null)

export function PictureGroup({ children }: { readonly children?: ReactNode }): React.JSX.Element {
  const [scope] = useState(() => ({}))
  return <GroupContext.Provider value={scope}>{children}</GroupContext.Provider>
}

const ICONS: Readonly<Record<(typeof TOOLBAR)[number] | 'close' | 'prev' | 'next', ReactNode>> = {
  close: <CloseIcon aria-hidden="true" />,
  prev: <BackIcon aria-hidden="true" />,
  next: <BackIcon className="rotate-180" aria-hidden="true" />,
  flipY: <CompareIcon className="rotate-90" aria-hidden="true" />,
  flipX: <CompareIcon aria-hidden="true" />,
  rotateLeft: <UndoIcon aria-hidden="true" />,
  rotateRight: <UndoIcon className="-scale-x-100" aria-hidden="true" />,
  zoomOut: <ReduceIcon aria-hidden="true" />,
  zoomIn: <EnlargeIcon aria-hidden="true" />,
}

function labelOf(words: ProseTranslations, name: Action): string {
  switch (name) {
    case 'close':
      return words.closeImage
    case 'flipX':
      return words.flipHorizontally
    case 'flipY':
      return words.flipVertically
    case 'prev':
      return words.previousImage
    case 'next':
      return words.nextImage
    default:
      return words[name]
  }
}

function anchorOf(id: object): { x: number; y: number } | undefined {
  if (!(id instanceof Element) || !id.isConnected) return undefined
  const box = id.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  const inView = x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight
  return box.width > 0 && box.height > 0 && inView ? { x, y } : undefined
}

function lockPage(): () => void {
  const scrollbar = window.innerWidth - document.documentElement.clientWidth
  const releases = [
    lockImagePreviewScroll(document.documentElement),
    lockImagePreviewScroll(document.body, scrollbar),
  ]
  return () => releases.forEach(release => release())
}

const closeDuration = (): number =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : CLOSE_MS

function standInStyle(size: PictureSize | undefined): CSSProperties {
  if (size === undefined || size.width <= 0 || size.height <= 0) return {}
  const ratio = size.width / size.height
  return {
    width: `min(${String(size.width)}px, ${PREVIEW_WIDTH}, calc(${PREVIEW_HEIGHT} * ${String(ratio)}))`,
    height: 'auto',
    aspectRatio: `${String(size.width)} / ${String(size.height)}`,
  }
}

function Feedback({
  status,
  words,
}: {
  readonly status: Status
  readonly words: ProseTranslations
}) {
  const failed = status === 'error'
  return (
    <span className="aimd-image-feedback" role={failed ? 'alert' : 'status'}>
      <span className="aimd-image-icon" aria-hidden="true">
        {failed ? <FailedIcon aria-hidden="true" /> : <ImageIcon aria-hidden="true" />}
      </span>
      <span>{failed ? words.imageLoadFailed : words.imageLoading}</span>
    </span>
  )
}

type Shown = Readonly<{
  own: object | null
  original: PictureOriginal | undefined
  size: PictureSize | undefined
  referrerPolicy: React.HTMLAttributeReferrerPolicy | undefined
}>

type Drawn = Readonly<{
  whole: string | undefined
  standIn: PictureSize | undefined
  referrerPolicy: React.HTMLAttributeReferrerPolicy | undefined
}>

const STOPPED = [
  'onClick',
  'onDoubleClick',
  'onMouseDown',
  'onMouseUp',
  'onPointerDown',
  'onPointerUp',
  'onKeyUp',
  'onWheel',
] as const

const stop = (event: React.SyntheticEvent): void => event.stopPropagation()
const KEPT_IN = Object.fromEntries(STOPPED.map(name => [name, stop])) as Readonly<
  Record<(typeof STOPPED)[number], typeof stop>
>

function PreviewImage({
  state,
  controller,
  image,
  shown,
}: {
  readonly state: PreviewState
  readonly controller: Controller
  readonly image: React.RefObject<HTMLImageElement | null>
  readonly shown: Drawn
}) {
  const item = state.item
  if (item === undefined) return null
  const { whole } = shown
  return (
    <img
      key={`${String(state.current)} ${whole ?? item.src}`}
      ref={image}
      className={`${PREVIEW}-img`}
      src={whole ?? item.src}
      alt={item.alt}
      referrerPolicy={shown.referrerPolicy}
      draggable={false}
      style={{
        ...(whole === undefined ? standInStyle(shown.standIn) : {}),
        transform: imageTransformStyle(state.transform),
        visibility: state.status === 'ready' ? 'visible' : 'hidden',
      }}
      onLoad={() => controller.loaded()}
      onError={() => controller.failed()}
      onPointerDown={event => {
        const taken = controller.pointerDown({
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          button: event.button,
        })
        if (!taken) return
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }}
      onPointerMove={event =>
        controller.pointerMove({ id: event.pointerId, x: event.clientX, y: event.clientY })
      }
      onPointerUp={event => controller.pointerUp(event.pointerId)}
      onPointerCancel={event => controller.pointerUp(event.pointerId)}
      onLostPointerCapture={event => controller.pointerUp(event.pointerId)}
      onDoubleClick={event => controller.doubleClick(event.clientX, event.clientY)}
      onWheel={event =>
        controller.wheel({
          deltaY: event.deltaY,
          mode: event.deltaMode,
          pinch: event.ctrlKey,
          x: event.clientX,
          y: event.clientY,
        })
      }
    />
  )
}

function PreviewTools({
  state,
  controller,
  words,
}: {
  readonly state: PreviewState
  readonly controller: Controller
  readonly words: ProseTranslations
}) {
  const off = (name: Action): boolean =>
    state.status !== 'ready' ||
    (name === 'zoomOut' && !state.canZoomOut) ||
    (name === 'zoomIn' && !state.canZoomIn)
  return (
    <div className={`${PREVIEW}-actions`} role="group" aria-label={words.imageActions}>
      {TOOLBAR.map(name => (
        <button
          key={name}
          type="button"
          data-control="picture"
          className={`${PREVIEW}-actions-action`}
          disabled={off(name)}
          aria-label={labelOf(words, name)}
          title={labelOf(words, name)}
          onClick={() => controller.action(name)}
        >
          {ICONS[name]}
        </button>
      ))}
    </div>
  )
}

function usePreviewState(onClosed: () => void) {
  const image = useRef<HTMLImageElement>(null)
  const [published, setPublished] = useState<PreviewState>()
  const [controller] = useState(() =>
    createImagePreviewController(
      {
        geometry: () => {
          const img = image.current
          if (img === null) return undefined
          return {
            width: img.width,
            height: img.height,
            left: img.offsetLeft,
            top: img.offsetTop,
            viewportWidth: document.documentElement.clientWidth,
            viewportHeight: document.documentElement.clientHeight,
          }
        },
        frame: callback => {
          const id = requestAnimationFrame(callback)
          return () => cancelAnimationFrame(id)
        },
        anchor: anchorOf,
      },
      setPublished,
      { closeDuration },
    ),
  )
  useEffect(() => () => controller.dispose(), [controller])
  const state = published ?? controller.state()
  const rendered = state.phase !== 'closed' && state.item !== undefined
  const dialog = useRef<HTMLDialogElement>(null)
  const closed = useRef(onClosed)
  useEffect(() => {
    closed.current = onClosed
  })
  useLayoutEffect(() => {
    const modal = dialog.current
    if (!rendered || modal === null) return undefined
    if (!modal.open) modal.showModal()
    modal.focus()
    const release = lockPage()
    const block = (event: Event): void => event.preventDefault()
    modal.addEventListener('wheel', block, { passive: false })
    modal.addEventListener('touchmove', block, { passive: false })
    return () => {
      modal.removeEventListener('wheel', block)
      modal.removeEventListener('touchmove', block)
      release()
      closed.current()
    }
  }, [rendered])
  return { controller, state, rendered, dialog, image }
}

function PreviewButton({
  name,
  className,
  disabled = false,
  controller,
  words,
}: {
  readonly name: 'close' | 'prev' | 'next'
  readonly className: string
  readonly disabled?: boolean
  readonly controller: Controller
  readonly words: ProseTranslations
}) {
  return (
    <button
      type="button"
      data-control="picture"
      className={className}
      disabled={disabled}
      aria-label={labelOf(words, name)}
      title={labelOf(words, name)}
      onClick={() => controller.action(name)}
    >
      {ICONS[name]}
    </button>
  )
}

function PreviewFooter({
  state,
  controller,
  words,
  lost,
}: {
  readonly state: PreviewState
  readonly controller: Controller
  readonly words: ProseTranslations
  readonly lost: string | undefined
}) {
  return (
    <div className={`${PREVIEW}-footer`}>
      {lost === undefined ? null : (
        <p className="omne-picture-lost" role="status">
          {words.originalUnreadable(lost)}
        </p>
      )}
      {state.items.length > 1 ? (
        <div className={`${PREVIEW}-progress`} role="status">
          {`${String(state.current + 1)} / ${String(state.items.length)}`}
        </div>
      ) : null}
      <PreviewTools state={state} controller={controller} words={words} />
    </div>
  )
}

function PicturePreview({
  preview,
  shown,
}: {
  readonly preview: ReturnType<typeof usePreviewState>
  readonly shown: Shown
}) {
  const words = useWords()
  const { controller, state, dialog, image } = preview
  const [settled, setSettled] = useState<{ url: string; ok: boolean }>()
  const item = state.item
  if (!preview.rendered || item === undefined) return null
  const own = item.id === shown.own
  const original = own ? shown.original : undefined
  const asked = original?.kind === 'shown' ? original.url : undefined
  const tried = asked !== undefined && settled?.url === asked
  const whole = tried && settled.ok ? asked : undefined
  const unread = original?.kind === 'unreadable' ? original.reason : undefined
  const lost = unread ?? (tried && !settled.ok ? words.imageLoadFailed : undefined)
  const drawn = {
    whole,
    standIn: own ? shown.size : undefined,
    referrerPolicy: shown.referrerPolicy,
  }
  const many = state.items.length > 1
  const classes = [
    PREVIEW,
    state.movable ? `${PREVIEW}-movable` : '',
    state.moving ? `${PREVIEW}-moving` : '',
  ]
  return createPortal(
    <dialog
      ref={dialog}
      className={classes.filter(Boolean).join(' ')}
      data-phase={state.phase}
      aria-label={item.alt === '' ? words.imagePreview : item.alt}
      aria-modal="true"
      tabIndex={-1}
      onCancel={event => {
        event.preventDefault()
        controller.close()
      }}
      {...KEPT_IN}
      onKeyDown={event => {
        event.stopPropagation()
        if (controller.key(event.key)) event.preventDefault()
      }}
    >
      {asked === undefined || tried ? null : (
        <img
          hidden
          src={asked}
          alt=""
          referrerPolicy={shown.referrerPolicy}
          onLoad={() => setSettled({ url: asked, ok: true })}
          onError={() => setSettled({ url: asked, ok: false })}
        />
      )}
      <div className={`${PREVIEW}-mask`} onClick={() => controller.close()} />
      <div
        className={`${PREVIEW}-body`}
        style={
          state.origin === undefined
            ? undefined
            : { transformOrigin: `${String(state.origin.x)}px ${String(state.origin.y)}px` }
        }
      >
        <PreviewImage state={state} controller={controller} image={image} shown={drawn} />
        {state.status === 'ready' ? null : <Feedback status={state.status} words={words} />}
      </div>
      <PreviewButton
        name="close"
        className={`${PREVIEW}-close`}
        controller={controller}
        words={words}
      />
      {many ? (
        <>
          <PreviewButton
            name="prev"
            className={`${PREVIEW}-switch ${PREVIEW}-switch-prev`}
            disabled={!state.canPrevious}
            controller={controller}
            words={words}
          />
          <PreviewButton
            name="next"
            className={`${PREVIEW}-switch ${PREVIEW}-switch-next`}
            disabled={!state.canNext}
            controller={controller}
            words={words}
          />
        </>
      ) : null}
      <PreviewFooter state={state} controller={controller} words={words} lost={lost} />
    </dialog>,
    document.body,
  )
}

function useNested(frame: React.RefObject<HTMLElement | null>): boolean {
  const [nested, setNested] = useState(false)
  useLayoutEffect(() => {
    setNested(frame.current?.parentElement?.closest(NESTED) != null)
  }, [frame])
  return nested
}

function useLoadStatus(src: string) {
  const [loaded, setLoaded] = useState<{ src: string; status: Status }>({ src, status: 'loading' })
  const settle = useCallback((status: Status) => setLoaded({ src, status }), [src])
  const attach = useCallback(
    (element: HTMLImageElement | null) => {
      if (element?.complete === true && element.naturalWidth > 0) settle('ready')
    },
    [settle],
  )
  return { status: loaded.src === src ? loaded.status : 'loading', settle, attach }
}

export function Picture({
  src,
  alt,
  original,
  size,
  fillsWidth = false,
  onOpen,
  quiet = false,
  loading,
  referrerPolicy,
  className,
  children,
}: PictureProps): React.JSX.Element {
  const words = useWords()
  const frame = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [alone] = useState(() => ({}))
  const scope = useContext(GroupContext) ?? alone
  const nested = useNested(frame)
  const { status, settle, attach } = useLoadStatus(src)
  const preview = usePreviewState(() => trigger.current?.focus({ preventScroll: true }))
  useEffect(() => {
    const element = trigger.current
    if (element === null || status !== 'ready') return undefined
    const gallery = getImageGallery(scope)
    gallery.set({
      id: element,
      src,
      alt,
      precedes: other =>
        other instanceof Node &&
        (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    })
    return () => gallery.remove(element)
  }, [scope, status, src, alt, nested])
  const open = (): void => {
    if (trigger.current === null) return
    onOpen?.()
    preview.controller.open(getImageGallery(scope), trigger.current)
  }
  const drawn = (
    <>
      <img
        ref={attach}
        src={src}
        alt={alt}
        loading={loading}
        referrerPolicy={referrerPolicy}
        style={status === 'ready' ? undefined : { opacity: 0 }}
        onLoad={() => settle('ready')}
        onError={() => settle('error')}
      />
      {status === 'ready' || quiet ? null : <Feedback status={status} words={words} />}
    </>
  )
  return (
    <span
      ref={frame}
      className={['omne-image', className].filter(Boolean).join(' ')}
      data-fills-width={fillsWidth ? '' : undefined}
    >
      <span className="aimd-image" data-status={status} {...QUIET}>
        {nested ? (
          drawn
        ) : (
          <button
            ref={trigger}
            type="button"
            data-control="picture"
            className="aimd-image-trigger"
            disabled={status !== 'ready'}
            aria-label={status === 'ready' ? words.openImage(alt) : undefined}
            onClick={open}
          >
            {drawn}
          </button>
        )}
      </span>
      {children === undefined ? null : <span className="omne-image-actions">{children}</span>}
      <PicturePreview
        preview={preview}
        shown={{ own: trigger.current, original, size, referrerPolicy }}
      />
    </span>
  )
}
