import { packText } from '@omne-harness/sql-contract/worker'
import { readEntryText } from '../entry-codec.ts'
import { flattened, forkOf, type Flat } from './fork.ts'
import { readSharedBlob } from './shared-blobs.ts'
import {
  big,
  oneRow,
  packed,
  rowsOf,
  text,
  type Executor,
  type Row,
  type Scope,
} from './support.ts'

// The rows a fork reads under the name of its source, in the order a reader of them needs them.
// A session that keeps its own domain holds a copy: these rows are only appended, so a copy stays true.
export type PrefixRow =
  | Readonly<{
      t: 'view'
      session: string
      epoch: string
      seq: string
      entry: string
      bytes: string
      digest: string
      message: string
      shape: string
      provenance: string | null
    }>
  | Readonly<{
      t: 'entry'
      session: string
      position: string
      revision: string
      kind: string
      entry: string
      bytes: string
    }>
  | Readonly<{ t: 'pairing'; session: string; result: string; call: string | null }>
  | Readonly<{ t: 'blob'; digest: string; media: string; payload: string }>
  | Readonly<{
      t: 'fork'
      session: string
      source: string
      epoch: string
      upper: string
      position: string
      origin: string
    }>

export type PrefixPage = Readonly<{ rows: PrefixRow[]; last: string; done: boolean }>
export type PrefixRange = Readonly<{ epoch: string; upper: bigint; after: bigint }>
export type PrefixBudget = Readonly<{ rows: number; bytes: number }>

export class PrefixUnreadable extends Error {}

const COUNT = /^[1-9][0-9]*$/u
const sizeOf = (row: PrefixRow): number =>
  Object.values(row).reduce<number>(
    (sum, value) => sum + (typeof value === 'string' ? value.length : 4),
    16,
  )

function blobRows(port: Executor, tenant: string, digest: string, seen: Set<string>): PrefixRow[] {
  if (seen.has(digest)) return []
  seen.add(digest)
  const blob = readSharedBlob(port, tenant, digest)
  if (blob === null) throw new PrefixUnreadable(`the body ${digest} is not there`)
  return [{ t: 'blob', digest, media: blob.media, payload: blob.payload }]
}

function bodyOf(encoded: string): string | null {
  if (!encoded.includes('"messageBody"')) return null
  const { payload } = readEntryText(encoded)
  const body =
    payload.kind === 'object' ? payload.entries.find(item => item.key === 'messageBody') : undefined
  return body?.value.kind === 'string' ? body.value.value : null
}

function behind(port: Executor, tenant: string, owner: string, view: Row, seen: Set<string>) {
  const out: PrefixRow[] = []
  const message = text(view['message'])
  if (message.startsWith('sha256:')) out.push(...blobRows(port, tenant, message, seen))
  const position = text(view['entry'])
  if (!COUNT.test(position)) return out
  const entry = oneRow(
    port,
    'SELECT revision, kind, entry, bytes FROM sl_entry WHERE tenant = ? AND session = ? AND position = ? LIMIT 1',
    [tenant, owner, BigInt(position)],
  )
  if (entry === undefined) return out
  const encoded = packed(entry['entry'])
  const kind = text(entry['kind'])
  out.push({
    t: 'entry',
    session: owner,
    position,
    revision: String(entry['revision']),
    kind,
    entry: encoded,
    bytes: String(entry['bytes']),
  })
  const body = bodyOf(encoded)
  if (body !== null) out.push(...blobRows(port, tenant, body, seen))
  const paired = oneRow(
    port,
    'SELECT call_entry FROM sl_message_pairing WHERE tenant = ? AND session = ? AND result = ? LIMIT 1',
    [tenant, owner, position],
  )
  if (paired !== undefined)
    out.push({
      t: 'pairing',
      session: owner,
      result: position,
      call: paired['call_entry'] === null ? null : text(paired['call_entry']),
    })
  return out
}

function chainRow(port: Executor, scope: Scope): PrefixRow[] {
  const fork = forkOf(port, scope)
  if (fork === undefined) return []
  return [
    {
      t: 'fork',
      session: scope.session,
      source: fork.source,
      epoch: fork.epoch,
      upper: String(fork.upper),
      position: String(fork.position),
      origin: fork.origin,
    },
  ]
}

