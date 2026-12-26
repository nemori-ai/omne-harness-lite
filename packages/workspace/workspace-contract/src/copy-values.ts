import type { InstanceId } from './values.ts'

declare const copyValue: unique symbol
type Brand<K extends string> = string & { readonly [copyValue]: K }

/** A directory as it was at one moment, by its content: the same content has the same one. */
export type CheckpointId = Brand<'CheckpointId'>
/** Whose work a copy is for. The caller gives it, and nothing here reads it. */
export type LineOfWork = Brand<'LineOfWork'>
export type LandingId = Brand<'LandingId'>

const parsed =
  <T extends string>(pattern: RegExp) =>
  (text: unknown): T | null =>
    typeof text === 'string' && pattern.test(text) ? (text as T) : null

export const checkpointId = parsed<CheckpointId>(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)
export const lineOfWork = parsed<LineOfWork>(/^[\x21-\x7e]{1,256}$/)
export const landingId = parsed<LandingId>(/^[\x21-\x7e]{1,128}$/)

/** What a copy has over any other instance. */
export type CopyOrigin = Readonly<{
  source: InstanceId
  start: CheckpointId
  tenant: string
  line: LineOfWork
  /** The source as it was last taken in: what the copy changed is counted from here. */
  base: CheckpointId
  name: string
}>

/** `same-lines`: both changed the same lines, or lines with none between them. `whole-file`: both changed what cannot be merged by lines. `file-and-directory`: a file for one side where the other has a directory; each file in that is told of. */
export type ClashKind = 'same-lines' | 'gone-and-changed' | 'whole-file' | 'file-and-directory'
