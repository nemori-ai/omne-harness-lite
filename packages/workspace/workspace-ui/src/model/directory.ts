import type { WorkspaceFileEntryBody } from '@omne-harness/workspace-protocol'
import type { Answered, ListedPage } from './file-reads.ts'
import { oneAtATime } from './one-at-a-time.ts'

export type DirectoryStanding =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'read' }>
  | Readonly<{ kind: 'not-read'; reason: string }>

export type DirectoryView = Readonly<{
  /** Directories first, then by name. What was read stays while it is read again, and when that fails. */
  entries: readonly WorkspaceFileEntryBody[]
  more: boolean
  standing: DirectoryStanding
}>

const names = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

const inOrder = (a: WorkspaceFileEntryBody, b: WorkspaceFileEntryBody): number =>
  Number(b.kind === 'directory') - Number(a.kind === 'directory') || names.compare(a.name, b.name)

const GONE = '这个目录已经不在了'

/** One directory, a page at a time: read again, it is read as far as it was before. */
export class Directory {
  view: DirectoryView = { entries: [], more: false, standing: { kind: 'reading' } }
  readonly readAgain: () => void
  private listed: readonly WorkspaceFileEntryBody[] = []
  private next: string | null = null
  private goOn = false
  private readonly list: (after: string | null) => Promise<Answered<ListedPage>>
  private readonly changed: () => void

  constructor(list: (after: string | null) => Promise<Answered<ListedPage>>, changed: () => void) {
    this.list = list
    this.changed = changed
    this.readAgain = oneAtATime(() => this.read())
  }

  /** Whether all that is in it was read, the last time without fail. */
  get isWhole(): boolean {
    return !this.view.more && this.view.standing.kind === 'read'
  }

  retry(): void {
    this.show({ ...this.view, standing: { kind: 'reading' } })
    this.readAgain()
  }

  readMore(): void {
    if (this.goOn || this.next === null) return
    this.goOn = true
    this.readAgain()
  }

  private async read(): Promise<void> {
    const onward = this.goOn
    const listed = onward ? [...this.listed] : []
    let after = onward ? this.next : null
    do {
      const page = await this.list(after)
      if (page.kind !== 'read') {
        if (onward) this.goOn = false
        const reason = page.kind === 'gone' ? GONE : page.reason
        return this.show({ ...this.view, standing: { kind: 'not-read', reason } })
      }
      listed.push(...page.value.entries)
      after = page.value.next
    } while (after !== null && listed.length < this.listed.length)
    if (onward) this.goOn = false
    this.listed = listed
    this.next = after
    this.show({
      entries: listed.toSorted(inOrder),
      more: after !== null,
      standing: { kind: 'read' },
    })
  }

  private show(view: DirectoryView): void {
    this.view = view
    this.changed()
  }
}
