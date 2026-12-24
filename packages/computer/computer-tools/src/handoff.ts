import { desktopFacility, type Answer as Told } from '@omne-harness/computer-contract'
import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  describedAdoption,
  type CheckpointedToolExecutor,
  type ToolExecutionContext,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import {
  handedBackText,
  handOverOptions,
  tree,
  waitsForPerson,
  type Arguments,
  type BoundFacility,
} from '@omne-harness/tool-definitions/authoring'
import type { DesktopFacility, GivenWindow } from '@omne-harness/computer-contract'
import { computerCallOf, type ComputerAuthorEnvironment } from './ports.ts'
import { COMPUTER_RETURN_AFTER_DEFAULT, windowReturnAfterMs } from './keeping.ts'
import { undone } from './refusals.ts'

type Context = ToolExecutionContext | ToolSegmentContext
type Desktop = BoundFacility<DesktopFacility<unknown>>

const withPerson = <T>(answer: FacilityResult<Told<T>>) => {
  const refusal =
    answer.kind === 'done' && answer.value.kind === 'refused' ? answer.value.refusal : undefined
  return refusal?.why === 'with-person' ? refusal : undefined
}

/** Asks, and where the window is with the person for a card that nobody waits for any more, has it back and asks again. */
export async function unlessLeft<T>(
  desktop: Desktop,
  context: Context,
  ask: () => Promise<FacilityResult<Told<T>>>,
): Promise<FacilityResult<Told<T>>> {
  const answer = await ask()
  const token = withPerson(answer)?.token ?? null
  if (token === null) return answer
  const waits = await computerCallOf(context)
    ?.cardWaits(token)
    .catch(() => 'unknown' as const)
  if (waits !== 'no') return answer
  const back = await desktop.takeBack({ token, answered: false })
  return back.kind === 'done' && back.value.kind === 'given' ? ask() : answer
}

type Waiting = Readonly<{ window: string; token: string }>
const encoder = new TextEncoder()
function readWaiting(bytes: Uint8Array): Waiting | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const { window, token } = JSON.parse(text) as Record<string, unknown>
    return typeof window === 'string' && typeof token === 'string' ? { window, token } : undefined
  } catch {
    return undefined
  }
}

const THING = '这扇窗口'
function card(reason: string, at: GivenWindow, returnAfterMs: number | null) {
  return {
    cardId: 'h1',
    kind: 'question',
    title: reason,
    description: `agent 需要你在这扇窗口里做一件事：${reason}。在会话侧栏里按「接管」，窗口会到你面前，做完按「交还」；直接去窗口里做也行，做完在这里答一句。${waitsForPerson(returnAfterMs, THING)}`,
    declineConsequence: 'agent 收到你没有答复，会接着用这扇窗口。',
    detail: {
      state: 'given',
      rows: [
        { label: '应用', value: at.app },
        { label: '窗口', value: at.title === '' ? '没有标题' : at.title },
      ],
      typed: { kind: 'computer-window', value: JSON.stringify({ window: at.name }) },
    },
    options: handOverOptions(THING),
  }
}

const usual = windowReturnAfterMs(COMPUTER_RETURN_AFTER_DEFAULT)
const done = (value: string) => succeed({ kind: 'completed' as const, value })

/** The first segment gives the window to the person and waits on a card; the second has it back. */
export const handoffExecutor: CheckpointedToolExecutor<
  Arguments,
  string,
  ComputerAuthorEnvironment
> = (() => {
  const codec = describedAdoption({
    owner: '@omne-harness/computer-tools',
    name: 'computer-handoff-state-json',
    revision: '1',
    changes: 'The window and the token of one hand-off as UTF-8 JSON text.',
  })
  return {
    checkpoint: {
      schema: {
        id: '@omne-harness/computer-tools/handoff-state',
        revision: '1',
        digest: codec.digest,
      },
      codec,
      maxBytes: 4096,
    },
    async initial(args, environment, context) {
      const [window, reason] = [args.text('window'), args.text('reason')]
      const subject = `Computer handoff window=${window}`
      const call = computerCallOf(context)
      const token = call?.token
      if (token === undefined || (await call?.personAnswers()) !== 'can-ask')
        return done(`rejected reason=unavailable ${subject}: nobody can be asked here`)
      const desktop = environment.device(desktopFacility)
      const returnAfterMs = await call!.returnAfterMs().catch(() => usual)
      const given = await unlessLeft(desktop, context, () =>
        desktop.give({ window, token, returnAfterMs }),
      )
      if (given.kind !== 'done' || given.value.kind !== 'given')
        return done(
          undone(given, subject, 'whether the person has it is not known; look at it to see')!,
        )
      return succeed({
        kind: 'suspended' as const,
        state: encoder.encode(JSON.stringify({ window, token } satisfies Waiting)),
        closedResult:
          'The hand-off was closed before the person answered: nobody came in the time the tenant allows, or it was called off. The next command on the window has it back, unless the person took it over or locked it.',
        wait: {
          kind: 'ask' as const,
          key: 'handoff',
          contract: hitlDecisionWait,
          request: tree({ questions: [card(reason, given.value.value, returnAfterMs)] }),
        },
      })
    },
    async resume({ checkpoint, response }, environment) {
      const waiting = readWaiting(checkpoint)
      if (waiting === undefined)
        return fail({ kind: 'invalid', reason: 'handoff-state-unreadable' })
      const { window, token } = waiting
      const said = handedBackText(response, 'window')
      const head = `Computer handoff window=${window}: ${said}`
      const desktop = environment.device(desktopFacility)
      const back = await desktop.takeBack({ token, answered: true })
      if (back.kind === 'unknown')
        return done(`unknown ${head}; whether it came back is not known, look at it before acting`)
      if (back.kind !== 'done') return done(`failed ${head}; the desktop cannot be reached now`)
      if (back.value.kind === 'given')
        return done(`done ${head}. It may have changed: look at it before you act on it`)
      return back.value.refusal.why === 'with-person'
        ? done(`failed ${head}; the person has the window again, so it stays with them`)
        : done(`failed ${head}; the window is gone, open the application again`)
    },
  }
})()
