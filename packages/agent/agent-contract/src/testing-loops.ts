import { fail, succeed } from '@omne-harness/operation-result'
import type { Failure } from './evaluation.ts'
import type { AgentLoopJournal } from './loop-journal.ts'
import type { LoopDefinition, LoopPointDeclaration } from './loop-definition.ts'
import type {
  LoopDefinitions,
  LoopProgramCall,
  LoopProgramOutcome,
  LoopProgramRun,
  LoopPrograms,
  RunCancels,
  LoopSelection,
} from './loop-ports.ts'
import type { LoopData } from './loop-record.ts'

const unchosen: Failure = {
  kind: 'unavailable',
  owner: 'testing-loops',
  diagnostic: 'no session in this assembly chose a loop',
}

/** The loop ports of an assembly in which no session chooses a loop: every execution runs the current loop. */
export function unchosenLoops<P>(): Readonly<{
  journal: AgentLoopJournal<P>
  selection: LoopSelection<P>
  definitions: LoopDefinitions<P>
  programs: LoopPrograms<P>
  runs: RunCancels<P>
}> {
  const refused = () => Promise.resolve(fail(unchosen))
  return {
    journal: { openLoop: refused, appendLoop: refused, loadLoop: refused },
    selection: { read: () => Promise.resolve(succeed({ kind: 'none' })) },
    definitions: { resolve: refused },
    programs: { run: refused },
    runs: { request: refused },
  }
}

/** A decider written as a function: every call it makes is the next ordinal of its record. */
export type LoopScript = (
  call: (entry: string, argument?: LoopData) => Promise<LoopData>,
) => Promise<LoopData | null>

const absent = (name: string): Failure => ({
  kind: 'unavailable',
  owner: 'testing-loops',
  diagnostic: `no loop is named ${name}`,
})

// One run of a script: a call waits for its answer; the run is idle once every call it made waits.
function runScript(
  script: LoopScript,
  onCall: (call: LoopProgramCall) => void,
  onIdle: (issued: number) => void,
): LoopProgramRun {
  const waiting = new Map<number, (value: LoopData) => void>()
  let issued = 0
  let done = false
  const stopped = Promise.withResolvers<LoopProgramOutcome>()
  const check = () =>
    setTimeout(() => {
      if (!done && waiting.size > 0) onIdle(issued)
    }, 0)
  const call = (entry: string, argument: LoopData = null): Promise<LoopData> => {
    if (done) return new Promise(() => undefined)
    issued += 1
    const ordinal = issued
    const answered = new Promise<LoopData>(resolve => waiting.set(ordinal, resolve))
    onCall({ ordinal, entry, argument })
    check()
    return answered
  }
  const ran = Promise.resolve()
    .then(() => script(call))
    .then(
      (value): LoopProgramOutcome => ({ kind: 'returned', value }),
      (error: unknown): LoopProgramOutcome => ({
        kind: 'threw',
        name: error instanceof Error ? error.name : 'Error',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  return {
    outcome: Promise.race([ran, stopped.promise]).then(outcome => {
      done = true
      return outcome
    }),
    answer(ordinal, value) {
      const settle = waiting.get(ordinal)
      if (done || settle === undefined) return
      waiting.delete(ordinal)
      settle(value)
      check()
    },
    abort() {
      done = true
      stopped.resolve({ kind: 'stopped', reason: 'aborted' })
    },
  }
}

/** The loop ports of an assembly whose loops are scripts: a session chooses one by `choose`. */
export function scriptedLoops<P>(
  scripts: Readonly<Record<string, LoopScript>>,
  points: Readonly<Record<string, readonly LoopPointDeclaration[]>> = {},
): Readonly<{
  selection: LoopSelection<P>
  definitions: LoopDefinitions<P>
  programs: LoopPrograms<P>
  choose(name: string | null): void
}> {
  let chosen: string | null = null
  const definition = (name: string): LoopDefinition => ({
    name,
    summary: `The script ${name}.`,
    description: `The script ${name}.`,
    source: name,
    points: points[name] ?? [],
  })
  const known = (name: string) => Object.hasOwn(scripts, name)
  return {
    selection: {
      read: () =>
        Promise.resolve(
          succeed(chosen === null ? { kind: 'none' } : { kind: 'named', name: chosen }),
        ),
    },
    definitions: {
      resolve: ({ name }) =>
        Promise.resolve(
          known(name)
            ? succeed({ name, version: '1', definition: definition(name) })
            : fail(absent(name)),
        ),
    },
    programs: {
      run: input => {
        const script = scripts[input.source]
        if (script === undefined) return Promise.resolve(fail(absent(input.source)))
        return Promise.resolve(succeed(runScript(script, input.onCall, input.onIdle)))
      },
    },
    choose(name) {
      chosen = name
    },
  }
}
