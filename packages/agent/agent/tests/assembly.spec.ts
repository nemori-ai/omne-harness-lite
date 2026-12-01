import { expect, it } from 'vitest'
import { createTestAgentDependencies } from '@omne-harness/agent/testing'
import { failure, load, ok, open, tenantA } from './journal-support.ts'

it('assembles all 20 dependencies with registration null', () => {
  const { dependencies, durability } = createTestAgentDependencies<string>()
  expect(durability).toBe('none')
  expect(Object.keys(dependencies).sort()).toEqual([
    'access',
    'admission',
    'adoptions',
    'cards',
    'clock',
    'compaction',
    'compactionInputs',
    'conditions',
    'entries',
    'extensions',
    'handoff',
    'journal',
    'materials',
    'models',
    'reads',
    'received',
    'registration',
    'requests',
    'selection',
    'tools',
  ])
  expect(dependencies.registration).toBeNull()
  for (const [key, value] of Object.entries(dependencies)) {
    if (key !== 'registration') expect(value, key).toBeTypeOf('object')
  }
})

it('gives the Journal options to the memory Journal and shares no state between two calls', async () => {
  const first = createTestAgentDependencies<string>({ journal: { participants: ['message'] } })
  const second = createTestAgentDependencies<string>()
  expect([...first.dependencies.journal.capabilities.participants]).toEqual(['message'])
  const opened = await open(first.dependencies.journal)
  ok(
    await first.dependencies.journal.load({
      principal: 'alice',
      tenant: tenantA,
      execution: opened.execution,
    }),
  )
  expect(
    failure(
      await second.dependencies.journal.load({
        principal: 'alice',
        tenant: tenantA,
        execution: opened.execution,
      }),
    ).kind,
  ).toBe('denied')
  expect((await load(first.dependencies.journal, opened.execution)).revision).toBe(
    opened.receipt.revision,
  )
})
