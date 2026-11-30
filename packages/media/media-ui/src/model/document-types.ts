/** A file picker may leave the MIME type empty. The server checks the bytes on upload. */
const OFFICE = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
const DOCUMENTS: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  csv: 'text/csv',
  json: 'application/json',
  pdf: 'application/pdf',
  ...OFFICE,
}

export const DOCUMENT_TYPES = Object.values(DOCUMENTS)

export function documentType(name: string): string | undefined {
  const extension = name.split('.').at(-1)?.toLowerCase()
  return extension && Object.hasOwn(DOCUMENTS, extension) ? DOCUMENTS[extension] : undefined
}

export function isOfficeType(mediaType: string): boolean {
  return Object.values(OFFICE).includes(mediaType)
}
