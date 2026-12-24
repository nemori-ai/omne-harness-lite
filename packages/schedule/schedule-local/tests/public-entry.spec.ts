import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-local')

it('exports calculation and management storage factories', () => {
  const root = rootEntry as Record<string, unknown>
  expect(typeof root['createScheduleCalculationWorker']).toBe('function')
  expect(typeof root['createScheduleManagementSqlBackend']).toBe('function')
  expect(typeof root['scheduleManagementSqlMaterials']).toBe('function')
  expect(typeof root['createScheduleLocalApplication']).toBe('function')
})
