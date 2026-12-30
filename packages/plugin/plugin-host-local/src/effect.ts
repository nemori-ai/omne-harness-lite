import type { CodeMember, ImpactLine } from '@omne-harness/assets'
import {
  BACK_IN_EFFECT,
  ITEM_WAITS,
  PLUGIN_WAITS,
  judgeMember,
  membersOf,
  reasonText,
  type Member,
  type PluginManifest,
  type PointRules,
  type SideName,
} from '@omne-harness/plugin-protocol'
import { describe } from '@omne-harness/shape'
import { declaredPoints } from './declared-points.ts'

export type PluginHeld = Readonly<{ name: string; manifest: PluginManifest; enabled: boolean }>

export type KnownPoint = Readonly<{
  name: string
  side: SideName
  takes: 'data' | 'directory' | 'code' | null
  form?: true
  codeGives?: string
  when: 'running' | 'build' | null
  dataKeys?: readonly string[]
  rules?: PointRules
  closed?: Readonly<{ why: string; note: string }>
  title?: string
  keyTitles?: Readonly<Record<string, string>>
  /** `<version>.<revision>`, as the point is declared here. */
  version?: string
}>

export type PluginImpactInput = Readonly<{
  name: string
  change: 'publish' | 'enable' | 'disable' | 'remove'
  manifest: PluginManifest
  held: readonly PluginHeld[]
  points: readonly KnownPoint[]
  unknownSides?: readonly SideName[]
  serverLoads?: boolean
  lockedBy?: (point: string, key: string, id: string) => string | undefined
  files?: readonly string[]
  knownPorts?: Partial<Readonly<Record<SideName, readonly string[]>>>
  knownProtocols?: readonly string[]
}>

export type PluginImpact = Readonly<{
  lines: readonly ImpactLine[]
  loads: string | null
  advice: string | null
  code: readonly CodeMember[]
}>

type Placed = Readonly<{ side: SideName; member: Member }>

const WAYS = { data: 'data', directory: 'a directory', module: 'code' } as const
const wayOf = (member: Member): 'data' | 'directory' | 'code' =>
  'module' in member ? 'code' : 'directory' in member ? 'directory' : 'data'
const said = (way: 'data' | 'directory' | 'code'): string =>
  way === 'directory' ? WAYS.directory : way
function wrongWay(point: KnownPoint, member: Member): string | undefined {
  const { takes, name } = point
  const way = wayOf(member)
  if (takes === null || takes === way || (way === 'data' && point.form === true)) return undefined
  return `→ ${name} takes ${said(takes)}; this member gives ${said(way)}. OmneExtensionPoints show ${name} says what a member must give.`
}

export const placedOf = (manifest: PluginManifest): readonly Placed[] =>
  membersOf(manifest).map(({ side, member }) => ({ side, member }))

const same = (left: Placed, right: Placed): boolean =>
  left.side === right.side &&
  left.member.point === right.member.point &&
  left.member.key === right.member.key &&
  left.member.id === right.member.id

export function rivals(
  name: string,
  placed: Placed,
  held: readonly PluginHeld[],
): readonly string[] {
  return held
    .filter(other => other.enabled && other.name !== name)
    .filter(other => placedOf(other.manifest).some(theirs => same(theirs, placed)))
    .map(other => other.name)
}

function distance(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i += 1) {
    let before = row[0]!
    row[0] = i
    for (let j = 1; j <= right.length; j += 1) {
      const kept = row[j]!
      row[j] = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        before + (left[i - 1] === right[j - 1] ? 0 : 1),
      )
      before = kept
    }
  }
  return row[right.length]!
}

function nearest(name: string, known: readonly string[]): readonly string[] {
  const near = Math.max(2, Math.floor(name.length / 4))
  const tail = `-${name.replace(/^[^a-z0-9]+/iu, '')}`
  return known
    .map(each => ({ each, away: each.endsWith(tail) ? 0 : distance(name, each) }))
    .filter(({ away }) => away <= near)
    .sort((a, b) => a.away - b.away || (a.each < b.each ? -1 : 1))
    .slice(0, 3)
    .map(({ each }) => each)
}

