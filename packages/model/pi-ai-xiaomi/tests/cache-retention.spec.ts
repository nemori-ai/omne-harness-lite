import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { XIAOMI_RECORDS } from '../src/records.ts'

type Retention = {
  measuredAt: string
  rows: { model: string; id: string; status: number; read: number | null }[]
}

const FILE = new URL('./fixtures/observations/cache-retention.json', import.meta.url)

it('records each route’s measured cache lifetime and keeps the retention rows behind it', () => {
  const retention = JSON.parse(readFileSync(FILE, 'utf8')) as Retention
  expect(retention.measuredAt).toBe('2026-12-17')
  for (const record of XIAOMI_RECORDS) {
    const rows = retention.rows.filter(row => row.model === record.name && row.id.endsWith('-read'))
    expect(rows.length, record.name).toBeGreaterThan(0)
    const hits = rows.flatMap(row => {
      const match = /^g(\d+)-read$/u.exec(row.id)
      return match !== null && row.read !== null && row.read > 0 ? [Number(match[1])] : []
    })
    expect(hits.length, record.name).toBeGreaterThan(0)
    const lifetime = Math.max(...hits) * 60
    if (record.wire.cache.kind !== 'automatic') throw new Error('no automatic cache')
    expect(record.wire.cache.lifetime, record.name).toBe(String(lifetime))
    for (const row of rows) {
      const match = /^g(\d+)-read$/u.exec(row.id)
      if (match !== null && Number(match[1]) * 60 > lifetime) expect(row.read, row.id).toBe(0)
    }
  }
})