function pieceRows(port: Executor, tenant: string, piece: Flat, from: bigint, wanted: number) {
  const rows = rowsOf(
    port,
    `SELECT seq, entry, bytes, prefix_digest, message, shape,
      (SELECT p.provenance FROM sl_model_provenance p WHERE p.tenant = sl_model_view.tenant
        AND p.session = sl_model_view.session AND p.epoch = sl_model_view.epoch
        AND p.entry = sl_model_view.entry LIMIT 1) AS provenance
      FROM sl_model_view WHERE tenant = ? AND session = ? AND epoch = ? AND seq > ? AND seq <= ?
      ORDER BY seq LIMIT ?`,
    [tenant, piece.session, piece.epoch, from, piece.upto, BigInt(wanted)],
  )
  if (BigInt(rows.length) < piece.upto - from && rows.length < wanted)
    throw new PrefixUnreadable(`rows of the view under ${piece.session} are not there`)
  return rows
}

/** One page of what a fork at `upper` of the view of `scope` reads under names other than its own. */
export function prefixPage(
  port: Executor,
  scope: Scope,
  range: PrefixRange,
  budget: PrefixBudget,
): PrefixPage {
  const { epoch, upper, after } = range
  const own = forkOf(port, scope)
  const ownerOf = (position: string): string =>
    own !== undefined && COUNT.test(position) && BigInt(position) <= own.position
      ? own.source
      : scope.session
  const seen = new Set<string>()
  const rows: PrefixRow[] = after === 0n ? chainRow(port, scope) : []
  let last = after
  let bytes = 0
  let above = 0n
  for (const piece of flattened(port, scope, epoch, upper)) {
    const from = last > above ? last : above
    above = piece.upto
    let wanted = budget.rows - Number(last - after)
    if (from >= piece.upto || wanted < 1) continue
    for (const view of pieceRows(port, scope.tenant, piece, from, wanted)) {
      const bundle: PrefixRow[] = [
        {
          t: 'view',
          session: piece.session,
          epoch: piece.epoch,
          seq: String(view['seq']),
          entry: text(view['entry']),
          bytes: String(view['bytes']),
          digest: text(view['prefix_digest']),
          message: text(view['message']),
          shape: text(view['shape']),
          provenance: view['provenance'] === null ? null : text(view['provenance']),
        },
        ...behind(port, scope.tenant, ownerOf(text(view['entry'])), view, seen),
      ]
      const size = bundle.reduce((sum, row) => sum + sizeOf(row), 0)
      if (last > after && bytes + size > budget.bytes)
        return { rows, last: String(last), done: false }
      rows.push(...bundle)
      bytes += size
      last = big(view['seq'])
      wanted -= 1
    }
  }
  return { rows, last: String(last), done: last >= upper }
}

const INSERTS: Readonly<Record<Exclude<PrefixRow['t'], 'blob'>, string>> = {
  view: 'INSERT OR IGNORE INTO sl_model_view (tenant, session, epoch, seq, entry, bytes, prefix_digest, message, shape) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  entry:
    'INSERT OR IGNORE INTO sl_entry (tenant, session, position, revision, kind, entry, bytes) VALUES (?, ?, ?, ?, ?, ?, ?)',
  pairing:
    'INSERT OR IGNORE INTO sl_message_pairing (tenant, session, result, call_entry) VALUES (?, ?, ?, ?)',
  fork: 'INSERT OR IGNORE INTO sl_fork (tenant, session, src_session, src_epoch, upper, position, origin) VALUES (?, ?, ?, ?, ?, ?, ?)',
}

/** Writes rows of a prefix where its fork reads them; a row already there is left as it is. The
 *  bodies are not written here: the owner of the table they are kept in takes them. */
export function writePrefixRows(port: Executor, tenant: string, rows: readonly PrefixRow[]): void {
  for (const row of rows) {
    switch (row.t) {
      case 'view':
        port.execute(INSERTS.view, [
          tenant,
          row.session,
          row.epoch,
          BigInt(row.seq),
          row.entry,
          BigInt(row.bytes),
          row.digest,
          row.message,
          row.shape,
        ])
        if (row.provenance !== null)
          port.execute(
            'INSERT OR IGNORE INTO sl_model_provenance (tenant, session, epoch, entry, provenance) VALUES (?, ?, ?, ?, ?)',
            [tenant, row.session, row.epoch, row.entry, row.provenance],
          )
        break
      case 'entry':
        port.execute(INSERTS.entry, [
          tenant,
          row.session,
          BigInt(row.position),
          BigInt(row.revision),
          row.kind,
          packText(row.entry),
          BigInt(row.bytes),
        ])
        break
      case 'pairing':
        port.execute(INSERTS.pairing, [tenant, row.session, row.result, row.call])
        break
      case 'blob':
        break
      case 'fork':
        port.execute(INSERTS.fork, [
          tenant,
          row.session,
          row.source,
          row.epoch,
          BigInt(row.upper),
          BigInt(row.position),
          row.origin,
        ])
        break
    }
  }
}
