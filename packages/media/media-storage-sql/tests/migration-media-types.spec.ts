import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import mediaTypes from '../src/migration-media-types.ts'
import migration from '../src/migration.ts'
import { insert, load } from '../src/rows.ts'
import { portOf } from './in-process.ts'

const OLD = 'INSERT INTO md_objects (state, digest, expires_at, record, key) VALUES (?, ?, ?, ?, ?)'
const row = (key: string, mediaType: string, digest: string) => ({
  key,
  tenant: 'tenant-one',
  storage: 'local',
  state: 'held' as const,
  mediaType,
  bytes: 3,
  digest,
  facts: { kind: 'file' as const },
  write: null,
  nextSequence: 1,
  received: 3,
  parts: [],
  expiresAt: null,
})

it('rows kept before are of their own type after it: another type of the same bytes has room, the same type has not', () => {
  const port = portOf(new DatabaseSync(':memory:'))
  migration.up(port)
  const old = row('a', 'application/octet-stream', 'sha256:one')
  port.execute(OLD, [old.state, old.digest, null, JSON.stringify(old), old.key])
  const uploading = { ...row('u', 'image/png', ''), digest: null, state: 'uploading' as const }
  port.execute(OLD, [uploading.state, null, null, JSON.stringify(uploading), uploading.key])

  mediaTypes.up(port)
  expect(mediaTypes.verify(port)).toEqual({ kind: 'verified' })
  insert(port, row('b', 'text/plain', 'sha256:one'))
  expect(() => insert(port, row('c', 'application/octet-stream', 'sha256:one'))).toThrow(/UNIQUE/u)
  expect([load(port, 'a')?.mediaType, load(port, 'b')?.mediaType]).toEqual([
    'application/octet-stream',
    'text/plain',
  ])
})
