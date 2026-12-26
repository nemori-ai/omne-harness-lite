import type { FileAt } from './file-reads.ts'

export const ROOT = '.'

export const pathBelow = (directory: string, name: string): string =>
  directory === ROOT ? name : `${directory}/${name}`

/** The path one step below a directory on the way down to another. */
export function stepTo(path: string, directory: string): string {
  const end = path.indexOf('/', pathBelow(directory, '').length)
  return end === -1 ? path : path.slice(0, end)
}

type Named = Readonly<{ workspace: string; instance: string; path: string }>

const KIND = 'workspace'

/** By what an open file and its draft are known, on every device and for as long as the file stays where it is. */
export const identityOf = ({ at, path }: FileAt): string =>
  JSON.stringify([KIND, at.workspace, at.instance, path])

/** An open file as a thing an agent can be pointed at: the source of such things knows it by the same identity. */
export const mentionedFile = (file: FileAt) => ({
  source: KIND,
  identity: identityOf(file),
  shown: file.path.slice(file.path.lastIndexOf('/') + 1),
})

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
