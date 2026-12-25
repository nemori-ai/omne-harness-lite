import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'

/** The text of a completed call, or why it failed. */
export type Answer = Outcome<string, CallFailure>

export const TOOL = 'OmneExtensionPoints'

/** A completed call: its head line, its body, and the revision of the tree it was read at. */
export const done = (head: string, lines: readonly string[], revision: string | null): Answer =>
  succeed(
    [`done ${TOOL} ${head}`, ...lines, ...(revision === null ? [] : [`tree rev ${revision}`])].join(
      '\n',
    ),
  )

/** Nothing was read, and why is not known here. */
export const silent = (what: string): Answer => fail({ kind: 'fault', what, effect: 'none' })

export const wrong = (at: string, value: string, takes: string): Answer =>
  fail({ kind: 'invalid', problems: [{ at, got: given(value), takes }] })

export const CANNOT_READ = 'cannot be read now'
