import { open, type ImageBudget } from '@omne-harness/image'
import type { FilesAuthorEnvironment } from './environment.ts'
import {
  imageBudgetFields,
  imageBudgetOf,
  limitField,
  PICTURE_REFUSALS,
  unstored,
  type PictureAnswer,
} from './pictures.ts'
import type { Field } from './protocol.ts'
import { confirmation } from './text.ts'

export const openLimitFields: readonly Field[] = [
  limitField(
    'openMaxBytes',
    'Required positive safe integer: the largest file open reads, in bytes.',
  ),
  limitField(
    'openVideoMaxBytes',
    'Required positive safe integer: the largest video open reads, in bytes.',
  ),
  ...imageBudgetFields,
]
export type OpenLimits = Readonly<{ maxBytes: number; videoMaxBytes: number; budget: ImageBudget }>

export function openLimits(number: (name: string, minimum: number) => number): OpenLimits {
  return {
    maxBytes: number('openMaxBytes', 1),
    videoMaxBytes: number('openVideoMaxBytes', 1),
    budget: imageBudgetOf(number),
  }
}

const VIDEO_TYPES: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
}

/** The type a path names as a video, which the store then checks against the bytes. */
export function videoTypeOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? undefined : VIDEO_TYPES[name.slice(dot + 1).toLowerCase()]
}

/** Reads the whole video as it is now and hands it to the store; the model reads it with the reading tool. */
export async function openVideo(
  path: string,
  header: string,
  environment: Pick<FilesAuthorEnvironment, 'files' | 'media'>,
  limits: OpenLimits,
  mediaType: string,
): Promise<PictureAnswer> {
  const read = await environment.files.read({ path, limitBytes: limits.videoMaxBytes + 1 })
  if (read.kind !== 'done') return { text: confirmation(read, () => '') }
  const { bytes } = read.value
  if (bytes.byteLength > limits.videoMaxBytes)
    return {
      text: `rejected reason=over-budget ${header} the video is larger than ${limits.videoMaxBytes} bytes`,
    }
  const stored = await environment.media.put({ mediaType, bytes })
  if ('failure' in stored) return { text: unstored(stored.failure, header) }
  return {
    text: `done Files open ${header} media_type=${stored.ok.ref.mediaType} bytes=${bytes.byteLength}`,
    product: stored.ok,
    video: path.slice(path.lastIndexOf('/') + 1),
  }
}

/** Reads the whole file, passes it through the image budget, then hands it to the store. */
export async function openPicture(
  path: string,
  header: string,
  environment: Pick<FilesAuthorEnvironment, 'files' | 'media'>,
  limits: OpenLimits,
): Promise<PictureAnswer> {
  const read = await environment.files.read({ path, limitBytes: limits.maxBytes + 1 })
  if (read.kind !== 'done') return { text: confirmation(read, () => '') }
  const { bytes } = read.value
  if (bytes.byteLength > limits.maxBytes)
    return {
      text: `rejected reason=over-budget ${header} the file is larger than ${limits.maxBytes} bytes`,
    }
  const picture = await open({ bytes, budget: limits.budget })
  if (picture.kind !== 'opened')
    return { text: `rejected reason=${PICTURE_REFUSALS[picture.reason]} ${header}` }
  const { mediaType, orientedWidth, orientedHeight } = picture.declaration
  await picture.handle.close()
  const stored = await environment.media.put({ mediaType, bytes: picture.verifiedBytes })
  if ('failure' in stored) return { text: unstored(stored.failure, header) }
  return {
    text: `done Files open ${header} media_type=${mediaType} width=${orientedWidth} height=${orientedHeight} bytes=${bytes.byteLength}`,
    product: stored.ok,
  }
}
