// Research as a person has it, on a fresh deployment with the real model and the real web: a question given with
// /deep-research in the desktop app, the work seen while it runs, the report opened, then a question about the report.
// usage: OPENROUTER_API_KEY=… L_TREE=<tree> xvfb-run -a node research.mjs <run dir>
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, openDesk, signIn } from './desk.mjs'
import { journey, sleep } from './lib.mjs'

const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const QUESTION =
  process.env.L_QUESTION ??
  '家用热泵在中国、日本、德国各发展到哪一步了？我想知道 2020 年以来每年的销量、补贴怎样变、装一台要花多少钱，' +
    '以及哪一国的路子最值得别国学。写成一份报告，要有图。'
const MINUTES = 45

/** Every file under a directory, by its path in it. */
const filesIn = root =>
  !existsSync(root)
    ? []
    : readdirSync(root, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name).slice(root.length + 1))

await journey('research', '在桌面应用里做一次调研：开始、看进展、拿报告、追问', async d => {
  if (key === '') return { result: '走不通', where: '没有 OPENROUTER_API_KEY' }
  const checks = []
  const check = (name, ok, detail) => {
    checks.push(ok)
    d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
  }
  await d.up({ key })
  const desk = await openDesk(d)
  const { page } = desk
  try {
    await signIn(d, page)
    await page.getByRole('button', { name: '新建会话' }).click()
    const box = page.getByRole('combobox', { name: '输入消息' })
    await expect(box).toBeEnabled({ timeout: 60_000 })
    await box.pressSequentially('/deep', { delay: 60 })
    await page.waitForTimeout(1500)
    await desk.shot('menu')
    check(
      '敲 / 就看得到 deep-research 这条命令',
      /deep-research/u.test(await page.innerText('body')),
    )
    await box.fill(`/deep-research ${QUESTION}`)
    await box.press('Enter')

    const answers = page.locator('.omne-message[data-role=assistant]')
    await expect(answers.first()).toBeVisible({ timeout: 240_000 })
    await page.waitForTimeout(20_000)
    await desk.shot('under-way')
    const work = page.getByRole('button', { name: /DynamicWorkflow/u }).first()
    if (await work.isVisible()) {
      await work.click()
      await page.waitForTimeout(90_000)
      await desk.shot('parts')
    }
    const began = Date.now()
    const workspace = d.file('workspace')
    const report = () => filesIn(workspace).filter(name => name.endsWith('.html'))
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
    check('交出一份报告网页', report().length > 0, report().join('，'))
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
    check('交付时会话停了下来', await settled(15))
    const pageFile = join(workspace, report()[0])
    const html = readFileSync(pageFile, 'utf8')
    const text = html.slice(html.indexOf('<main>')).replace(/<[^>]+>/gu, '')
    check(
      '报告不短，标了出处',
      text.length > 4000 && (html.match(/href="https?:/gu) ?? []).length > 15,
      `${String(text.length)} 字，${String((html.match(/href="https?:/gu) ?? []).length)} 个链接`,
    )
    check(
      '有图，图都在页里',
      /<img [^>]*src="data:image/u.test(html) && !/<img [^>]*src="http/u.test(html),
    )
    check(
      '报告网页是 Skill 带的脚本生成的',
      !filesIn(workspace).some(
        file => /\.(?:mjs|js|py)$/u.test(file) && /html|report/iu.test(file),
      ),
    )
    const headings = [...html.matchAll(/<h[1-4][^>]*>(.*?)<\/h[1-4]>/gu)].map(([, words]) => words)
    const inside = headings.filter(words =>
      /整合|合并|呈现建议|表格代码|Open questions|Sources|本章来源/u.test(words),
    )
    check('标题只对读者说话', inside.length === 0, inside.join('；'))
    check(
      '有同名的 Markdown',
      made.some(name => name.endsWith('.md') && statSync(join(workspace, name)).size > 4000),
    )
    await desk.shot('handed-over')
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
})
