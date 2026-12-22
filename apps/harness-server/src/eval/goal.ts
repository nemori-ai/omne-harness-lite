import { GOAL_USAGE } from '@omne-harness/goal-contract'
import { goalCommandRowWith } from '../rows/goal-command/index.ts'
import { goalRowWith } from '../rows/goal/index.ts'

const [, , FORMAT = '', EVIDENCE = '', FIX = ''] = GOAL_USAGE.split('\n\n')
const NUMERIC = EVIDENCE.slice(EVIDENCE.indexOf('- Any numeric target'))

/** What `/goal` hands out here: nobody attends, so the agent drafts the goal and it stands as proposed. The format of a body is the one of the release, taken from its text. */
export const EVAL_GOAL_PROMPT = [
  'A goal is asked for this session. What was written with the command says what must be done.',
  'A goal is what must be done in this session, in a form that can be checked. Nobody attends this session. You draft the goal and call Goal propose; when the result says that the goal stands, it stands, and nobody can change it after that.',
  [
    'Drafting:',
    '- Read the workspace with Files first. Do not edit or solve.',
    '- Then call Goal propose. Do not end the drafting in prose.',
    '- If the files show a contradiction or a missing prerequisite, still propose and add a condition exit.',
  ].join('\n'),
  FORMAT,
  [
    'Evidence:',
    '- Prefer command, file, metric, rerun or activity.',
    '- rerun: the system runs <check-command> again in a clean copy. Use it for an acceptance command that the request names.',
    '- examination: someone independent tries the work by hand. Use it only when the request asks for it, or no check covers interactive behavior. Write in method what to do and see. Do not send your own agent.',
    '- Do not use person: nobody is here to confirm.',
    NUMERIC,
  ].join('\n'),
  FIX,
  'When the goal stands, your work is checked each time you stop. Finish all file writes first; if a script wrote a file for a file criterion, call Files read on that path; then run each criterion or metric command alone in one Shell call, exact as written (no &&, ;, or cd). Call Goal as {"command":"track","params":{...}} citing call ids from <block key="session.recent-tool-calls">. Goal show reads the goal, the gap, and your list.',
].join('\n\n')

/** The goal row where the agent of a session sets its own goal, and `/goal` with the prompt above. */
export const evalGoalRow = goalRowWith({ agentSets: true })
export const evalGoalCommandRow = goalCommandRowWith(EVAL_GOAL_PROMPT)
