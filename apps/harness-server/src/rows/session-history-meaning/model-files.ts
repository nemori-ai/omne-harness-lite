import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export type ModelFile = Readonly<{ name: string; bytes: number; sha256: string }>
export type ModelSource = Readonly<{
  /** The name it lies under, with its version in it: another version is another name. */
  name: string
  /** Where its files are had from, each by its name under this address. */
  from: string
  files: readonly ModelFile[]
}>
export type Fetching = (url: string, signal: AbortSignal) => Promise<Response>

async function holds(path: string, file: ModelFile): Promise<boolean> {
  const there = await stat(path).catch(() => undefined)
  if (there?.size !== file.bytes) return false
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex') === file.sha256
}

async function bring(
  path: string,
  { file, url }: Readonly<{ file: ModelFile; url: string }>,
  fetching: Fetching,
  signal: AbortSignal,
): Promise<void> {
  const answer = await fetching(url, signal)
  if (!answer.ok || answer.body === null)
    throw new Error(`${file.name}: answered ${String(answer.status)}`)
  const hash = createHash('sha256')
  let size = 0
  const checked = new Transform({
    transform(chunk: Buffer, _encoding, passed) {
      size += chunk.length
      hash.update(chunk)
      passed(size > file.bytes ? new Error(`${file.name}: longer than it is`) : null, chunk)
    },
  })
  const part = `${path}.part`
  try {
    await pipeline(Readable.fromWeb(answer.body as never), checked, createWriteStream(part), {
      signal,
    })
    if (size !== file.bytes || hash.digest('hex') !== file.sha256)
      throw new Error(`${file.name}: not the file that was asked for`)
    await rename(part, path)
  } finally {
    await rm(part, { force: true })
  }
}

/** The files of a model under `root`, brought there if they are not, each checked by its digest. Its directory. */
export async function modelAt(
  root: string,
  source: ModelSource,
  fetching: Fetching,
  signal: AbortSignal,
): Promise<string> {
  const directory = join(root, source.name)
  await mkdir(directory, { recursive: true })
  for (const file of source.files) {
    const path = join(directory, file.name)
    if (await holds(path, file)) continue
    await bring(path, { file, url: new URL(file.name, source.from).href }, fetching, signal)
  }
  return directory
}
