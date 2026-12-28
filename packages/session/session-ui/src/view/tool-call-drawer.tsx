import type { ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import {
  RESULT_VIEW_BLOCK,
  toolCallState,
  toolCallWhy,
  toolResultText,
} from '../model/conversation.ts'
import { partialJson } from '../model/partial-json.ts'
import {
  sessionBlockRender,
  sessionToolCall,
  type SaidFromDrawing,
  type SessionToolCallSubject,
} from '../points.ts'
import type { ToolCallPart } from './block-slot.ts'

/** The call another one passes on: the tool it is for, what it hands that tool, and the blocks of the result that tool did not write. */
export type PassedOnCall = Readonly<{
  name: string
  arguments: unknown
  notItsBlock: (block: string | undefined) => boolean
}>

export type PassedOnReader = (name: string, args: unknown) => PassedOnCall | null

export type SayIn = (session: string, words: string) => Promise<SaidFromDrawing>

const passesNothingOn: PassedOnReader = () => null

/** A call still being written is drawn only by a drawing that says it draws that too. */
export function toolCallDrawer(
  shell: ShellService,
  sayIn: SayIn,
  passedOn: PassedOnReader = passesNothingOn,
) {
  return (session: string, part: ToolCallPart, generic: () => ReactNode): ReactNode => {
    const name = part.name ?? part.writing
    if (name === undefined) return generic()
    const generating = part.state === 'generating'
    const args = generating ? partialJson(part.raw ?? '') : part.arguments
    const base = {
      session,
      call: part.reference ?? null,
      state: generating && !part.ended ? ('writing' as const) : toolCallState(part),
      why: toolCallWhy(part),
      brief: part.result?.brief ?? null,
      say: (words: string) => sayIn(session, words),
    }
    const drawn = (call: Omit<SessionToolCallSubject, keyof typeof base>, or: () => ReactNode) =>
      generating && sessionToolCall.item(shell, call.name)?.['writing'] !== true
        ? or()
        : sessionToolCall.draw(shell, call.name, { ...base, ...call }, or)
    const view = part.result?.view
    // Below the line of the call; a view nobody can draw leaves the line alone.
    const withView = () =>
      view === undefined ? (
        generic()
      ) : (
        <>
          {generic()}
          {sessionBlockRender.draw(
            shell,
            RESULT_VIEW_BLOCK,
            {
              session,
              message: part.reference ?? '',
              block: RESULT_VIEW_BLOCK,
              content: { view, result: toolResultText(part), call: part.callId },
            },
            () => null,
          )}
        </>
      )
    const own = () => drawn({ name, arguments: args, result: toolResultText(part) }, withView)
    const target = passedOn(name, args)
    return target === null
      ? own()
      : drawn(
          {
            name: target.name,
            arguments: target.arguments,
            result: toolResultText(part, target.notItsBlock),
          },
          own,
        )
  }
}
