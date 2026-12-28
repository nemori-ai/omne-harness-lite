import { encodeEntry } from './entries.ts'
import type { AdmittedSource, IntakeAccessVerdict } from './input-sources.ts'
import type { RunId } from './identity.ts'
import type { EncodedEntry } from './judgments.ts'
import { handsOff } from './segment.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

/** Where an input goes. `after`: it waits for the end of `run`, or with no run for the end of the next one. */
export type IntakePlace = Readonly<{
  destination: 'current-run' | 'next-run'
  run: RunId | null
  after?: boolean
}>

/** The place of an input among the work that is going: a Run that saved a handoff takes nothing in, and the work goes on in the next one. */
export function intakePlace(
  snapshot: Pick<WorkSnapshot, 'run' | 'handedOff' | 'goingOn'>,
  waits: boolean,
): IntakePlace {
  if (snapshot.run.kind !== 'active')
    return { destination: 'next-run', run: null, after: waits && snapshot.goingOn !== undefined }
  const { run } = snapshot.run
  if (handsOff(snapshot)) return { destination: 'next-run', run: waits ? run : null, after: waits }
  return { destination: 'current-run', run, after: waits }
}

/** What accepting an ordinary input writes: the message as the person sent it, then where it goes. */
export function acceptedOrdinary(
  input: Ordinary,
  { destination, run, after = false }: IntakePlace,
  source: AdmittedSource,
  verdict?: IntakeAccessVerdict,
): EncodedEntry[] {
  return [
    encodeEntry(
      {
        kind: `message.${input.message.role}`,
        message: input.message,
        source: input.origin,
        ...(input.sender === undefined ? {} : { sender: input.sender }),
        ...(input.mentions === undefined ? {} : { mentions: input.mentions }),
        admission: null,
        consumption: null,
        participation: null,
      },
      { owner: 'user', via: 'intake', source: input.origin },
    ),
    encodeEntry(
      {
        kind: 'intake.routed',
        input: input.input,
        destination,
        run,
        origin: input.origin,
        source,
        ...(verdict === undefined ? {} : { verdict }),
        ...(input.said === undefined ? {} : { said: input.said }),
        ...(input.frame === undefined ? {} : { frame: input.frame }),
        ...(input.othersChanged === undefined ? {} : { othersChanged: input.othersChanged }),
        ...(after ? { after: true as const } : {}),
      },
      { owner: 'session', via: 'intake', source: input.origin },
    ),
  ]
}
