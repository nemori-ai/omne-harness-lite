import type { FacilityReason } from '@omne-harness/execution-environment-contract'
import type { ToolFailure } from '@omne-harness/tool-contract'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { expect, it } from 'vitest'
import { pictureFailure } from '../src/media-failures.ts'
import { commandFailure, elsewhere, terminalFailure } from '../src/shell-failures.ts'
import { toolsFailure, type ToolsAsked } from '../src/tools-failures.ts'

type Reply = FacilityReason | 'unknown'
const answered = (reply: Reply) =>
  reply === 'unknown'
    ? ({ kind: 'unknown', requestId: 'r' } as const)
    : ({ kind: 'rejected', requestId: 'r', reason: reply } as const)

it.each<[Reply, string]>([
  [
    'notFound',
    'it did not run: there is no directory at "/gone" to start in. Sending it again will not help. Instead: give a cwd that is there, or leave cwd out to start in "/w".',
  ],
  [
    'notDirectory',
    'it did not run: "/gone" is not a directory, so nothing starts in it. Sending it again will not help. Instead: give a cwd that is there, or leave cwd out to start in "/w".',
  ],
  [
    'notAuthorized',
    'it did not run: this machine does not let the server start a command in "/gone": its permissions, or a workspace no longer open to this session. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'capacity',
    'it did not run: there is no room for one more command here. First let a command that runs end, or stop one. Then send the same call again.',
  ],
  [
    'busy',
    'it did not run: there is no room for one more command here. First let a command that runs end, or stop one. Then send the same call again.',
  ],
  [
    'invalidInput',
    'it did not run: the command cannot be started as given: the script, the names or the values of env hold a character that is not taken, or it is too long. Sending it again will not help. Instead: put a long script in a file, in parts if needed, and run that file.',
  ],
  [
    'unavailable',
    'it broke inside: no command can be started on this machine now. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  [
    'unknown',
    'it: whether the command started is not known. Nothing here can tell, and sending it again may do it twice.',
  ],
])('a command that did not start because of %s says what to do next', (reply, text) => {
  const instead = elsewhere('/gone', '/w')
  expect(callFailureText('it', commandFailure(answered(reply), '/gone', instead))).toBe(text)
})

it.each<[Reply, string]>([
  [
    'notFound',
    'it did not run: terminal "t1" is not open in this session, or has ended. Sending it again will not help. Instead: Shell info lists the open terminals, and Shell create_session opens one.',
  ],
  [
    'closed',
    'it did not run: terminal "t1" is not open in this session, or has ended. Sending it again will not help. Instead: Shell info lists the open terminals, and Shell create_session opens one.',
  ],
  [
    'busy',
    'it did not run: terminal "t1" is running another script. First let that script end, or use another terminal. Then send the same call again.',
  ],
  [
    'capacity',
    'it did not run: as many terminals are open as are allowed. First close one that is not needed with Shell close_session. Then send the same call again.',
  ],
  [
    'notAuthorized',
    'it did not run: this session may not use terminal "t1". Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'invalidInput',
    'it did not run: the terminal does not take this as given: cwd must be an absolute path, and the script and env must not be too long or hold a NUL character. Sending it again will not help. Instead: put a long script in a file, in parts if needed, and run that file.',
  ],
  [
    'unavailable',
    'it broke inside: terminals cannot be used on this machine now. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  [
    'unknown',
    'it: whether the script ran in the terminal is not known. Look with Shell info before you send it again.',
  ],
])('a script that a terminal did not take because of %s says what to do next', (reply, text) => {
  const terminal = { id: 't1', generation: '1' }
  expect(callFailureText('it', terminalFailure(answered(reply), 'execute', terminal))).toBe(text)
})

