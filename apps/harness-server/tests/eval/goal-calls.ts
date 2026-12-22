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

/** Every string a model request carries, wherever it sits in the body. */
export function stringsIn(body: string): string[] {
  const found: string[] = []
  const walk = (value: unknown): void => {
    if (typeof value === 'string') found.push(value)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk)
  }
  walk(JSON.parse(body))
  return found
}
