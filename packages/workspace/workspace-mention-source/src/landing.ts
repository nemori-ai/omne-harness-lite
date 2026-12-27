import { workspaceCodec, workspaceEquals, type WorkspaceId } from '@omne-harness/legal-identity'
import { quotedName, type MentionThing } from '@omne-harness/session-contract'
import type { FoundMention, MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import {
  landingId,
  type LandingId,
  type LandingTold,
  type WorkspaceLanded,
} from '@omne-harness/workspace-contract'

const LANDING = 'landing'
const FILES_NAMED = 10

export type LandingNamed = Readonly<{ workspace: WorkspaceId; landing: LandingId }>
type Landed<P> = Pick<WorkspaceLanded<P>, 'told'>
type As<P> = Pick<MentionGiven<P>, 'principal' | 'tenant'>

/** `["landing", workspace, landing]`: known by its record, whatever the session works in. Null: it is a name of something else. */
export function landingNamed(identity: string): LandingNamed | null {
  try {
    const parts: unknown = JSON.parse(identity)
    if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== LANDING) return null
    const [, inWorkspace, named] = parts as readonly unknown[]
    if (typeof inWorkspace !== 'string' || typeof named !== 'string') return null
    const [workspace, landing] = [workspaceCodec.parse(inWorkspace), landingId(named)]
    return workspace.ok && landing !== null ? { workspace: workspace.value, landing } : null
  } catch {
    return null
  }
}

async function toldOf<P>(
  landed: Landed<P> | undefined,
  { principal, tenant }: As<P>,
  { workspace, landing }: LandingNamed,
): Promise<LandingTold | 'gone' | 'unavailable'> {
  const told = await landed?.told({ principal, tenant }, landing)
  if (told === undefined || told.kind === 'unavailable') return 'unavailable'
  if (told.kind !== 'read' || !workspaceEquals(told.value.workspace, workspace)) return 'gone'
  return told.value
}

function filesText({ files: { count, first } }: LandingTold): string {
  const shown = first.slice(0, FILES_NAMED).map(quotedName).join('、')
  return `${String(count)} 个文件：${shown}${count > FILES_NAMED ? ' 等' : ''}`
}

function checkedText(told: LandingTold): string {
  const kind = told.kind === 'own' ? told.checked.kind : told.checked
  return { passed: '验过', 'no-check': '项目没写检查', unchecked: '没验过' }[kind]
}

function standingText({ standing, isPartly }: LandingTold): string {
  switch (standing.kind) {
    case 'in':
      return isPartly ? '只写进源一部分' : '在源里'
    case 'out':
      return standing.notThere === undefined
        ? '已经退回，不在源里'
        : `已经退回；它新建的 ${String(standing.notThere.count)} 个文件退回时已不在原处，可能改名留在源里`
    case 'going':
      return standing.toward === 'out' ? '正在退回' : '正在再要回来'
    case 'entangled':
      return standing.toward === 'out'
        ? '要退回，但和后来的改动连着'
        : '要再要回来，但和后来的改动连着'
  }
}

const whose = (told: LandingTold): string =>
  told.kind === 'own' ? quotedName(told.name) : '另一位参与者的工作'

/** What it is known by comes first: that alone is kept once the conversation is shortened. */
const landingText = (told: LandingTold): string =>
  `一次合入：${whose(told)}，标识 ${quotedName(told.landing)}，${filesText(told)}，${checkedText(told)}，${standingText(told)}。`

export async function landingFound<P>(
  landed: Landed<P> | undefined,
  as: As<P>,
  named: LandingNamed,
): Promise<FoundMention> {
  const told = await toldOf(landed, as, named)
  if (told === 'gone') return { kind: 'gone' }
  if (told === 'unavailable') return { kind: 'unavailable', diagnostic: 'it cannot be read now' }
  return { kind: 'here', version: null, isChanged: false, noted: landingText(told) }
}

export async function landingThing<P>(
  landed: Landed<P> | undefined,
  as: As<P>,
  named: LandingNamed,
  identity: string,
): Promise<MentionThing | null> {
  const told = await toldOf(landed, as, named)
  if (told === 'unavailable') throw new Error('it cannot be told now')
  if (told === 'gone') return null
  const name = told.kind === 'own' ? told.name : '另一位参与者'
  return {
    identity,
    version: null,
    shown: `@${name}`,
    name,
    kind: '合入',
    icon: 'compare',
    directory: '',
    workspace: null,
    match: null,
    why: null,
    opens: false,
    isIgnored: false,
    isLink: false,
    atMs: told.atMs,
  }
}
