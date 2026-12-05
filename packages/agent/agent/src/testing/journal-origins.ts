import type {
  Failure,
  InputId,
  InputProvenance,
  SourceReachAnswer,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'

/** The source an input of the testing journal comes from unless the test names another. */
export const TESTING_INPUT_SOURCE = 'test.input'

export type JournalOriginControls = Readonly<{
  setOrigin(input: InputId, origin: InputProvenance): void
  /** What `reach` answers from now on; the journal starts at waiting, as a coordinator that cannot tell. */
  setReach(answer: Outcome<SourceReachAnswer, Failure>): void
}>

/** Where the inputs of the testing journal came from, and whether named sources still reach an execution: the test says both. */
export function createJournalOrigins() {
  const origins = new Map<string, InputProvenance>()
  let reach: Outcome<SourceReachAnswer, Failure> = succeed('waiting')
  const controls: JournalOriginControls = {
    setOrigin: (input, origin) => void origins.set(String(input), origin),
    setReach: answer => void (reach = answer),
  }
  return {
    controls,
    originOf: (input: InputId): InputProvenance =>
      origins.get(String(input)) ?? { source: TESTING_INPUT_SOURCE },
    reachOf: <T>(owned: Outcome<T, Failure>): Outcome<SourceReachAnswer, Failure> =>
      'failure' in owned ? owned : reach,
  }
}
