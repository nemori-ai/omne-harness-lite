import { DatabaseSync } from 'node:sqlite'
import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { filesUnder, textsIn } from './stored-texts.ts'

/**
 * What a stored column that names a session is about. `line`: the work of the session, so it is kept by the line of
 * work and goes on after a handoff. `session: <reason>`: this one session, and the reason it stays with it.
 */
export type Holds = 'line' | `session: ${string}`

const CARD: Holds = 'session: a card is answered in the session whose call asked for it'
const SENT: Holds =
  'session: the words as they were sent, with the session they led to then; whom they are for stands in the other columns'
const ASKED: Holds =
  'session: the session that took a DRB over, or whose attached workspaces were changed; the same request finds it again'
const CONSUMER: Holds = 'session: the call belongs to the session that made it'
const ATTEMPT: Holds =
  'session: one attempt of a run to come to its end, answered the same when it asks again; whose copy it lands is kept by the line'
const MADE_IN: Holds = 'session: provenance, the session it was made in'

/** The tables of the session log and of its executions, and the receipts of single writes: every row is of one session, whichever column names it. */
export const OF_ONE_SESSION = /^(?:er|sl|_sql)_/u

/** Each column outside those tables that names a session, as `<table>.<column>`: one that is a session id, holds one inside, or is made of one. */
export const SESSION_COLUMNS: Readonly<Record<string, Holds>> = {
  'al_versions.record': MADE_IN,
  'canvas_item.by_session': MADE_IN,
  'canvas_pile.by_session': MADE_IN,
  'canvas_pile_events.event': MADE_IN,
  'computer_windows.owner': 'session: the hold of a window, which lapses by itself',
  'dp_dispatches.dispatcher':
    'session: the call that waits for the report runs there, and a fork is made from it',
  'dp_dispatches.line': 'line',
  'dp_dispatches.record':
    'session: the dispatch whole, with the session it was made in and the one it made',
  'dp_dispatches.session':
    'session: the session a dispatch made; where its work went on is asked of its line',
  'drb_drbs.only_for':
    'session: a DRB made for one session alone; one that goes on with its work changes a copy of it',
  'drb_drbs.record': MADE_IN,
  'drb_intents.key': 'line',
  'drb_intents.record': 'line',
  'drb_outbox.record':
    'session: the session that is still to select what was made for it, and provenance',
  'drb_records.record': MADE_IN,
  'drb_requests.record': ASKED,
  'drb_requests.scope': ASKED,
  'drb_written.key': 'line',
  'drb_written.record': 'line',
  'gl_goals.examiner': 'session: the session that examines for a goal, which never hands off',
  'gl_goals.record':
    'session: places in the histories of the line, and where a reminder is first sent; whose goal it is stands in the key',
  'gl_goals.session': 'line',
  'gl_session_choices.session': 'line',
  'hi_pool_scoped_buckets_v2.session_key': CARD,
  'hi_requests_v2.session_ref': CARD,
  'hi_wait_preparations_v2.session_ref': CARD,
  'md_call.state': CONSUMER,
  'md_dispatch_fact.consumer_work': CONSUMER,
  'md_dispatch_fact.fact': CONSUMER,
  'md_chunk.body': 'session: the words of a model request as they were sent',
  'md_holds.work': 'session: the input that holds a medium stays in the history of its session',
  'nt_beats.recipient': 'line',
  'nt_ceilings.recipient': 'line',
  'nt_closed_scopes.record': 'line',
  'nt_closed_scopes.scope': 'line',
  'nt_destinations.recipient': 'line',
  'nt_destinations.record': 'line',
  'nt_focus.recipient': 'line',
  'nt_notifications.event_id': 'line',
  'nt_notifications.recipient': 'line',
  'nt_notifications.record': SENT,
  'nt_recipients.recipient': 'line',
  'nt_recipients.record': 'line',
  'nt_reminders.item': 'line',
  'nt_reminders.recipient': 'line',
  'nt_sends.event_id': 'line',
  'nt_sends.record': SENT,
  'nt_strategies.recipient': 'line',
  'nt_strategy_failures.recipient': 'line',
  'nt_subscriptions.recipient': 'line',
  'nt_subscriptions.record': 'line',
  'nt_subscriptions.scope': 'line',
  'nt_subscriptions_v2.recipient': 'line',
  'nt_subscriptions_v2.record': 'line',
  'nt_subscriptions_v2.scope': 'line',
  'nt_unit_members.event_id': 'line',
  'nt_unit_members.recipient': 'line',
  'nt_unit_members.unit': 'line',
  'nt_units.id': 'line',
  'nt_units.record': 'line',
  'plugin_chunks.key': 'line',
  'plugin_entries.key': 'line',
  'sc_definitions.definition': 'line',
  'sc_job_deliveries.delivery': 'line',
  'sc_job_events.event':
    'session: the session a slot ran in; where its work went on is asked of its line',
  'sc_jobs.job': 'session: the session a slot ran in; where its work went on is asked of its line',
  'sc_operations.binding': 'line',
  'sc_operations.recovery_scope': 'line',
  'sc_operations.result': 'line',
  'sc_outbox.event': 'line',
  'sc_revisions.record': 'line',
  'sc_schedules.author': 'line',
  'sc_schedules.record': 'line',
  'tl_record.record': CONSUMER,
  'ws_copies.line': 'line',
  'ws_file_changes.reference': MADE_IN,
  'ws_landing_sources.standing': ATTEMPT,
  'ws_landing_tellings.record': 'line',
  'ws_landings.record': 'line',
  'ws_operations.operation': ATTEMPT,
}

