import {
  REPRESENTATION_OWNER,
  type Holder,
  type NewRow,
  type Representation,
  type Staging,
} from '@omne-harness/media-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  hold,
  insert,
  isLive,
  keysWhere,
  load,
  pointed,
  released,
  representationOf,
  save,
  type Row,
  type Stored,
  type SqlPort,
} from './rows.ts'
import { PARTICIPANT, PROTOCOL, SCRIPTS, type ScriptName } from './schema.ts'

const ok = (value: unknown) => ({ ok: value })
const failure = (kind: string, extra: object = {}) => ({ failure: { kind, ...extra } })
const fresh = (input: NewRow): Stored => ({
  key: input.key,
  tenant: input.tenant,
  storage: input.storage,
  state: 'uploading',
  mediaType: input.mediaType,
  bytes: input.bytes,
  digest: null,
  facts: null,
  write: null,
  nextSequence: 0,
  received: 0,
  parts: [],
  expiresAt: input.expiresAt,
  ...(input.name === undefined ? {} : { name: input.name }),
})

/** The commands come from this member's own index adapter, so their shape is not parsed again here. */
const RUN: Record<ScriptName, (port: SqlPort, command: never) => unknown> = {
  insertUploading(port, input: NewRow) {
    if (input.upload !== null) {
      const known = pointed(port, input.upload)
      if (known !== null && known.state !== 'deleting') return failure('exists', { row: known })
      port.execute('INSERT OR REPLACE INTO md_uploads (upload, key) VALUES (?, ?)', [
        input.upload,
        input.key,
      ])
    }
    insert(port, fresh(input))
    return ok(null)
  },
  attachWrite(port, input: { key: string; write: string }) {
    const row = load(port, input.key)
    if (row?.state !== 'uploading') return failure('not-uploading')
    save(port, { ...row, write: input.write })
    return ok(null)
  },
  advance(port, input: { key: string; sequence: number; digest: string; bytes: number }) {
    const row = load(port, input.key)
    if (row?.state !== 'uploading' || row.nextSequence !== input.sequence) return failure('stale')
    const nextSequence = row.nextSequence + 1
    save(port, {
      ...row,
      parts: [...row.parts, input.digest],
      received: row.received + input.bytes,
      nextSequence,
    })
    return ok({ nextSequence })
  },
  stageOrMerge(port, staging: Staging) {
    const row = load(port, staging.key)
    if (row?.state !== 'uploading') return failure('not-uploading')
    const [live] = keysWhere(
      port,
      "digest = ? AND media_type = ? AND state IN ('staged', 'held')",
      [staging.digest, staging.mediaType],
    )
    const found = live === undefined ? null : load(port, live)
    if (found !== null) {
      const { name = row.name } = found
      const twin: Row = name === undefined ? found : { ...found, name }
      if (twin.name !== found.name) save(port, twin)
      save(port, { ...row, state: 'deleting' })
      port.execute('UPDATE md_uploads SET key = ? WHERE key = ?', [twin.key, row.key])
      return ok({
        kind: 'merged',
        row: staging.holder === null ? twin : hold(port, twin, staging.holder),
      })
    }
    const staged: Row = {
      ...row,
      state: 'staged',
      mediaType: staging.mediaType,
      bytes: staging.bytes,
      digest: staging.digest,
      facts: staging.facts,
      expiresAt: staging.expiresAt,
    }
    save(port, staged)
    return ok({
      kind: 'staged',
      row: staging.holder === null ? staged : hold(port, staged, staging.holder),
    })
  },
  holdIfLive(port, input: { key: string; holder: Holder }) {
    const row = load(port, input.key)
    return isLive(row) ? ok(hold(port, row, input.holder)) : failure('not-live')
  },
  markDeleting(port, input: { key: string }) {
    const row = load(port, input.key)
    if (row?.state !== 'uploading') return ok({ marked: false })
    save(port, { ...row, state: 'deleting' })
    return ok({ marked: true })
  },
  markDeletingIfExpired(port, input: { now: string; limit: number }) {
    const due = keysWhere(
      port,
      "state IN ('uploading', 'staged') AND expires_at <= ? ORDER BY expires_at LIMIT ?",
      [Date.parse(input.now), input.limit],
    )
    return ok(
      due.flatMap(key => {
        const marked: Row = { ...(load(port, key) as Row), state: 'deleting' }
        save(port, marked)
        return [marked, ...released(port, key, REPRESENTATION_OWNER)]
      }),
    )
  },
  dropRow(port, input: { key: string }) {
    if (load(port, input.key)?.state !== 'deleting') return ok(null)
    for (const table of ['md_objects', 'md_holds', 'md_uploads', 'md_representations'])
      port.execute(`DELETE FROM ${table} WHERE key = ?`, [input.key])
    return ok(null)
  },
  recordRepresentation(port, input: { key: string; representation: Representation }) {
    if (!isLive(load(port, input.key))) return failure('not-live')
    const { definition } = input.representation
    const first = representationOf(port, input.key, definition)
    if (first !== null) return ok(first)
    port.execute(
      'INSERT INTO md_representations (key, definition, revision, record) VALUES (?, ?, ?, ?)',
      [input.key, definition.name, definition.revision, JSON.stringify(input.representation)],
    )
    return ok(input.representation)
  },
}

export default {
  participant: PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    const script = facts['script'] as ScriptName
    if (!SCRIPTS.includes(script)) return { kind: 'failed', diagnostic: 'unknown_media_script' }
    return {
      kind: 'participated',
      response: RUN[script](port, facts['command'] as never) as JsonValue,
    }
  },
} satisfies ParticipantModule