const EXECUTE = {
  kind: 'execute',
  arguments: { name: 'Lookup', command: 'find', arguments: { kind: 'object', entries: [] } },
} as unknown as ToolsAsked
const SEARCH = {
  kind: 'search',
  arguments: { query: 'q', after: 'c', limit: 1 },
} as unknown as ToolsAsked
const READ = {
  kind: 'read_result',
  arguments: { kind: 'result', reference: 'r', after: null },
} as unknown as ToolsAsked
it.each<[ToolsAsked, ToolFailure, string]>([
  [
    EXECUTE,
    { kind: 'denied', action: 'resident-tools-require-direct-call' } as unknown as ToolFailure,
    'Tools execute did not run: Lookup is one of the tools in your own list. Sending it again will not help. Instead: call Lookup itself, with the same command and arguments.',
  ],
  [
    EXECUTE,
    { kind: 'denied', action: 'target-not-included' } as unknown as ToolFailure,
    'Tools execute did not run: Lookup is not given to this session. Sending it again will not help. Instead: Tools search lists the tools there are.',
  ],
  [
    EXECUTE,
    { kind: 'denied', action: 'target-unavailable' } as unknown as ToolFailure,
    'Tools execute did not run: Lookup cannot be used in this session. Sending it again will not help. Instead: Tools search lists the tools there are.',
  ],
  [
    EXECUTE,
    { kind: 'denied', action: 'admit' } as unknown as ToolFailure,
    'Tools execute did not run: this session may not do that. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    EXECUTE,
    { kind: 'denied', action: 'forward-other-target' } as unknown as ToolFailure,
    'Tools execute broke inside: the call made ready for Lookup is not the one that was asked for. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  [
    EXECUTE,
    { kind: 'denied', action: 'forward-other-binding' } as unknown as ToolFailure,
    'Tools execute broke inside: the call of Lookup that is kept for this one is not the one that was asked for. This is a fault of the tool, not of your call. Whether part of it was done is not known: check before you send it again.',
  ],
  [
    EXECUTE,
    { kind: 'invalid', field: 'intent', reason: 'Lookup find needs it' } as unknown as ToolFailure,
    'Tools execute did not run: one thing to correct. intent: Lookup find needs it.',
  ],
  [
    READ,
    { kind: 'denied', action: 'read' } as unknown as ToolFailure,
    'Tools read_result did not run: this session may not do that. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    EXECUTE,
    { kind: 'invalid', field: 'name', reason: 'unknown-tool' } as unknown as ToolFailure,
    'Tools execute did not run: there is no tool named "Lookup". Sending it again will not help. Instead: Tools search lists the tools there are.',
  ],
  [
    EXECUTE,
    { kind: 'invalid', field: 'command', reason: 'unknown' } as unknown as ToolFailure,
    'Tools execute did not run: Lookup has no command "find". Sending it again will not help. Instead: Tools inspect with name "Lookup" shows its commands.',
  ],
  [
    SEARCH,
    { kind: 'invalid', field: 'query', reason: 'it is too long' } as unknown as ToolFailure,
    'Tools search did not run: one thing to correct. query: it is too long.',
  ],
  [
    SEARCH,
    { kind: 'invalid-cursor', reason: 'x' } as unknown as ToolFailure,
    'Tools search did not run: one thing to correct. after: it is no cursor of this search, or the tools changed; leave it out to start again.',
  ],
  [
    READ,
    { kind: 'not-found', target: 'result', reason: 'missing' } as unknown as ToolFailure,
    'Tools read_result did not run: nothing is kept under this reference. Sending it again will not help. Instead: copy the reference whole from the answer that gave it.',
  ],
  [
    READ,
    { kind: 'not-found', target: 'result', reason: 'released' } as unknown as ToolFailure,
    'Tools read_result did not run: this result is not kept any more. Sending it again will not help.',
  ],
  [
    READ,
    { kind: 'not-found', target: 'body', reason: 'expired' } as unknown as ToolFailure,
    'Tools read_result did not run: this body is not kept any more. Sending it again will not help.',
  ],
  [
    SEARCH,
    { kind: 'stale-revision', current: '2' } as unknown as ToolFailure,
    'Tools search did not run: the tools changed while they were read. Nothing was done; send the same call again.',
  ],
  [
    EXECUTE,
    { kind: 'commit-unknown', operation: 'o' } as unknown as ToolFailure,
    'Tools execute: whether Lookup was called is not known. Nothing here can tell, and sending it again may do it twice.',
  ],
  [
    SEARCH,
    {
      kind: 'unavailable',
      dependency: 'catalog',
      diagnostic: 'the catalog is down',
    } as unknown as ToolFailure,
    'Tools search broke inside: the catalog is down. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  [
    READ,
    { kind: 'not-settled' } as unknown as ToolFailure,
    'Tools read_result did not run: the call it names has not ended. First wait until it ends. Then send the same call again.',
  ],
])('the request %o answered with %o says what to do next', (asked, failure, text) => {
  expect(callFailureText(`Tools ${asked.kind}`, toolsFailure(failure, asked))).toBe(text)
})

it.each<[Parameters<typeof pictureFailure>[0], string]>([
  ['empty', 'it did not run: "a.png" is empty. Sending it again will not help.'],
  [
    'not-image',
    'it did not run: "a.png" is not a picture, whatever its name says. Sending it again will not help. Instead: read shows a text.',
  ],
  [
    'truncated',
    'it did not run: "a.png" is cut off, and cannot be shown. Sending it again will not help.',
  ],
  [
    'decode',
    'it did not run: "a.png" is damaged, and cannot be shown. Sending it again will not help.',
  ],
  [
    'format',
    'it did not run: "a.png" is a kind of picture that is not taken. Sending it again will not help. Instead: save it as PNG, JPEG or WebP first.',
  ],
  [
    'multi-frame',
    'it did not run: "a.png" is animated. Sending it again will not help. Instead: save one frame of it as PNG first.',
  ],
  [
    'width',
    'it did not run: "a.png" is too wide: at most 64x48 pixels are taken. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.',
  ],
  [
    'height',
    'it did not run: "a.png" is too tall: at most 64x48 pixels are taken. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.',
  ],
  [
    'decoded-bytes',
    'it did not run: "a.png" takes too much memory to show. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.',
  ],
  [
    'in-flight-bytes',
    'it did not run: "a.png" takes too much memory to show. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.',
  ],
  ['cancelled', 'Stopped: the call was asked to stop before it did its work.'],
])('a picture that cannot be opened because of %s says what to do next', (reason, text) => {
  const size = { width: 64, height: 48 }
  expect(callFailureText('it', pictureFailure(reason, '"a.png"', size))).toBe(text)
})