/** The tables that name no session. */
export const NO_SESSION: ReadonlySet<string> = new Set(
  `
  al_assets al_domain al_holdings al_summaries ca_candidates ca_current ca_outbox ca_snapshots
  ca_supply_acks ca_supply_materials ca_supply_probes ca_supply_runs ca_supply_sources ca_versions
  canvas_head cc_content cc_task computer_locks computer_sides computer_term computer_ways drb_adoptions
  drb_feeds drb_graph drb_holders drb_pending gc_contribution gc_definition gc_item gc_member
  gc_member_target gc_operation gc_scope gc_selected_definition gc_selected_target gc_sql_stage
  harness_schedule_quota hi_card_states_v2 hi_decisions_v2 hi_pool_request_buckets_v2
  hi_questions_v2 hi_request_readers_v2 hi_request_states_v2 hi_request_versions_v2
  hi_terminals_v2 hi_wait_active_v2 hi_wait_audience_v2 hi_wait_cards_v2 hi_wait_controls_v2
  hi_wait_implementations_v2 hi_wait_inbox_v2 hi_wait_pending_v2 hi_wait_receipts_v2 id_account
  id_account_preference id_create_receipt id_credential id_invitation id_login id_login_revocation
  id_membership id_membership_intent id_organization id_organization_profile
  id_standing_reservation id_tenant mcp_catalogs mcp_clients mcp_continuations mcp_grants
  mcp_occurrences mcp_pending mcp_subscriptions mcp_tasks md_dispatch md_objects md_operation md_part md_part_staged md_quota md_quota_message
  md_representations md_request md_uploads nt_counters nt_pulls sc_dispatch sc_job_notices
  sc_lapses sc_observations sc_receipts sc_sources sc_watch secret_revision st_catalog_terminals
  st_changes st_definitions st_governance_attempt st_governance_intent st_intent_source
  st_intent_source_plan st_intent_standing st_operations st_source_gate st_source_reservation
  st_states st_targets st_terminals tl_body_chunk tl_body_manifest tl_definition
  tl_definition_chunk tl_definition_use tl_domain tl_due tl_pending tl_usage
  ws_file_change_heads ws_instances ws_landing_works ws_relations ws_source_adoptions ws_source_readings
  ws_source_revisions ws_workspaces
`
    .trim()
    .split(/\s+/u),
)

const nameOf = ({ owner, id }: Readonly<{ owner: string; id: string }>) => `${owner} ${id}`

/** The columns of every table the migrations of the catalogue make, run in the order they require. */
export async function storedColumns(
  catalog: SqlMaterialCatalog,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const db = new DatabaseSync(':memory:')
  const port = {
    execute(sql: string, params: readonly unknown[]) {
      const statement = db.prepare(sql)
      statement.setReadBigInts(true)
      statement.setReturnArrays(true)
      const rows = statement.all(...(params as never[])) as unknown as (readonly never[])[]
      return { columns: [], rows, changes: 0n, lastInsertRowid: null }
    },
  }
  const left = new Map(catalog.migrations.map(migration => [nameOf(migration), migration]))
  try {
    while (left.size > 0) {
      const next = [...left].find(([, { requires }]) =>
        requires.every(ref => !left.has(nameOf(ref))),
      )
      if (next === undefined) throw new Error('the migrations require each other in a circle')
      const module = (await import(next[1].moduleUrl)) as { default: MigrationModule }
      module.default.up(port)
      left.delete(next[0])
    }
    return columnsOf(db)
  } finally {
    db.close()
  }
}

function columnsOf(db: DatabaseSync): ReadonlyMap<string, readonly string[]> {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
  return new Map(
    tables.map(({ name }) => [
      String(name),
      db
        .prepare(`SELECT name FROM pragma_table_info(?)`)
        .all(String(name))
        .map(column => String(column['name'])),
    ]),
  )
}

/** The columns of the storage, as `<table>.<column>`, that have one of these texts in some row. */
export function columnsHolding(storageRoot: string, texts: readonly string[]): string[] {
  const found = new Set<string>()
  for (const file of filesUnder(storageRoot, name => /\.(sqlite|db)$/u.test(name))) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      for (const table of columnsOf(db).keys())
        for (const row of db.prepare(`SELECT * FROM "${table}"`).iterate())
          for (const [column, value] of Object.entries(row))
            if (textsIn(value).some(held => texts.some(text => held.includes(text))))
              found.add(`${table}.${column}`)
    } finally {
      db.close()
    }
  }
  return [...found].sort()
}

/** What a handoff left against the register: columns nobody registered, and ones said to be kept by the line that hold the session that goes on. */
export function misfiled(
  storageRoot: string,
  { origin, successor }: Readonly<{ origin: string; successor: string }>,
) {
  const registered = (column: string) => OF_ONE_SESSION.test(column) || column in SESSION_COLUMNS
  return {
    unregistered: columnsHolding(storageRoot, [origin, successor]).filter(
      column => !registered(column),
    ),
    keptBySuccessor: columnsHolding(storageRoot, [successor]).filter(
      column => SESSION_COLUMNS[column] === 'line',
    ),
  }
}

export const FILED = { unregistered: [], keptBySuccessor: [] }