function strayName(member: Member, point: KnownPoint): string | null {
  const data: unknown = 'data' in member ? member.data : undefined
  if (point.dataKeys === undefined || typeof data !== 'object' || data === null) return null
  const listed = point.dataKeys
  const stray = Array.isArray(data)
    ? undefined
    : Object.keys(data).find(key => !listed.includes(key))
  if (stray === undefined) return null
  const near = nearest(stray, listed)
  const hint = near.length === 0 ? '' : ` Nearest: ${near.join(', ')}.`
  return `→ ${stray} is not a name this point takes.${hint} OmneExtensionPoints show ${point.name} lists them. It would not be in effect.`
}

function memberMisfit(member: Member, point: KnownPoint): string | null {
  if (point.rules === undefined) return null
  const judged = judgeMember(
    { kind: 'point', rules: point.rules, form: point.form === true },
    member,
  )
  if (judged.kind !== 'not') return null
  if (judged.reason.kind !== 'misfit' && judged.reason.kind !== 'refused') return null
  return `→ ${reasonText(judged.reason)}. OmneExtensionPoints show ${point.name} says what a member of it is. It would not be in effect.`
}

function missingPath(member: Member, files: readonly string[] | undefined): string | null {
  if (files === undefined) return null
  if ('module' in member && !files.includes(member.module))
    return `→ module: the package has no file "${member.module}"; write that file in the directory or fix module. It would not load.`
  if (
    'directory' in member &&
    !files.some(path => path === member.directory || path.startsWith(`${member.directory}/`))
  )
    return `→ directory: the package has no directory "${member.directory}"; write it in the package or fix directory. It would not load.`
  return null
}

const PROTOCOL_NEED = /^[^/]+\/v[1-9][0-9]*$/u

function missingClientProtocol(input: PluginImpactInput, needed: string): string | null {
  const ownProtocols = (input.manifest.server?.members ?? []).map(member => member.key)
  if (ownProtocols.includes(needed)) return null
  if (input.knownProtocols === undefined || input.knownProtocols.includes(needed)) return null
  return `→ needs: protocol "${needed}" is not served on server. OmneExtensionPoints tree lists the served protocols. It would wait and not be in effect.`
}

function oneMissingNeed(
  input: PluginImpactInput,
  side: SideName,
  lent: readonly string[],
  needed: string,
): string | null {
  if (side === 'client' && PROTOCOL_NEED.test(needed)) return missingClientProtocol(input, needed)
  if (lent.includes(needed)) return null
  const listed = lent.length === 0 ? 'none' : lent.join(', ')
  return `→ needs: port "${needed}" is not lent on ${side} (lent: ${listed}). OmneExtensionPoints show plugin.ports lists them. It would wait and not be in effect.`
}

function missingPort(input: PluginImpactInput, side: SideName): string | null {
  const lent = input.knownPorts?.[side]
  if (lent === undefined || input.unknownSides?.includes(side) === true) return null
  for (const needed of input.manifest[side]?.needs ?? []) {
    const fault = oneMissingNeed(input, side, lent, needed)
    if (fault !== null) return fault
  }
  return null
}

function codeEffectText(member: Member, point: KnownPoint): string {
  if (!('module' in member)) return '→ in effect'
  const shape = point.rules?.item.shape
  const described =
    shape !== undefined && shape.kind !== 'json'
      ? describe(shape, { depth: 1 })
          .filter(line => !line.startsWith('//'))
          .join(' ')
          .replace(/\s+/gu, ' ')
      : undefined
  const gives = point.codeGives ?? described
  return gives === undefined
    ? '→ in effect'
    : `→ in effect if what ${member.export} gives back fits (checked when loaded, not run here): ${gives}`
}

const line = (mark: ImpactLine['mark'], placed: Placed, says: string, of: string | null = null) => {
  const { point, key, id } = placed.member
  return { mark, of, point, key, ...(id !== undefined && { id }), says } satisfies ImpactLine
}

