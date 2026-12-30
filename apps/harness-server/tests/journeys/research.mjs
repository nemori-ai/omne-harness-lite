// Research as a person has it, on a fresh deployment with the real model and the real web: a session of the agent
// deep-research in the desktop app, told before the first words that the page costs more; the report opened, then a
// question about the report. With L_PAGE=off the person turns the page off for that session first.
// With JINA_API_KEY the person has set up the search of that engine before.
// usage: OPENROUTER_API_KEY=… [JINA_API_KEY=…] [L_PAGE=off] [L_MODEL=<model>] L_TREE=<tree> xvfb-run -a node research.mjs <run dir>
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, openDesk, signIn } from './desk.mjs'
import { journey, sleep } from './lib.mjs'

const key = process.env.OPENROUTER_API_KEY ?? ''
const searchKey = process.env.JINA_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.JINA_API_KEY
const QUESTION =
  process.env.L_QUESTION ??
  '家用热泵在中国、日本、德国各发展到哪一步了？我想知道 2020 年以来每年的销量、补贴怎样变、装一台要花多少钱，' +
    '以及哪一国的路子最值得别国学。写成一份报告，要有图。'
const MINUTES = 75
const WITH_PAGE = process.env.L_PAGE !== 'off'
const MODEL = process.env.L_MODEL

/** Search as the person sets it up in the settings: the key of the engine, then the engine chosen for Web. */
function searchSetUp(d) {
  const kept = spawnSync(
    process.execPath,
    [d.cliBin(), 'setting', 'set', 'web-search:Jina', 'apiKey'],
    { env: d.env(), cwd: d.dir, input: `${searchKey}\n`, encoding: 'utf8' },
  )
  const { request } = JSON.parse(kept.stdout.trim())
  const chosen = d.omne([
    'setting',
    'set',
    'tool:Web',
    'searchConfiguration',
    '--value',
    JSON.stringify({
      tenant: request.tenant,
      asset: { category: 'web-search', name: 'Jina' },
      holding: { providerId: 'official/web-search/Jina', definitionId: 'Jina' },
      holdingRef: 'harness.preinstalled.web-search.Jina',
    }),
  ])
  return kept.status === 0 && chosen.status === 0
}

/** Every file under a directory, by its path in it. */
const filesIn = root =>
  !existsSync(root)
    ? []
    : readdirSync(root, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name).slice(root.length + 1))

