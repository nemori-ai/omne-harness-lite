import type { WorkspaceCopyBody, WorkspaceCopyLookedBody } from '@omne-harness/workspace-protocol'
import { isUnderWay } from './copy-stages.ts'
import { oneAtATime } from './one-at-a-time.ts'
import { over, UNREAD, type Answered, type Reading } from './reading.ts'

type Looked = Reading<WorkspaceCopyLookedBody>
type Look = {
  now: Looked
  isOld: boolean
  isShown: boolean
  isUnderWay: boolean
  readonly read: () => Promise<void>
}

const isSame = (one: Looked, other: Looked): boolean =>
  JSON.stringify(one) === JSON.stringify(other)

/** How the copies of one workspace are on the disk. Nobody tells of the files an agent writes there, so what was
 *  read is old after anything is heard and, of a copy under way or one that could not be read, after a while. */
export class CopyLooks {
  private readonly kept = new Map<string, Look>()
  private readonly look: (copy: string) => Promise<Answered<WorkspaceCopyLookedBody>>
  private readonly tell: () => void

  constructor(look: CopyLooks['look'], tell: () => void) {
    this.look = look
    this.tell = tell
  }

  of(copy: WorkspaceCopyBody): Looked {
    const look = this.kept.get(copy.copy) ?? this.start(copy.copy)
    look.isShown = true
    look.isUnderWay = isUnderWay(copy)
    if (look.isOld) {
      look.isOld = false
      void look.read()
    }
    return look.now
  }

  allOld(): void {
    for (const look of this.kept.values()) look.isOld = true
  }

  /** Answers whether anything still shown is old now. What nobody asks for after that is left alone. */
  timePassed(): boolean {
    let isAny = false
    for (const look of this.kept.values()) {
      const isLost = look.now.kind === 'unreadable' || (look.now.kind === 'read' && look.now.behind)
      if (!look.isShown || !(look.isUnderWay || isLost)) continue
      look.isShown = false
      look.isOld = true
      isAny = true
    }
    return isAny
  }

  keepOnly(copies: ReadonlySet<string>): void {
    for (const copy of this.kept.keys()) if (!copies.has(copy)) this.kept.delete(copy)
  }

  private start(copy: string): Look {
    const look: Look = {
      now: UNREAD,
      isOld: true,
      isShown: true,
      isUnderWay: true,
      read: oneAtATime(async () => {
        const next = over(look.now, await this.look(copy))
        if (isSame(look.now, next)) return
        look.now = next
        this.tell()
      }),
    }
    this.kept.set(copy, look)
    return look
  }
}
