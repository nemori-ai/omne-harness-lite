import type { WorkPort } from '@omne-harness/session-contract'
import { officialTools } from '../../official-declared.ts'

/** The tools whose commands change what is kept for the work of a session, whichever session goes on with it. */
const WORK_TOOLS: readonly string[] = [
  'Schedules',
  'Jobs',
  'Notifications',
  'Agents',
  'DynamicWorkflow',
  'DRB',
  'SwitchWorkspace',
  ...officialTools()
    .filter(({ forTheWork }) => forTheWork === true)
    .map(({ name }) => name),
]

export const keepsForTheWork = (tool: string): boolean => WORK_TOOLS.includes(tool)

/** Why the agent of a session does not change what is kept for its work: another session goes on with it. Null: it does. */
export async function handedOn(
  { voiceOf }: Pick<WorkPort, 'voiceOf'>,
  at: Parameters<WorkPort['voiceOf']>[0],
  tool: string,
): Promise<string | null | undefined> {
  const voice = await voiceOf(at).catch(() => ({ kind: 'unavailable' }) as const)
  if (voice.kind === 'unavailable') return undefined
  return voice.kind === 'moved'
    ? `${tool}: this session handed its work on to session ${voice.to}, and what belongs to that work is changed there only. Nothing ran. Reading it here still works. Tell the user to go on in session ${voice.to}.`
    : null
}
