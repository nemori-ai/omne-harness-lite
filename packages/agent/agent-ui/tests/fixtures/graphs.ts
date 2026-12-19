const again = { to: 'take', set: {}, back: 'budget' }
const proceed = [
  { when: "progression == 'continue'", ...again },
  { to: 'finish', set: {} },
]

/** The official loop as `agent/v1` gives it: every exit a list of routes, the guarded ones first. */
export const OFFICIAL = {
  start: 'take',
  vars: { progression: null, reply: null, veto: null, outcomes: [] },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: [{ to: 'model', set: { progression: 'answer.progression' } }] },
    },
    model: {
      kind: 'model',
      exits: {
        reply: [
          { when: 'size(answer.actions) > 0', to: 'act', set: { reply: 'answer' } },
          ...proceed,
        ],
        truncated: [
          { when: 'size(answer.actions) > 0', to: 'act', set: { reply: 'answer' } },
          again,
        ],
        interrupted: proceed,
        no_reply: proceed,
        not_taken: proceed,
        rejected: [again],
        lost: [again],
        needs_compaction: [{ to: 'before_compaction', set: {} }],
        blocked: [{ to: 'wait_person', set: {} }],
      },
    },
    wait_person: {
      kind: 'take',
      wait: true,
      exits: {
        taken: [{ to: 'model', set: { progression: 'answer.progression' }, back: 'budget' }],
        nobody: [{ to: 'fail_blocked', set: {} }],
      },
    },
    before_compaction: {
      kind: 'extend',
      point: 'before_compaction',
      side: 'before',
      object: '{}',
      exits: {
        passed: [{ to: 'compact', set: {} }],
        vetoed: [{ to: 'fail_cannot_fit', set: { veto: 'answer.veto' } }],
      },
    },
    compact: { kind: 'compact', exits: { done: [{ to: 'after_compaction', set: {} }] } },
    after_compaction: {
      kind: 'extend',
      point: 'after_compaction',
      side: 'after',
      object: '{}',
      exits: { passed: [{ to: 'model', set: {}, back: 'budget' }] },
    },
    act: {
      kind: 'act',
      actions: 'reply.actions.map(action, action.id)',
      exits: {
        done: [
          {
            when: "answer.outcomes.exists(outcome, outcome.kind != 'denied')",
            to: 'batch_ready',
            set: {},
          },
          again,
        ],
      },
    },
    batch_ready: {
      kind: 'extend',
      point: 'batch_ready',
      side: 'after',
      object: '{}',
      exits: { passed: [again] },
    },
    finish: { kind: 'finish', exits: { vetoed: [again] } },
    fail_cannot_fit: { kind: 'fail', reason: 'veto', cause: 'cannot-fit' },
    fail_blocked: { kind: 'fail', reason: "'nobody'" },
  },
}

/** A graph that judges, retries with a bound, and runs a body over a list. */
export const TRIAGE = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: [{ to: 'each', set: {} }] } },
    each: {
      kind: 'map',
      over: 'items',
      join: 'settle',
      limit: null,
      body: {
        start: 'kind',
        vars: {},
        nodes: {
          kind: {
            kind: 'choice',
            exits: {
              evaluated: [
                { when: "item.kind == 'bug'", to: 'repro', set: {} },
                { to: 'answer', set: {} },
              ],
            },
          },
          repro: {
            kind: 'agent',
            definition: "'repro'",
            exits: {
              reported: [{ to: 'repro', set: {}, back: { max: 3, exhausted: 'gave_up' } }],
              failed: [{ to: 'gave_up', set: {} }],
            },
          },
          answer: {
            kind: 'chat',
            exits: { reply: [{ to: 'done', set: {} }], failed: [{ to: 'gave_up', set: {} }] },
          },
          done: { kind: 'return', value: 'item' },
          gave_up: { kind: 'raise', reason: "'gave up'" },
        },
      },
      exits: { done: [{ to: 'finish', set: {} }] },
    },
    finish: { kind: 'finish', exits: { vetoed: [{ to: 'finish', set: {}, back: 'budget' }] } },
  },
}
