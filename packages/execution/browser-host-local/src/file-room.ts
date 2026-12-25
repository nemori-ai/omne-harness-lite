import { mkdir, open, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { FilePart, FileTaken } from '@omne-harness/browser'

const FILE_BYTES = 200 * 1024 * 1024
const NAME_CHARS = 200

/** The last part of a name a page or a person gave, as a file can be called. */
export function plainName(given: string): string {
  const last = given.split(/[\\/]/u).at(-1) ?? ''
  // eslint-disable-next-line no-control-regex -- A name with a control character in it is not shown as what it is.
  const plain = last.replaceAll(/[\0-\x1f\x7f:]/gu, '_').replace(/^\.+/u, '')
  return plain.trim() === '' ? 'file' : plain.slice(-NAME_CHARS)
}

/** Files on their way between a person and a page: those they pick wait in a directory that goes with the host, those a
 * page gives are saved among the downloads, under a name nothing there has. */
export class FileRoom {
  readonly #picked: string
  readonly #downloads: string
  readonly #taken = new Map<string, { path: string; parts: number; bytes: number }>()
  readonly #promised = new Set<string>()
  #order: Promise<unknown> = Promise.resolve()

  constructor(picked: string, downloads: string) {
    this.#picked = picked
    this.#downloads = downloads
  }

  /** One part after another: a part sent again while the first is being written finds it taken. */
  take(target: string, part: FilePart): Promise<FileTaken> {
    const taken = this.#order.then(() => this.#take(target, part))
    this.#order = taken.catch(() => undefined)
    return taken
  }

  async #take(target: string, { ask, file, name, part, bytes }: FilePart): Promise<FileTaken> {
    const key = [target, ask, file].join('/')
    const known = this.#taken.get(key)
    // The part before was sent again: nobody knew whether it arrived.
    if (known !== undefined && part === known.parts - 1) return 'taken'
    if (part !== (known?.parts ?? 0)) return 'not-in-order'
    const size = (known?.bytes ?? 0) + bytes.length
    if (size > FILE_BYTES) return 'too-large'
    const directory = join(this.#picked, target, String(ask), String(file))
    const path = known?.path ?? join(directory, plainName(name))
    if (known === undefined) {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await writeFile(path, bytes, { mode: 0o600 })
    } else {
      const kept = await open(path, 'r+')
      await kept.write(bytes, 0, bytes.length, known.bytes).finally(() => kept.close())
    }
    this.#taken.set(key, { path, parts: part + 1, bytes: size })
    return 'taken'
  }

  /** The files of a question from the first on; none when one of them never came. */
  picked(target: string, ask: number, count: number): readonly string[] {
    const paths = Array.from(
      { length: count },
      (_, file) => this.#taken.get([target, ask, file].join('/'))?.path,
    )
    return paths.every(path => path !== undefined) ? paths : []
  }

  async placeFor(name: string): Promise<string | undefined> {
    const there = await stat(this.#downloads).catch(() => undefined)
    if (there?.isDirectory() !== true) return undefined
    const plain = plainName(name)
    const end = extname(plain)
    const start = plain.slice(0, plain.length - end.length)
    for (let copy = 0; ; copy += 1) {
      const path = join(this.#downloads, copy === 0 ? plain : `${start} (${String(copy)})${end}`)
      if (this.#promised.has(path) || existsSync(path)) continue
      this.#promised.add(path)
      return path
    }
  }
}
