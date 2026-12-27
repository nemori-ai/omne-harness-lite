import type { PointedThing } from '../ports.ts'
import type { FileAt } from './file-reads.ts'

export const ROOT = '.'

export const pathBelow = (directory: string, name: string): string =>
  directory === ROOT ? name : `${directory}/${name}`

/** The directory a path is in. */
export const directoryOf = (path: string): string =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ROOT

/** The path one step below a directory on the way down to another. */
export function stepTo(path: string, directory: string): string {
  const end = path.indexOf('/', pathBelow(directory, '').length)
  return end === -1 ? path : path.slice(0, end)
}

type Named = Readonly<{ workspace: string; instance: string; path: string; apart: string | null }>

export const KIND = 'workspace'

/** By what an open file and its draft are known, on every device and for as long as the file stays where it is.
 * `apart`: not the file that is at the path now, but one that was there before, of which only a draft is left. */
export const identityOf = ({ at, path }: FileAt, apart: string | null = null): string =>
  JSON.stringify([KIND, at.workspace, at.instance, path, ...(apart === null ? [] : [apart])])

/** An open file as a thing an agent can be pointed at: the source of such things knows it by the same identity. */
export const mentionedFile = (file: FileAt, within: string) => ({
  source: KIND,
  identity: identityOf(file),
  shown: file.path.slice(file.path.lastIndexOf('/') + 1),
  within,
})

const SAID = { file: '文件', directory: '目录', workspace: '工作区' } as const

export const pointedAt = (
  { at, path }: FileAt,
  { kind, name, within }: Readonly<{ kind: keyof typeof SAID; name: string; within: string }>,
): PointedThing => ({
  source: KIND,
  identity:
    path === ROOT ? JSON.stringify([KIND, at.workspace, at.instance]) : identityOf({ at, path }),
  version: null,
  shown: `@${name}`,
  kind: SAID[kind],
  icon: kind === 'file' ? 'file' : 'folder',
  name,
  within,
})

const LANDING = 'landing'
type LandingNamed = Readonly<{ workspace: string; landing: string }>

/** What a line of work brought in, as a thing an agent can be pointed at. */
export const pointedLanding = (
  { workspace, landing }: LandingNamed,
  { name, within }: Readonly<{ name: string; within: string }>,
): PointedThing => ({
  source: KIND,
  identity: JSON.stringify([LANDING, workspace, landing]),
  version: null,
  shown: `@${name}`,
  kind: '合入',
  icon: 'compare',
  name,
  within,
})

/** The landing an identity is of; null when it is of something else. */
export function landingOf(identity: string): LandingNamed | null {
  try {
    const [kind, workspace, landing, ...more] = JSON.parse(identity) as readonly unknown[]
    return kind === LANDING &&
      typeof workspace === 'string' &&
      typeof landing === 'string' &&
      more.length === 0
      ? { workspace, landing }
      : null
  } catch {
    return null
  }
}

/** The file an identity is of, or the workspace itself at its root; null when it is of something else. */
export function fileOf(identity: string): Named | null {
  try {
    const [kind, workspace, instance, path = ROOT, apart = null] = JSON.parse(
      identity,
    ) as readonly unknown[]
    return kind === KIND &&
      typeof workspace === 'string' &&
      typeof instance === 'string' &&
      typeof path === 'string' &&
      (apart === null || typeof apart === 'string')
      ? { workspace, instance, path, apart }
      : null
  } catch {
    return null
  }
}
