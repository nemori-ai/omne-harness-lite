import type {
  DrbAttachedBody,
  DrbPlaceBody,
  DrbProtocol,
  DrbRefusalBody,
  DrbSeenBody,
} from '@omne-harness/drb-protocol'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { followChanges } from './changes.ts'
import { failedText, readOnce, type Reading } from './reading.ts'
import { attachRefusalText, reasonText, unfitText } from './reasons.ts'
import { unended } from './words.ts'

type Client = ClientOf<DrbProtocol>
type Ref = DrbPlaceBody['ref']

export type AttachedResource =
  | Readonly<{ kind: 'workspace'; workspace: string; instance: string }>
  | Readonly<{ kind: 'drb'; drb: string }>
/** One workspace attached to a session. `key`: the same whether or not it is marked for reading only. */
export type AttachedPlace = Readonly<{
  key: string
  ref: Ref
  at: Readonly<{ workspace: string; instance: string; subdirectory: string | null }> | null
  name: string
  readonly: boolean
  writable: boolean
  brought: Readonly<{ drb: string; title: string }> | null
  standing:
    | Readonly<{ kind: 'usable'; directory: string }>
    | Readonly<{ kind: 'unusable' | 'unread'; reason: string }>
}>
export type AttachedMark = Readonly<{
  mark: string
  name: string
  directories: readonly string[]
  attached: boolean
  ref: Ref | null
  why: string | null
  instead: string | null
}>
export type AttachedHere = Readonly<{
  seen: DrbSeenBody
  drb: DrbAttachedBody['drb']
  places: readonly AttachedPlace[]
  held: readonly AttachedMark[]
}>
type OnPlace = Readonly<{ place: Readonly<{ key: string; ref: Ref }> }>
export type AttachedChange =
  | Readonly<{ kind: 'attach' | 'replace'; resource: AttachedResource }>
  | (Readonly<{ kind: 'detach' | 'make-main' }> & OnPlace)
  | (Readonly<{ kind: 'set-read-only'; readonly: boolean }> & OnPlace)
export type AttachedAsked = Readonly<{
  request: string
  seen: DrbSeenBody
  change: AttachedChange
  way: 'together' | 'copy' | null
  frees: readonly string[]
}>
export type AttachedStill = Readonly<{
  place: string
  marked: string
  why: string | null
  instead: string | null
}>
type Now = Readonly<{ here?: AttachedHere }>
export type AttachedAnswer =
  | (Readonly<{ kind: 'done'; unfinished: readonly string[]; still: readonly AttachedStill[] }> &
      Now)
  | (Readonly<{ kind: 'changed' }> & Now)
  | (Readonly<{ kind: 'shared'; sessions: readonly string[] }> & Now)
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused'; text: string }>

/** One of those a new session starts with: a workspace, only a directory of it when it says so, or a DRB. */
export type AttachedItem =
  | Readonly<{
      workspace: string
      instance: string
      name: string
      subdirectory?: string
      readonly?: true
    }>
  | Readonly<{ drb: string; name: string }>
export type AttachedRefusal = Readonly<{ at: number; reason: string; untold: boolean }>
export type AttachedTogether =
  | Readonly<{ kind: 'ready'; drb: string }>
  | Readonly<{ kind: 'refused'; places: readonly AttachedRefusal[]; text: string }>
  | Readonly<{ kind: 'unknown' }>

/** What is attached to a session and each change of it by a person, for whoever draws the session. */
export interface DrbAttached {
  read(
    tenant: string,
    session: string,
  ): Promise<
    | Readonly<{ kind: 'read'; here: AttachedHere }>
    | Readonly<{ kind: 'unreadable'; reason: string }>
  >
  change(tenant: string, session: string, asked: AttachedAsked): Promise<AttachedAnswer>
  forNew(
    tenant: string,
    createCallId: string,
    items: readonly AttachedItem[],
  ): Promise<AttachedTogether>
  watch(tenant: string, listener: () => void): () => void
  /** Whether the server takes several at one session; an older one knows only what a session selects. */
  several(): boolean
}

const ATTACHES = 6
const TOO_OLD = '这个服务端还不支持一个会话挂几个工作区'

