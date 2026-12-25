import type { CallFailure } from '@omne-harness/tool-contract/provider'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import type { Answer } from './program-side.ts'
import { confirmation, identityText, leftoverNote, writeEffectOf, type Undone } from './text.ts'

type Whole =
  | Readonly<{ kind: 'read'; bytes: Uint8Array; version: string }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'changed' }>
  | Readonly<{ kind: 'refused'; result: Undone }>

/** The whole file as it is, page by page; a page of another version means it changed under the read. */
async function readWhole({ files, path }: FileAsk, pageBytes: number): Promise<Whole> {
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

const changed = (ask: FileAsk): CallFailure => ({
  kind: 'stale',
  why: `${namedPath(ask.path, ask.directory)} changed between the read and the write`,
  now: null,
  read: 'Files read',
})
const neverThere = (ask: FileAsk, version: string): CallFailure => ({
  kind: 'stale',
  why: `${namedPath(ask.path, ask.directory)} is not there, so it has no version ${JSON.stringify(version)}`,
  now: 'nothing is there; append without expected_version makes the file',
  read: 'Files info',
})

export type AppendRequest = Readonly<{
  ask: FileAsk
  header: string
  text: string
  pageBytes: number
  parents: () => Promise<Answer | undefined>
}>

/** Appends by reading the whole file and replacing it on the version read; a missing file is created. */
export async function appendText(request: AppendRequest): Promise<Answer> {
  const { ask, header } = request
  const { files, path, expectedVersion } = ask
  const now = await readWhole(ask, request.pageBytes)
  if (now.kind === 'refused') return { failure: await fileFailure(now.result, ask) }
  if (now.kind === 'changed') return { failure: changed(ask) }
  if (now.kind === 'absent' && expectedVersion !== undefined)
    return { failure: neverThere(ask, expectedVersion) }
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
  if (written.kind !== 'done')
    return {
      failure: await fileFailure(written, {
        ...ask,
        act: now.kind === 'read' ? 'replace' : 'create',
      }),
    }
  const effect = writeEffectOf(written.value)
  const text = confirmation(
    written,
    value =>
      `${header} ${identityText(value)} write_effect=${effect} bytes=${bytes.byteLength}${leftoverNote(value.leftover)}`,
  )
  return { text, data: { version: written.value.version, effect, bytes: bytes.byteLength } }
}
