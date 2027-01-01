// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { assetsProtocol, type AssetRowView } from '@omne-harness/assets-protocol'
import { needPoint } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { AssetsPage, createGovernance } from '../src/index.ts'
import { standingText } from '../src/view/asset-page.tsx'
import { assetGovernanceKey, assetsUiModule, type AssetGovernance } from '../src/cordis.tsx'
import { assetRow, serveAssetReads } from './fixtures/asset-reads.ts'
import { assetPage, assetRows, backToList, enterAsset } from './fixtures/asset-pages.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { namesOf } from './fixtures/names.ts'
import { secretView } from './fixtures/views.ts'
import { startShell } from './fixtures/reference-shell.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

beforeAll(stubAnimation)

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

function serveSettings(fake: FakeClient): void {
  void (async () => {
    for (;;)
      (await fake.next('list-settings')).answer({
        outcome: 'succeeded',
        body: { items: [], next: null, completeness: 'complete' },
      })
  })()
}

const skill = (name: string, overrides: Partial<AssetRowView> = {}): AssetRowView => ({
  ...assetRow('skill', name),
  ...overrides,
})

async function shown(
  rows: AssetRowView[],
  describe?: (row: AssetRowView) => unknown,
  portraitOf?: (row: AssetRowView) => unknown,
) {
  const fake = createFakeClient()
  serveSettings(fake)
  serveAssetReads(fake, rows, describe, undefined, 'complete', portraitOf)
  render(
    <AssetsPage
      governance={createGovernance({ client: fake.client })}
      tenant={TENANT}
      categoryNames={namesOf({ skill: '技能' })}
    />,
  )
  await settle()
  await settle()
  return fake
}

const item = (name: string) => within(screen.getByRole('listitem', { name }))
const tree = (body: Record<string, number>) => ({
  kind: 'object',
  entries: Object.entries(body).map(([key, value]) => ({
    key,
    value: { kind: 'number', lexeme: String(value) },
  })),
})

it('L1 一行一份：简介的标题与一句说明，没有简介时只有名字；禁用的标出来，启用着的与官方的不写', async () => {
  const summary = { title: '代码评审', description: '读一份改动，给出意见。', facts: [] }
  await shown([
    skill('review', { summary }),
    skill('notes', { enabled: false, origin: 'official' }),
  ])
  const review = item('review')
  expect(review.getByRole('button').textContent).toContain('代码评审')
  expect(review.getByText('读一份改动，给出意见。')).toBeTruthy()
  expect(review.queryByText('已启用')).toBeNull()
  expect(review.queryByText('官方')).toBeNull()
  const notes = item('notes')
  expect(notes.getByRole('button').textContent).toContain('notes')
  expect(notes.getByText('已禁用')).toBeTruthy()
  expect(notes.queryByText('官方')).toBeNull()
})

it('L1a 每一行都只有名字的一类，排法和有说明的一类一样：一行一份', async () => {
  const look = async (description: string) => {
    await shown(
      ['甲', '乙'].map(name => skill(name, { summary: { title: name, description, facts: [] } })),
    )
    const list = screen.getByRole('list', { name: /的资产$/ })
    const drawn = Object.fromEntries([...list.attributes].map(({ name, value }) => [name, value]))
    cleanup()
    return drawn
  }
  expect(await look('')).toEqual(await look('一句说明'))
})

it('L1b 一行有哪一层都没有的密钥时写「还没填密钥」；部署层有或这一层填了就不写', async () => {
  const fake = createFakeClient()
  const keyOf = (name: string, own: string, official: string) => ({
    ...secretView({ owner: { kind: 'asset', category: 'skill', name } }),
    own,
    official,
  })
  void (async () => {
    for (;;)
      (await fake.next('list-settings')).answer({
        outcome: 'succeeded',
        body: {
          items: [
            keyOf('bare', 'unset', 'unset'),
            keyOf('deployed', 'unset', 'available'),
            keyOf('filled', 'available', 'unset'),
          ],
          next: null,
          completeness: 'complete',
        },
      })
  })()
  serveAssetReads(fake, [skill('bare'), skill('deployed'), skill('filled')])
  render(
    <AssetsPage
      governance={createGovernance({ client: fake.client })}
      tenant={TENANT}
      categoryNames={namesOf({ skill: '技能' })}
    />,
  )
  await settle()
  await settle()
  expect(item('bare').getByText('还没填密钥')).toBeTruthy()
  expect(item('deployed').queryByText('还没填密钥')).toBeNull()
  expect(item('filled').queryByText('还没填密钥')).toBeNull()
})

