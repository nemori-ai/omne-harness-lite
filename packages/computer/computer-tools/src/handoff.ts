import { desktopFacility, type Answer as Told } from '@omne-harness/computer-contract'
import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  describedAdoption,
  type CallFailure,
  type CheckpointedToolExecutor,
  type ToolExecutionContext,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import {
  handedBackText,
  handOverOptions,
  onCard,
  tree,
  waitsForPerson,
  type Arguments,
  type BoundFacility,
} from '@omne-harness/tool-definitions/authoring'
import type { DesktopFacility, GivenWindow } from '@omne-harness/computer-contract'
import { computerCallOf, type ComputerAuthorEnvironment } from './ports.ts'
import { COMPUTER_RETURN_AFTER_DEFAULT, windowReturnAfterMs } from './keeping.ts'
import { settledOf } from './refusals.ts'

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

type Waiting = Readonly<{ window: string; token: string; name: string }>
const encoder = new TextEncoder()
function readWaiting(bytes: Uint8Array): Waiting | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const kept = JSON.parse(text) as Record<keyof Waiting, unknown>
    const { window, token, name } = kept
    return [window, token, name].every(one => typeof one === 'string')
      ? (kept as Waiting)
      : undefined
  } catch {
    return undefined
  }
}

const THING = '这扇窗口'
function card(reason: string, at: GivenWindow, returnAfterMs: number | null) {
  return {
    cardId: 'h1',
    kind: 'question',
    title: onCard(reason, 256, THING),
    description: `agent 需要你在这扇窗口里做一件事：${onCard(reason, 3000, THING)}。在会话侧栏里按「接管」，窗口会到你面前，做完按「交还」；直接去窗口里做也行，做完在这里答一句。${waitsForPerson(returnAfterMs, THING)}`,
    declineConsequence: 'agent 收到你没有答复，会接着用这扇窗口。',
    detail: {
      state: 'given',
      rows: [
        { label: '应用', value: onCard(at.app, 500, '已经退出') },
        { label: '窗口', value: onCard(at.title, 500, '没有标题') },
      ],
      typed: { kind: 'computer-window', value: JSON.stringify({ window: at.name }) },
    },
    options: handOverOptions(THING),
  }
}

/** The person answered, and the window did not come back with the answer. */
function notBack(back: FacilityResult<Told<unknown>>): string {
  const why = back.kind === 'done' && back.value.kind === 'refused' && back.value.refusal.why
  if (why === 'closed') return 'The window is gone: open the application again.'
  return why === 'with-person'
    ? 'They have the window again, so it stays with them: go on with something else until they give it back.'
    : 'Whether the window came back to you is not known: look at it before you act on it.'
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
    changes: 'The window, its name and the token of one hand-off as UTF-8 JSON text.',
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
      const call = computerCallOf(context)
      const token = call?.token
      if (token === undefined || (await call?.personAnswers()) !== 'can-ask')
        return fail({
          kind: 'denied',
          why: 'nobody can be asked here',
          change: null,
        } satisfies CallFailure)
      const desktop = environment.device(desktopFacility)
      const returnAfterMs = await call!.returnAfterMs().catch(() => usual)
      const given = await unlessLeft(desktop, context, () =>
        desktop.give({ window, token, returnAfterMs }),
      )
      const settled = settledOf('handoff', { window }, given)
      if ('failure' in settled) return fail(settled.failure)
      return succeed({
        kind: 'suspended' as const,
        state: encoder.encode(
          JSON.stringify({ window, token, name: settled.value.name } satisfies Waiting),
        ),
        closedResult:
          'The hand-off was closed before the person answered: nobody came in the time the tenant allows, or it was called off. The next command on the window has it back, unless the person took it over or locked it.',
        wait: {
          kind: 'ask' as const,
          key: 'handoff',
          contract: hitlDecisionWait,
          request: tree({ questions: [card(reason, settled.value, returnAfterMs)] }),
        },
      })
    },
    async resume({ checkpoint, response }, environment) {
      const waiting = readWaiting(checkpoint)
      if (waiting === undefined)
        return fail({
          kind: 'fault',
          what: 'what was kept of this hand-off cannot be read',
          effect: 'unknown',
        } satisfies CallFailure)
      const { window, token, name } = waiting
      const said = handedBackText(response, 'window')
      const head = `Computer handoff window=${window}: ${said}`
      const desktop = environment.device(desktopFacility)
      const back = await desktop.takeBack({ token, answered: true, name })
      const isBack = back.kind === 'done' && back.value.kind === 'given'
      return isBack
        ? done(`done ${head}. It may have changed: look at it before you act on it`)
        : fail({ kind: 'reported', text: `${head}. ${notBack(back)}` } satisfies CallFailure)
    },
  }
})()