export function named<L extends Readonly<{ point: string; key: string; id?: string }>>(
  lines: readonly L[],
  members: readonly Placed[],
  points: readonly KnownPoint[],
): readonly L[] {
  return lines.map(each => {
    const member = members.find(
      ({ member: m }) => m.point === each.point && m.key === each.key && m.id === each.id,
    )?.member
    const point = points.find(known => known.name === each.point)
    const title = member?.title ?? point?.keyTitles?.[each.key]
    const pointTitle = point?.title
    return {
      ...each,
      ...(title !== undefined && { title }),
      ...(pointTitle !== undefined && { pointTitle }),
    }
  })
}

type Told = Readonly<{ lines: readonly ImpactLine[]; advice: string | null }>

const FIND = 'OmneExtensionPoints find and tree list the points that are there now.'

/** The points this package declares itself: the loader takes them for its own members, so what is told before loading does too. */
const ownPoints = (manifest: PluginManifest, side: SideName): readonly KnownPoint[] =>
  side === 'client'
    ? []
    : [...declaredPoints(manifest.server?.members ?? [])].map(([name, rules]) => ({
        name,
        side,
        takes: rules.item.kind === 'data' ? 'data' : 'code',
        when: rules.binding === 'run' ? 'running' : 'build',
        rules,
        ...(typeof rules.scopes === 'object' && {
          closed: { why: rules.scopes.why, note: rules.scopes.note },
        }),
      }))

function arriving(input: PluginImpactInput, placed: Placed): Told {
  const { member, side } = placed
  const one = (mark: ImpactLine['mark'], says: string, advice: string | null = null): Told => ({
    lines: [line(mark, placed, says)],
    advice,
  })
  if (side === 'server' && input.serverLoads === false)
    return one('!', '→ not loaded: the server side does not load plugins in this build')
  const there = input.points.filter(point => point.side === side)
  const own = ownPoints(input.manifest, side)
  const on = [...there, ...own.filter(({ name }) => !there.some(point => point.name === name))]
  const point = on.find(each => each.name === member.point)
  if (point === undefined) {
    if (input.unknownSides?.includes(side) === true)
      return one(
        '+',
        `→ placed when a ${side} loads it; no ${side} is connected now to say whether this point is there${member.optional === true ? '. The rest of this plugin does not wait for it' : ''}`,
      )
    if (member.optional === true)
      return one(
        '+',
        `→ waits for point ${member.point}, which another plugin declares: the rest of this plugin does not wait for it; this one is placed once that point is there`,
      )
    const near = nearest(
      member.point,
      on.map(each => each.name),
    )
    const hint = near.length === 0 ? '' : ` Nearest: ${near.join(', ')}.`
    return one('!', `→ ${member.point} is not a point now.${hint} It would not be placed.`, FIND)
  }
  if (point.closed !== undefined)
    return one(
      '!',
      `→ ${reasonText({ kind: 'closed', ...point.closed }).replace(/\.$/u, '')}. It would not be in effect.`,
    )
  const wrong = wrongWay(point, member)
  if (wrong !== undefined) return one('!', wrong)
  if (point.when === 'build')
    return one('!', '→ late: this point is fixed when the app is built. It would not show.')
  const portFault = missingPort(input, side)
  if (portFault !== null) return one('!', portFault)
  const fileFault = missingPath(member, input.files)
  if (fileFault !== null) return one('!', fileFault)
  const unfit = memberMisfit(member, point)
  if (unfit !== null) return one('!', unfit)
  const stray = strayName(member, point)
  if (stray !== null) return one('!', stray)
  const lock =
    side === 'server' ? input.lockedBy?.(member.point, member.key, member.id ?? '') : undefined
  if (lock !== undefined)
    return one(
      '!',
      `→ locked by ${lock}: the deployment holds this key and a tenant's member does not replace it. ${member.optional === true ? 'This one would not be put; the rest of this plugin would be in effect.' : 'The plugin would not load.'}`,
      'Leave this member out, or give it another key.',
    )
  const [rival] = rivals(input.name, placed, input.held)
  if (rival === undefined) return one('+', codeEffectText(member, point))
  return {
    lines: [
      line(
        '!',
        placed,
        `→ conflict with plugin ${rival} (same tenant). Neither would be in effect.`,
      ),
      line('~', placed, 'in effect → conflict', rival),
    ],
    advice: `Disable ${rival} first, or leave this member out.`,
  }
}

