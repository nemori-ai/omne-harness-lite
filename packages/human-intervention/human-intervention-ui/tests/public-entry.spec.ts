import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/human-intervention-ui')

it('根入口只给出卡的存放与四处视图', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CardsHub',
    'DecisionsPage',
    'InboxCards',
    'PendingBadge',
    'SessionCards',
  ])
})
