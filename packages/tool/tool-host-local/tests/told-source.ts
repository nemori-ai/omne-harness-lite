import type { ContentBlock } from '@omne-harness/content-block'
import {
  callFailureText,
  ToolCallError,
  type ToolSourceAnswer,
} from '@omne-harness/tool-contract/provider'
import { guestEntrySource } from '../src/guest-entry-source.ts'

async function told<B extends ContentBlock>(
  name: string,
  answer: Promise<ToolSourceAnswer<B>>,
): Promise<ToolSourceAnswer<B>> {
  try {
    return await answer
  } catch (error) {
    if (!(error instanceof ToolCallError)) throw error
    const text = callFailureText(name, error.failure)
    return { content: [{ kind: 'text', text }] } as unknown as ToolSourceAnswer<B>
  }
}

/** The source, with what the caller of a failed call reads in the place of its result. */
export const toldEntrySource: typeof guestEntrySource = (...made) => {
  const source = guestEntrySource(...made)
  const resume = source.resume?.bind(source)
  return {
    ...source,
    execute: call => told(call.name, source.execute(call)),
    ...(resume === undefined ? {} : { resume: call => told(call.name, resume(call)) }),
  }
}
