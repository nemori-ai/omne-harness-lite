import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Adoption } from '@omne-harness/session-contract'

const text = z.string().min(1)

const roots = z.union([text, z.array(text).readonly()])

const excluded = z
  .array(
    z.discriminatedUnion('below', [
      z
        .strictObject({
          root: text,
          below: z.literal('deepest'),
          but: z.array(text).readonly().exactOptional(),
        })
        .readonly(),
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

const except = z
  .strictObject({ read: excluded.exactOptional(), write: excluded.exactOptional() })
  .readonly()

/** Where file requests may read and where they may write: a root or several per side; a side left out is not limited. Below the roots excluded from a side they may not. */
export const filesReachSchema = z
  .strictObject({
    read: roots.exactOptional(),
    write: roots.exactOptional(),
    except: except.exactOptional(),
  })
  .readonly()

const placeHead = {
  member: text,
  name: text,
  purpose: z.string(),
  main: z.boolean(),
  writable: z.boolean(),
}
type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json }
const json = z.json() as unknown as z.ZodType<Json>
const memberRef = z
  .strictObject({ kind: text, identity: text, scope: json.exactOptional() })
  .readonly()
/** One directory member of a DRB, in the order of its members: with its directory, what it is, and the directory `within` which it lies when it is a part of something; or with why it has none now. `except` is what it keeps file requests out of all the same, as far as it was ever told. */
const drbPlaceSchema = z.discriminatedUnion('state', [
  z
    .strictObject({
      ...placeHead,
      state: z.literal('usable'),
      directory: text,
      files: filesReachSchema,
      ref: memberRef,
      within: text.exactOptional(),
    })
    .readonly(),
  z
    .strictObject({
      ...placeHead,
      state: z.enum(['missing', 'unavailable', 'unread']),
      reason: text,
      except: except.exactOptional(),
    })
    .readonly(),
])
const unansweredSchema = z.strictObject({ member: text, name: text, reason: text }).readonly()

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
        places: z.array(drbPlaceSchema).readonly(),
        /** The members that give no directory by their kind and did not answer. */
        unanswered: z.array(unansweredSchema).readonly().exactOptional(),
        /** Absent when the main place cannot be used now: no other takes its part. */
        directory: text.exactOptional(),
        files: filesReachSchema,
        unwritable: text.exactOptional(),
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
export type DrbPlace = z.infer<typeof drbPlaceSchema>
export type Unanswered = z.infer<typeof unansweredSchema>

export const SESSION_WORKING_DIRECTORY: Adoption = Object.freeze({
  owner: '@omne-harness/session-adapters',
  name: 'session.working-directory',
  revision: '5',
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

/** The block as earlier sessions registered it: before a DRB could be selected, before a root could be excluded, and before a place said what it is. */
export const EARLIER_SESSION_WORKING_DIRECTORIES: readonly Adoption[] = Object.freeze([
  earlier('2', 'sha256:7aa57b0505ab9fca91098b66228a74b461fcc5188e376278a37c9d1657db9af2'),
  earlier('3', 'sha256:59463b98aacdc88c5472526f6e705127eaf280fa7a7e93b5ce2e28c495df17ff'),
  earlier('4', 'sha256:fcbcd1f626adb6a3888e05f2b614d492d20a9f13955619e081d15b188b1adbe8'),
])
