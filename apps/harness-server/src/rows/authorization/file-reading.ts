import { Service, type Context } from '@deepseek-ai/cordis'
import {
  canonicalText,
  effectiveArgumentsOf,
  type AdmissionCheck,
} from '@omne-harness/authorization'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ToolActionResolution } from '@omne-harness/tool-contract'
import { toolCapability } from '../../entry/permission-declarations.ts'
import { releaseToolConsumer, type ForwardRequestPorts } from '../../entry/tool-forward-requests.ts'
import { identityOf, judgeStanding, type Judged } from './action-admission.ts'
import type { ActionRules } from './action-rules.ts'
import {
  readingPermissionOperation,
  type ReadingExecution,
  type ToolPermissionCheck,
} from './current-tool-permission.ts'

const FILES = 'Files'
/** Which file it is makes no difference: `read` stands under one gate, whatever its arguments. */
const READ = JSON.stringify({ command: 'read', params: { path: '.' } })

type Asked = Readonly<{
  principal: ActingForTenantPrincipal
  tenant: TenantId
  /** What it runs, or null for the session itself: the Agent definition may take less than the tenant allows. */
  execution: ReadingExecution
}>

export type FileReadingPorts = Pick<ForwardRequestPorts, 'release' | 'catalog'> &
  Readonly<{
    rules: ActionRules | undefined
    admission: AdmissionCheck
    permission: ToolPermissionCheck
    resolution: ToolActionResolution<unknown>
  }>

/** The action the file tool of the session would do now, to read a file. */
async function readOf(
  { release: releaseNow, catalog: catalogNow, resolution }: FileReadingPorts,
  { principal, tenant }: Asked,
): Promise<Judged | 'unavailable' | null> {
  const release = releaseNow()
  const catalog = catalogNow()
  if (catalog === undefined || release.kind !== 'trusted') return 'unavailable'
  const access = { principal, tenant }
  const consumer = releaseToolConsumer(release)
  const inspected = await catalog.inspect({ ...access, name: FILES, command: 'read', consumer })
  if ('failure' in inspected) return 'unavailable'
  if (inspected.ok.kind !== 'available') return null
  const definition = inspected.ok.definition.adoption
  const resolved = await resolution.resolve({
    ...access,
    name: FILES,
    definition,
    effectiveArguments: READ,
  })
  if ('failure' in resolved) return 'unavailable'
  if (resolved.ok.kind !== 'own') return null
  const { gate, capability = toolCapability(FILES) } = resolved.ok
  return { capability, definition, effectiveArguments: READ, gate }
}

/** `asks-first` where a person is asked at each read. */
export type ReadingNow = boolean | 'asks-first' | 'unavailable'

/** Whether the file tool of a session would read for it now, by the same judgement a call of it gets. */
export function fileReadingOf(ports: FileReadingPorts): SessionFileReading['mayRead'] {
  const { rules, admission, permission } = ports
  return async (asked: Asked): Promise<ReadingNow> => {
    if (rules === undefined) return false
    const gate = await readOf(ports, asked)
    if (gate === null || gate === 'unavailable') return gate ?? false
    const { principal, tenant, execution } = asked
    const target = { owner: 'agent', kind: 'reading', key: canonicalText([execution]) }
    const argumentsDigest = effectiveArgumentsOf(READ)
    const identity = await identityOf(admission, { principal, tenant }, target, argumentsDigest)
    const judged = await judgeStanding(
      { rules, identity, target, argumentsDigest, permission },
      gate,
      of => ({
        principal,
        tenant,
        operation: readingPermissionOperation(execution),
        capability: { ...gate.capability },
        definition: { ...gate.definition },
        effectiveArguments: READ,
        gate: { ...of },
        origin: { kind: 'session-reading', execution },
      }),
    )
    if (judged.kind === 'unavailable') return 'unavailable'
    if (judged.kind === 'undecidable' && judged.passing === true) return 'unavailable'
    return judged.kind === 'ask' ? 'asks-first' : judged.kind === 'allow'
  }
}

export const sessionFileReadingKey = 'sessionFileReading'

/**
 * Whether a session may read files now, for whoever would tell it of one.
 * @owner apps/harness-server/src/rows/authorization
 */
export class SessionFileReading extends Service {
  readonly mayRead: (asked: Asked) => Promise<ReadingNow>

  constructor(ctx: Context, mayRead: SessionFileReading['mayRead']) {
    super(ctx, sessionFileReadingKey)
    this.mayRead = mayRead
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionFileReading: SessionFileReading
  }
}
