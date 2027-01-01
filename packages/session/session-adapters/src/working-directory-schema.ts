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
/** One directory member of a DRB, in the order of its members: with its directory, what it is, and the directory `within` which it lies when it is a part of something; or with why it has none now. Only one a session wrote at revision 4 does not say what it is. `except` is what it keeps file requests out of all the same, as far as it was ever told. */
const drbPlaceSchema = z.discriminatedUnion('state', [
  z
    .strictObject({
      ...placeHead,
      state: z.literal('usable'),
      directory: text,
      files: filesReachSchema,
      ref: memberRef.exactOptional(),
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
/** One mark that keeps the session from writing, whatever it selected since it met it: where, as it was last told, absent when it never was; the directories in it that may be written all the same, and those a person let this session write. `freed`: a person let go of all of it here. `attached`: the place is in the DRB selected now. */
export const carriedMarkSchema = z
  .strictObject({
    mark: text,
    name: text,
    roots: z
      .array(
        z
          .strictObject({ root: text, why: text.exactOptional(), instead: text.exactOptional() })
          .readonly(),
      )
      .readonly()
      .exactOptional(),
    lets: z.array(text).readonly().exactOptional(),
    allows: z.array(text).readonly().exactOptional(),
    freed: z.literal(true).exactOptional(),
    attached: z.literal(true).exactOptional(),
  })
  .readonly()
const told = {
  readonlyMarks: z.array(carriedMarkSchema).readonly().exactOptional(),
  selections: text.exactOptional(),
  unwritable: text.exactOptional(),
  sealed: z.literal(true).exactOptional(),
}
const unansweredSchema = z.strictObject({ member: text, name: text, reason: text }).readonly()

const valueSchema = z.union([
  z.discriminatedUnion('state', [
    z
      .strictObject({
        state: z.literal('default'),
        directory: text,
        files: filesReachSchema,
        ...told,
      })
      .readonly(),
    z
      .strictObject({
        state: z.literal('attached'),
        generation: z.string().optional(),
        workspace: text,
        instance: text,
        directory: text,
        files: filesReachSchema,
        ...told,
      })
      .readonly(),
    z
      .strictObject({
        state: z.literal('drb'),
        drb: text,
        places: z.array(drbPlaceSchema).readonly(),
        unanswered: z.array(unansweredSchema).readonly().exactOptional(),
        /** Absent when the main place cannot be used now: no other takes its part. */
        directory: text.exactOptional(),
        files: filesReachSchema,
        ...told,
      })
      .readonly(),
    z
      .strictObject({
        state: z.literal('unusable'),
        workspace: text,
        instance: text,
        reason: text,
        ...told,
      })
      .readonly(),
  ]),
  z.strictObject({ state: z.literal('unusable'), drb: text, reason: text, ...told }).readonly(),
])

/** A DRB as revision 4 wrote it, with only the directories that answered then: the next step writes it anew. */
function fromRevision4(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('roots' in value)) return value
  const { roots, ...rest } = value
  if (!Array.isArray(roots)) return value
  const places = (roots as Readonly<Record<string, unknown>>[]).map((root, at) => ({
    ...root,
    name: root['member'],
    purpose: '',
    main: at === 0,
    writable: true,
    state: 'usable',
  }))
  return { ...rest, places }
}
export const workingDirectorySchema = z.preprocess(fromRevision4, valueSchema)
export type WorkingDirectory = z.infer<typeof valueSchema>
export type CarriedMark = z.infer<typeof carriedMarkSchema>
export type FilesReach = z.infer<typeof filesReachSchema>
export type DrbPlace = z.infer<typeof drbPlaceSchema>
export type Unanswered = z.infer<typeof unansweredSchema>

export const SESSION_WORKING_DIRECTORY: Adoption = Object.freeze({
  owner: '@omne-harness/session-adapters',
  name: 'session.working-directory',
  revision: '6',
  digest: `sha256:${createHash('sha256')
    .update(JSON.stringify(z.toJSONSchema(valueSchema)))
    .digest('hex')}`,
})

const earlier = (revision: string, digest: string): Adoption =>
  Object.freeze({
    owner: SESSION_WORKING_DIRECTORY.owner,
    name: SESSION_WORKING_DIRECTORY.name,
    revision,
    digest,
  })

/** The block as earlier sessions registered it: before a DRB could be selected, before a root could be excluded, before a DRB told of every place in it, and before a place could be sealed. */
export const EARLIER_SESSION_WORKING_DIRECTORIES: readonly Adoption[] = Object.freeze([
  earlier('2', 'sha256:7aa57b0505ab9fca91098b66228a74b461fcc5188e376278a37c9d1657db9af2'),
  earlier('3', 'sha256:59463b98aacdc88c5472526f6e705127eaf280fa7a7e93b5ce2e28c495df17ff'),
  earlier('4', 'sha256:4f1b4716e84ec7caeb09a4ad65f96e1a2d765f8d3ae57ebe0a409fb4045ec50e'),
  earlier('5', 'sha256:b5cc67ec9735f120a8c6c52dc28befae5898e56c7df36515f8ae2cfcd7b2c8d8'),
])
