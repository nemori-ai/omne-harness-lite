import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import type { FilesAuthorEnvironment } from './environment.ts'
import { facilityFailure } from './files-edits.ts'
import type { Answer } from './program-side.ts'
import { confirmation, identityText, leftoverNote, writeEffectOf } from './text.ts'

type Files = FilesAuthorEnvironment['files']
type Refused = Exclude<FacilityResult<unknown>, { kind: 'done' }>
type Whole =
  | Readonly<{ kind: 'read'; bytes: Uint8Array; version: string }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'changed' }>
  | Readonly<{ kind: 'refused'; result: Refused }>

/** The whole file as it is, page by page; a page of another version means it changed under the read. */
async function readWhole(files: Files, path: string, pageBytes: number): Promise<Whole> {
  const pages: Uint8Array[] = []
  let version: string | undefined
  let offset = 0
  for (;;) {
    const read = await files.read({ path, offsetBytes: offset, limitBytes: pageBytes })
    if (read.kind === 'rejected' && read.reason === 'notFound' && version === undefined)
      return { kind: 'absent' }
    if (read.kind !== 'done') return { kind: 'refused', result: read }
    if (version !== undefined && read.value.version !== version) return { kind: 'changed' }
    version = read.value.version
    pages.push(read.value.bytes)
    if (read.value.eof) return { kind: 'read', bytes: Buffer.concat(pages), version }
    offset = read.value.nextOffsetBytes
  }
}

const refusedAnswer = (result: Refused): Answer => {
  const text = confirmation(result, () => '')
  return { text, failure: facilityFailure(result, text) }
}

const changedAnswer = (header: string): Answer => {
  const text = `rejected reason=changed ${header} the file changed between the read and the write; nothing was written: read it again, then append`
  return { text, failure: { kind: 'failed', effect: 'none', message: text } }
}

export type AppendRequest = Readonly<{
  path: string
  header: string
  text: string
  expectedVersion: string | undefined
  pageBytes: number
  parents: () => Promise<Answer | undefined>
}>

/** Appends by reading the whole file and replacing it on the version read; a missing file is created. */
export async function appendText(files: Files, request: AppendRequest): Promise<Answer> {
  const { path, header, expectedVersion } = request
  const now = await readWhole(files, path, request.pageBytes)
  if (now.kind === 'refused') return refusedAnswer(now.result)
  if (now.kind === 'changed' || (now.kind === 'absent' && expectedVersion !== undefined))
    return changedAnswer(header)
  const part = new TextEncoder().encode(request.text)
  if (now.kind === 'absent') {
    const unmade = await request.parents()
    if (unmade !== undefined) return unmade
  }
  const bytes = now.kind === 'read' ? Buffer.concat([now.bytes, part]) : part
  const written = await files.write(
    now.kind === 'read'
      ? { path, bytes, mode: 'replace', expectedVersion: expectedVersion ?? now.version }
      : { path, bytes, mode: 'create' },
  )
  if (written.kind === 'rejected' && written.reason === 'conflict') return changedAnswer(header)
  if (written.kind !== 'done') return refusedAnswer(written)
  const effect = writeEffectOf(written.value)
  const text = confirmation(
    written,
    value =>
      `${header} ${identityText(value)} write_effect=${effect} bytes=${bytes.byteLength}${leftoverNote(value.leftover)}`,
  )
  return { text, data: { version: written.value.version, effect, bytes: bytes.byteLength } }
}