it('A1 点一行进入这一份的页：页头写它在哪一类，名字只作一次大标题，列表藏起来不卸下；「回到列表」回去，焦点回到那一行', async () => {
  await shown([skill('review'), skill('notes')])
  const page = await enterAsset('review')
  expect(assetPage().querySelector('.list-reading-toolbar-name')?.textContent).toBe('技能')
  expect(page.getAllByRole('heading', { name: 'review' })).toHaveLength(1)
  expect(assetRows()).toEqual([])
  const hidden = document.querySelector('.assets-category-list')
  expect(hidden?.hasAttribute('hidden')).toBe(true)
  expect(hidden?.querySelector('[data-asset-row="notes"]')).toBeTruthy()
  await backToList()
  expect(document.querySelector('.assets-asset')).toBeNull()
  expect(assetRows().map(row => row.getAttribute('aria-label'))).toEqual(['review', 'notes'])
  expect(document.activeElement?.getAttribute('data-asset-row')).toBe('review')
})

it('A2 在一份资产的页上按 Esc 回到列表', async () => {
  await shown([skill('review')])
  await enterAsset('review')
  fireEvent.keyDown(assetPage(), { key: 'Escape' })
  await settle()
  expect(document.querySelector('.assets-asset')).toBeNull()
  expect(assetRows()).toHaveLength(1)
})

it('L2 官方来源的没有动作，页头写明为什么', async () => {
  await shown([skill('notes', { origin: 'official' })])
  const page = await enterAsset('notes')
  expect(page.queryByRole('button', { name: '更多' })).toBeNull()
  expect(page.queryByRole('button', { name: '移除' })).toBeNull()
  expect(page.getByText('官方：不能禁用或移除')).toBeTruthy()
})

it('L3 类别交来的文本只当文本显示：简介与事实里的 <script> 与标记不解释', async () => {
  const markup = '<script>window.hacked = 1</script><b>粗</b>'
  const summary = { title: markup, description: markup, facts: [{ name: '来历', text: markup }] }
  await shown([skill('review', { summary })])
  const page = await enterAsset('review')
  fireEvent.click(page.getByRole('button', { name: '这一份的详情' }))
  await settle()
  expect(document.querySelector('script')).toBeNull()
  expect(document.querySelector('.assets-page b')).toBeNull()
  expect(screen.getAllByText(markup).length).toBeGreaterThanOrEqual(3)
})

it('L5 详情收着，点开是事实（短版本号，全文在提示里）、内容（数据型写成普通 JSON，目录型是文件清单）与能不能用', async () => {
  const summary = { title: 'review', description: '', facts: [{ name: '作者', text: '小组' }] }
  await shown([skill('review', { summary }), skill('limits')], row =>
    row.name === 'review'
      ? {
          item: row,
          revision: 1,
          content: { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 9 }] },
          standing: { kind: 'selected' },
          settings: false,
        }
      : {
          item: row,
          revision: 1,
          content: { kind: 'data', body: tree({ depth: 2 }) },
          standing: { kind: 'filtered', reason: 'blocked', by: 'organization' },
          settings: true,
        },
  )
  const review = await enterAsset('review')
  expect(review.getByRole('button', { name: '这一份的详情' }).getAttribute('aria-expanded')).toBe(
    'false',
  )
  fireEvent.click(review.getByRole('button', { name: '这一份的详情' }))
  await settle()
  expect(review.getByText('作者').nextElementSibling?.textContent).toBe('小组')
  expect(review.queryByText('现在能不能用')).toBeNull()
  const version = review.getByText('000000000000')
  expect(version.tabIndex).toBe(0)
  expect(version.getAttribute('aria-label')).toBe(skill('review').version)
  expect(review.getByRole('heading', { name: '文件' })).toBeTruthy()
  const files = within(review.getByRole('list', { name: '文件' }))
  expect(files.getByText('SKILL.md').nextElementSibling?.textContent).toBe('9 字节')
  await backToList()
  const limits = await enterAsset('limits')
  fireEvent.click(limits.getByRole('button', { name: '这一份的详情' }))
  await settle()
  expect(limits.getByText('现在能不能用').nextElementSibling?.textContent).toBe(
    '不在用：被上层挡住（组织层）',
  )
  expect(limits.getByText(/"depth": 2/)).toBeTruthy()
  expect(limits.queryByText(/"kind"/)).toBeNull()
})