function leaving(input: PluginImpactInput, placed: Placed): Told {
  const [rival] = rivals(input.name, placed, input.held)
  if (rival === undefined)
    return {
      lines: [line('-', placed, '→ no longer in effect; what it had replaced is back')],
      advice: null,
    }
  return {
    lines: [line('-', placed, '→ no longer in effect'), line('~', placed, BACK_IN_EFFECT, rival)],
    advice: null,
  }
}

export function codeOf(manifest: PluginManifest): readonly CodeMember[] {
  return (['server', 'client'] as const).flatMap(side =>
    (manifest[side]?.members ?? []).flatMap(member =>
      'module' in member ? [{ point: member.point, key: member.key, side }] : [],
    ),
  )
}

function loadsOf(manifest: PluginManifest): string {
  const sides = (['client', 'server'] as const).filter(
    side => (manifest[side]?.members.length ?? 0) > 0,
  )
  const hosts = manifest.server?.outbound?.hosts ?? []
  const reaches = hosts.length === 0 ? '' : ` Reaches out to: ${hosts.join(', ')}.`
  if (sides.length === 0) return `nothing to load: the manifest writes no member.${reaches}`
  return `loads on: ${sides.join(', ')}.${sides.includes('server') ? '' : ' Server: nothing to load.'}${reaches}`
}

function waitersOn(input: PluginImpactInput): readonly ImpactLine[] {
  const declared = declaredPoints(input.manifest.server?.members ?? [])
  if (declared.size === 0) return []
  return input.held
    .filter(other => other.enabled && other.name !== input.name)
    .flatMap(other =>
      placedOf(other.manifest)
        .filter(({ side, member }) => side === 'server' && declared.has(member.point))
        .map(placed =>
          line(
            '~',
            placed,
            placed.member.optional === true ? ITEM_WAITS : PLUGIN_WAITS,
            other.name,
          ),
        ),
    )
}

/** Where what a plugin was written for is not what is here: another version, or a revision that is not here yet. */
function versionAdvice({ manifest, points }: PluginImpactInput): string | null {
  const here = new Map(points.map(each => [each.name, each.version]))
  const apart = Object.entries(manifest.writtenFor ?? {}).flatMap(([point, written]) => {
    const now = here.get(point)
    if (now === undefined) return []
    const [version = 0, revision = 0] = written.split('.').map(Number)
    const [versionHere = 0, revisionHere = 0] = now.split('.').map(Number)
    if (version === versionHere && revision <= revisionHere) return []
    const why =
      version === versionHere
        ? 'what was added to it since is not known here'
        : `read OmneExtensionPoints show ${point} again`
    return [`${point} ${written}, and here it is ${now}: ${why}`]
  })
  return apart.length === 0 ? null : `It was written for ${apart.join('; ')}.`
}

/** What a change of one plugin would do to the points, told from its manifest alone: nothing of it is run. */
export function pluginImpact(input: PluginImpactInput): PluginImpact {
  const { manifest, change } = input
  const now = placedOf(manifest)
  const going = change === 'disable' || change === 'remove'
  const told = now.map(placed => (going ? leaving(input, placed) : arriving(input, placed)))
  const before = input.held.find(other => other.name === input.name && other.enabled)
  const dropped =
    change !== 'publish' || before === undefined
      ? []
      : placedOf(before.manifest)
          .filter(old => !now.some(placed => same(placed, old)))
          .map(old => line('-', old, '→ goes away: the new version does not write it'))
  const members = [...now, ...(before === undefined ? [] : placedOf(before.manifest))]
  const waits = going ? waitersOn(input) : []
  return {
    lines: named(
      [...told.flatMap(each => each.lines), ...dropped, ...waits],
      members,
      input.points,
    ),
    loads: loadsOf(manifest),
    code: codeOf(manifest),
    advice:
      [going ? null : versionAdvice(input), told.find(each => each.advice !== null)?.advice]
        .filter(each => typeof each === 'string')
        .join(' ') || null,
  }
}
