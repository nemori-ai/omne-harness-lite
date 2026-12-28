import {
  releaseKeyOf,
  spotsOf,
  type ActStep,
  type AppClass,
  type AppDirectory,
  type AppIdentity,
  type AppPlace,
  type Answer,
  type Spot,
  type WindowNames,
} from '@omne-harness/computer-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  releaseRowsOf,
  type ToolReleaseDescriber,
  type ToolReleaseTargeter,
} from '@omne-harness/tool-contract'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { tree, type Arguments } from '@omne-harness/tool-definitions/authoring'
import { appDirectoryOf } from './ports.ts'
import { refusalText, type Asked } from './refusals.ts'
import { notSteps, stepsOf } from './steps.ts'

type Identified = AppIdentity & AppPlace
const USING: ReadonlySet<string> = new Set(['open', 'find', 'read', 'shot', 'act'])

/** A question about an application nobody can name, or that no answer would open, is never put to a person: null means ask. */
export async function answerBefore(
  directory: AppDirectory,
  tenant: TenantId,
  command: string,
  params: Asked,
): Promise<string | null> {
  if (!USING.has(command) || typeof params.app !== 'string') return null
  if (command === 'act' && params.steps !== undefined) {
    const steps = stepsOf(tree(params.steps))
    if (typeof steps === 'string') return callFailureText('Computer act', notSteps(steps))
  }
  const identified = await directory.identify(tenant, params.app, null)
  if (identified.kind === 'refused') return refusalText(command, identified.refusal, params)
  const { value: app } = identified
  const uses = command === 'act' || (command === 'open' && params.file !== undefined)
  if (uses && app.standing === 'look-only')
    return refusalText(command, { why: 'look-only', liftable: app.liftable }, params)
  if (app.class === (params.kind ?? 'ordinary')) return null
  return refusalText(command, { why: 'other-class', app }, params)
}

type Reading = Readonly<{ tenant: TenantId; arguments: Arguments; signal: AbortSignal }>
async function identify(input: Reading): Promise<Answer<Identified> | undefined> {
  return appDirectoryOf(input.signal)?.identify(
    input.tenant,
    input.arguments.text('app'),
    input.arguments.optionalText('window') ?? null,
  )
}

/** What a file is shown as in an application for pages, before any page of it is up. */
const FILE_SITE = 'file:'
const siteOf = (app: Identified, args: Arguments) =>
  app.class === 'web' && args.optionalText('file') !== undefined ? FILE_SITE : app.site
const siteRow = (site: string | null) => ({
  label: '网站',
  value: site === null ? '读不出' : site === FILE_SITE ? '这台机器上的文件' : site,
})

