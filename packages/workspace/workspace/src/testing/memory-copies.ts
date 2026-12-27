import type { InstanceId } from '@omne-harness/workspace-contract'
import type { CopyRecords, KeptOver } from '../copy-store.ts'
import {
  landingDueMs,
  type CopyRecord,
  type CopyTxn,
  type LandingRecord,
  type OwedTelling,
  type SourceStanding,
  type WorkInHand,
} from '../copy-txn.ts'
import type { StoreRead } from '../store.ts'

export type CopyFactsHeld = Readonly<{
  copies: Map<string, CopyRecord>
  standings: Map<string, Readonly<{ standing: SourceStanding; dueMs: number | null }>>
  works: Map<string, WorkInHand>
  landings: Map<string, LandingRecord>
  tellings: Map<string, OwedTelling>
}>

export const noCopyFacts = (like?: CopyFactsHeld): CopyFactsHeld => ({
  copies: new Map(like?.copies),
  standings: new Map(like?.standings),
  works: new Map(like?.works),
  landings: new Map(like?.landings),
  tellings: new Map(like?.tellings),
})

const landingsOf = (facts: CopyFactsHeld, source: string) =>
  [...facts.landings.values()]
    .filter(record => record.source === source)
    .toSorted((one, other) => other.position - one.position)

export function copyFactsIn(
  facts: CopyFactsHeld,
  isRelated: (workspace: string, tenant: string) => boolean,
): CopyTxn {
  const open = () => [...facts.copies.values()].filter(({ state }) => state.kind !== 'closed')
  const put = (record: CopyRecord) => void facts.copies.set(record.copy, record)
  return {
    copy: copy => facts.copies.get(copy) ?? null,
    insertCopy: put,
    updateCopy: put,
    openCopiesOf: tenant =>
      open().filter(
        ({ origin, workspace }) => origin.tenant === tenant && isRelated(workspace, tenant),
      ).length,
    openCopiesIn: (workspace, askedBy) =>
      open()
        .filter(record => record.workspace === workspace)
        .map(({ copy, origin }) => ({
          copy,
          name: origin.tenant === askedBy ? origin.name : null,
        })),
    standing: source => facts.standings.get(source)?.standing ?? null,
    putStanding: (standing, dueMs) =>
      void facts.standings.set(standing.source, { standing, dueMs }),
    workInHand: source => facts.works.get(source) ?? null,
    putWork: work => void facts.works.set(work.source, work),
    endWork: source => void facts.works.delete(source),
    landing: landing => facts.landings.get(landing) ?? null,
    latestLanding: source => landingsOf(facts, source)[0]?.position ?? 0,
    insertLanding: record => void facts.landings.set(record.landing, record),
    updateLanding: record => void facts.landings.set(record.landing, record),
    forgetLanding: landing => void facts.landings.delete(landing),
    forgetCopy: copy => void facts.copies.delete(copy),
    telling: telling => facts.tellings.get(telling) ?? null,
    insertTelling: telling => void facts.tellings.set(telling.telling, telling),
    endTelling: telling => void facts.tellings.delete(telling),
  }
}

const closedUntil = ({ state }: CopyRecord): number =>
  state.kind === 'closed' ? state.keptUntilMs : Number.POSITIVE_INFINITY

function keptOverOf(
  landings: readonly LandingRecord[],
  copies: readonly CopyRecord[],
  atMs: number,
  limit: number,
): KeptOver {
  const later = [...landings.map(landingDueMs), ...copies.map(closedUntil)].filter(ms => ms > atMs)
  return {
    landings: landings.filter(each => landingDueMs(each) <= atMs).slice(0, limit),
    copies: copies.filter(each => closedUntil(each) <= atMs).slice(0, limit),
    nextMs: later.length === 0 ? null : Math.min(...later),
  }
}

export function copyReads(
  now: () => CopyFactsHeld,
  read: <T>(value: () => T) => StoreRead<T>,
): Omit<CopyRecords, 'onCopies'> {
  const records = (isWanted: (record: CopyRecord) => boolean) =>
    [...now().copies.values()].filter(isWanted)
  return {
    copy: async copy => read(() => now().copies.get(copy) ?? null),
    copiesIn: async workspace => read(() => records(record => record.workspace === workspace)),
    copiesLaidOut: async limit =>
      read(() => records(({ isCleared }) => !isCleared).slice(0, limit)),
    copiesFor: async (tenant, line) =>
      read(() => records(({ origin }) => origin.tenant === tenant && origin.line === line)),
    sourceAt: async source =>
      read(() => ({
        standing: now().standings.get(source)?.standing ?? null,
        work: now().works.get(source) ?? null,
      })),
    landings: async (source, before, limit) =>
      read(() =>
        landingsOf(now(), source)
          .filter(({ position }) => before === null || position < before)
          .slice(0, limit),
      ),
    landing: async landing => read(() => now().landings.get(landing) ?? null),
    keptOver: async (atMs, limit) =>
      read(() =>
        keptOverOf(
          [...now().landings.values()],
          records(
            ({ copy, isCleared, state }) =>
              isCleared &&
              state.kind === 'closed' &&
              records(({ origin }) => origin.source === copy).length === 0,
          ),
          atMs,
          limit,
        ),
      ),
    landingsDue: async (atMs, limit) =>
      read(() => {
        const all = [...now().standings]
          .flatMap(([source, { dueMs }]) =>
            dueMs === null ? [] : [{ source: source as InstanceId, dueMs }],
          )
          .toSorted((one, other) => one.dueMs - other.dueMs || (one.source < other.source ? -1 : 1))
        return {
          sources: all
            .filter(({ dueMs }) => dueMs <= atMs)
            .slice(0, limit)
            .map(({ source }) => source),
          nextMs: all.find(({ dueMs }) => dueMs > atMs)?.dueMs ?? null,
        }
      }),
    landingsSorted: async (tenant, line) =>
      read(() =>
        [...now().landings.values()].filter(
          ({ tenant: of, tangle }) =>
            of === tenant &&
            (tangle?.sorting.kind === 'asked' || tangle?.sorting.kind === 'not-sorted') &&
            tangle.sorting.line === line,
        ),
      ),
    tellingsOwed: async limit =>
      read(() =>
        [...now().tellings.values()]
          .toSorted(
            (one, other) => one.sinceMs - other.sinceMs || (one.telling < other.telling ? -1 : 1),
          )
          .slice(0, limit),
      ),
  }
}
