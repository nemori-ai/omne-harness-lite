import { createHash } from 'node:crypto'
import type { InputId } from '@omne-harness/session-contract'
import type { Ordinary } from './ports.ts'
import { GOAL_SOURCES, type GoalSource } from './sources.ts'

const CHECKED =
  'Each time you are about to stop, what you did is checked against this goal. While it is not met and no exit of it came about, you are sent on.'

const START_PREFIX =
  'A goal was set; work on it now and keep every N rule (never change protected files or checks). Finish all file writes first; if a script wrote a file for a file criterion, call Files read on that exact path.'
const CONTINUE_FOOTER =
  'As your last steps, run each declared command in its own Shell execute call (exact text; no &&, ;, or cd), then call Goal track with criteria {ID:{status:"claimed-done"|"working"|"blocked",refs:[callId]}} and cite the call IDs from recent tool calls. If a verified block stops you, prove it with one standalone check, then track obstacle {what,tried:[callId],exit} plus proposal {kind:"exit",exit:"X-id"} or {kind:"unattainable"}.'

/** The first input of work on a goal nobody proposed in this session: the goal, and what stopping means under it. */
export function startText(rendered: string, priorContext?: string): string {
  return [
    START_PREFIX,
    CHECKED,
    `The goal:\n${rendered}`,
    ...(priorContext === undefined || priorContext === ''
      ? []
      : [`Prior period handover:\n${priorContext}`]),
  ].join('\n\n')
}

/** The input that starts work again after the goal stood paused. */
export function resumeText(rendered: string): string {
  return [
    'The goal of this session was resumed. Go on with it from where the work stands.',
    CHECKED,
    `The goal as it stands now:\n${rendered}`,
  ].join('\n\n')
}

/** The input that sends the agent on after its work broke off: the round failed, or its end could not be checked. */
export function againText(rendered: string, open: string): string {
  return [
    'The work of this session broke off before it was done. That was no verdict on it. Go on from where the work stands: look first at what is there already, and do not do it over.',
    CHECKED,
    ...(open === '' ? [] : [`Still open:\n${open}`]),
    `The goal as it stands now:\n${rendered}`,
  ].join('\n\n')
}

const afterMore = (left: number): string =>
  left === 1
    ? 'after 1 more check that comes no closer'
    : `after ${String(left)} more checks that come no closer`

/** The input that sends the agent on: it was about to stop, the goal is not met, and these rows are still open. */
export function continueText(open: string, left: number, progress?: string): string {
  return [
    'You were about to stop, but the goal of this session is not met yet, so this run goes on.',
    ...(progress === undefined || progress === '' ? [] : [progress]),
    ...(open === '' ? [] : [`Still open:\n${open}`]),
    CONTINUE_FOOTER,
    `That check must have something new to read: if nothing changed, the goal stops there. It also stops ${afterMore(left)}. If something blocks you, record it with track.`,
  ].join('\n\n')
}

/** The input that sends the agent on in a session that drives itself and has no goal: it was about to stop, and what it was asked does not look done. */
export function impliedText(open: string, left: number): string {
  return [
    'You were about to stop, but what the input that opened this run asked for does not look done yet, so this run goes on.',
    ...(open === '' ? [] : [`Still open:\n${open}`]),
    'Go on with it. When you are about to stop again, it is checked again; if nothing more can be done, say plainly what is done and what is not.',
    `That check must have something new to read: if nothing changed, this run ends there. It also ends ${afterMore(left)}.`,
  ].join('\n\n')
}

/** One ordinary input a system part sends: a system reminder whose identities come from the input identity. */
export function reminderInput(source: GoalSource, input: InputId, text: string): Ordinary {
  const id = createHash('sha256').update(`goal-session/1:message/${input}`).digest('hex')
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text,
      },
    ],
  } as unknown as Ordinary['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: {
      owner: '@omne-harness/goal-session',
      record: input,
      revision: '1',
      digest: `sha256:${id}`,
    },
    source: GOAL_SOURCES[source],
  }
}
