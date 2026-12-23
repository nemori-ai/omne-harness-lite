import type { ClientLine, FailedLine, PlacedLine, RefusedLine } from '@omne-harness/assets'
import {
  conflictSays,
  memberName,
  type Aside,
  type Failure,
  type Member,
  type PluginManifest,
  type SideName,
} from '@omne-harness/plugin-protocol'
import { named, placedOf, rivals, type KnownPoint, type PluginHeld } from './effect.ts'

type Spot = Readonly<{ point: string; key: string; id?: string }>

/** What one connected client last told of this plugin; `state` is null when it told nothing of it. */
export type ClientTold = Readonly<{
  client: string
  state: 'loaded' | 'failed' | 'held' | 'waiting' | null
  reason: string | null
  refused?: readonly RefusedLine[]
  failed?: readonly FailedLine[]
  notCarried?: readonly Spot[]
}>

/** How the server stands with the version the tenant holds; `state` is null when it has not taken it up yet, `unread` when that cannot be read now. A loaded one tells the optional points of the generation in effect, the optional members it set aside, and the optional points of a generation of the same version being loaded over it (`next`). */
export type ServerTold = Readonly<{
  state: 'loading' | 'loaded' | 'failed' | 'waiting' | 'held' | 'unread' | null
  reason: string | null
  present?: readonly string[]
  aside?: readonly Aside[]
  next?: readonly string[]
}>

export type PluginPlacementInput = Readonly<{
  name: string
  manifest: PluginManifest
  enabled: boolean
  held: readonly PluginHeld[]
  /** The connected clients; null when they cannot be read now. */
  clients: readonly ClientTold[] | null
  server: ServerTold | null
  /** The points the trees tell of now, for the titles a person sees them called. */
  points?: readonly KnownPoint[]
  /** What the server loader kept of this one, newest first; nothing told is not the same as none. */
  failures?: readonly Failure[]
}>

export type PluginPlacement = Readonly<{
  places: readonly PlacedLine[]
  clients: readonly ClientLine[] | null
  advice: string | null
  failures?: readonly FailedLine[]
}>

const failedOf = ({ member, moment, when, says }: Failure): FailedLine => ({
  at: memberName({ ...member, id: member.id === '' ? null : member.id }),
  moment,
  when,
  says,
})

const STOPPED =
  'stopped: the app did not come up twice in a row with this one wanted. It runs without it. Publish a new version, or disable it.'

function toldBy({ client, state, reason, refused, failed }: ClientTold): ClientLine {
  const says =
    state === null
      ? 'not loaded yet'
      : state === 'loaded'
        ? `loaded${reason === null ? '' : `: ${reason}`}`
        : state === 'held'
          ? STOPPED
          : state === 'waiting'
            ? `waits for ${reason ?? 'what it lacks'}: it loads by itself when that is there`
            : `failed: ${reason ?? 'no reason was told'}`
  const lines = refused === undefined || refused.length === 0 ? {} : { refused }
  const wentWrong = failed === undefined || failed.length === 0 ? {} : { failed }
  return { label: `${client}, connected`, says, ...lines, ...wentWrong }
}

type Standing = Readonly<{ standing: string; says: string; broke?: true }>

const IN_EFFECT: Standing = { standing: 'in effect', says: '' }

const carries = (client: ClientTold, { point, key, id }: Member): boolean =>
  !(client.notCarried ?? []).some(
    spot => spot.point === point && spot.key === key && spot.id === id,
  )

