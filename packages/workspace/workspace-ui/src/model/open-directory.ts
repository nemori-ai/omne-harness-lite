import type { ReactNode } from 'react'
import type { SurfacePlace } from '../ports.ts'
import type { ConventionHere } from './directory-conventions.ts'
import { titleOf } from './convention-words.ts'
import { KIND, ROOT } from './file-identity.ts'
import type { FileRoot } from './file-tree.ts'
import type { SessionAt } from './open-file.ts'
import { SurfaceSight } from './surface-sight.ts'
import type { WatchedInstance } from './file-watch.ts'

export type ConventionPlace = Readonly<{
  at: WatchedInstance
  directory: string
  workspace: string
  /** Its files are told of with the name of their workspace too. */
  isNamed: boolean
  from: SessionAt
  /** As it was when it was opened. */
  first: ConventionHere
}>

/** Opens a directory as its convention has it, beside the session it was asked from. */
export type DirectoryOpener = (
  root: Pick<FileRoot, 'at' | 'name'>,
  here: ConventionHere,
  several: boolean,
  from: SessionAt,
) => boolean

export const createDirectoryOpener =
  (
    given: Readonly<{
      place: () => SurfacePlace | undefined
      /** `identity` is another for another instance, though all a person sees of it is the same. */
      draw: (place: ConventionPlace, sight: SurfaceSight, identity: string) => ReactNode
    }>,
  ): DirectoryOpener =>
  ({ at, name: workspace }, here, isNamed, from) => {
    const open = given.place()?.here() ?? null
    if (open === null) return false
    const { path: directory } = here
    const sight = new SurfaceSight({ at, directory, workspace })
    const place = { at, directory, workspace, isNamed, from, first: here }
    const identity = JSON.stringify([KIND, 'convention', at.workspace, at.instance, directory])
    return (
      open({
        identity,
        title: titleOf(here.convention, here.standing),
        origin:
          directory === ROOT ? workspace : isNamed ? `${workspace} · ${directory}` : directory,
        draw: () => given.draw(place, sight, identity),
        seen: sight.seen,
      }) === 'opened'
    )
  }
