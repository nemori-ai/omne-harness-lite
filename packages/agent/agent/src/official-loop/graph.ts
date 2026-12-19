const again = { to: 'take', back: 'budget' } as const
const proceed = [{ when: "progression == 'continue'", ...again }, { to: 'finish' }] as const

/** The official loop as a graph: a step takes the input, asks the model, acts what it proposes. */
export const OFFICIAL_GRAPH = {
  start: 'take',
  vars: { progression: null, reply: null, veto: null, outcomes: [] },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { set: { progression: 'answer.progression' }, to: 'model' } },
    },
    model: {
      kind: 'model',
      exits: {
        reply: [
          { when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' },
          ...proceed,
        ],
        truncated: [
          { when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' },
          again,
        ],
        interrupted: proceed,
        no_reply: proceed,
        not_taken: proceed,
        rejected: again,
        lost: again,
        needs_compaction: { to: 'before_compaction' },
        blocked: { to: 'wait_person' },
      },
    },
    wait_person: {
      kind: 'take',
      wait: true,
      exits: {
        taken: { set: { progression: 'answer.progression' }, to: 'model', back: 'budget' },
        nobody: { to: 'fail_blocked' },
      },
    },
    before_compaction: {
      kind: 'extend',
      point: 'before_compaction',
      side: 'before',
      object: '{}',
      exits: {
        passed: { to: 'compact' },
        vetoed: { set: { veto: 'answer.veto' }, to: 'fail_cannot_fit' },
      },
    },
    compact: { kind: 'compact', exits: { done: { to: 'after_compaction' } } },
    after_compaction: {
      kind: 'extend',
      point: 'after_compaction',
      side: 'after',
      object: '{}',
      exits: { passed: { to: 'model', back: 'budget' } },
    },
    act: {
      kind: 'act',
      actions: 'reply.actions.map(action, action.id)',
      exits: {
        done: [
          {
            when: "answer.outcomes.exists(outcome, outcome.kind != 'denied')",
            set: { outcomes: 'answer.outcomes' },
            to: 'batch_ready',
          },
          again,
        ],
      },
    },
    batch_ready: {
      kind: 'extend',
      point: 'batch_ready',
      side: 'after',
      object: "{'outcomes': outcomes.map(outcome, {'id': outcome.id, 'kind': outcome.kind})}",
      exits: { passed: again },
    },
    finish: { kind: 'finish', exits: { vetoed: again } },
    fail_cannot_fit: { kind: 'fail', reason: 'veto', cause: 'cannot-fit' },
    fail_blocked: {
      kind: 'fail',
      reason: "'the model call was blocked and there is nobody to wait for'",
    },
  },
} as const
