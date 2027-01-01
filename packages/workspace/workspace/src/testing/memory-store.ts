import type { Relation, RulesReach } from '@omne-harness/workspace-contract'
import type { Membership, StoreAnswer, StoreRead, WorkspaceStore } from '../store.ts'
import { changeRelation, destroyWorkspace, setRulesReach } from '../transactions/governance.ts'
import { associateInstance, dissociateInstance } from '../transactions/instances.ts'
import { registerWorkspace } from '../transactions/register.ts'
import { noteUnrecorded, recordChange } from '../transactions/changes.ts'
import { adoptSources } from '../transactions/sources.ts'
import { COPY_SCRIPTS } from '../transactions/copy-scripts.ts'
import { copyFactsIn, copyReads, noCopyFacts, type CopyFactsHeld } from './memory-copies.ts'
import type {
  AdoptionRecord,
  ChangeHead,
  ChangeRecord,
  InstanceRecord,
  OperationRecord,
  ReadingRecord,
  WorkspaceRecord,
  WorkspaceTxn,
} from '../txn.ts'

/** Every fact of the store. Plain data, so a transaction is a copy that replaces the original. */
export type WorkspaceFacts = {
  workspaces: Map<string, WorkspaceRecord>
  relations: Map<string, Relation>
  rulesEverywhere: Set<string>
  instances: Map<string, InstanceRecord>
  operations: Map<string, OperationRecord>
  sources: Map<string, number>
  readings: Map<string, ReadingRecord>
  adoptions: Map<string, AdoptionRecord>
  changes: Map<string, ChangeRecord>
  changeHeads: Map<string, ChangeHead>
  copies: CopyFactsHeld
}

export const emptyFacts = (): WorkspaceFacts => ({
  workspaces: new Map(),
  relations: new Map(),
  rulesEverywhere: new Set(),
  instances: new Map(),
  operations: new Map(),
  sources: new Map(),
  readings: new Map(),
  adoptions: new Map(),
  changes: new Map(),
  changeHeads: new Map(),
  copies: noCopyFacts(),
})

const pair = (left: string, right: string) => JSON.stringify([left, right])
const triple = (...parts: readonly (string | number)[]) => JSON.stringify(parts)

const NO_HEAD: ChangeHead = { latest: 0, forgotten: 0 }

/** Kept by position, so in the order they were recorded. */
const changesOf = (facts: WorkspaceFacts, instance: string) =>
  [...facts.changes.values()].filter(record => record.instance === instance)

const reachIn = (facts: WorkspaceFacts, workspace: string, tenant: string): RulesReach =>
  facts.rulesEverywhere.has(pair(workspace, tenant)) ? 'everywhere' : 'own-files'

