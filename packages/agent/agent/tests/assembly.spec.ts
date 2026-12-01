import { expect, it } from 'vitest'
import { createTestAgentDependencies } from '@omne-harness/agent/testing'
import { failure, ok, seed, tenantA } from './journal-support.ts'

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
  const opened = seed(first.controls.journal)
  const read = { principal: 'alice', tenant: tenantA, execution: opened.execution }
  ok(await first.dependencies.journal.output.read({ ...read, after: null, limit: 10 }))
  expect(
    failure(await second.dependencies.journal.output.read({ ...read, after: null, limit: 10 }))
      .kind,
  ).toBe('denied')
  expect(first.controls.journal.view(opened.execution, tenantA)?.revision).toBe(
    opened.receipt.revision,
  )
})
