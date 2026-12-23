import {
  releaseKeyOf,
  type ActStep,
  type AppClass,
  type AppDirectory,
  type AppIdentity,
  type AppPlace,
  type Answer,
  type WindowNames,
} from '@omne-harness/computer-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  releaseRowsOf,
  type ToolReleaseDescriber,
  type ToolReleaseTargeter,
} from '@omne-harness/tool-contract'
import { tree, type Arguments } from '@omne-harness/tool-definitions/authoring'
import { appDirectoryOf } from './ports.ts'
import { refusalText } from './refusals.ts'
import { notSteps, stepsOf } from './steps.ts'

type Identified = AppIdentity & AppPlace
const USING: ReadonlySet<string> = new Set(['open', 'find', 'read', 'shot', 'act'])

/** A question about an application nobody can name, or that no answer would open, is never put to a person: null means ask. */
export async function answerBefore(
  directory: AppDirectory,
  tenant: TenantId,
  command: string,
  params: Readonly<{ app?: unknown; kind?: unknown; steps?: unknown }>,
): Promise<string | null> {
  if (!USING.has(command) || typeof params.app !== 'string') return null
  const subject = `Computer ${command} app=${JSON.stringify(params.app)}`
  if (command === 'act' && params.steps !== undefined) {
    const steps = stepsOf(tree(params.steps))
    if (typeof steps === 'string') return notSteps(subject, steps)
  }
  const identified = await directory.identify(tenant, params.app, null)
  if (identified.kind === 'refused') return refusalText(identified.refusal, subject)
  const { value: app } = identified
  if (app.class === (params.kind ?? 'ordinary')) return null
  return refusalText({ why: 'other-class', app }, subject)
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
    key: releaseKeyOf({ app: app.key, site: app.site }),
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

const HELD_AS: Readonly<Record<string, string>> = {
  cmd: '⌘',
  shift: '⇧',
  option: '⌥',
  control: '⌃',
}
const heldOf = (held: readonly string[]) => held.map(each => HELD_AS[each]!).join('')

type Named = WindowNames['elements'][number] | undefined
function called(ref: string, named: Named): string {
  if (named === undefined) return `元素 ${ref}`
  return named === null ? '已经不在窗口里的元素' : `${named.role} ${JSON.stringify(named.name)}`
}
function stepRow(step: ActStep, named: Named): string {
  switch (step.do) {
    case 'click': {
      const held = step.held.length === 0 ? '' : `按住 ${heldOf(step.held)} `
      return `${held}${step.times === 2 ? '双击' : '点'} ${called(step.on, named)}`
    }
    case 'fill': {
      const into = `在 ${called(step.on, named)} 里${step.where === 'all' ? '填' : '接着写'} `
      return `${into}${JSON.stringify(step.text)}${step.finish === 'enter' ? '，再按回车' : ''}`
    }
    case 'press':
      return `按 ${heldOf(step.held)}${step.key}`
  }
}

/** Every step a person allows is on the card, in the words the window itself has for what is touched. */
async function whatIsDone(command: string, input: Reading) {
  if (command !== 'act') return [{ label: '要做的', value: DOING[command]! }]
  const steps = stepsOf(input.arguments.fields.get('steps'))
  if (typeof steps === 'string') return [{ label: '步骤', value: steps }]
  const refs = steps.flatMap(step => (step.do === 'press' ? [] : [step.on]))
  const window = input.arguments.text('window')
  const names = await appDirectoryOf(input.signal)?.names(input.tenant, window, refs)
  const known = names?.kind === 'given' ? names.value : undefined
  const rows = steps.map(step =>
    stepRow(step, step.do === 'press' ? null : known?.elements[refs.indexOf(step.on)]),
  )
  return [
    ...(known?.title.trim() ? releaseRowsOf('窗口', [known.title]) : []),
    ...releaseRowsOf('步骤', rows),
  ]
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
        ...(await whatIsDone(command, input)),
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
