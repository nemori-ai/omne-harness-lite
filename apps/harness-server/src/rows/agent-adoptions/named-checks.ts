import type { Context } from '@deepseek-ai/cordis'
import {
  namedExtensionsOf,
  programItemOf,
  type AssetReference,
  type EnabledExtension,
  type LoopExtensionDeclaration,
} from '@omne-harness/agent-contract'
import type { Access } from '@omne-harness/legal-identity'
import { implementationOf } from '@omne-harness/loop-extension'
import {
  UNUSABLE_EXTENSION,
  type NamedExtension,
  type UnusableExtension,
} from '@omne-harness/loop-extension-contract'
import { loopExtensionViewsKey } from '@omne-harness/loop-extension-cordis-contract/cordis'
import { definitionSwitchIn } from './definition-switches.ts'

/** A definition, as far as what it names goes; `carried`: a workspace brings it, so a person opened nothing on it. */
export type Naming = Readonly<{
  name: string
  references: readonly AssetReference[]
  carried: boolean
}>

type Left = Readonly<{ extension: string; why: UnusableExtension }>
/** The extensions a definition names, at the version in force now; `refused` is the first one it needs and cannot have. */
export type NamedChecks =
  | Readonly<{ kind: 'read'; members: readonly EnabledExtension[]; left: readonly Left[] }>
  | (Readonly<{ kind: 'refused' }> & Left)
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

const unavailable = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

export type NamedChecksPorts = Readonly<{
  named(access: Access<unknown>, extension: string): Promise<NamedExtension>
  switchOf: ReturnType<typeof definitionSwitchIn>
}>

export async function standingOf(
  ports: NamedChecksPorts,
  access: Access<unknown>,
  { name, carried }: Naming,
  extension: string,
): Promise<NamedExtension> {
  const named = await ports.named(access, extension)
  if (named.kind !== 'usable' || named.runs === 'builtin') return named
  const opened = carried
    ? 'closed'
    : await ports.switchOf(access.tenant, name, programItemOf(extension))
  if (opened === 'unavailable') return unavailable('the settings of the agent cannot be read')
  if (opened === 'open') return named
  return { kind: 'unusable', why: opened === 'unsettled' ? 'program-unsettled' : 'program-closed' }
}

/** What a definition names, read in the order it writes it. What cannot be read is never taken as missing, nor what is missing as nothing. */
export async function readNamedChecks(
  ports: NamedChecksPorts,
  access: Access<unknown>,
  naming: Naming,
): Promise<NamedChecks> {
  const members: EnabledExtension[] = []
  const left: Left[] = []
  for (const { capability, optional } of namedExtensionsOf(naming)) {
    const extension = capability.name
    const standing = await standingOf(ports, access, naming, extension)
    if (standing.kind === 'unavailable') return standing
    if (standing.kind === 'usable') {
      const { member } = standing
      const declaration = member.declaration as LoopExtensionDeclaration
      members.push({ declaration, implementation: implementationOf(member) })
    } else if (optional === true) left.push({ extension, why: standing.why })
    else return { kind: 'refused', extension, why: standing.why }
  }
  return { kind: 'read', members, left }
}

/** What those above keep standing over work they sent out: a check that can stop an action before it is done. */
export const standsOverOthers = ({ declaration }: EnabledExtension): boolean =>
  declaration.position === 'before_action' && declaration.power === 'veto'

export const refusalOf = ({ extension, why }: Left): string =>
  `it names the check ${extension}, and that cannot be used: ${UNUSABLE_EXTENSION[why]}`

export const namedChecksPortsOf = (ctx: Context): NamedChecksPorts => ({
  named: async (who, extension) =>
    (await ctx.get(loopExtensionViewsKey)?.named(who, extension)) ??
    unavailable('the loop extension views are away'),
  switchOf: definitionSwitchIn(ctx),
})

export const namedChecksIn =
  (ctx: Context) =>
  (access: Access<unknown>, naming: Naming): Promise<NamedChecks> =>
    readNamedChecks(namedChecksPortsOf(ctx), access, naming)
