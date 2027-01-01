import type { ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import {
  toolCallDrawing,
  toolCallState,
  toolCallWhy,
  toolResultText,
} from '../model/conversation.ts'
import { RESULT_VIEW_BLOCK } from '../model/drawing-texts.ts'
import type { GatheredCalls } from '../model/gathered-calls.ts'
import { partialJson } from '../model/partial-json.ts'
import {
  sessionBlockRender,
  sessionToolCall,
  type SaidFromDrawing,
  type SessionToolCallSubject,
} from '../points.ts'
import type { Gathering, ToolCallPart } from './block-slot.ts'

/** The call another one passes on: the tool it is for, what it hands that tool, and the blocks of the result that tool did not write. */
export type PassedOnCall = Readonly<{
  name: string
  arguments: unknown
  notItsBlock: (block: string | undefined) => boolean
}>

export type PassedOnReader = (name: string, args: unknown) => PassedOnCall | null

const passesNothingOn: PassedOnReader = () => null

export type SayIn = (session: string, words: string) => Promise<SaidFromDrawing>

type Called = Readonly<{ name: string; subject: () => SessionToolCallSubject }>

/** What a call is to whoever draws it, the tool it was passed on to before the tool that passed it on. */
function calledBy(sayIn: SayIn, passedOn: PassedOnReader) {
  return (session: string, part: ToolCallPart): readonly Called[] => {
    const name = part.name ?? part.writing
    if (name === undefined) return []
    const generating = part.state === 'generating'
    const args = generating ? partialJson(part.raw ?? '') : part.arguments
    const as = (called: string, given: unknown, result: () => string | null): Called => ({
      name: called,
      subject: () => ({
        session,
        call: part.reference ?? null,
        callId: part.callId,
        name: called,
        startedAtMs: part.saidAt === undefined ? null : Date.parse(part.saidAt),
        arguments: given,
        state: generating && !part.ended ? 'writing' : toolCallState(part),
        why: toolCallWhy(part),
        result: result(),
        brief: part.result?.brief ?? null,
        forDrawing: generating ? null : toolCallDrawing(part),
        gathered: null,
        say: (words: string) => sayIn(session, words),
      }),
    })
    const own = as(name, args, () => toolResultText(part))
    const target = passedOn(name, args)
    if (target === null) return [own]
    const { name: to, arguments: given, notItsBlock } = target
    return [as(to, given, () => toolResultText(part, notItsBlock)), own]
  }
}

/** The view of a result stands below the line of its call; a view nobody can draw leaves the line alone. */
const withView =
  (shell: ShellService, session: string, part: ToolCallPart, line: () => ReactNode) =>
  (): ReactNode => {
    const view = part.result?.view
    if (view === undefined) return line()
    const content = { view, result: toolResultText(part), call: part.callId }
    const subject = {
      session,
      message: part.reference ?? '',
      block: RESULT_VIEW_BLOCK,
      content,
    }
    return (
      <>
        {line()}
        {sessionBlockRender.draw(shell, RESULT_VIEW_BLOCK, subject, () => null)}
      </>
    )
  }

/** A call still being written is drawn only by a drawing that says it draws that too. */
function toolCallDrawer(shell: ShellService, called: ReturnType<typeof calledBy>) {
  return (session: string, part: ToolCallPart, generic: () => ReactNode): ReactNode =>
    called(session, part).reduceRight(
      (or: () => ReactNode, { name, subject }) =>
        () =>
          part.state === 'generating' && sessionToolCall.item(shell, name)?.['writing'] !== true
            ? or()
            : sessionToolCall.draw(shell, name, subject(), or),
      withView(shell, session, part, generic),
    )()
}

/** The call as whoever gathers it is told of it; none when nobody does. */
function gatheredOf(shell: ShellService, calls: readonly Called[]) {
  for (const { name, subject } of calls) {
    const gathers = sessionToolCall.item(shell, name)?.['gathers']
    if (typeof gathers !== 'function') continue
    const told = subject()
    try {
      if (gathers(told) === true) return told
    } catch {
      continue
    }
  }
  return undefined
}

/** The calls whoever draws them takes together, drawn once for all of them. */
function gatheringOf(
  shell: ShellService,
  called: ReturnType<typeof calledBy>,
  shown: GatheredCalls,
): Gathering {
  const taken = (session: string, part: ToolCallPart) => gatheredOf(shell, called(session, part))
  return {
    takes: (session, part) => taken(session, part) !== undefined,
    shows: (session, references) => shown.show(session, references),
    draw(session, parts, each) {
      const generic = (): ReactNode => <>{parts.map(each)}</>
      const gathered = parts.flatMap(part => taken(session, part) ?? [])
      const [first] = gathered
      return first === undefined || gathered.length < parts.length
        ? generic()
        : sessionToolCall.draw(shell, first.name, { ...first, gathered }, generic)
    },
  }
}

export const callsOf = (
  shell: ShellService,
  sayIn: SayIn,
  passedOn: PassedOnReader = passesNothingOn,
  gathered: GatheredCalls,
) => {
  const called = calledBy(sayIn, passedOn)
  return {
    toolCall: toolCallDrawer(shell, called),
    gathering: gatheringOf(shell, called, gathered),
  }
}