export function memoryTxn(facts: WorkspaceFacts): WorkspaceTxn {
  const related = (workspace: string): string[] =>
    [...facts.relations.keys()].filter(key => (JSON.parse(key) as string[])[0] === workspace)
  const bump = (key: string) => void facts.sources.set(key, (facts.sources.get(key) ?? 0) + 1)
  const end = (key: string) => {
    facts.relations.delete(key)
    facts.rulesEverywhere.delete(key)
  }
  return {
    ...copyFactsIn(facts.copies, (workspace, tenant) =>
      facts.relations.has(pair(workspace, tenant)),
    ),
    operation: (tenant, operation) => facts.operations.get(pair(tenant, operation)) ?? null,
    insertOperation(record) {
      facts.operations.set(pair(record.tenant, record.operation), record)
    },
    forgetOperation(tenant, kind, value) {
      const given = JSON.stringify(value)
      for (const [key, record] of facts.operations)
        if (record.tenant === tenant && record.kind === kind)
          if (JSON.stringify(record.value) === given) facts.operations.delete(key)
    },
    workspace: workspace => facts.workspaces.get(workspace) ?? null,
    insertWorkspace(record) {
      facts.workspaces.set(record.workspace, record)
    },
    setRevision(workspace, revision) {
      facts.workspaces.set(workspace, { ...facts.workspaces.get(workspace)!, revision })
    },
    relation: (workspace, tenant) => facts.relations.get(pair(workspace, tenant)) ?? null,
    putRelation(workspace, tenant, relation) {
      facts.relations.set(pair(workspace, tenant), relation)
    },
    endRelation: (workspace, tenant) => end(pair(workspace, tenant)),
    endRelations: workspace => related(workspace).forEach(end),
    rulesReach: (workspace, tenant) => reachIn(facts, workspace, tenant),
    setRulesReach(workspace, tenant, rules) {
      if (rules === 'everywhere') facts.rulesEverywhere.add(pair(workspace, tenant))
      else facts.rulesEverywhere.delete(pair(workspace, tenant))
    },
    sourceRevision: (workspace, tenant) => facts.sources.get(pair(workspace, tenant)) ?? 0,
    bumpSource: (workspace, tenant) => bump(pair(workspace, tenant)),
    bumpSources: workspace => related(workspace).forEach(bump),
    latestReading: (workspace, tenant) =>
      [...facts.readings.values()]
        .filter(record => record.workspace === workspace && record.tenant === tenant)
        .reduce<ReadingRecord | null>(
          (latest, record) =>
            latest === null || record.revision > latest.revision ? record : latest,
          null,
        ),
    reading: (workspace, tenant, revision) =>
      facts.readings.get(triple(workspace, tenant, revision)) ?? null,
    insertReading(record) {
      facts.readings.set(triple(record.workspace, record.tenant, record.revision), record)
    },
    adoption: (tenant, key) => facts.adoptions.get(pair(tenant, key)) ?? null,
    insertAdoption(record) {
      facts.adoptions.set(pair(record.tenant, record.key), record)
    },
    instance: instance => facts.instances.get(instance) ?? null,
    occupant: (node, occupancy) =>
      [...facts.instances.values()].find(
        record =>
          record.state === 'active' && record.node === node && record.occupancy === occupancy,
      ) ?? null,
    insertInstance(record) {
      facts.instances.set(record.instance, record)
    },
    placeInstance(instance, at) {
      const record = facts.instances.get(instance)
      if (record !== undefined) facts.instances.set(instance, { ...record, ...at })
    },
    setInstanceState(instance, state) {
      facts.instances.set(instance, { ...facts.instances.get(instance)!, state })
    },
    dissociateInstances(workspace) {
      for (const record of facts.instances.values())
        if (record.workspace === workspace)
          facts.instances.set(record.instance, { ...record, state: 'dissociated' })
    },
    changeHead: instance => facts.changeHeads.get(instance) ?? NO_HEAD,
    change: (tenant, id) =>
      [...facts.changes.values()].find(record => record.tenant === tenant && record.id === id) ??
      null,
    insertChange(record) {
      const { instance, position } = record
      facts.changes.set(triple(instance, position), record)
      const { forgotten } = facts.changeHeads.get(instance) ?? NO_HEAD
      facts.changeHeads.set(instance, { latest: position, forgotten })
    },
    skipChange(instance, position) {
      facts.changeHeads.set(instance, { latest: position, forgotten: position })
    },
    forgetChanges(atMs, most) {
      const over = [...facts.changes.values()]
        .filter(record => record.expiresAtMs <= atMs)
        .sort((a, b) => a.expiresAtMs - b.expiresAtMs)
      for (const { instance, position } of over.slice(0, most)) {
        facts.changes.delete(triple(instance, position))
        const head = facts.changeHeads.get(instance) ?? NO_HEAD
        const forgotten = Math.max(head.forgotten, position)
        facts.changeHeads.set(instance, { ...head, forgotten })
      }
    },
  }
}

export type MemoryStore = WorkspaceStore &
  Readonly<{
    /** Decides what the next commits and reads answer. `lost` commits and then loses the receipt. */
    fail(mode: 'none' | 'rolled-back' | 'lost' | 'unreadable'): void
    /** Runs once before the next commit, after the caller has read: a change by someone else. */
    interleave(change: () => Promise<void>): void
  }>

