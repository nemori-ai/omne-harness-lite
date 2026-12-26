import type { ReleaseRow, ToolReleaseDescriber } from '@omne-harness/tool-contract'
import { facesOf, impactOf } from './commands.ts'
import { extensionsSourceOf } from './port.ts'
import type { ExtensionsArguments } from './protocol.ts'

const ACTIONS = {
  publish: '发布并持有',
  install: '装上随应用带来的一份',
  enable: '启用',
  disable: '禁用',
  remove: '移除',
  export: '取到工作区',
  configure: '改设置',
  'clear-data': '删掉它存的东西',
} as const
const VALUE_SHOWN_MAX = 400
type Writing = keyof typeof ACTIONS
const SIDE = { server: '服务端', client: '客户端' } as const
const shown = (values: readonly string[], none: string): string => {
  const said = [...(values.length === 0 ? none : values.join('、'))]
  return said.length > VALUE_SHOWN_MAX
    ? `${said.slice(0, VALUE_SHOWN_MAX).join('')}…`
    : said.join('')
}

/** Where a publish or an enable would put what, which of it is code, and where it runs: what impact says, by the same function. */
async function effectRows(
  command: 'publish' | 'enable',
  params: Readonly<{ category: string; name: string; dir?: string | undefined }>,
  signal: AbortSignal,
): Promise<ReleaseRow[]> {
  const source = extensionsSourceOf({ signal })
  const faces = source === undefined ? undefined : facesOf(source)
  if (source === undefined || faces === undefined) return []
  const ready = { source, faces, scope: { tenant: source.tenant, principal: source.principal } }
  const { category, name, dir } = params
  const read = await impactOf(ready, {
    category,
    name,
    ...(command === 'publish' && dir !== undefined ? { dir } : {}),
    change: command,
  })
  if (!('told' in read)) return []
  const { lines, loads, code } = read.told
  const placed = lines
    .filter(line => line.of === null && line.mark !== '-')
    .map(line => `${line.point}「${line.key}」`)
  return [
    { label: '往哪些点放', value: shown(placed, '没有') },
    ...(code === undefined
      ? []
      : [
          {
            label: '哪些是代码',
            value: shown(
              code.map(each => `${each.point}「${each.key}」（${SIDE[each.side]}）`),
              '没有，只带数据',
            ),
          },
        ]),
    ...(loads === null ? [] : [{ label: '在哪跑', value: loads }]),
  ]
}

/** What a person is told of one that came with the application, before its code is let run. */
async function installRows(
  { name, replace }: Readonly<{ name: string; replace?: boolean | undefined }>,
  signal: AbortSignal,
): Promise<{ rows: ReleaseRow[] }> {
  const stock = extensionsSourceOf({ signal })?.stock?.()
  const read = await stock?.find().catch(() => undefined)
  const one = read?.kind === 'read' ? read.plugins.find(each => each.name === name) : undefined
  const rows: ReleaseRow[] = [
    { label: '动作', value: ACTIONS.install },
    { label: '名字', value: name },
  ]
  if (one === undefined) return { rows }
  const runs = [...new Set(one.places.filter(({ code }) => code).map(({ side }) => SIDE[side]))]
  rows.push(
    { label: '做什么', value: one.summary },
    {
      label: '往哪些点放',
      value: shown(
        one.places.map(({ point, key }) => `${point}「${key}」`),
        '没有',
      ),
    },
    { label: '代码在哪跑', value: shown(runs, '没有代码，只带数据') },
    { label: '会连哪些主机', value: shown(one.hosts, '不连外面') },
  )
  if (one.standing === 'other')
    rows.push({ label: '现在持有的那一份', value: replace === true ? '换成这一份' : '留着，不换' })
  return { rows }
}

/** What one write would do, for the person who releases it: the category, the name, where a publish comes from and where an export goes. */
export const describeWrite: ToolReleaseDescriber<ExtensionsArguments> = async ({
  arguments: args,
  signal,
}) => {
  if (!(args.command in ACTIONS)) throw new TypeError('only the writes are described')
  if (args.command === 'install') return installRows(args.params, signal)
  const command = args.command as Writing
  const { category, name } = args.params as Readonly<{ category: string; name: string }>
  const rows: ReleaseRow[] = [
    { label: '动作', value: ACTIONS[command] },
    { label: '类别', value: category },
    { label: '名字', value: name },
  ]
  if (args.command === 'publish')
    rows.push({
      label: '从哪发布',
      value: args.params.dir === undefined ? '一份正文' : `工作区目录 ${args.params.dir}`,
    })
  if (args.command === 'publish' || args.command === 'enable')
    rows.push(...(await effectRows(args.command, args.params, signal)))
  if (args.command === 'export')
    rows.push({ label: '写到哪', value: `工作区目录 ${args.params.dir}` })
  if (args.command === 'configure') {
    const { item, value, clear } = args.params
    const written = [...(JSON.stringify(value) ?? '没有给值')]
    const shown =
      written.length > VALUE_SHOWN_MAX
        ? `${written.slice(0, VALUE_SHOWN_MAX).join('')}…`
        : written.join('')
    rows.push(
      { label: '设置项', value: item },
      { label: '要写的值', value: clear === true ? '清除这一层的值' : shown },
    )
  }
  return { rows }
}
