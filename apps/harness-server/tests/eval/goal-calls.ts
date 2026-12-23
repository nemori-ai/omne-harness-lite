/** A body that stands where nobody attends: one criterion a command checks by its exit. */
export const GOAL_BODY = {
  purpose: '写一份改动说明',
  criteria: [
    {
      statement: '改动说明在工作区里',
      evidence: { kind: 'command', command: 'test -f CHANGELOG.md' },
      pass: { kind: 'exit-zero' },
    },
  ],
}

export const PROPOSE = {
  id: 'call_eval_propose',
  tool: 'Goal',
  arguments: JSON.stringify({ command: 'propose', params: { body: GOAL_BODY } }),
}
