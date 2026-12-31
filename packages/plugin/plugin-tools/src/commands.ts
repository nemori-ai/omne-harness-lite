import { visible, type Registry, type Scope } from '@omne-harness/dynamis'
import {
  NONE_CONNECTED,
  clientCandidates,
  clientLentPorts,
  clientNames,
  clientPointLines,
  clientTreeLines,
  hostOf,
  partLines,
  uncarriedLines,
} from './client.ts'
import { exemplarShown, exemplarsOn, exemplarsUsingPoint, exemplarsUsingPort } from './exemplars.ts'
import type { ClientTree, ClientsNow, ExtensionSight, PointRules } from './port.ts'
import { lentPortPlace, type ShownPort } from './ports-shown.ts'
import type { ArgumentsOf, ExtensionPointsCommandName } from './protocol.ts'
import { PROTOCOL_KEY, protocolLines } from './protocol-shape.ts'
import { CANNOT_READ, TOOL, done, silent, wrong, type Answer } from './results.ts'
import type { TreeChange } from './revisions.ts'
import { placeLines, pointText, rulesOf } from './rules.ts'
import {
  serverForm,
  serverLentPorts,
  serverPointLines,
  serverPoints,
  serverTreeLines,
} from './server.ts'
import { columns, nearest, placeOf, scopeText, score, stateText } from './text.ts'

export type SightNow = Omit<ExtensionSight, 'clients'> & Readonly<{ clients(): ClientsNow }>

type Side = 'server' | 'client'
type Seen = Readonly<{
  server: Registry | 'unavailable'
  clients: readonly ClientTree[] | 'unavailable'
}>

/** What the port answers now. A read that throws has no basis: it is unavailable, never empty. */
function seen(sight: SightNow): Seen {
  const attempt = <T>(read: () => T): T | 'unavailable' => {
    try {
      return read()
    } catch {
      return 'unavailable'
    }
  }
  return { server: attempt(() => sight.server()), clients: attempt(() => sight.clients()) }
}

const wants = (asked: Side | undefined, side: Side): boolean =>
  asked === undefined || asked === side
const NO_CLIENT =
  'no client is connected now, so the points of the client are not listed and it may be one of them; publishing a member for a client point needs no connected client'
const NEITHER = 'neither extension tree can be read now'

const nearestOf = (asked: string, names: Iterable<string>): string => {
  const close = nearest(asked, names)
  return close.length === 0 ? '' : `; nearest: ${close.join(', ')}`
}

type Asked = Readonly<{ at: 'name' | 'under'; value: string; what: string }>

/** A name is not there only when every tree could be read; else it may be in the one that could not. */
function notFound({ at, value, what }: Asked, names: Iterable<string>, read: Seen): Answer {
  const close = nearestOf(value, names)
  const blind = read.server === 'unavailable' ? 'server' : 'client'
  if (read.server === 'unavailable' || read.clients === 'unavailable')
    return silent(
      `the ${blind} tree cannot be read now, and the other has no ${what} ${JSON.stringify(value)}${close}`,
    )
  const away = read.clients.length === 0 ? `; ${NO_CLIENT}` : ''
  return wrong(
    at,
    value,
    `there is no ${what} of that name now${close}; ${TOOL} tree lists every name${away}`,
  )
}

export type Handler<K extends ExtensionPointsCommandName> = (
  sight: SightNow,
  params: ArgumentsOf<K>['params'],
) => Answer