export const appTarget: ToolReleaseTargeter<Arguments> = async input => {
  const identified = await identify(input)
  if (identified?.kind !== 'given')
    return { kind: 'unavailable', reason: 'Which application this is cannot be told now.' }
  const app = identified.value
  const site = siteOf(app, input.arguments)
  if (app.class === 'web' && site === null) return { kind: 'none' }
  return {
    kind: 'target',
    key: releaseKeyOf({ app: app.key, site }),
    rows: [{ label: '应用', value: app.name }, ...(site === null ? [] : [siteRow(site)])],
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

const TITLES: Readonly<Record<string, string>> = {
  open: '里取一扇窗口来看',
  find: '里找一样东西',
  read: '里读内容',
  shot: '里截一张图',
}
function titleOf(command: string, name: string, args: Arguments): string {
  const at = `要在「${short(name.replaceAll(/\p{C}/gu, ' '))}」`
  if (command === 'open' && args.optionalText('file') !== undefined) return `${at}里打开一个文件`
  if (command !== 'act') return `${at}${TITLES[command]!}`
  const steps = stepsOf(args.fields.get('steps'))
  return typeof steps === 'string' ? `${at}里动手` : `${at}里动手，共 ${String(steps.length)} 步`
}

const HELD_AS: Readonly<Record<string, string>> = {
  cmd: '⌘',
  shift: '⇧',
  option: '⌥',
  control: '⌃',
}
const heldOf = (held: readonly string[]) => held.map(each => HELD_AS[each]!).join('')

/** Long enough to know it by; a longer one is of the application's own making and must not push out what is done to it. */
const NAME = 40
const short = (name: string) => {
  const letters = [...name]
  return letters.length > NAME ? `${letters.slice(0, NAME).join('')}…` : name
}
const inShort = (name: string) => JSON.stringify(short(name))
type Named = WindowNames['elements'][number] | undefined
/** What a spot is called: by the words of its window, else by its reference or its place in the picture. */
type Called = (spot: Spot) => string
const calledBy =
  (refs: readonly string[], known: WindowNames | undefined): Called =>
  spot => {
    if (typeof spot === 'object' && 'called' in spot)
      return `写着 ${inShort(spot.called)} 的${spot.role ?? '元素'}`
    if (typeof spot !== 'string')
      return `图上 (${spot.map(at => Math.round(at)).join(', ')}) 那一处`
    const named: Named = known?.elements[refs.indexOf(spot)]
    if (named === undefined) return `元素 ${spot}`
    return named === null ? '已经不在窗口里的元素' : `${named.role} ${inShort(named.name)}`
  }
const quoted = (text: string) => JSON.stringify(text)
const TOWARDS = { down: '往下', up: '往上', left: '往左', right: '往右' } as const
const CLICKS = { 1: '点', 2: '双击', 3: '连点三下' } as const
const lasting = (seconds: number | undefined) =>
  seconds === undefined ? '' : `，按住 ${String(seconds)} 秒`
type Rows = { [K in ActStep['do']]: (step: Extract<ActStep, { do: K }>, called: Called) => string }
// What is written comes last: only the end of a row may be cut.
const ROWS: Rows = {
  click({ on, times, held, seconds }, called) {
    const with_ = held.length === 0 ? '' : `按住 ${heldOf(held)} `
    return `${with_}${CLICKS[times]} ${called(on)}${lasting(seconds)}`
  },
  fill({ on, text, where, finish }, called) {
    const does = `${where === 'all' ? '填' : '接着写'}${finish === 'enter' ? '好再按回车' : ''}`
    return `在 ${called(on)} 里${does}：${quoted(text)}`
  },
  press: ({ key, held, seconds }) => `按 ${heldOf(held)}${key}${lasting(seconds)}`,
  pick: ({ on, option }, called) => `在 ${called(on)} 里选 ${quoted(option)}`,
  set: ({ on, to }, called) =>
    typeof to === 'number'
      ? `把 ${called(on)} 设成 ${String(to)}`
      : `${to === 'on' ? '打开' : '关掉'} ${called(on)}`,
  select: ({ on, text }, called) =>
    text === null ? `选中 ${called(on)} 里的全部文字` : `选中 ${called(on)} 里的 ${quoted(text)}`,
  menu: ({ path, on }, called) => {
    const way = path.map(inShort).join(' → ')
    return on === null ? `走菜单 ${way}` : `在 ${called(on)} 的菜单里选 ${way}`
  },
  scroll: ({ on, by, pages, held }, called) =>
    by === 'view' && on !== null
      ? `滚到看得见 ${called(on)}`
      : `${on === null ? '' : `在 ${called(on)} 里`}${TOWARDS[by as keyof typeof TOWARDS]}滚 ${String(pages)} 页${held === undefined ? '' : `，按着 ${heldOf(held)}`}`,
  action: ({ on, name }, called) => `对 ${called(on)} 做 ${quoted(name)}`,
  window: ({ to }) => (to === 'minimized' ? '收起窗口' : `把窗口改成 ${to.join(' × ')}`),
  hover: ({ on }, called) => `把 agent 自己的指针停在 ${called(on)} 上`,
  wait: ({ until, text, seconds }) =>
    `等到${until === 'still' ? '画面静下来' : `${until === 'appears' ? '出现' : '不见了'} ${quoted(text ?? '')}`}，最多 ${String(seconds)} 秒`,
  drag: ({ from, to, via }, called) =>
    `从 ${called(from)} 拖到 ${called(to)}${via === undefined ? '' : `，一笔经过 ${String(via.length)} 处`}`,
}
const rowOf = (step: ActStep, called: Called): string =>
  (ROWS[step.do] as (step: ActStep, called: Called) => string)(step, called)

const NAMES_MS = 1_200
/** The names are a help to the person and not what they decide on: a window slow to tell them does not keep the steps back. */
async function namesOf(input: Reading, refs: readonly string[]): Promise<WindowNames | undefined> {
  const asked = appDirectoryOf(input.signal)?.names(
    input.tenant,
    input.arguments.text('window'),
    refs,
  )
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<undefined>(done => (timer = setTimeout(() => done(undefined), NAMES_MS)))
  const names = await Promise.race([asked?.catch(() => undefined), late])
  clearTimeout(timer)
  return names?.kind === 'given' ? names.value : undefined
}

async function whatIsDone(command: string, input: Reading) {
  if (command !== 'act') {
    const file = command === 'open' ? input.arguments.optionalText('file') : undefined
    if (file === undefined) return [{ label: '要做的', value: DOING[command]! }]
    const name = /[^/]+(?=\/*$)/u.exec(file)?.[0] ?? ''
    const at = name === '' ? file : file.slice(0, file.lastIndexOf(name))
    return [
      { label: '要做的', value: '在它里面打开一个文件，读里面的内容' },
      ...releaseRowsOf(
        '文件',
        [name, at && `在 ${at}`].filter(row => row !== ''),
      ),
    ]
  }
  const steps = stepsOf(input.arguments.fields.get('steps'))
  if (typeof steps === 'string') return [{ label: '步骤', value: steps }]
  const refs = steps.flatMap(spotsOf).filter(spot => typeof spot === 'string')
  const known = await namesOf(input, refs)
  const called = calledBy(refs, known)
  const rows = steps.map(step => rowOf(step, called))
  return [
    ...(known?.title.trim() ? releaseRowsOf('窗口', [known.title]) : []),
    ...releaseRowsOf('步骤', rows),
  ]
}

export const describeUse =
  (command: string): ToolReleaseDescriber<Arguments> =>
  async input => {
    const [identified, done] = await Promise.all([identify(input), whatIsDone(command, input)])
    if (identified?.kind !== 'given')
      return { rows: [{ label: '应用', value: input.arguments.text('app') }, ...done] }
    const app = identified.value
    const warning = WARNING[app.class]
    return {
      title: titleOf(command, app.name, input.arguments),
      rows: [
        { label: '应用', value: app.name },
        ...(app.class === 'web' ? [siteRow(siteOf(app, input.arguments))] : []),
        ...done,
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