const WORKSPACE = 'workspace'
const MOST_FREES = 512
const entriesOf = (scope: JsonValue | undefined) => (scope?.kind === 'object' ? scope.entries : [])

function textIn(scope: JsonValue | undefined, name: string): string | null {
  const value = entriesOf(scope).find(({ key }) => key === name)?.value
  return value?.kind === 'string' ? value.value : null
}

function keyOf({ kind, identity, scope }: Ref): string {
  const bare = entriesOf(scope)
    .filter(({ key }) => key !== 'readonly')
    .map(({ key, value }) => `${JSON.stringify(key)}:${writeJsonText(value)}`)
    .sort()
  return JSON.stringify([kind, identity, bare])
}

function atOf({ kind, identity, scope }: Ref): AttachedPlace['at'] {
  const instance = textIn(scope, 'instance')
  return kind === WORKSPACE && instance !== null
    ? { workspace: identity, instance, subdirectory: textIn(scope, 'directory') }
    : null
}

function standingOf({ standing }: DrbPlaceBody): AttachedPlace['standing'] {
  if (standing.state === 'usable') return { kind: 'usable', directory: standing.directory }
  const kind = standing.state === 'unread' ? 'unread' : 'unusable'
  return { kind, reason: reasonText(standing.reason) }
}

const placeOf = (place: DrbPlaceBody): AttachedPlace => {
  const { ref, name, readonly, writable, brought } = place
  const standing = standingOf(place)
  return { key: keyOf(ref), ref, at: atOf(ref), name, readonly, writable, brought, standing }
}

const hereOf = ({ seen, drb, places, held }: DrbAttachedBody): AttachedHere => ({
  seen,
  drb,
  places: places.map(placeOf),
  held: held.map(({ ref = null, why = null, instead = null, ...mark }) => ({
    ...mark,
    ref,
    why,
    instead,
  })),
})

const textEntry = (key: string, value: string) =>
  ({ key, value: { kind: 'string', value } }) as const

const refOf = (resource: AttachedResource, subdirectory?: string): Ref =>
  resource.kind === 'drb'
    ? { kind: 'drb', identity: resource.drb }
    : {
        kind: WORKSPACE,
        identity: resource.workspace,
        scope: {
          kind: 'object',
          entries: [
            textEntry('instance', resource.instance),
            ...(subdirectory === undefined ? [] : [textEntry('directory', subdirectory)]),
          ],
        },
      }

const wantedOf = (item: AttachedItem) =>
  'drb' in item
    ? { what: refOf({ kind: 'drb', drb: item.drb }), readonly: false }
    : {
        what: refOf({ kind: 'workspace', ...item }, item.subdirectory),
        readonly: item.readonly === true,
      }

const notSentText = (reading: Reading<unknown>): string =>
  reading.kind === 'unreadable' && reading.reason === 'denied'
    ? '没有权限，或登录已失效'
    : unended(failedText(reading))

type Unfit = DrbRefusalBody &
  Readonly<{ places?: readonly (Pick<DrbRefusalBody, 'code' | 'reason'> & { at: number })[] }>

function togetherOf(reading: Reading<Readonly<{ drb: string }>>): AttachedTogether {
  if (reading.kind === 'read') return { kind: 'ready', drb: reading.value.drb }
  if (reading.kind === 'refused') {
    if (reading.outcome === 'no-change') {
      const { drb } = reading.body as Readonly<{ drb: string }>
      return { kind: 'ready', drb }
    }
    if (reading.outcome === 'unknown') return { kind: 'unknown' }
    const refusal = reading.body as Unfit | undefined
    const places = (refusal?.places ?? []).map(({ at, code, reason }) => ({
      at,
      reason: unfitText(code, reason),
      untold: code === 'cannot-be-told',
    }))
    return { kind: 'refused', places, text: attachRefusalText(refusal) }
  }
  if (reading.kind === 'unreadable' && reading.reason === 'uncertain') return { kind: 'unknown' }
  return { kind: 'refused', places: [], text: notSentText(reading) }
}

type Told = Readonly<{ attached: DrbAttachedBody | null }>
type Conflict = Told &
  (Readonly<{ kind: 'changed' }> | Readonly<{ kind: 'shared'; sessions: readonly string[] }>)