const tree: Handler<'tree'> = (sight, { side, under, depth }) => {
  const read = seen(sight)
  const lines: string[] = []
  let readable = 0
  let found = under === undefined
  const names: string[] = []
  if (wants(side, 'server')) {
    if (read.server === 'unavailable') lines.push(`server   ${CANNOT_READ}`)
    else {
      readable += 1
      const shown = serverTreeLines(read.server, sight.scope, under, depth)
      if (shown !== undefined) found = true
      lines.push(...(shown ?? []))
      names.push(...serverPoints(read.server, sight.scope).keys())
    }
  }
  if (wants(side, 'client')) {
    if (read.clients === 'unavailable') lines.push(`client   ${CANNOT_READ}`)
    else {
      readable += 1
      if (read.clients.length === 0) lines.push(NONE_CONNECTED)
      for (const client of read.clients) {
        const shown = clientTreeLines(client, under, depth)
        if (shown !== undefined) found = true
        lines.push(...(shown ?? []))
        names.push(...clientNames(client))
      }
      if (under === undefined) lines.push(...uncarriedLines(read.clients))
    }
  }
  if (readable === 0) return silent(NEITHER)
  if (!found)
    return notFound(
      { at: 'under', value: under as string, what: 'host, point or part' },
      names,
      read,
    )
  return done('tree', lines, sight.revisions.current())
}

const FIND_LIMIT = 20
const MORE_HOSTS = 8
const WALK =
  'Walk the tree instead: tree with depth 1 lists the hosts; then tree with under set to one of them.'

const find: Handler<'find'> = (sight, { query, side, limit = FIND_LIMIT }) => {
  const read = seen(sight)
  const lines: string[] = []
  const rows = new Map<string, Readonly<{ text: string; cells: readonly string[] }>>()
  let readable = 0
  if (wants(side, 'server')) {
    if (read.server === 'unavailable') lines.push(`server   ${CANNOT_READ}`)
    else {
      readable += 1
      for (const [name, contract] of serverPoints(read.server, sight.scope))
        rows.set(name, {
          text: pointText(name, contract.summary, rulesOf(contract)),
          cells: ['point', contract.summary, '', 'server'],
        })
      for (const ex of exemplarsOn(read.server, sight.scope))
        rows.set(`exemplar:${ex.name}`, {
          text: [ex.name, ex.title, ex.summary, ...ex.points, ...ex.ports].join(' '),
          cells: [
            'exemplar',
            `${ex.title} — ${ex.summary}`,
            'export, with OmneExtensions among your tools',
            'server',
          ],
        })
      for (const cat of sight.categories?.() ?? [])
        rows.set(`category:${cat.category}`, {
          text: [cat.category, cat.title, cat.summary, cat.when ?? ''].join(' '),
          cells: [
            'category',
            `${cat.title} — ${cat.when ?? cat.summary}`,
            `help category=${cat.category}, with OmneExtensions among your tools`,
            'server',
          ],
        })
    }
  }
  if (wants(side, 'client')) {
    if (read.clients === 'unavailable') lines.push(`client   ${CANNOT_READ}`)
    else {
      readable += 1
      for (const [name, row] of clientCandidates(read.clients))
        if (!rows.has(name)) rows.set(name, row)
      for (const client of read.clients)
        for (const entry of client.entries ?? [])
          if (!rows.has(entry.name))
            rows.set(entry.name, {
              text: `${entry.name} ${entry.kind} ${entry.says}`,
              cells: ['handed', `${entry.kind} — ${entry.says.slice(0, 80)}`, '', 'client'],
            })
    }
  }
  if (readable === 0) return silent(NEITHER)
  const hits = [...rows]
    .map(([name, row]) => ({ name, row, score: score(query, row.text) }))
    .filter(hit => hit.score > 0)
    .sort((left, right) => right.score - left.score || (left.name < right.name ? -1 : 1))
  if (hits.length === 0) lines.push(`nothing matches "${query}".`, WALK)
  else {
    lines.push(...columns(hits.slice(0, limit).map(hit => [hit.name, ...hit.row.cells])))
    const rest = hits.slice(limit)
    const hosts = [...new Set(rest.map(hit => hostOf(hit.name)))].sort().slice(0, MORE_HOSTS)
    lines.push(
      rest.length === 0
        ? `${hits.length} found.`
        : `${rest.length} more match. Narrow the words, or walk the tree under: ${hosts.join(', ')}.`,
    )
  }
  return done('find', lines, sight.revisions.current())
}

