import type { Modality } from '@omne-harness/modality'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { createToolMessageResultCodec, resultWithData } from '@omne-harness/tool'
import type {
  ToolProgramDeclaration,
  ToolRenderedResult,
  ToolReturnDeclaration,
} from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type AuthorSegment,
  type CheckpointedToolExecutor,
  type OutputCodec,
  type ToolExecutionContext,
  type ToolMessageContentBlock,
  type ToolProgramContract,
  type ToolSegmentContext,
  type ToolWaitContract,
} from '@omne-harness/tool-contract/provider'
import { blocksSide, type BlocksAnswer } from './program-side.ts'
import type { Arguments, Command } from './protocol.ts'
import { textBody } from './returns.ts'

type Blocks = ToolRenderedResult<ToolMessageContentBlock>
type ResultCodec = OutputCodec<Blocks>
type Call = ToolExecutionContext | ToolSegmentContext

export type PausingCommand<E, R> = Readonly<{
  executor: CheckpointedToolExecutor<Arguments, R, E>
  waits: readonly ToolWaitContract<unknown, 'ask' | 'resource'>[]
  conditions?: readonly string[]
}>
type CommandBody<E, R> =
  | Readonly<{
      execute: (args: Arguments, environment: E, execution: ToolExecutionContext) => Promise<R>
    }>
  | Readonly<{ pausing: PausingCommand<E, R> }>

/** A command whose result is blocks, not text: what it adds to the tool's modalities, and its body. The one with `answers`
 * gives a program the value the command declares for it, too. */
export type StructuredCommand<E> = Readonly<{ modalities: readonly Modality[] }> &
  (Readonly<{ answers: CommandBody<E, BlocksAnswer> }> | CommandBody<E, Blocks>)

function returnsOf(
  codec: ResultCodec,
  program: ToolProgramDeclaration,
): Extract<ToolReturnDeclaration, { kind: 'structured' }> {
  return {
    kind: 'structured',
    value: { kind: 'tool-result', contract: codec.adoption },
    program,
    body: textBody,
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  }
}

function giving<E>(
  body: CommandBody<E, BlocksAnswer>,
  given: (answer: BlocksAnswer, call: Call) => Blocks,
): CommandBody<E, Blocks> {
  if ('execute' in body)
    return { execute: async (args, on, call) => given(await body.execute(args, on, call), call) }
  const { executor, ...pausing } = body.pausing
  const over = <F>(
    segment: Outcome<AuthorSegment<Uint8Array, BlocksAnswer>, F>,
    call: Call,
  ): Outcome<AuthorSegment<Uint8Array, Blocks>, F> => {
    if ('failure' in segment) return segment
    const { ok } = segment
    return succeed(ok.kind === 'completed' ? { ...ok, value: given(ok.value, call) } : ok)
  }
  return {
    pausing: {
      ...pausing,
      executor: {
        checkpoint: executor.checkpoint,
        initial: async (args, on, call) => over(await executor.initial(args, on, call), call),
        resume: async (input, on, call) => over(await executor.resume(input, on, call), call),
      },
    },
  }
}

export type CommandInBlocks<E> = Readonly<{
  returns: ReturnType<typeof returnsOf>
  codec: ResultCodec
  program: ToolProgramContract
  body: CommandBody<E, Blocks>
}>

export function blocksOf<E>(
  entry: string,
  command: Command,
  special: StructuredCommand<E>,
  maximum: number,
): CommandInBlocks<E> {
  const plain: ResultCodec = createToolMessageResultCodec(maximum)
  const none = { kind: 'none' } as const
  if (!('answers' in special))
    return { returns: returnsOf(plain, none), codec: plain, program: none, body: special }
  const side = blocksSide(entry, command.program, maximum)
  if (side === undefined) throw new TypeError(`${entry} declares no value for a program`)
  const adoption = describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'blocks-with-program-data',
    revision: '1',
    message: plain.adoption.digest,
  })
  const codec = resultWithData(plain, adoption)
  const { returns, program, given } = side
  return {
    returns: returnsOf(codec, returns),
    codec,
    program,
    body: giving(special.answers, given),
  }
}