it('A3 设置一块：没有设置项时这一段不出现', async () => {
  await shown([skill('review')])
  const page = await enterAsset('review')
  expect(page.queryByRole('heading', { name: '设置' })).toBeNull()
  expect(page.queryByText('这一份没有可以改的设置。')).toBeNull()
})

it('P1 这一类给全貌时，大标题下是引言与状态行，信息区画出各节', async () => {
  const summary = { title: '代码评审', description: '简介的一句。', facts: [] }
  const portrait = {
    lead: {
      caption: '给模型的说明',
      text: { name: 'description', text: '给模型的原话。', bytes: 21, shown: 21 },
    },
    standing: [{ kind: 'text', text: '常驻在 1 个智能体' }],
    sections: [{ id: 'overview', title: '概览', blocks: [{ kind: 'note', text: '一句旁注' }] }],
  }
  await shown([skill('review', { summary })], undefined, () => ({
    outcome: 'succeeded',
    body: { portrait },
  }))
  const page = await enterAsset('review')
  expect(page.getByText('给模型的原话。')).toBeTruthy()
  expect(page.queryByText('简介的一句。')).toBeNull()
  expect(page.getByText('常驻在 1 个智能体')).toBeTruthy()
  expect(page.getByRole('region', { name: '概览' })).toBeTruthy()
})

it('P2 全貌读不出时写一句并给「重试」，重试再读一次；页的其余部分照常', async () => {
  let asked = 0
  const fake = await shown([skill('review')], undefined, () => {
    asked += 1
    return asked === 1
      ? { outcome: 'basis-unavailable' }
      : { outcome: 'succeeded', body: { portrait: null } }
  })
  const page = await enterAsset('review')
  expect(page.getByRole('button', { name: '这一份的详情' })).toBeTruthy()
  fireEvent.click(page.getByRole('button', { name: '重试' }))
  await settle()
  expect(asked).toBe(2)
  expect(page.queryByRole('button', { name: '重试' })).toBeNull()
  expect(fake.calls.filter(call => call.operation === 'describe-asset-portrait')).toHaveLength(2)
})

async function disable(fake: FakeClient) {
  const page = await enterAsset('review')
  fireEvent.click(page.getByRole('switch', { name: '启用「review」' }))
  return { page, sent: await fake.next('set-asset-enabled') }
}

