import { extensionOf, kindOf, storedTypeOf } from '@omne-harness/file-kind'

const DOCUMENT_EXTENSIONS = ['txt', 'md', 'html', 'csv', 'json', 'pdf', 'docx', 'xlsx', 'pptx']

export const DOCUMENT_TYPES = DOCUMENT_EXTENSIONS.flatMap(
  extension => storedTypeOf(extension) ?? [],
)

/** A file picker may leave the MIME type empty. The server checks the bytes on upload. */
export function documentType(name: string): string | undefined {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return DOCUMENT_EXTENSIONS.includes(extension) ? storedTypeOf(extension) : undefined
}

export function pictureType(name: string): string | undefined {
  const type = kindOf(extensionOf(name))?.mediaType
  return type?.startsWith('image/') === true ? type : undefined
}

/** The video type a file plays as: its own, or for a file kept with no type the one its name tells. */
export function videoTypeOf(mediaType: string, name: string | undefined): string | null {
  if (mediaType.startsWith('video/')) return mediaType
  if (mediaType !== 'application/octet-stream' || name === undefined) return null
  const told = kindOf(extensionOf(name))?.mediaType
  return told?.startsWith('video/') ? told : null
}
