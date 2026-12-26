import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RELEASE_DETAIL_POLICY,
  judgeReleaseDescription,
} from '@omne-harness/tool-contract/provider'
import { checkReleaseDescription } from '@omne-harness/tool-contract/testing'
import { attachReleaseSource } from '@omne-harness/assets-tools'
import { author, bound, world } from './world.ts'

const tool = author()
const slotOf = (command: string) =>
  tool.registration.operations.find(([name]) => name === command)?.[1]

async function described(command: string, params: unknown) {
  const decoded = tool.decode(command, params)
  if ('failure' in decoded) throw new Error(JSON.stringify(decoded.failure))
  const describe = slotOf(command)?.describeRelease
  if (describe === null || describe === undefined) throw new Error(`${command} gives none`)
  const checked = await checkReleaseDescription(
    describe,
    {
      principal: 'agent',
      tenant: 'tenant-a' as never,
      arguments: decoded.ok,
      signal: new AbortController().signal,
    },
    { state: async () => 'unchanged' },
  )
  if ('failure' in checked) throw new Error(checked.failure)
  expect(
    judgeReleaseDescription(checked.ok, undefined, DEFAULT_RELEASE_DETAIL_POLICY),
  ).toHaveProperty('ok')
  return checked.ok.rows
}

it('the release card is described for the writes, export and the clear of data alone', () => {
  const describing = tool.registration.operations
    .filter(([, slot]) => slot.describeRelease !== null)
    .map(([name]) => name)
  expect(describing.sort()).toEqual([
    'clear-data',
    'configure',
    'disable',
    'enable',
    'export',
    'install',
    'publish',
    'remove',
  ])
})

describe('what a write would do, shown on its release card', () => {
  it('a publish names the category, the name and where it comes from', async () => {
    const base = { id: 'p1', category: 'bundle', name: 'pill-send' }
    expect(await described('publish', { ...base, dir: 'plugins/pill-send' })).toEqual([
      { label: '动作', value: '发布并持有' },
      { label: '类别', value: 'bundle' },
      { label: '名字', value: 'pill-send' },
      { label: '从哪发布', value: '工作区目录 plugins/pill-send' },
    ])
    expect((await described('publish', { ...base, data: { text: 'x' } })).at(-1)).toEqual({
      label: '从哪发布',
      value: '一份正文',
    })
  })

  it('an export names the category, the name and the workspace directory it writes to', async () => {
    expect(
      await described('export', { category: 'bundle', name: 'pill-send', dir: 'work/pill' }),
    ).toEqual([
      { label: '动作', value: '取到工作区' },
      { label: '类别', value: 'bundle' },
      { label: '名字', value: 'pill-send' },
      { label: '写到哪', value: '工作区目录 work/pill' },
    ])
  })

  it.each([
    ['enable', '启用'],
    ['disable', '禁用'],
    ['remove', '移除'],
  ])('%s names the action, the category and the name', async (command, action) => {
    expect(await described(command, { id: 'x1', category: 'note', name: 'a' })).toEqual([
      { label: '动作', value: action },
      { label: '类别', value: 'note' },
      { label: '名字', value: 'a' },
    ])
  })

  it('a clear of data names the action, the category and the plugin whose data goes', async () => {
    expect(await described('clear-data', { category: 'plugin', name: 'keeper' })).toEqual([
      { label: '动作', value: '删掉它存的东西' },
      { label: '类别', value: 'plugin' },
      { label: '名字', value: 'keeper' },
    ])
  })

  it('a configure names the asset, the setting and the value it would write, or that it clears', async () => {
    const base = { id: 'c1', category: 'mcp', name: 'docs', item: 'program-calls' }
    expect(await described('configure', { ...base, value: true })).toEqual([
      { label: '动作', value: '改设置' },
      { label: '类别', value: 'mcp' },
      { label: '名字', value: 'docs' },
      { label: '设置项', value: 'program-calls' },
      { label: '要写的值', value: 'true' },
    ])
    expect((await described('configure', { ...base, clear: true })).at(-1)).toEqual({
      label: '要写的值',
      value: '清除这一层的值',
    })
    const long = await described('configure', { ...base, value: 'x'.repeat(900) })
    expect([...(long.at(-1)?.value ?? '')]).toHaveLength(401)
    expect((await described('configure', base)).at(-1)?.value).toBe('没有给值')
  })
})

describe('the release card of a publish or an enable says what impact says, by the same function (C306)', () => {
  it('asks the impact once with the same input as the impact command, and says where it puts what, which is code and where it runs', async () => {
    const asked: unknown[] = []
    const w = world({
      impact: {
        async of(input) {
          asked.push(input)
          return {
            kind: 'changes',
            lines: [{ mark: '+', of: null, point: 'shell.icon', key: 'send', says: '→ in effect' }],
            loads: 'loads on: client.',
            advice: null,
            code: [{ point: 'shell.icon', key: 'send', side: 'client' }],
          }
        },
      },
    })
    const s = bound(w)
    await s.text('impact', { category: 'bundle', dir: 'plugins/pill-send' })
    const params = { id: 'p1', category: 'bundle', name: 'pill-send', dir: 'plugins/pill-send' }
    const decoded = tool.decode('publish', params)
    if ('failure' in decoded) throw new Error(JSON.stringify(decoded.failure))
    const signal = new AbortController().signal
    const detach = attachReleaseSource(signal, s.source)
    const told = await slotOf('publish')?.describeRelease?.({
      principal: 'agent',
      tenant: 'tenant-a' as never,
      arguments: decoded.ok,
      signal,
    })
    detach()
    expect(asked).toHaveLength(2)
    expect(asked[1]).toEqual(asked[0])
    expect(told?.rows).toEqual(
      expect.arrayContaining([
        { label: '往哪些点放', value: 'shell.icon「send」' },
        { label: '哪些是代码', value: 'shell.icon「send」（客户端）' },
        { label: '在哪跑', value: 'loads on: client.' },
      ]),
    )
  })

  it('without a source attached, says only the action, as before', async () => {
    const decoded = tool.decode('enable', { id: 'e1', category: 'bundle', name: 'pill-send' })
    if ('failure' in decoded) throw new Error(JSON.stringify(decoded.failure))
    const told = await slotOf('enable')?.describeRelease?.({
      principal: 'agent',
      tenant: 'tenant-a' as never,
      arguments: decoded.ok,
      signal: new AbortController().signal,
    })
    expect(told?.rows.map(row => row.label)).toEqual(['动作', '类别', '名字'])
  })
})
