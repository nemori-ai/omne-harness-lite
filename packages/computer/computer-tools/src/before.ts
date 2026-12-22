import type {
  AppClass,
  AppDirectory,
  AppIdentity,
  AppPlace,
  Answer,
} from '@omne-harness/computer-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ToolReleaseDescriber, ToolReleaseTargeter } from '@omne-harness/tool-contract'
import type { Arguments } from '@omne-harness/tool-definitions/authoring'
import { appDirectoryOf } from './ports.ts'
import { refusalText } from './refusals.ts'

type Identified = AppIdentity & AppPlace
const USING: ReadonlySet<string> = new Set(['open', 'find', 'read', 'shot'])

/**
 * What a call is told before anybody is asked to allow it; null when there is something to ask. A question about an
 * application nobody can name, or that no answer would open, is never put to a person.
 */
export async function answerBefore(
  directory: AppDirectory,
  tenant: TenantId,
  command: string,
  params: Readonly<{ app?: unknown; kind?: unknown }>,
): Promise<string | null> {
  if (!USING.has(command) || typeof params.app !== 'string') return null
  const subject = `Computer ${command} app=${JSON.stringify(params.app)}`
  const identified = await directory.identify(tenant, params.app, null)
  if (identified.kind === 'refused') return refusalText(identified.refusal, subject)
  const { value: app } = identified
  if (app.class === (params.kind ?? 'ordinary')) return null
  return refusalText({ why: 'other-class', app }, subject)
}

/** The application, and for one that opens web addresses the site it shows: what a lasting answer of the person covers. */
export const targetKey = ({ key, site }: Pick<Identified, 'key' | 'site'>): string =>
  JSON.stringify({ app: key, site })

export type Released = Readonly<{ app: string; site: string | null }>
export function releasedOf(key: string | undefined): Released | undefined {
  if (key === undefined) return undefined
  const { app, site } = JSON.parse(key) as Released
  return { app, site }
}

type Reading = Readonly<{ tenant: TenantId; arguments: Arguments; signal: AbortSignal }>
async function identify(input: Reading): Promise<Answer<Identified> | undefined> {
  return appDirectoryOf(input.signal)?.identify(
    input.tenant,
    input.arguments.text('app'),
    input.arguments.optionalText('window') ?? null,
  )
}

export const appTarget: ToolReleaseTargeter<Arguments> = async input => {
  const identified = await identify(input)
  if (identified?.kind !== 'given')
    return { kind: 'unavailable', reason: 'Which application this is cannot be told now.' }
  const app = identified.value
  if (app.class === 'web' && app.site === null) return { kind: 'none' }
  const site = app.site === null ? [] : [{ label: '网站', value: app.site }]
  return {
    kind: 'target',
    key: targetKey(app),
    rows: [{ label: '应用', value: app.name }, ...site],
  }
}

const DOING: Readonly<Record<string, string>> = {
  open: '取它的一个窗口，读里面的内容',
  find: '在窗口里找控件',
  read: '读窗口里的内容',
  shot: '给窗口截一张图',
}
const WARNING: Readonly<Partial<Record<AppClass, string>>> = {
  sensitive: '它能改这台机器的设置，或能执行命令',
  web: '它打开着的网页也看得到',
}

export const describeUse =
  (command: string): ToolReleaseDescriber<Arguments> =>
  async input => {
    const identified = await identify(input)
    if (identified?.kind !== 'given')
      return { rows: [{ label: '应用', value: input.arguments.text('app') }] }
    const app = identified.value
    const warning = WARNING[app.class]
    return {
      rows: [
        { label: '应用', value: app.name },
        ...(app.class === 'web' ? [{ label: '网站', value: app.site ?? '读不出' }] : []),
        { label: '要做的', value: DOING[command]! },
        ...(warning === undefined ? [] : [{ label: '留意', value: warning }]),
        ...(app.running
          ? []
          : [
              {
                label: '会起动它',
                value:
                  '它现在没开着。等你停手才起；它可能自己跳到前面，随即还给你，其间可能丢一两个键',
              },
            ]),
      ],
    }
  }
