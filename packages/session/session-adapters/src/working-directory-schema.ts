import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Adoption } from '@omne-harness/session-contract'

const text = z.string().min(1)

const roots = z.union([text, z.array(text).readonly()])

const excluded = z
  .array(
    z.discriminatedUnion('below', [
      z.strictObject({ root: text, below: z.literal('deepest') }).readonly(),
      z
        .strictObject({
          root: text,
          below: z.literal('all'),
          why: text.exactOptional(),
          instead: text.exactOptional(),
        })
        .readonly(),
    ]),
  )
  .readonly()

/** Where file requests may read and where they may write: a root or several per side; a side left out is not limited. Below the roots excluded from a side they may not. */
export const filesReachSchema = z
  .strictObject({
    read: roots.exactOptional(),
    write: roots.exactOptional(),
    except: z
      .strictObject({ read: excluded.exactOptional(), write: excluded.exactOptional() })
      .readonly()
      .exactOptional(),
  })
  .readonly()

const drbRootSchema = z
  .strictObject({ member: text, directory: text, files: filesReachSchema })
  .readonly()

/** Where file and command tools work in the step now in force, and how far their file requests reach. */
export const workingDirectorySchema = z.union([
  z.discriminatedUnion('state', [
    z
      .strictObject({ state: z.literal('default'), directory: text, files: filesReachSchema })
      .readonly(),
    z
      .strictObject({
        state: z.literal('attached'),
        generation: z.string().optional(),
        workspace: text,
        instance: text,
        directory: text,
        files: filesReachSchema,
      })
      .readonly(),
    z
      .strictObject({
        state: z.literal('drb'),
        drb: text,
        roots: z.array(drbRootSchema).readonly(),
        directory: text,
        files: filesReachSchema,
      })
      .readonly(),
    z
      .strictObject({ state: z.literal('unusable'), workspace: text, instance: text, reason: text })
      .readonly(),
  ]),
  z.strictObject({ state: z.literal('unusable'), drb: text, reason: text }).readonly(),
])
export type WorkingDirectory = z.infer<typeof workingDirectorySchema>
export type FilesReach = z.infer<typeof filesReachSchema>
export type DrbRoot = z.infer<typeof drbRootSchema>

export const SESSION_WORKING_DIRECTORY: Adoption = Object.freeze({
  owner: '@omne-harness/session-adapters',
  name: 'session.working-directory',
  revision: '4',
  digest: `sha256:${createHash('sha256')
    .update(JSON.stringify(z.toJSONSchema(workingDirectorySchema)))
    .digest('hex')}`,
})

const earlier = (revision: string, digest: string): Adoption =>
  Object.freeze({
    owner: SESSION_WORKING_DIRECTORY.owner,
    name: SESSION_WORKING_DIRECTORY.name,
    revision,
    digest,
  })

/** The block as earlier sessions registered it: before a DRB could be selected, and before a root could be excluded. Every value of those revisions is a value of this one. */
export const EARLIER_SESSION_WORKING_DIRECTORIES: readonly Adoption[] = Object.freeze([
  earlier('2', 'sha256:7aa57b0505ab9fca91098b66228a74b461fcc5188e376278a37c9d1657db9af2'),
  earlier('3', 'sha256:59463b98aacdc88c5472526f6e705127eaf280fa7a7e93b5ce2e28c495df17ff'),
])
