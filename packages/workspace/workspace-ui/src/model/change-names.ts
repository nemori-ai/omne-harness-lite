import type { WorkspaceFileChangeBody } from '@omne-harness/workspace-protocol'
import { AUTHORS } from './words.ts'

export type Move = WorkspaceFileChangeBody['moved'][number]

export const isIn = (path: string, place: string): boolean =>
  path === place || path.startsWith(`${place}/`)

/** Where a path is once something moved; null when it is neither that nor in it. */
export const movedTo = (path: string, { from, to }: Move): string | null =>
  isIn(path, from) ? to + path.slice(from.length) : null

/** What a change means for one file: whether it touched it, and where it went if it, or a directory over it, moved. */
export function changeAt(
  { files, moved }: Pick<WorkspaceFileChangeBody, 'files' | 'moved'>,
  path: string,
): Readonly<{ kind: 'elsewhere' | 'touched' }> | Readonly<{ kind: 'moved'; to: string }> {
  for (const move of moved) {
    const there = movedTo(path, move)
    if (there !== null) return { kind: 'moved', to: there }
  }
  return { kind: files.some(file => isIn(path, file)) ? 'touched' : 'elsewhere' }
}

export function authorOf(by: WorkspaceFileChangeBody['by']): string | null {
  if (by.kind === 'unknown') return null
  if (by.kind === 'another-participant') return AUTHORS[by.kind]
  return by.who === undefined ? by.name : AUTHORS[by.who]
}

/** Who was heard to change a file since it was read last. What was saved from here is told of too, and is no news. */
export class ChangeNames {
  #heard = new Set<string | null>()
  #ownSaves = 0

  /** Something is being saved from here. Call what it gives back when nothing was written after all. */
  saving(): () => void {
    this.#ownSaves += 1
    return () => {
      this.#ownSaves = Math.max(0, this.#ownSaves - 1)
    }
  }

  hear(name: string | null): void {
    if (name === AUTHORS.person && this.#ownSaves > 0) this.#ownSaves -= 1
    else this.#heard.add(name)
  }

  get isNamed(): boolean {
    return [...this.#heard].some(name => name !== null)
  }

  /** The one name heard, when there is just one. */
  take(): string | undefined {
    const names = [...this.#heard].filter(name => name !== null)
    this.#heard = new Set()
    return names.length === 1 ? names[0] : undefined
  }
}