/** One protocol the tenant can call, as its contract says it; one it cannot is not there, with the nearest it can. */
function protocolShown(sight: ExtensionSight, asked: string, name: string, major: number): Answer {
  const read = <T>(of: () => T): T | 'unavailable' => {
    try {
      return of()
    } catch {
      return 'unavailable'
    }
  }
  const shown = read(() => sight.protocol?.(name, major) ?? 'unavailable')
  if (shown === 'unavailable') return silent('the protocols cannot be read now')
  if (shown !== 'not-found') return done('show', protocolLines(shown), sight.revisions.current())
  const known = read(() => sight.protocols?.() ?? 'unavailable')
  const close = known === 'unavailable' ? '' : nearestOf(asked, known)
  return wrong(
    'name',
    asked,
    `this tenant can call no such protocol now${close}; ${TOOL} show access.protocols lists them`,
  )
}

function protocolsOf(sight: ExtensionSight): readonly string[] | undefined {
  try {
    const got = sight.protocols?.()
    return Array.isArray(got) ? got : undefined
  } catch {
    return undefined
  }
}

function serverShowOf(
  sight: ExtensionSight,
  server: Registry,
  exemplars: ReturnType<typeof exemplarsOn>,
  name: string,
) {
  const points = serverPoints(server, sight.scope)
  const contract = points.get(name)
  const names = [...points.keys()]
  if (contract === undefined) return { names, lines: undefined }
  const form = serverForm(server, name)
  const admission = sight.admission?.('server', name, rulesOf(contract), form)
  const titleOf = sight.memberTitle ?? (() => undefined)
  const lines = serverPointLines(
    server,
    contract,
    sight.scope,
    admission,
    titleOf,
    exemplarsUsingPoint(exemplars, name),
    protocolsOf(sight),
  )
  return { names, lines }
}

const show: Handler<'show'> = (sight, { name }) => {
  const protocol = PROTOCOL_KEY.exec(name)
  if (protocol !== null) return protocolShown(sight, name, protocol[1]!, Number(protocol[2]))
  const read = seen(sight)
  if (read.server === 'unavailable' && read.clients === 'unavailable') return silent(NEITHER)
  const blocks: string[][] = []
  const names: string[] = []
  const running = runtimeLines(sight, read, name)
  if (running !== undefined) return done('show', running, sight.revisions.current())
  const exemplars = exemplarsOn(read.server, sight.scope)
  if (read.server !== 'unavailable') {
    const serverShown = serverShowOf(sight, read.server, exemplars, name)
    if (serverShown.lines !== undefined) blocks.push(serverShown.lines)
    names.push(...serverShown.names)
  }
  if (read.clients !== 'unavailable') {
    const part = read.clients.flatMap(client =>
      client.parts.filter(one => one.name === name).map(one => partLines(client, one)),
    )[0]
    const owner = read.clients.find(client => client.points.some(one => one.name === name))
    const point = owner?.points.find(one => one.name === name)
    if (point !== undefined) {
      const admission =
        point.contract === undefined
          ? undefined
          : sight.admission?.('client', name, point.contract, point.form !== undefined)
      blocks.push(
        clientPointLines(
          point,
          owner?.handed,
          admission,
          owner?.ports,
          exemplarsUsingPoint(exemplars, name),
        ),
      )
    }
    if (part !== undefined) blocks.push(part)
    const handed = handedLines(read.clients, name)
    if (handed !== undefined) blocks.push(handed)
    names.push(...read.clients.flatMap(clientNames), ...read.clients.flatMap(handedNamesOf))
  }
  if (blocks.length === 0) {
    const bare = name.startsWith('exemplar:') ? name.slice('exemplar:'.length) : name
    const ex = exemplars.find(each => each.name === bare)
    if (ex !== undefined)
      return done('show', firstLook(exemplarShown(ex)), sight.revisions.current())
    const portShown = lentPortPlace(name, allLentPorts(sight, read))
    if (portShown !== undefined) {
      const portKey = name.slice('plugin.ports/'.length).split(/[/.]/u)[0] ?? ''
      const withEx = [...portShown, ...exemplarsUsingPort(exemplars, portKey)]
      return done('show', firstLook(withEx), sight.revisions.current())
    }
    const place = placeOfPoint(name, pointRules(sight, read))
    if (place !== undefined) return done('show', firstLook(place), sight.revisions.current())
    return notFound(
      { at: 'name', value: name, what: 'point, part or handed name' },
      [...names, ...exemplars.map(e => e.name)],
      read,
    )
  }
  return done('show', firstLook(blocks.flat()), sight.revisions.current())
}

