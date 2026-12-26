import type { AppDirectory } from '@omne-harness/computer-contract'
import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import {
  contextPort,
  type CardWaits,
  type DeviceAuthorEnvironment,
  type PersonStanding,
} from '@omne-harness/tool-definitions/authoring'

export type ComputerAuthorEnvironment = DeviceAuthorEnvironment

/** Where a call of Computer runs. `token`: what a window handed to the person has of this call; absent where nobody can be
 * asked by a card. */
export type ComputerCallPort = Readonly<{
  personAnswers(): Promise<PersonStanding>
  token?: string
  cardWaits(token: string): Promise<CardWaits>
  /** How long a window may stay with a person who does nothing in it, as the tenant set it; null: for good. */
  returnAfterMs(): Promise<number | null>
}>

const calls = contextPort<ComputerCallPort>()

export const computerCallOf = (
  context: ToolExecutionContext | ToolSegmentContext,
): ComputerCallPort | undefined => calls.of(context)

export const attachComputerCall = (
  scope: ToolExecutionScope,
  value: ComputerCallPort,
): ToolExecutionScope => calls.attach(scope, value)

const directories = new WeakMap<AbortSignal, AppDirectory>()

/** Lends the readers of a release the directory of applications, for as long as the signal of that reading lives. */
export function lendAppDirectory(signal: AbortSignal, directory: AppDirectory): void {
  directories.set(signal, directory)
}
export const appDirectoryOf = (signal: AbortSignal): AppDirectory | undefined =>
  directories.get(signal)
