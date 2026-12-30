import { closeSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Levels written line by line. Below them one value is one string, which no single one outgrows. */
const SPLIT_LEVELS = 4

/** Pieces are small and many; they reach the file in chunks of about this many characters. */
const CHUNK = 1 << 20

const isSplit = (value: unknown, levels: number): value is object =>
  levels > 0 && typeof value === 'object' && value !== null && !('toJSON' in value)

/** The JSON of a value in pieces: a whole reading of a large repository does not fit in one string. */
export function* jsonPieces(value: unknown, levels = SPLIT_LEVELS): Generator<string> {
  if (!isSplit(value, levels)) {
    yield JSON.stringify(value) ?? 'null'
    return
  }
  const list = Array.isArray(value)
  const entries = list
    ? value.map(item => ['', item] as const)
    : Object.entries(value).filter(([, item]) => item !== undefined)
  yield list ? '[' : '{'
  for (const [at, [key, item]] of entries.entries()) {
    yield `${at === 0 ? '' : ','}\n${list ? '' : `${JSON.stringify(key)}: `}`
    yield* jsonPieces(item, levels - 1)
  }
  yield list ? '\n]' : '\n}'
}

const lineBreaks = function* (lines: readonly string[]): Generator<string> {
  for (const line of lines) yield `${line}\n`
}

/** Writes beside the file and renames, so a reader never finds half of one. */
function writePieces(path: string, pieces: Iterable<string>): void {
  const draft = `${path}.${String(process.pid)}.tmp`
  try {
    const file = openSync(draft, 'w')
    try {
      let chunk = ''
      for (const piece of pieces) {
        chunk += piece
        if (chunk.length < CHUNK) continue
        writeFileSync(file, chunk)
        chunk = ''
      }
      writeFileSync(file, chunk)
    } finally {
      closeSync(file)
    }
    renameSync(draft, path)
  } catch (error) {
    rmSync(draft, { force: true })
    throw error
  }
}

export type Artifact =
  | Readonly<{ name: string; json: unknown }>
  | Readonly<{ name: string; lines: readonly string[] }>

/**
 * Writes each artifact on its own and answers a line for each that could not be written: what was
 * measured still gets reported when a disk is full. An older file of that name goes first, so it never
 * stands for this run; JSON that is undefined leaves none.
 */
export function writeArtifacts(directory: string, artifacts: readonly Artifact[]): string[] {
  return artifacts.flatMap(artifact => {
    const path = join(directory, artifact.name)
    try {
      rmSync(path, { force: true })
      if ('json' in artifact && artifact.json === undefined) return []
      mkdirSync(directory, { recursive: true })
      writePieces(path, 'json' in artifact ? jsonPieces(artifact.json) : lineBreaks(artifact.lines))
      return []
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return [`没写出 ${artifact.name}：${reason}`]
    }
  })
}
