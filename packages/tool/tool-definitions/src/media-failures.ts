import type { ImageRejectReason, OpenCancelled } from '@omne-harness/image'
import type {
  CallFailure,
  ToolMediaReadRefusal,
  ToolPrimitiveFailure,
} from '@omne-harness/tool-contract/provider'

export const STOPPED: CallFailure = {
  kind: 'reported',
  text: 'Stopped: the call was asked to stop before it did its work.',
}
const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})

/** A store keeps bytes by their digest, so sending the same bytes again stores nothing twice. */
export function storeFailure(failure: ToolPrimitiveFailure, what: string): CallFailure {
  switch (failure.kind) {
    case 'cancelled':
      return STOPPED
    case 'unknown':
      return { kind: 'resend', what: `${what} was stored` }
    case 'unavailable':
      return {
        kind: 'fault',
        what: `${what} could not be stored: ${failure.reason}`,
        effect: 'none',
      }
    default:
      return closed(`${what} was not stored: ${failure.reason}`, null)
  }
}

/** Another tenant's medium, one that is not there and one being deleted all answer the same. */
export function referenceFailure(failure: ToolPrimitiveFailure): CallFailure {
  switch (failure.kind) {
    case 'cancelled':
      return STOPPED
    case 'unknown':
    case 'unavailable':
      return {
        kind: 'fault',
        what: `the medium could not be read: ${failure.reason}`,
        effect: 'none',
      }
    case 'too-large':
      return closed(`the medium is too large: ${failure.reason}`, null)
    default:
      return closed(
        'nothing is kept under this reference',
        'copy the reference whole from the receipt that gave it, digest included, or open the file by its path',
      )
  }
}

/** A reference tells whose a medium is, not which conversation it was given to. */
export const REFERENCE_SEALED = closed(
  'this conversation answers other people, so nothing is opened or saved by a reference in it',
  'open a file of an attached workspace by its path',
)

const SMALLER = 'open a smaller copy; with Shell among your tools, make one there'
type Unread = ImageRejectReason | OpenCancelled['reason']
export type PictureSize = Readonly<{ width: number; height: number }>
export function pictureFailure(reason: Unread, name: string, size: PictureSize): CallFailure {
  const most = `at most ${String(size.width)}x${String(size.height)} pixels are taken`
  const why: Readonly<Record<Exclude<Unread, 'cancelled'>, readonly [string, string | null]>> = {
    empty: ['is empty', null],
    'not-image': ['is not a picture, whatever its name says', 'read shows a text'],
    truncated: ['is cut off, and cannot be shown', null],
    decode: ['is damaged, and cannot be shown', null],
    format: ['is a kind of picture that is not taken', 'save it as PNG, JPEG or WebP first'],
    'multi-frame': ['is animated', 'save one frame of it as PNG first'],
    width: [`is too wide: ${most}`, SMALLER],
    height: [`is too tall: ${most}`, SMALLER],
    'decoded-bytes': ['takes too much memory to show', SMALLER],
    'in-flight-bytes': ['takes too much memory to show', SMALLER],
  }
  if (reason === 'cancelled') return STOPPED
  const [said, instead] = why[reason]
  return closed(`${name} ${said}`, instead)
}

const NOT_KEPT = 'the video could not be read'
export function videoFailure({ status, reason, detail }: ToolMediaReadRefusal): CallFailure {
  if (status === 'cancelled') return STOPPED
  if (status === 'unavailable' && reason !== 'timeout')
    return { kind: 'fault', what: `${NOT_KEPT}: ${detail}`, effect: 'none' }
  switch (reason) {
    case 'not-found':
      return referenceFailure({ kind: 'invalid', reason: detail })
    case 'invalid':
    case 'outside':
      return {
        kind: 'invalid',
        problems: [{ at: 'the interval', got: null, takes: detail }],
      }
    case 'silent':
      return closed(detail, 'ask for modalities ["frames"]')
    default:
      return closed(detail === '' ? NOT_KEPT : detail, null)
  }
}

export const NO_VIDEO_READER: CallFailure = closed(
  'this server reads no video',
  'the person who runs the server can set OMNE_FFMPEG and OMNE_FFPROBE; tell them',
)