it('L6 启用是页头带「启用」标签的开关：禁用发出去，成功后只有开关拨到关，不另写通知；移除在 ⋯ 里先说明不可逆，确认才发，之后回到列表，焦点在原位置那一行', async () => {
  const rows = [skill('review'), skill('notes')]
  const fake = await shown(rows)
  const { page, sent } = await disable(fake)
  expect(sent.body).toMatchObject({ holding: 'held-skill-review', enabled: false })
  rows.splice(0, 1, skill('review', { enabled: false }))
  sent.answer({ outcome: 'succeeded', body: {} })
  await settle()
  await settle()
  expect(page.getByRole('switch', { name: '启用「review」' }).getAttribute('aria-checked')).toBe(
    'false',
  )
  expect(page.queryByText('已禁用。')).toBeNull()
  expect(page.queryByRole('status')).toBeNull()
  expect(fake.calls.filter(call => call.operation === 'list-assets').length).toBeGreaterThan(1)

  fireEvent.pointerDown(page.getByRole('button', { name: '更多' }), { button: 0, ctrlKey: false })
  const menu = await screen.findByRole('menu')
  fireEvent.click(within(menu).getByRole('menuitem', { name: '移除…' }))
  await settle()
  expect(fake.calls.some(call => call.operation === 'remove-asset')).toBe(false)
  const dialog = within(await screen.findByRole('dialog', { name: '移除「review」' }))
  expect(dialog.getByText('不会保留：这一份的设置也随之退出；移除不能撤销。')).toBeTruthy()
  rows.splice(0, 1)
  fireEvent.click(dialog.getByRole('button', { name: '确认移除' }))
  const removal = await fake.next('remove-asset')
  expect(removal.body).toMatchObject({ holding: 'held-skill-review' })
  removal.answer({ outcome: 'succeeded', body: {} })
  await settle()
  await settle()
  expect(document.querySelector('.assets-asset')).toBeNull()
  expect(document.activeElement?.getAttribute('data-asset-row')).toBe('notes')
})