export function createMemoryStore(): MemoryStore {
  let facts = emptyFacts()
  let mode: 'none' | 'rolled-back' | 'lost' | 'unreadable' = 'none'
  let pending: (() => Promise<void>) | null = null

  const copy = (): WorkspaceFacts => ({
    workspaces: new Map(facts.workspaces),
    relations: new Map(facts.relations),
    rulesEverywhere: new Set(facts.rulesEverywhere),
    instances: new Map(facts.instances),
    operations: new Map(facts.operations),
    sources: new Map(facts.sources),
    readings: new Map(facts.readings),
    adoptions: new Map(facts.adoptions),
    changes: new Map(facts.changes),
    changeHeads: new Map(facts.changeHeads),
    copies: noCopyFacts(facts.copies),
  })

  async function commit<C, R>(
    script: (txn: WorkspaceTxn, command: C) => R,
    command: C,
  ): Promise<StoreAnswer<R>> {
    if (pending !== null) {
      const change = pending
      pending = null
      await change()
    }
    if (mode === 'rolled-back') return { kind: 'rolled-back' }
    const next = copy()
    // The command crosses to the storage worker as data in the real store; here too.
    const value = script(memoryTxn(next), structuredClone(command))
    facts = next
    return mode === 'lost' ? { kind: 'unknown' } : { kind: 'committed', value }
  }

  function read<T>(value: () => T): StoreRead<T> {
    return mode === 'unreadable' ? { kind: 'unavailable' } : { kind: 'read', value: value() }
  }

  function membership(tenant: string, workspace: string): Membership | null {
    const record = facts.workspaces.get(workspace)
    const relation = facts.relations.get(pair(workspace, tenant))
    return record === undefined || relation === undefined
      ? null
      : { workspace: record, relation, rules: reachIn(facts, workspace, tenant) }
  }

  return {
    fail(next) {
      mode = next
    },
    interleave(change) {
      pending = change
    },
    register: command => commit(registerWorkspace, command),
    associate: command => commit(associateInstance, command),
    dissociate: command => commit(dissociateInstance, command),
    govern: command => commit(changeRelation, command),
    setRulesReach: command => commit(setRulesReach, command),
    destroy: command => commit(destroyWorkspace, command),
    adopt: command => commit(adoptSources, command),
    recordChange: command => commit(recordChange, command),
    noteUnrecorded: command => commit(noteUnrecorded, command),
    onCopies: (script, command) =>
      commit(COPY_SCRIPTS[script] as (txn: WorkspaceTxn, asked: typeof command) => never, command),
    ...copyReads(() => facts.copies, read),
    change: async (tenant, id, atMs) =>
      read(() => {
        const found = memoryTxn(facts).change(tenant, id)
        return found === null || found.expiresAtMs <= atMs ? null : found
      }),
    changes: async ({ instance, after, limit, atMs }) =>
      read(() => {
        const page = changesOf(facts, instance)
          .filter(record => record.position > after)
          .slice(0, limit)
        const over = page.filter(record => record.expiresAtMs <= atMs)
        const { latest, forgotten } = facts.changeHeads.get(instance) ?? NO_HEAD
        return {
          changes: page.filter(record => !over.includes(record)),
          position: page.at(-1)?.position ?? latest,
          latest,
          forgotten: Math.max(forgotten, ...over.map(record => record.position)),
        }
      }),
    changesFrom: async (instance, atMs) =>
      read(() => {
        const since = changesOf(facts, instance).filter(record => record.atMs >= atMs)
        const { latest } = facts.changeHeads.get(instance) ?? NO_HEAD
        return since.length === 0 ? latest : Math.min(...since.map(record => record.position)) - 1
      }),
    state: async (tenant, workspace) =>
      read(() => {
        const found = membership(tenant, workspace)
        if (found === null) return null
        const instances = [...facts.instances.values()].filter(
          record => record.workspace === workspace && record.state === 'active',
        )
        const { copies } = facts.copies
        const upward = (at: string): readonly string[] => {
          const copy = copies.get(at)
          const directory = copy?.directory ?? facts.instances.get(at)?.address
          const above = copy === undefined ? [] : upward(copy.origin.source)
          return directory === undefined ? above : [directory, ...above]
        }
        return {
          ...found,
          instances,
          copies: instances.flatMap(({ instance }) => {
            const copy = copies.get(instance)
            return copy === undefined
              ? []
              : [{ copy: copy.copy, directories: upward(copy.origin.source) }]
          }),
        }
      }),
    memberships: async tenant =>
      read(() =>
        [...facts.workspaces.keys()]
          .sort()
          .map(workspace => membership(tenant, workspace))
          .filter(found => found !== null),
      ),
    operation: async (tenant, operation) =>
      read(() => facts.operations.get(pair(tenant, operation)) ?? null),
    sourceRevision: async (tenant, workspace) =>
      read(() => facts.sources.get(pair(workspace, tenant)) ?? 0),
    adoption: async (tenant, key) =>
      read(() => {
        const adoption = facts.adoptions.get(pair(tenant, key))
        if (adoption === undefined) return null
        const { workspace, revision } = adoption
        const reading = facts.readings.get(triple(workspace, tenant, revision)) ?? null
        return { adoption, reading }
      }),
  }
}
