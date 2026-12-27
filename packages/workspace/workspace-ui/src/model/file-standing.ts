import { extensionOf, kindOf } from '@omne-harness/file-kind'
import type { SourceAccess, SourceFacts } from '@omne-harness/file-view-contract'
import type { Answered, FileAt, FileReads, ReadPart } from './file-reads.ts'
import { notSaved } from './words.ts'

export const GONE = '这个文件不在了，看到的是它最后的样子。'

/** The beginning of a file as it was just read, and why it cannot be saved: null when it can. `mark`: what it is found by
 * once it is not at its path. `spelled`: its path as the disk has it, when that is another. */
export type FirstLook = Readonly<{
  part: ReadPart
  shut: string | null
  mark: string | null
  spelled: string | null
}>
/** `gone`: only a draft of it is left. */
export type FirstSeen = FirstLook | 'gone'

type Seen = Readonly<{ version: string; bytes: number }>
export type Lost = Exclude<Answered<never>, { kind: 'read' }>

export async function lookAt(
  reads: FileReads,
  file: FileAt,
  limit: number,
): Promise<Answered<FirstLook>> {
  const [read, look] = await Promise.all([reads.read(file, 0, limit), reads.look(file)])
  if (read.kind !== 'read') return read
  const shut =
    look.kind !== 'read'
      ? look.kind === 'gone'
        ? '它不在了'
        : look.reason
      : notSaved(look.value.kind === 'file' ? look.value.saving : undefined)
  const { mark = null, spelled = null } =
    look.kind === 'read' && look.value.kind === 'file' ? look.value : {}
  return { kind: 'read', value: { part: read.value, shut, mark, spelled } }
}

const doubtOf = (lost: Lost): string =>
  lost.kind === 'gone' ? GONE : `现在读不到这个文件：${lost.reason}。`

const whyShut = ({ access }: SourceFacts): string | null =>
  access.kind === 'read-only' ? access.reason : null

type Told = Readonly<{ name: string; origin: string; writable: SourceAccess }>

/** What is known of a file now. The facts stay one object until something in them is another. */
export class FileStanding {
  facts: SourceFacts
  first: ReadPart | null
  seen: Seen
  shut: string | null
  behind: string | null = null
  lost: Lost | null
  remark: string | null = null
  readonly #told: Told
  readonly #mediaType: string | undefined

  constructor(told: Told, first: FirstSeen) {
    this.#told = told
    this.#mediaType = kindOf(extensionOf(told.name))?.mediaType
    this.first = first === 'gone' ? null : first.part
    this.seen = this.first ?? { version: '', bytes: 0 }
    this.shut = first === 'gone' ? null : first.shut
    this.lost = first === 'gone' ? { kind: 'gone' } : null
    this.facts = this.#now()
  }

  see({ version, bytes }: Seen): void {
    if (version !== this.seen.version) this.first = null
    this.seen = { version, bytes }
  }

  /** Whether the facts are others now. */
  settle(): boolean {
    const [was, now] = [this.facts, this.#now()]
    const isSame =
      now.version === was.version &&
      now.doubt === was.doubt &&
      now.remark === was.remark &&
      whyShut(now) === whyShut(was)
    if (!isSame) this.facts = now
    return !isSame
  }

  #now(): SourceFacts {
    const { name, origin, writable } = this.#told
    const doubt = this.lost === null ? this.behind : doubtOf(this.lost)
    return {
      name,
      origin,
      ...(this.#mediaType !== undefined && { mediaType: this.#mediaType }),
      bytes: this.seen.bytes,
      version: this.seen.version,
      scriptsOpen: 'reading',
      access: this.shut === null ? writable : { kind: 'read-only', reason: this.shut },
      ...(doubt !== null && { doubt }),
      ...(this.remark !== null && { remark: this.remark }),
    }
  }
}