it('L7 结果不明：开关不再发，给「再确认一次」；确认用同一个操作标识与同一个请求', async () => {
  const fake = await shown([skill('review')])
  const { page, sent } = await disable(fake)
  sent.answer({ outcome: 'unknown' })
  await settle()
  const toggle = page.getByRole('switch', { name: '启用「review」' })
  expect(toggle.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(toggle)
  expect(fake.calls.filter(call => call.operation === 'set-asset-enabled')).toHaveLength(1)
  fireEvent.click(page.getByRole('button', { name: '再确认一次' }))
  const recall = await fake.next('query-asset-operation')
  expect(recall.body).toMatchObject({
    operation: (sent.body as { operation: string }).operation,
    request: { kind: 'set-asset-enabled', holding: 'held-skill-review', enabled: false },
  })
})

it('C16 页面开着时别处新建一份：不用人动就重读并显示；断开重连之后也重读', async () => {
  const rows = [skill('review')]
  const fake = await shown(rows)
  const stream = await fake.nextStream()
  rows.push(skill('notes'))
  stream.frame()
  await settle()
  await settle()
  expect(screen.getByRole('listitem', { name: 'notes' })).toBeTruthy()
  rows.splice(0, 1)
  stream.end()
  const again = await fake.nextStream()
  again.frame()
  await settle()
  await settle()
  expect(screen.queryByRole('listitem', { name: 'review' })).toBeNull()
  expect(screen.getByRole('listitem', { name: 'notes' })).toBeTruthy()
})

it('C17 别处来的变化只让变了的那一行落定一次，别的行不动', async () => {
  const rows = [skill('review'), skill('notes')]
  const fake = await shown(rows)
  const stream = await fake.nextStream()
  stream.frame()
  await settle()
  await settle()
  const played: string[] = []
  const prototype = Element.prototype as unknown as Record<string, unknown>
  const [animate, rects] = [prototype['animate'], prototype['getClientRects']]
  Object.assign(Element.prototype, {
    getClientRects: () => [{}],
    animate(this: Element) {
      played.push(this.getAttribute('aria-label') ?? this.tagName)
      return { cancel: () => undefined, finished: Promise.resolve() }
    },
  })
  try {
    rows.splice(1, 1, skill('notes', { enabled: false }))
    stream.frame()
    await settle()
    await settle()
  } finally {
    Object.assign(Element.prototype, { animate, getClientRects: rects })
  }
  expect(played.filter(name => name === 'notes' || name === 'review')).toEqual(['notes'])
})

it('C14 递归：类别自己的页面经治理口拿到的列表与动作结果，与通用页面的相同', async () => {
  const { root, shell } = await startShell()
  const fake = createFakeClient()
  serveSettings(fake)
  serveAssetReads(fake, [skill('review'), skill('notes')])
  await serveProtocol(root as unknown as Context, assetsProtocol, fake.client)
  await root.plugin(assetsUiModule)
  const ports: AssetGovernance[] = []
  await root.plugin(
    defineUiModule({
      name: 'skill-ui',
      needs: { port: needPoint(assetGovernanceKey) },
      apply(_shell, bound) {
        const port = bound.port.get()
        if (port !== undefined) ports.push(port)
      },
    }),
  )
  shell.tenant = TENANT
  render(<>{shell.items('pages')[0]!.render({ scope: TENANT })}</>)
  ;(await fake.next('list-categories')).answer({
    outcome: 'succeeded',
    body: {
      items: [{ category: 'skill', title: '技能', summary: '', creation: 'directory' }],
      next: null,
    },
  })
  await settle()
  await settle()
  const own = ports[0]!.open(TENANT, 'skill')
  const names = () => {
    const snapshot = own.getSnapshot()
    return snapshot.kind === 'read' && snapshot.assets.kind === 'read'
      ? snapshot.assets.entries.map(entry => entry.row.name)
      : []
  }
  const generic = () =>
    within(screen.getByRole('list', { name: '技能的资产' }))
      .getAllByRole('listitem')
      .filter(element => element.classList.contains('assets-item'))
      .map(element => element.getAttribute('aria-label'))
  expect(names()).toEqual(['review', 'notes'])
  expect(generic()).toEqual(names())
  own.setEnabled('review', false)
  ;(await fake.next('set-asset-enabled')).answer({ outcome: 'succeeded', body: {} })
  await settle()
  const snapshot = own.getSnapshot()
  const action =
    snapshot.kind === 'read' && snapshot.assets.kind === 'read'
      ? snapshot.assets.entries[0]!.action
      : undefined
  expect(action).toEqual({ kind: 'done' })
  const page = await enterAsset('review')
  expect(page.queryByText('已禁用。')).toBeNull()
  own.close()
})

it('L-from 一份 plugin 带来的一行写来自哪份 plugin；打开与官方的一样看全它，只是没有启停、移除与设置，钮回到那份 plugin', async () => {
  const fake = createFakeClient()
  serveSettings(fake)
  const described: string[] = []
  serveAssetReads(
    fake,
    [skill('notes', { from: 'plugin:tidy', holding: 'brought:plugin:tidy/skill/notes' })],
    row => {
      described.push(row.name)
      return {
        item: row,
        revision: 0,
        content: { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 60 }] },
        standing: { kind: 'selected' },
        settings: false,
      }
    },
  )
  const opened: string[] = []
  render(
    <AssetsPage
      governance={createGovernance({ client: fake.client })}
      tenant={TENANT}
      categoryNames={namesOf({ skill: '技能', plugin: 'Plugin' })}
      pointAt="skill"
      open={(category, name) => opened.push(`${category}:${name}`)}
    />,
  )
  await settle()
  await settle()
  const row = item('notes')
  expect(row.getByRole('button').textContent).toContain('来自 Plugin「tidy」')
  fireEvent.click(row.getByRole('button'))
  await settle()
  await settle()
  const page = screen.getByRole('region', { name: 'notes' })
  expect(described).toEqual(['notes'])
  expect(page.textContent).toContain('来自 Plugin「tidy」')
  expect(page.textContent).toContain('随 Plugin「tidy」一起启用、禁用与移除')
  fireEvent.click(within(page).getByText('这一份的详情'))
  await settle()
  expect(page.textContent).toContain('SKILL.md')
  expect(within(page).queryByRole('switch')).toBeNull()
  expect(within(page).queryByRole('button', { name: /禁用|启用|移除|更多/u })).toBeNull()
  fireEvent.click(within(page).getByRole('button', { name: '去 Plugin「tidy」' }))
  expect(opened).toEqual(['plugin:tidy'])
})

it('says of a holding out because the deployment brings one of its name that it is not in effect, and why', () => {
  expect(standingText({ kind: 'filtered', reason: 'blocked', by: 'official' })).toBe(
    '没有生效：官方也有一个叫这个名字的',
  )
  expect(standingText({ kind: 'filtered', reason: 'blocked', by: 'organization' })).toBe(
    '不在用：被上层挡住（组织层）',
  )
})
