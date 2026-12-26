import type { TerminalRef } from '@omne-harness/execution-environment-contract'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { Undone } from './text.ts'

const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const needs = (why: string, first: string): CallFailure => ({ kind: 'needs', why, first })
const broken = (what: string): CallFailure => ({ kind: 'fault', what, effect: 'none' })
const quote = (value: unknown) => JSON.stringify(value)

/** Where else a command of Shell can start: in a directory that is there, or in the one of the call. */
export const elsewhere = (cwd: string, own: string | undefined): string =>
  `give a cwd that is there${own === undefined || own === cwd ? '' : `, or leave cwd out to start in ${quote(own)}`}`

/** Why a command did not start in a directory; `instead` is what the caller can do about the directory, if anything. */
export function commandFailure(refused: Undone, cwd: string, instead: string | null): CallFailure {
  if (refused.kind === 'unknown')
    return { kind: 'unknown', what: 'the command started', look: null }
  switch (refused.reason) {
    case 'notFound':
      return closed(`there is no directory at ${quote(cwd)} to start in`, instead)
    case 'notDirectory':
      return closed(`${quote(cwd)} is not a directory, so nothing starts in it`, instead)
    case 'notAuthorized':
      return {
        kind: 'denied',
        why: `this machine does not let the server start a command in ${quote(cwd)}: its permissions, or a workspace no longer open to this session`,
        change: null,
      }
    case 'capacity':
    case 'busy':
      return needs(
        'there is no room for one more command here',
        'let a command that runs end, or stop one',
      )
    case 'invalidInput':
      return closed(
        'the command cannot be started as given: the script, the names or the values of env hold a character that is not taken, or it is too long',
        'put a long script in a file, in parts if needed, and run that file',
      )
    default:
      return broken('no command can be started on this machine now')
  }
}

const TERMINAL_ACTS = {
  open: 'a terminal was opened',
  execute: 'the script ran in the terminal',
  close: 'the terminal was closed',
} as const

export const NO_TERMINALS = closed(
  'terminals that last from call to call are not offered here',
  'Shell execute without terminal runs one command',
)

const ANOTHER = 'Shell create_session opens another where this session may work'
/** Why no command is sent to a terminal opened in a workspace the session has no more. */
export const lostTerminal = ({ id }: TerminalRef, startedIn: string): CallFailure =>
  closed(
    `terminal ${quote(id)} was opened in ${quote(startedIn)}, in a workspace that is not attached to this session any more or is not open to it now`,
    ANOTHER,
  )
export const openAnother = (failure: Extract<CallFailure, { kind: 'denied' }>): CallFailure => ({
  ...failure,
  change: `No command is sent to it: ${ANOTHER}. ${failure.change ?? ''}`.trim(),
})

/** Why a terminal did not do what it was asked. */
export function terminalFailure(
  refused: Undone,
  act: keyof typeof TERMINAL_ACTS,
  terminal: TerminalRef | undefined,
): CallFailure {
  if (refused.kind === 'unknown')
    return { kind: 'unknown', what: TERMINAL_ACTS[act], look: 'Shell info' }
  const name = terminal === undefined ? 'the terminal' : `terminal ${quote(terminal.id)}`
  switch (refused.reason) {
    case 'notFound':
    case 'closed':
      return closed(
        `${name} is not open in this session, or has ended`,
        'Shell info lists the open terminals, and Shell create_session opens one',
      )
    case 'busy':
      return needs(
        `${name} is running another script`,
        'let that script end, or use another terminal',
      )
    case 'capacity':
      return needs(
        'as many terminals are open as are allowed',
        'close one that is not needed with Shell close_session',
      )
    case 'notAuthorized':
      return {
        kind: 'denied',
        why: `this session may not use ${name}`,
        change: null,
      }
    case 'invalidInput':
      return closed(
        'the terminal does not take this as given: cwd must be an absolute path, and the script and env must not be too long or hold a NUL character',
        'put a long script in a file, in parts if needed, and run that file',
      )
    default:
      return broken('terminals cannot be used on this machine now')
  }
}
