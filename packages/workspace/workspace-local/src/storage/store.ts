import { randomUUID } from 'node:crypto'
import type { StoreAnswer, StoreRead, WorkspaceStore } from '@omne-harness/workspace'
import { soleReply, type JsonValue, type SqlStorage } from '@omne-harness/sql-contract'
import type { ReadName } from './read.ts'
import { DOMAIN, HANDLER, PARTICIPANT, PROTOCOL, type ScriptName } from './schema.ts'

/** The storage combination the workspace domain is registered under. */
export type WorkspaceBinding = Readonly<{ combinationVersion: string; manifestDigest: string }>

export type WorkspaceSqlOptions = Readonly<{
  storage: SqlStorage
  /** The binding now. Null: the domain cannot be written to. */
  bind(): Promise<WorkspaceBinding | null>
}>

/** Work on a source is done for whoever lands there, so it waits in the share of the source. */
const shareOf = (command: object): string =>
  'tenant' in command
    ? String(command.tenant)
    : 'source' in command
      ? String(command.source)
      : 'landings'

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

/** The repository over SQL. The storage does not recall a commit: each script is idempotent on its own operation records. */
export function createSqlWorkspaceStore(options: WorkspaceSqlOptions): WorkspaceStore {
  async function commit<T>(
    script: ScriptName,
    command: object,
    share: string,
  ): Promise<StoreAnswer<T>> {
    try {
      const binding = await options.bind()
      if (binding === null) return { kind: 'rolled-back', said: 'the domain cannot be written to' }
      const answer = soleReply(
        await options.storage.commit(
          {
            identity: {
              ...DOMAIN,
              operation: `workspace.${script}`,
              protocolVersion: '2',
              operationKey: randomUUID(),
              recall: 'never',
            },
            ...binding,
            commands: [{ participant: PARTICIPANT, facts: { script, command: json(command) } }],
          },
          { share },
        ),
      )
      if (answer.kind === 'replied') return { kind: 'committed', value: answer.response as T }
      if (answer.kind === 'unknown') return { kind: 'unknown' }
      return { kind: 'rolled-back', said: answer.said, lasting: answer.lasting }
    } catch {
      return { kind: 'unknown' }
    }
  }

  /** `of` is what it is asked about, and whose share of the queue it waits in: a tenant, or an instance. */
  const read = <T>(name: ReadName, of: string, ...rest: string[]) => ask<T>(name, of, [of, ...rest])
  const ofAll = <T>(name: ReadName, ...args: string[]) => ask<T>(name, name, args)

  async function ask<T>(
    name: ReadName,
    share: string,
    args: readonly string[],
  ): Promise<StoreRead<T>> {
    try {
      if ((await options.bind()) === null) return { kind: 'unavailable' }
      const requestKey = randomUUID()
      const result = await options.storage.read(
        {
          domain: DOMAIN,
          handler: HANDLER,
          protocol: PROTOCOL,
          requestKey,
          input: { read: name, args },
        },
        { share },
      )
      if (result.kind !== 'read' || result.requestKey !== requestKey) return { kind: 'unavailable' }
      return { kind: 'read', value: result.output as T }
    } catch {
      return { kind: 'unavailable' }
    }
  }

  return {
    register: command => commit('register', command, command.tenant),
    associate: command => commit('associate', command, command.tenant),
    dissociate: command => commit('dissociate', command, command.tenant),
    govern: command => commit('govern', command, command.tenant),
    setRulesReach: command => commit('set-rules-reach', command, command.tenant),
    destroy: command => commit('destroy', command, command.tenant),
    adopt: command => commit('adopt', command, command.tenant),
    recordChange: command => commit('record-change', command, command.tenant),
    noteUnrecorded: command => commit('note-unrecorded', command, command.tenant),
    onCopies: (script, command) => commit(script, command, shareOf(command)),
    state: (tenant, workspace) => read('state', tenant, workspace),
    memberships: tenant => read('memberships', tenant),
    operation: (tenant, operation) => read('operation', tenant, operation),
    sourceRevision: (tenant, workspace) => read('source-revision', tenant, workspace),
    adoption: (tenant, key) => read('adoption', tenant, key),
    change: (tenant, id, atMs) => read('change', tenant, id, String(atMs)),
    changes: ({ instance, after, limit, atMs }) =>
      read('changes', instance, String(after), String(limit), String(atMs)),
    changesFrom: (instance, atMs) => read('changes-from', instance, String(atMs)),
    copy: copy => read('copy', copy),
    copiesIn: workspace => read('copies-in', workspace),
    copiesLaidOut: limit => ofAll('copies-laid-out', String(limit)),
    copiesFor: (tenant, line) => read('copies-for', tenant, line),
    sourceAt: source => read('source-at', source),
    landings: (source, before, limit) =>
      read('landings', source, String(before ?? Number.MAX_SAFE_INTEGER), String(limit)),
    landing: landing => read('landing', landing),
    keptOver: (atMs, limit) => ofAll('kept-over', String(atMs), String(limit)),
    landingsDue: (atMs, limit) => ofAll('landings-due', String(atMs), String(limit)),
    landingsSorted: (tenant, line) => read('landings-sorted', tenant, line),
    tellingsOwed: limit => ofAll('tellings-owed', String(limit)),
  }
}