type Done = Told &
  Readonly<{
    unfinished: readonly string[]
    still: readonly Readonly<{ place: string; marked: string; why?: string; instead?: string }>[]
  }>

const nowOf = ({ attached }: Told): Now => (attached === null ? {} : { here: hereOf(attached) })

const doneOf = ({ unfinished, still, ...told }: Done): AttachedAnswer => ({
  kind: 'done',
  ...nowOf(told),
  unfinished,
  still: still.map(({ why = null, instead = null, place, marked }) => ({
    place,
    marked,
    why,
    instead,
  })),
})

/** What a change came to. One that never left, or that the server could not take, was not done; one nobody answered for may have been. */
function answerOf(reading: Reading<Done>): AttachedAnswer {
  if (reading.kind === 'read') return doneOf(reading.value)
  if (reading.kind === 'refused') {
    if (reading.outcome === 'unknown') return { kind: 'unknown' }
    if (reading.outcome === 'conflict') {
      const conflict = reading.body as Conflict
      return conflict.kind === 'shared'
        ? { kind: 'shared', sessions: conflict.sessions, ...nowOf(conflict) }
        : { kind: 'changed', ...nowOf(conflict) }
    }
    return { kind: 'refused', text: attachRefusalText(reading.body as DrbRefusalBody | undefined) }
  }
  if (reading.kind === 'unreadable' && reading.reason === 'uncertain') return { kind: 'unknown' }
  return { kind: 'refused', text: notSentText(reading) }
}

function sent(client: Client, base: Parameters<Client['detach']>[0], change: AttachedChange) {
  switch (change.kind) {
    case 'attach':
    case 'replace':
      return client[change.kind]({ ...base, readonly: false })
    case 'detach':
    case 'make-main':
      return client[change.kind](base)
    case 'set-read-only':
      return client['set-read-only']({ ...base, readonly: change.readonly })
  }
}

export function createAttached(
  client: Client,
  peerRevision: () => number | undefined = () => undefined,
): DrbAttached {
  let isRefused = false
  /** An older server that did not say its revision refuses what it does not know. */
  function told<T>(reading: Reading<T>): Reading<T> {
    if (reading.kind === 'unreadable' && reading.reason === 'protocol-rejected') isRefused = true
    return reading
  }
  const several = (): boolean => {
    const peer = peerRevision()
    return peer === undefined ? !isRefused : peer >= ATTACHES
  }
  return {
    several,
    async read(tenant, session) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return { kind: 'unreadable', reason: '读不出当前账户' }
      const reading = told(
        await readOnce<Readonly<{ attached: DrbAttachedBody | null }>>(() =>
          client.attached({ tenant: owner, session }),
        ),
      )
      if (reading.kind !== 'read')
        return { kind: 'unreadable', reason: unended(failedText(reading)) }
      const { attached } = reading.value
      return attached === null
        ? { kind: 'unreadable', reason: '现在读不出' }
        : { kind: 'read', here: hereOf(attached) }
    },
    async change(tenant, session, { request, seen, change, way, frees }) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return { kind: 'refused', text: '读不出当前账户' }
      const base = {
        tenant: owner,
        session,
        controlId: request,
        seen,
        what: 'resource' in change ? refOf(change.resource) : change.place.ref,
        ...(way === null ? {} : { way }),
        ...(frees.length === 0 ? {} : { frees: frees.slice(0, MOST_FREES) }),
      }
      return answerOf(await readOnce<Done>(() => sent(client, base, change)))
    },
    async forNew(tenant, createCallId, items) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return { kind: 'refused', places: [], text: '读不出当前账户' }
      const places = items.map(wantedOf)
      const reading = told<Readonly<{ drb: string }>>(
        await readOnce(() => client['for-new-session']({ tenant: owner, createCallId, places })),
      )
      return several() ? togetherOf(reading) : { kind: 'refused', places: [], text: TOO_OLD }
    },
    watch(tenant, listener) {
      const owner = readTenantText(tenant)
      return owner === undefined ? () => undefined : followChanges(client, owner, listener)
    },
  }
}
