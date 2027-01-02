import type { Exchange, Job } from '@omne-harness/im-contract'
import type { Sending, ShownCard, Word, WriteCommand, WriteResult } from '@omne-harness/im'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'

/** One statement at a time, inside one transaction. */
export type SqlPort = Readonly<{ execute(sql: string, params: readonly SqlValue[]): QueryRows }>

const one = (port: SqlPort, sql: string, params: readonly SqlValue[]): SqlValue | undefined =>
  port.execute(`${sql} LIMIT 1`, params).rows[0]?.[0]

/** Whether something was written since this was decided, or it is there already. */
function standing(port: SqlPort, command: WriteCommand): Exclude<WriteResult, 'written'> | null {
  const { exchange, expects, sending, word, brief, unbriefs, job } = command
  if (exchange !== undefined) {
    const version = one(port, 'SELECT version FROM im_exchange WHERE id = ?', [exchange.id])
    if (Number(version ?? 0) !== exchange.version) return 'stale'
  }
  if (expects !== undefined) {
    const stands = one(port, 'SELECT exchange FROM im_key WHERE key = ?', [expects.key])
    if ((stands ?? null) !== expects.exchange) return 'stale'
  }
  if (sending !== undefined) {
    const revision = one(port, 'SELECT revision FROM im_sending WHERE id = ?', [sending.id])
    if (Number(revision ?? 0) !== sending.revision) return 'stale'
  }
  if (job !== undefined) {
    const revision = one(port, 'SELECT revision FROM im_job WHERE id = ?', [job.id])
    if (Number(revision ?? 0) !== job.revision) return 'stale'
  }
  const judged = brief ?? unbriefs
  if (judged !== undefined) {
    const version = one(port, 'SELECT version FROM im_brief WHERE id = ?', [judged.id])
    if (Number(version ?? 0) !== judged.version) return 'stale'
  }
  if (word === undefined) return null
  const known = 'SELECT 1 FROM im_message WHERE account = ? AND id = ?'
  return one(port, known, [word.account, word.id]) === undefined ? null : 'repeated'
}

function putExchange(port: SqlPort, exchange: Exchange, due: string | null): void {
  const next = { ...exchange, version: exchange.version + 1 }
  port.execute(
    'INSERT OR REPLACE INTO im_exchange (id, version, account, place, state, home, session, last_at, due, exchange) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      next.id,
      next.version,
      next.account,
      next.place.id,
      next.state,
      next.home?.kind ?? null,
      next.home?.session ?? null,
      next.lastAt,
      due,
      JSON.stringify(next),
    ],
  )
}

function putMessage(
  port: SqlPort,
  { account, id, exchange, at }: Pick<Word, 'account' | 'id' | 'exchange' | 'at'>,
  word: Word | null,
  ours: 0 | 1 = 0,
): void {
  port.execute(
    'INSERT OR REPLACE INTO im_message (account, id, exchange, no, ours, at, word) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [account, id, exchange, word?.no ?? 0, ours, at, word === null ? null : JSON.stringify(word)],
  )
}

function putSending(port: SqlPort, sending: Sending): void {
  const next = { ...sending, revision: sending.revision + 1 }
  port.execute(
    'INSERT OR REPLACE INTO im_sending (id, revision, due, sending) VALUES (?, ?, ?, ?)',
    [next.id, next.revision, next.due, JSON.stringify(next)],
  )
}

function putAccount(port: SqlPort, { id, note }: NonNullable<WriteCommand['account']>): void {
  port.execute('INSERT OR IGNORE INTO im_account (id) VALUES (?)', [id])
  if (note.cursor !== undefined)
    port.execute('UPDATE im_account SET cursor = ? WHERE id = ?', [note.cursor, id])
  if (note.standing !== undefined)
    port.execute('UPDATE im_account SET standing = ? WHERE id = ?', [
      note.standing === null ? null : JSON.stringify(note.standing),
      id,
    ])
  if (note.marks !== undefined)
    port.execute('UPDATE im_account SET marks = ? WHERE id = ?', [
      note.marks === null ? null : Number(note.marks),
      id,
    ])
}

