import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type { ExtensionsCommandName } from './protocol.ts'

/** The text of a completed call, or why it failed. */
export type Answer = Outcome<string, CallFailure>

export const TOOL = 'OmneExtensions'

/** A completed call: its head line, its body, and the revision of the tree after it. */
export const done = (head: string, lines: readonly string[], revision: string | null): Answer =>
  succeed(
    [`done ${TOOL} ${head}`, ...lines, ...(revision === null ? [] : [`tree rev ${revision}`])].join(
      '\n',
    ),
  )

/** Nothing was read or changed, and why is not known here. */
export const silent = (what = 'the asset services do not answer now'): Answer =>
  fail({ kind: 'fault', what, effect: 'none' })

const LOOKED_UP: Partial<Record<ExtensionsCommandName, CallFailure>> = {
  'clear-data': {
    kind: 'unknown',
    what: 'what it kept was deleted',
    look: `${TOOL} show`,
  },
  result: {
    kind: 'unknown',
    what: 'the operation under this id took effect',
    look: `${TOOL} show`,
  },
}

/** A change under an id is recalled when it is sent again; what has no id of its own is looked up. */
export const unsettled = (command: ExtensionsCommandName): Answer =>
  fail(LOOKED_UP[command] ?? { kind: 'resend', what: 'it took effect' })

/** One argument that does not do: where it is, what was given (nothing: leave it out), and what it takes. */
export const wrong = (at: string, value: unknown, takes: string): Answer =>
  fail({
    kind: 'invalid',
    problems: [{ at, got: value === undefined ? null : given(value), takes }],
  })
export const closed = (why: string, instead: string | null): Answer =>
  fail({ kind: 'closed', why, instead })
export const changed = (why: string, command: 'show' | 'settings'): Answer =>
  fail({ kind: 'stale', why, now: null, read: `${TOOL} ${command}` })
export const denied = (): Answer =>
  fail({ kind: 'denied', why: 'this session may not act for the tenant here', change: null })

/** Rows of cells as aligned columns; an empty last cell leaves no trailing space. */
export function columns(rows: readonly (readonly string[])[]): string[] {
  const widths: number[] = []
  for (const row of rows)
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 0, [...cell].length)
    })
  return rows.map(row =>
    row
      .map((cell, index) =>
        index === row.length - 1
          ? cell
          : cell.padEnd((widths[index] ?? 0) + cell.length - [...cell].length),
      )
      .join('   ')
      .trimEnd(),
  )
}