function clientStanding(clients: readonly ClientTold[] | null, member: Member): Standing {
  if (clients === null) return { standing: 'not known', says: 'the clients cannot be read now' }
  if (clients.length === 0) return { standing: 'not known', says: 'no client is connected to say' }
  const carrying = clients.filter(client => client.state !== null && carries(client, member))
  const failed = carrying.find(client => client.state === 'failed')
  if (failed !== undefined)
    return {
      standing: 'not in effect',
      says: `the client could not load it: ${failed.reason ?? 'no reason was told'}`,
      broke: true,
    }
  if (carrying.some(client => client.state === 'held'))
    return { standing: 'not in effect', says: 'the app stopped loading it' }
  if (carrying.some(client => client.state === 'waiting'))
    return { standing: 'not in effect', says: 'the client waits for what it lacks' }
  if (carrying.some(client => client.state === 'loaded')) return IN_EFFECT
  if (clients.some(client => client.state === null))
    return { standing: 'not known', says: 'a client has not loaded it yet' }
  return { standing: 'not known', says: 'no connected client carries this point' }
}

const waitsFor = (point: string): Standing => ({
  standing: 'waiting',
  says: `waits for point ${point}, which another plugin declares: the rest of this plugin is in effect, and this one is put by itself once that point is there`,
})

const LOADING: Standing = { standing: 'not known', says: 'the server is loading it' }

function optionalStanding(server: ServerTold, member: Member): Standing {
  const set = server.aside?.find(
    each => each.point === member.point && each.key === member.key && each.id === (member.id ?? ''),
  )
  if (set !== undefined)
    return {
      standing: 'not in effect',
      says: `the server could not put this one, and the rest of this plugin is in effect: ${set.reason}`,
      broke: true,
    }
  const now = (server.present ?? []).includes(member.point)
  if (server.next !== undefined && now !== server.next.includes(member.point)) return LOADING
  return now ? IN_EFFECT : waitsFor(member.point)
}

function serverStanding(server: ServerTold | null, member: Member): Standing {
  if (server === null)
    return {
      standing: 'not in effect',
      says: 'the server side does not load plugins in this build',
    }
  switch (server.state) {
    case null:
      return { standing: 'not known', says: 'the server has not loaded it yet' }
    case 'unread':
      return { standing: 'not known', says: 'the server cannot be read now' }
    case 'loading':
      return LOADING
    case 'loaded':
      return member.optional === true ? optionalStanding(server, member) : IN_EFFECT
    case 'failed':
      return {
        standing: 'not in effect',
        says: `the server could not load it: ${server.reason ?? 'no reason was told'}`,
        broke: true,
      }
    case 'waiting':
      return {
        standing: 'not in effect',
        says: `the server waits for ${server.reason ?? 'what it lacks'}: it loads by itself when that is there`,
      }
    case 'held':
      return {
        standing: 'not in effect',
        says: 'the server stopped loading it: it went down twice in a row while loading it or in calls of it. Publish a new version, or disable it and enable it again.',
      }
  }
}

function standingOf(input: PluginPlacementInput, side: SideName, member: Member): Standing {
  if (!input.enabled) return { standing: 'not in effect', says: 'it is disabled' }
  return side === 'server'
    ? serverStanding(input.server, member)
    : clientStanding(input.clients, member)
}

/** Where a held plugin is placed and whether each place is in effect, from its manifest and what each side told. */
export function pluginPlacement(input: PluginPlacementInput): PluginPlacement {
  let broke = false
  const lines = placedOf(input.manifest).map((placed): PlacedLine => {
    const { point, key, id } = placed.member
    const { side } = placed
    const where = {
      point,
      key,
      ...(id !== undefined && { id }),
      side,
      code: 'module' in placed.member,
    }
    const [rival] = input.enabled ? rivals(input.name, placed, input.held) : []
    if (rival !== undefined) return { ...where, standing: 'conflict', says: conflictSays(rival) }
    const { standing, says, broke: fault } = standingOf(input, side, placed.member)
    broke ||= fault === true
    return { ...where, standing, says }
  })
  const places = named(lines, placedOf(input.manifest), input.points ?? [])
  return {
    places,
    clients: input.clients === null ? null : input.clients.map(toldBy),
    advice: broke ? 'Fix the file and publish again, or disable it.' : null,
    ...(input.failures !== undefined && { failures: input.failures.map(failedOf) }),
  }
}