const putCard = (port: SqlPort, card: ShownCard): void =>
  void port.execute(
    'INSERT OR REPLACE INTO im_card (mark, account, card, message, state, at, shown) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [card.mark, card.account, card.card, card.message, card.state, card.at, JSON.stringify(card)],
  )

function putJob(port: SqlPort, job: Job): void {
  const next = { ...job, revision: job.revision + 1 }
  port.execute(
    'INSERT OR REPLACE INTO im_job (id, revision, state, due, at, job) VALUES (?, ?, ?, ?, ?, ?)',
    [next.id, next.revision, next.state, next.due, next.at, JSON.stringify(next)],
  )
}

/** What a command says of who is answered in the name of the person, and from which conversation. */
function putBriefs(port: SqlPort, { brief, unbriefs, opened }: WriteCommand): void {
  if (brief !== undefined) {
    const next = { ...brief, version: brief.version + 1 }
    port.execute('INSERT OR REPLACE INTO im_brief (id, version, brief) VALUES (?, ?, ?)', [
      next.id,
      next.version,
      JSON.stringify(next),
    ])
  }
  if (unbriefs !== undefined) port.execute('DELETE FROM im_brief WHERE id = ?', [unbriefs.id])
  if (opened !== undefined)
    port.execute('INSERT OR REPLACE INTO im_opened (session, state, opened) VALUES (?, ?, ?)', [
      opened.session,
      opened.state,
      JSON.stringify(opened),
    ])
}

/** The one write. All of a command is put, or nothing is and it says why. */
export function applied(port: SqlPort, command: WriteCommand): WriteResult {
  const barred = standing(port, command)
  if (barred !== null) return barred
  const { exchange, keys = [], word, rewords, ours = [], forgets, sending, account } = command
  if (exchange !== undefined) putExchange(port, exchange, command.due ?? null)
  for (const key of keys)
    port.execute('INSERT OR REPLACE INTO im_key (key, exchange) VALUES (?, ?)', [
      key,
      exchange?.id ?? null,
    ])
  if (word !== undefined) putMessage(port, word, word.no > 0 ? word : null)
  if (rewords !== undefined) putMessage(port, rewords, rewords)
  for (const own of ours) putMessage(port, own, null, 1)
  if (forgets !== undefined)
    port.execute(
      'UPDATE im_message SET word = NULL WHERE exchange = ? AND no <= ? AND word IS NOT NULL',
      [forgets.exchange, forgets.upTo],
    )
  if (sending !== undefined) putSending(port, sending)
  if (account !== undefined) putAccount(port, account)
  if (command.card !== undefined) putCard(port, command.card)
  if (command.job !== undefined) putJob(port, command.job)
  putBriefs(port, command)
  for (const owed of command.owes ?? [])
    port.execute('INSERT OR IGNORE INTO im_owed (id, owed) VALUES (?, ?)', [
      owed.id,
      JSON.stringify(owed),
    ])
  for (const id of command.settled ?? []) port.execute('DELETE FROM im_owed WHERE id = ?', [id])
  return 'written'
}

/** Lets go of the ids of messages from before, and of ours whose fate is known. A word that is still kept keeps its own. */
export function forgotten(port: SqlPort, before: string): number {
  const old = 'im_message WHERE word IS NULL AND at < ?'
  const count = Number(one(port, `SELECT COUNT(*) FROM ${old}`, [before]) ?? 0)
  if (count > 0) port.execute(`DELETE FROM ${old}`, [before])
  port.execute("DELETE FROM im_sending WHERE due IS NULL AND json_extract(sending, '$.at') < ?", [
    before,
  ])
  port.execute("DELETE FROM im_card WHERE state = 'ended' AND at < ?", [before])
  port.execute("DELETE FROM im_job WHERE state = 'over' AND at < ?", [before])
  return count
}
