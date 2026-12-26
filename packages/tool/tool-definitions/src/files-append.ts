import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { SeenFiles } from './seen-files.ts'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import { isAllSeen, readNow, standingOf } from './files-now.ts'
import { metIn, notRead, putOf, receiptOf, writeFailure, writeOver } from './files-replace.ts'
import type { Answer } from './program-side.ts'
import { confirmation, identityText, leftoverNote, writeEffectOf } from './text.ts'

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
const CONFLICT = { kind: 'rejected', requestId: '', reason: 'conflict' } as const

export type AppendRequest = Readonly<{
  ask: FileAsk
  header: string
  text: string
  seen: SeenFiles
  parents: () => Promise<Answer | undefined>
}>

async function made({ ask, header, parents }: AppendRequest, bytes: Uint8Array): Promise<Answer> {
  const { files, path, expectedVersion } = ask
  if (expectedVersion !== undefined) return { failure: neverThere(ask, expectedVersion) }
  const unmade = await parents()
  if (unmade !== undefined) return unmade
  const written = await files.write({ path, bytes, mode: 'create' })
  if (written.kind !== 'done')
    return { failure: await fileFailure(written, { ...ask, act: 'create' }) }
  const effect = writeEffectOf(written.value)
  const text = confirmation(
    written,
    value =>
      `${header} ${identityText(value)} write_effect=${effect} bytes=${bytes.byteLength}${leftoverNote(value.leftover)}`,
  )
  return { text, data: { version: written.value.version, effect, bytes: bytes.byteLength } }
}

/** Appends by reading the whole file and replacing it while it holds what was read; a missing file is created. */
export async function appendText(request: AppendRequest): Promise<Answer> {
  const { ask, header, seen } = request
  const part = new TextEncoder().encode(request.text)
  const now = await readNow(ask, seen.look)
  if ('kind' in now) {
    if (now.kind === 'moved') return { failure: changed(ask) }
    return now.isAbsent ? made(request, part) : { failure: await notRead(now.result, ask) }
  }
  const { expectedVersion } = ask
  if (expectedVersion !== undefined && expectedVersion !== now.identity.version)
    return { failure: await fileFailure(CONFLICT, ask) }
  const standing = await standingOf(now, ask, seen)
  const bytes = Buffer.concat([now.bytes ?? new Uint8Array(), part])
  const attempt = await writeOver(ask, { now, bytes, look: seen.look })
  if ('kind' in attempt) return { failure: changed(ask) }
  const { result, isGuarded } = attempt
  if (result.kind !== 'done')
    return {
      failure:
        metIn(attempt) === null
          ? await writeFailure(result, ask, now)
          : await fileFailure(result, ask),
    }
  if (!isAllSeen(now, standing)) seen.notAllShown(ask.path)
  const put = putOf(result, { ask, standing, isGuarded, caught: [] })
  const receipt = `${receiptOf(put, header)} bytes=${bytes.byteLength}`
  return {
    text: `${confirmation(result, () => receipt)}${put.note}`,
    data: { ...put.data, bytes: bytes.byteLength },
  }
}