function allLentPorts(sight: ExtensionSight, read: Seen): readonly ShownPort[] {
  const server = read.server === 'unavailable' ? [] : serverLentPorts(read.server, sight.scope)
  const client = read.clients === 'unavailable' ? [] : clientLentPorts(read.clients)
  return [...(typeof server === 'string' ? [] : server), ...client]
}

function pointRules(sight: ExtensionSight, read: Seen): ReadonlyMap<string, PointRules> {
  const rules = new Map<string, PointRules>()
  if (read.server !== 'unavailable')
    for (const [name, contract] of serverPoints(read.server, sight.scope))
      rules.set(name, rulesOf(contract))
  if (read.clients !== 'unavailable')
    for (const client of read.clients)
      for (const point of client.points)
        if (point.contract !== undefined && !rules.has(point.name))
          rules.set(point.name, point.contract)
  return rules
}

function placeOfPoint(
  asked: string,
  points: ReadonlyMap<string, PointRules>,
): string[] | undefined {
  const owner = [...points.keys()]
    .filter(point => asked.startsWith(`${point}/`) || asked.startsWith(`${point}.`))
    .sort((left, right) => right.length - left.length)[0]
  if (owner === undefined) return undefined
  const rest = asked.slice(owner.length + 1)
  const at = rest.split(rest.includes('/') ? '/' : '.').filter(step => step !== '')
  return placeLines(owner, points.get(owner) as PointRules, at)
}

const FIRST_LOOK_BYTES = 4096

const sizeOf = (line: string): number => new TextEncoder().encode(line).length

const PLACED_BYTES = 1024
const MORE_FIELDS = (left: number) =>
  `… ${String(left)} more lines. Ask for one place on its own: show the name of a field, or of a method, to read it whole.`
const MORE_PLACED = (left: number) =>
  `… ${String(left)} more placed now: tree with under set to this point lists every one.`

function cutTo(lines: readonly string[], room: number, more: (left: number) => string): string[] {
  const kept: string[] = []
  let size = 0
  for (const [index, line] of lines.entries()) {
    size += sizeOf(line) + 1
    if (size > room) return [...kept, more(lines.length - index)]
    kept.push(line)
  }
  return kept
}

const WHOLE = [
  /^plugins: /u,
  /^plugin\.json: /u,
  /^how to try one: /u,
  /^your code gives back: /u,
  /^a plugin asks for a port/u,
  /^its code then calls await ports/u,
]
const FIELDS = 'what a member is, to every field:'
const EXEMPLARS = 'exemplars using '
const WHOLE_BLOCKS = [EXEMPLARS, 'ports lent now']
const bytesOf = (lines: readonly string[]): number =>
  lines.reduce((sum, line) => sum + sizeOf(line) + 1, 0)

