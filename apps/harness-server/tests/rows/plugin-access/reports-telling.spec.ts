import { describe, expect, it } from 'vitest'
import { createPluginReports } from '@omne-harness/plugin-access'
import { tellingReports } from '../../../src/rows/plugin-access/reports-service.ts'

describe('the reports of the clients, with their changes told', () => {
  it('tells the tenant when a present client reports and when it leaves, not when a report is not kept, and nobody once the watch ended', () => {
    const { reports, watch } = tellingReports(createPluginReports({ perTenant: 4 }))
    const told: string[] = []
    const end = watch(tenant => void told.push(tenant))
    expect(reports.record('t1', 'c1', {} as never)).toBe('absent')
    expect(told).toEqual([])
    const leave = reports.present('t1', 'c1')
    expect(reports.record('t1', 'c1', {} as never)).toBe('kept')
    expect(told).toEqual(['t1'])
    expect(reports.reportsOf('t1')).toHaveLength(1)
    leave()
    expect(told).toEqual(['t1', 't1'])
    expect(reports.reportsOf('t1')).toEqual([])
    end()
    reports.present('t2', 'c2')
    reports.record('t2', 'c2', {} as never)
    expect(told).toEqual(['t1', 't1'])
  })
})
