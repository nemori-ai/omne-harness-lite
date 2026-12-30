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
  /** Where its files are had from, each by its name under the address: the next where one has them not. */
  from: readonly string[]
  files: readonly ModelFile[]
}>
export type Bringing = Readonly<{
  /** Asks for a file, or for what is left of it after so many bytes. */
  fetching(url: string, after: number, signal: AbortSignal): Promise<Response>
  /** How long nothing may come before it counts as failed. */
  quietMs: number
}>

async function holds(path: string, file: ModelFile): Promise<boolean> {
  const there = await stat(path).catch(() => undefined)
  if (there?.size !== file.bytes) return false
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex') === file.sha256
}

type Wanted = Readonly<{ file: ModelFile; path: string; url: string }>

/** Goes on where an earlier try was cut short, if the other side can; what is there counts only once all of it is right. */
async function bring(
  { file, path, url }: Wanted,
  how: Bringing,
  signal: AbortSignal,
): Promise<void> {
  const part = `${path}.part`
  const there = (await stat(part).catch(() => undefined))?.size ?? 0
  const had = there < file.bytes ? there : 0
  const quiet = new AbortController()
  const timer = setTimeout(() => quiet.abort(new Error(`${file.name}: nothing comes`)), how.quietMs)
  const stop = AbortSignal.any([signal, quiet.signal])
  try {
    const answer = await how.fetching(url, had, stop)
    if (!answer.ok || answer.body === null)
      throw new Error(`${file.name}: answered ${String(answer.status)}`)
    const goesOn = answer.status === 206
    let size = goesOn ? had : 0
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, passed) {
        timer.refresh()
        size += chunk.length
        passed(size > file.bytes ? new Error(`${file.name}: longer than it is`) : null, chunk)
      },
    })
    const to = createWriteStream(part, { flags: goesOn ? 'a' : 'w' })
    await pipeline(Readable.fromWeb(answer.body as never), counted, to, { signal: stop })
  } catch (cause) {
    throw quiet.signal.aborted ? quiet.signal.reason : cause
  } finally {
    clearTimeout(timer)
  }
  if (await holds(part, file)) return rename(part, path)
  await rm(part, { force: true })
  throw new Error(`${file.name}: not the file that was asked for`)
}

async function bringFrom(
  from: readonly string[],
  wanted: Omit<Wanted, 'url'>,
  how: Bringing,
  signal: AbortSignal,
): Promise<void> {
  const [first, ...others] = from
  const url = new URL(wanted.file.name, first).href
  await bring({ ...wanted, url }, how, signal).catch((cause: unknown) => {
    if (others.length === 0 || signal.aborted) throw cause
    return bringFrom(others, wanted, how, signal)
  })
}

/** The files of a model under `root`, brought there if they are not, each checked by its digest. Its directory. */
export async function modelAt(
  root: string,
  source: ModelSource,
  how: Bringing,
  signal: AbortSignal,
): Promise<string> {
  const directory = join(root, source.name)
  await mkdir(directory, { recursive: true })
  for (const file of source.files) {
    const path = join(directory, file.name)
    if (!(await holds(path, file))) await bringFrom(source.from, { file, path }, how, signal)
  }
  return directory
}