function exemplarsIn(told: readonly string[]): ReadonlySet<number> {
  const head = told.findIndex(line => line.startsWith(EXEMPLARS))
  if (head < 0) return new Set()
  const count = told.slice(head + 1).findIndex(line => !line.startsWith('  '))
  const to = count < 0 ? told.length : head + 1 + count
  return to === head + 1 ? new Set() : new Set(told.slice(head, to).map((_, index) => head + index))
}

function exemplarsByName(told: readonly string[]): readonly string[] {
  const [head = -1, ...rest] = exemplarsIn(told)
  if (head < 0) return told
  const names = rest.map(index => /^ {2}(\S+)/u.exec(told[index] ?? '')?.[1] ?? '')
  const using = (told[head] ?? '').replace(/( \(.*)?:?$/u, '')
  return told.toSpliced(
    head,
    rest.length + 1,
    `${using}, show one by its name: ${names.join(', ')}`,
  )
}

function cutRanks(told: readonly string[]): number[] {
  const copy = told.indexOf('a member, to copy:')
  let block: number | undefined
  return told.map((line, index) => {
    if (line === FIELDS) block = 2
    else if (WHOLE_BLOCKS.some(head => line.startsWith(head))) block = 0
    else if (!line.startsWith('  ')) block = undefined
    if (index < 2 || (copy >= 0 && index >= copy) || WHOLE.some(rule => rule.test(line))) return 0
    return block === 2 && line !== FIELDS ? 2 : (block ?? 1)
  })
}

function keptByRankWithin(
  told: readonly string[],
  rank: readonly number[],
  room: number,
): boolean[] {
  const keep = rank.map(each => each === 0)
  let left = room
  for (const tier of [1, 2])
    for (const [index, line] of told.entries()) {
      if (rank[index] !== tier) continue
      if (sizeOf(line) + 1 > left) {
        if (tier === 2) break
        continue
      }
      keep[index] = true
      left -= sizeOf(line) + 1
    }
  return keep
}

/** The first look at one entry, cut to one readable go: the head, whether plugins may put there, what code gives back, how to try one, the exemplars, the ports lent, and the member to copy stay whole; what is placed now has a share, less where those need it; the rest stays while it fits, the fields last, since each can be read on its own. Exemplars give way first where these do not fit: to their names, and with no room for those either, altogether. */
export function firstLook(lines: readonly string[]): readonly string[] {
  const at = lines.indexOf('now:')
  const told = at < 0 ? lines : lines.slice(0, at)
  const spare = FIRST_LOOK_BYTES - 160 - bytesOf([...staying(told), MORE_PLACED(lines.length)])
  const placed = at < 0 ? [] : cutTo(lines.slice(at), Math.min(PLACED_BYTES, spare), MORE_PLACED)
  const room = FIRST_LOOK_BYTES - 160 - bytesOf(placed)
  const shown = cutToRoom(told, room)
  const brief = exemplarsByName(told)
  const lost = brief !== told && !shown.some(line => line.startsWith(EXEMPLARS))
  if (!lost || bytesOf(wholeOf(brief, cutRanks(brief))) > room) return [...shown, ...placed]
  return [...cutToRoom(brief, room), ...placed]
}

const wholeOf = (told: readonly string[], rank: readonly number[]): readonly string[] =>
  told.filter((_, index) => rank[index] === 0)

/** What of the first look gives way to nothing: neither to the exemplars nor to what is placed now. */
function staying(told: readonly string[]): readonly string[] {
  const exemplars = exemplarsIn(told)
  return wholeOf(
    told,
    cutRanks(told).map((rank, index) => (exemplars.has(index) ? 1 : rank)),
  )
}

function cutToRoom(told: readonly string[], room: number): readonly string[] {
  if (bytesOf(told) <= room) return told
  const whole = (rank: readonly number[]) => wholeOf(told, rank)
  const roomiest = cutRanks(told)
  const giveWay = bytesOf(whole(roomiest)) <= room ? new Set<number>() : exemplarsIn(told)
  const rank = roomiest.map((each, index) => (giveWay.has(index) ? 1 : each))
  const left = room - bytesOf(whole(rank))
  if (left < 0) {
    const kept = cutTo(whole(rank), room - 120, () => '')
    const shown = kept.filter(line => line !== '')
    return [...shown, MORE_FIELDS(told.length - shown.length)]
  }
  const keep = keptByRankWithin(told, rank, left)
  const [heading = -1, ...exemplars] = giveWay
  if (keep[heading] !== true || !exemplars.some(index => keep[index]))
    for (const index of giveWay) keep[index] = false
  const first = keep.indexOf(false)
  const shown = told.filter((_, index) => keep[index])
  if (first >= 0)
    shown.splice(
      keep.slice(0, first).filter(Boolean).length,
      0,
      MORE_FIELDS(keep.filter(each => !each).length),
    )
  return shown
}

/** The head of a tree answers for the tree itself: how code runs there. `tree` prints these heads. */
function runtimeLines(sight: ExtensionSight, read: Seen, name: string): string[] | undefined {
  if (name === 'server') {
    const says = sight.serverRuntime?.()
    return says === undefined ? undefined : ['server', 'how code runs here', says]
  }
  if (read.clients === 'unavailable') return undefined
  const client = read.clients.find(one => one.client === name)
  if (client?.runtime === undefined) return undefined
  return [`client ${name}`, 'how code runs here', client.runtime]
}

const handedNamesOf = (client: ClientTree): readonly string[] =>
  (client.entries ?? []).map(entry => entry.name)

/** What one name handed to the code of a plugin is. A name handed without an entry says so, rather than nothing. */
function handedLines(clients: readonly ClientTree[], name: string): string[] | undefined {
  const described = clients.flatMap(client => client.entries ?? []).find(one => one.name === name)
  if (described !== undefined) return [`handed ${described.name}`, described.kind, described.says]
  const held = clients.some(client => (client.handed ?? []).includes(name))
  return held ? [`handed ${name}`, 'undescribed', 'whoever hands it says nothing of it'] : undefined
}

function changeRow(change: TreeChange, asker: Scope): string[] {
  const by = `${change.by} ${scopeText(change.scope, asker)}`
  const place = placeOf(change.point, change.key, change.id)
  if (change.kind === 'point')
    return change.sign === '+'
      ? [
          '  + point',
          change.point,
          change.side ?? '',
          `declared by ${by}`,
          `(show ${change.point} for its rules)`,
        ]
      : ['  - point', change.point, change.side ?? '', `declared by ${by}`]
  if (change.kind === 'placed')
    return change.sign === '+'
      ? ['  + placed', place, by, `[${stateText(change.after, change.detail)}]`]
      : ['  - placed', place, by, `[was ${stateText(change.before)}]`]
  return [
    '  ~ state',
    place,
    by,
    `${stateText(change.before)} → ${stateText(change.after, change.detail)}`,
  ]
}

const changes: Handler<'changes'> = (sight, { since }) => {
  const revision = sight.revisions.current()
  if (since === undefined)
    return done(
      'changes',
      [
        `now at ${revision}. Give since=<a revision you saw> to list what appeared, went away or changed state after it.`,
      ],
      revision,
    )
  const found = sight.revisions.since(since)
  if (found === 'unknown')
    return done(
      'changes',
      [
        `${since} is not known: it is from before this server started, or older than the revisions kept. The tree as it is now: use tree.`,
      ],
      revision,
    )
  const mine = found.filter(change => visible(change.scope, sight.scope))
  const rows = columns(mine.map(change => changeRow(change, sight.scope)))
  return done(
    'changes',
    [`since ${since}:`, ...(rows.length === 0 ? ['  nothing changed'] : rows)],
    revision,
  )
}

export type Reading = Exclude<ExtensionPointsCommandName, 'help'>
export const HANDLERS: { readonly [K in Reading]: Handler<K> } = { tree, find, show, changes }
