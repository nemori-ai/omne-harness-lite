import type { FileAt } from './file-reads.ts'

type Named = Readonly<{ workspace: string; instance: string; path: string }>

const KIND = 'workspace'

/** By what an open file and its draft are known, on every device and for as long as the file stays where it is. */
export const identityOf = ({ at, path }: FileAt): string =>
  JSON.stringify([KIND, at.workspace, at.instance, path])

/** The file an identity is of; null when it is of something else. */
export function fileOf(identity: string): Named | null {
  try {
    const [kind, workspace, instance, path] = JSON.parse(identity) as readonly unknown[]
    return kind === KIND &&
      typeof workspace === 'string' &&
      typeof instance === 'string' &&
      typeof path === 'string'
      ? { workspace, instance, path }
      : null
  } catch {
    return null
  }
}