await journey(
  'research',
  `在桌面应用里做一次调研（${WITH_PAGE ? '要网页' : '关掉网页'}）：开始、看进展、拿报告、追问`,
  async d => {
    if (key === '') return { result: '走不通', where: '没有 OPENROUTER_API_KEY' }
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    await d.up({ key })
    if (searchKey !== '') check('配好了搜索', searchSetUp(d))
    const desk = await openDesk(d)
    const { page } = desk
    try {
      await signIn(d, page)
      await page.getByRole('button', { name: '新会话的 Agent' }).click()
      await page.getByRole('menuitemradio', { name: /^deep-research/u }).click()
      await page.getByRole('button', { name: '新建会话' }).click()
      const box = page.getByRole('combobox', { name: '输入消息' })
      await expect(box).toBeEnabled({ timeout: 60_000 })
      const told = page.getByText(/设计网页要多花一笔钱/u)
      await expect(told).toBeVisible({ timeout: 20_000 })
      await desk.shot('told-before-the-first-words')
      check('说第一句话之前就写明网页多花钱、怎样关', await told.isVisible())
      if (!WITH_PAGE) {
        await page.getByRole('button', { name: '这段对话关上' }).click()
        await expect(page.getByText('在这段对话里关上了。')).toBeVisible({ timeout: 10_000 })
        await desk.shot('turned-off-here')
      }
      if (MODEL !== undefined) {
        const { sessions } = JSON.parse(d.omne(['list-sessions', '--relation', 'main']).stdout).body
        d.omne(['select-model', '--session', sessions[0].session, '--model', MODEL])
      }
      await box.fill(QUESTION)
      await box.press('Enter')
      await page.waitForTimeout(3000)
      check('第一句话发出之后，提示不再占地方', !(await told.isVisible()))

      const answers = page.locator('.omne-message[data-role=assistant]')
      await expect(answers.first()).toBeVisible({ timeout: 240_000 })
      await page.waitForTimeout(20_000)
      await desk.shot('under-way')
      const began = Date.now()
      const workspace = d.file('workspace')
      const pages = () =>
        filesIn(workspace).filter(
          name => name.endsWith('.html') && !name.includes('design/') && !name.includes('figures/'),
        )
      const written = () =>
        filesIn(workspace).filter(
          name =>
            name.endsWith('.md') &&
            !/(^|\/)notes\//u.test(name) &&
            statSync(join(workspace, name)).size > 4000,
        )
      const report = () => (WITH_PAGE ? pages() : written())
      let shots = 0
      while (Date.now() - began < MINUTES * 60_000 && report().length === 0) {
        if (Date.now() - began > (shots + 1) * 240_000) {
          shots += 1
          d.step(`${String(shots * 4)} 分钟：${filesIn(workspace).join('，').slice(0, 600)}`)
          await desk.shot(`minute-${String(shots * 4)}`)
        }
        await sleep(5000)
      }
      const made = filesIn(workspace)
      d.step(
        `用了 ${String(Math.round((Date.now() - began) / 60_000))} 分钟；文件：${made.join('，').slice(0, 900)}`,
      )
      check(
        WITH_PAGE ? '交出一份报告网页' : '交出一份 Markdown',
        report().length > 0,
        report().join('，'),
      )
      if (report().length === 0) return { result: '走不通', where: '到点没有报告' }
      // The work is over when the list says of no session that it runs or waits; this run has one session.
      const settled = async minutes => {
        const until = Date.now() + minutes * 60_000
        for (let calm = 0; Date.now() < until;) {
          calm = /处理中|等后台/u.test(await page.innerText('body')) ? 0 : calm + 1
          if (calm === 3) return true
          await sleep(3000)
        }
        return false
      }
      check('交付时会话停了下来', await settled(35))
      const read = name => readFileSync(join(workspace, name), 'utf8')
      const [main] = written().toSorted((a, b) => read(b).length - read(a).length)
      const markdown = main === undefined ? '' : read(main)
      const links = (markdown.match(/\]\(https?:/gu) ?? []).length
      check(
        '报告不短，标了出处',
        markdown.length > 4000 && links > 15,
        `${main}：${String(markdown.length)} 字，${String(links)} 个链接`,
      )
      const headings = [...markdown.matchAll(/^#{1,4} (.+)$/gmu)].map(([, words]) => words)
      const inside = headings.filter(words => /整合|合并|呈现建议|表格代码|本章来源/u.test(words))
      check('标题只对读者说话', inside.length === 0, inside.join('；'))
      const asked = d.omne([
        'read-history',
        '--session',
        JSON.parse(d.omne(['list-sessions', '--relation', 'main']).stdout).body.sessions[0].session,
      ]).stdout
      const designed = filesIn(workspace).some(name => name.endsWith('design/style.css'))
      if (WITH_PAGE) {
        const html = read(pages()[0])
        check(
          '网页是单独设计的，图在页里，不从外面加载',
          designed &&
            /<svg|src="data:image/u.test(html) &&
            !/<(?:img|source|script|link)[^>]*\s(?:src|srcset|href)="(?!data:)/u.test(html),
        )
        const kids = JSON.parse(d.omne(['list-sessions', '--relation', 'child']).stdout).body
          .sessions
        check(
          '网页由专做设计的那个 agent 做',
          kids.some(({ definition }) => definition === 'research-designer'),
          kids.map(({ definition }) => definition).join('，'),
        )
      } else {
        check(
          '关掉之后没有网页，也没有派去做设计',
          pages().length === 0 &&
            !designed &&
            !/research-designer.{0,200}dispatch|dispatch.{0,400}research-designer/su.test(asked),
        )
      }
      await desk.shot('handed-over')
      if (WITH_PAGE) {
        // The preview is a view of its own over the window: a picture of the page does not show it.
        const shown = await desk.app.evaluate(async ({ BrowserWindow }) => {
          const views = BrowserWindow.getAllWindows().flatMap(each => each.contentView.children)
          const view = views.find(each => each.webContents?.getURL().startsWith('omne-document:'))
          if (view === undefined) return null
          const image = await view.webContents.capturePage()
          return { title: view.webContents.getTitle(), png: image.toPNG().toString('base64') }
        })
        if (shown !== null)
          writeFileSync(d.file('shots/preview.png'), Buffer.from(shown.png, 'base64'))
        check('交付的网页在预览里打开了', (shown?.title ?? '') !== '', shown?.title)
      }
      d.step(`最后一段话：${(await answers.last().innerText()).slice(0, 900)}`)

      const last = async () => (await answers.last().innerText()).trim()
      const handed = await last()
      await box.fill('报告里德国 2023 年的销量是从哪里来的？为什么 2024 年掉得那么厉害？')
      await box.press('Enter')
      await sleep(8000)
      check('追问答完了', await settled(12))
      const answer = await last()
      await desk.shot('follow-up')
      d.step(`追问的回答：${answer.slice(-1200)}`)
      const toThePoint = /35[.,]?6|356/u.test(answer) && /BWP|BDH/u.test(answer)
      check(
        '追问答到了点上：数字、出处、原因',
        answer !== handed && toThePoint && answer.length > 150,
      )
      check('页面没有报错', desk.errors.length === 0, desk.errors.join('；').slice(0, 300))
      return { result: checks.every(Boolean) ? '走通' : '走不通' }
    } finally {
      await desk.close()
      const stopped = await d.down(60_000)
      d.step(`服务端 ${stopped.gone ? '停了' : '没停下'}`)
    }
  },
)
