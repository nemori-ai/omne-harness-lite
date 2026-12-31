import { describe, expect, it } from 'vitest'
import type { AgentAccessOperation } from '@omne-harness/agent-contract'
import type { SessionAccessOperation } from '@omne-harness/session-contract'
import {
  AGENT_POLICY,
  SESSION_POLICY,
  type PolicyCell,
  type PolicyRow,
  type PrincipalColumn,
} from '../../../src/rows/authorization/index.ts'

type Golden = readonly [login: string, work: string, system: string]

const COLUMNS: readonly PrincipalColumn[] = ['login', 'work', 'system']

const D = 'deny'
const M = 'member'
const NOT_MEMBER_ROW: Golden = [D, D, D]
const WORK_ONLY: Golden = [D, M, D]
const BOTH: Golden = [M, M, D]
// A work principal may read another session of its own tenant here, and only here (#1427 C9).
const TENANT_READ: Golden = [M, 'member reach tenant', D]

const SESSION_GOLDEN = {
  accept: [
    'member [routed ordinary|card-decision]',
    'member [routed business]',
    'matrix session-input [routed ordinary]',
  ],
  startRun: WORK_ONLY,
  claim: WORK_ONLY,
  reload: BOTH,
  recordMessage: WORK_ONLY,
  preserveResult: WORK_ONLY,
  completeConsumption: WORK_ONLY,
  completeExternalConsumption: WORK_ONLY,
  bindExternalCall: WORK_ONLY,
  commitDerived: WORK_ONLY,
  release: WORK_ONLY,
  control: BOTH,
  finishRun: WORK_ONLY,
  create: [M, D, 'matrix session-create'],
  completeInitialization: NOT_MEMBER_ROW,
  change: [
    'member [declaration permission-assignment|permission-mode|collaboration-mode|environment-mode|workspace|model|loop|title|pinned|declaration|context-registration|context-step-commit|recovery-input]',
    'member [declaration authorization-expression|permission-assignment|workspace|loop|declaration]',
    D,
  ],
  setResident: [M, D, D],
  recordCommand: [M, D, D],
  requestCompaction: BOTH,
  startCompaction: WORK_ONLY,
  endCompaction: WORK_ONLY,
  noteHandoffLimit: WORK_ONLY,
  configureAutoArchive: [M, D, D],
  considerAutoArchive: WORK_ONLY,
  recordIdle: WORK_ONLY,
  addTodo: WORK_ONLY,
  markTodoComplete: WORK_ONLY,
  removeTodo: WORK_ONLY,
  listTodos: WORK_ONLY,
  interrupt: [M, D, 'matrix session-interrupt'],
  withdrawInput: [M, D, D],
  takeBackInput: [M, D, D],
  cancelRun: BOTH,
  stopCall: BOTH,
  retryRun: BOTH,
  freeze: WORK_ONLY,
  receive: [D, M, 'matrix scope-release-receive [fact scope-release]'],
  readWork: BOTH,
  readCurrentScope: WORK_ONLY,
  readWaiting: [M, D, D],
  readPending: [M, D, D],
  readWaitingCalls: [M, D, D],
  readInputFate: [M, D, 'matrix input-fate'],
  readBackgroundCalls: [M, M, D],
  resolveBackgroundCall: [M, M, D],
  readInput: WORK_ONLY,
  queryOperation: BOTH,
  readModelSelection: BOTH,
  queryControlOperation: BOTH,
  loadRecovery: WORK_ONLY,
  inspectIdle: WORK_ONLY,
  'history.begin': TENANT_READ,
  'history.next': TENANT_READ,
  'history.since': BOTH,
  'history.readEntry': BOTH,
  'history.readModelView': WORK_ONLY,
  'history.readCompactionInput': WORK_ONLY,
  'history.readCompactionContext': WORK_ONLY,
  'history.readAdoptedRequest': BOTH,
  pending: [D, M, 'matrix pending-sessions'],
  'directory.list': [M, M, 'matrix session-directory'],
  references: [D, D, 'matrix resident-references'],
  releasedScopes: [D, D, 'matrix released-scopes'],
} as const satisfies Readonly<Record<SessionAccessOperation, Golden>>

const AGENT_GOLDEN = {
  invoke: WORK_ONLY,
  resume: WORK_ONLY,
  submit: WORK_ONLY,
  control: WORK_ONLY,
  read: NOT_MEMBER_ROW,
  events: NOT_MEMBER_ROW,
  acknowledge: NOT_MEMBER_ROW,
  takeover: WORK_ONLY,
  observe: [M, D, D],
  resolve: WORK_ONLY,
  connect: [M, D, D],
  reserve: WORK_ONLY,
  publish: [D, D, 'matrix agent-instance-publish'],
  withdraw: [D, D, 'matrix agent-instance-withdraw'],
  quiesce: [D, D, 'matrix agent-instance-quiesce'],
  query: WORK_ONLY,
  load: WORK_ONLY,
  reconcile: NOT_MEMBER_ROW,
  detach: WORK_ONLY,
  'record-terminal-observation': NOT_MEMBER_ROW,
  'receive-result': WORK_ONLY,
  'read-message-handoff': WORK_ONLY,
  'record-message-handoff': NOT_MEMBER_ROW,
  'exclude-message-handoff': NOT_MEMBER_ROW,
  settle: NOT_MEMBER_ROW,
  'migrate-cancellation': NOT_MEMBER_ROW,
  'compaction.admit': WORK_ONLY,
  'compaction.inspect': WORK_ONLY,
  'compaction.cancel': WORK_ONLY,
  'compaction.acknowledge': WORK_ONLY,
} as const satisfies Readonly<Record<AgentAccessOperation, Golden>>

function describeCell(cell: PolicyCell): string {
  switch (cell.verdict) {
    case 'deny':
      return 'deny'
    case 'member':
    case 'matrix': {
      const head =
        cell.verdict === 'member'
          ? `member${cell.reach === undefined ? '' : ` reach ${cell.reach}`}`
          : `matrix ${cell.purpose}`
      if (cell.when === undefined) return head
      const kinds: readonly string[] = cell.when.kinds
      return `${head} [${cell.when.kind} ${kinds.join('|')}]`
    }
    default: {
      const _exhaustive: never = cell
      return String(_exhaustive)
    }
  }
}

function compare(
  name: string,
  table: Readonly<Record<string, PolicyRow>>,
  golden: Readonly<Record<string, Golden>>,
) {
  describe(`${name} table against the golden`, () => {
    it('has exactly the rows of the golden', () => {
      expect(Object.keys(table).toSorted()).toEqual(Object.keys(golden).toSorted())
    })

    it.each(Object.entries(golden))('judges %s cell by cell', (operation, expected) => {
      const row = table[operation]
      expect(row, operation).toBeDefined()
      const actual = COLUMNS.map(column => describeCell(row![column]))
      expect(actual, operation).toEqual([...expected])
    })
  })
}

compare('Session', SESSION_POLICY, SESSION_GOLDEN)
compare('Agent', AGENT_POLICY, AGENT_GOLDEN)

describe('the golden itself', () => {
  it('has the 55 Session rows and 30 Agent rows of the baseline enumerations', () => {
    expect(Object.keys(SESSION_GOLDEN)).toHaveLength(63)
    expect(Object.keys(AGENT_GOLDEN)).toHaveLength(30)
  })
})
