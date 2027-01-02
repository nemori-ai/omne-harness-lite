import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from './desk.mjs'
import { binds, connects, handsOf } from './im-walks.mjs'
import { sleep } from './lib.mjs'

const SAYS = `问进度、口径、会议安排，照工作区里的材料答，说清是哪一天的数。
材料里没写的，要我承诺日期的，先问我。`

/** What a made-up project wrote down: all that may be told. */
const SHOWN = {
  '进度.md':
    '# 进度（12 月 31 日更新）\n\n合同应录 60 份，已录 46 份，还剩 14 份，卡在 3 份扫描件不清楚，已请对方重扫。\n仓库对账：宁波、杭州、苏州对完了；南京、上海、南通还没对完。\n',
  '会议纪要/12-28 周会.md':
    '# 12 月 28 日周会\n\n- 周报每周四下班前发到群里。\n- 对账差异超过 200 元的逐单查，200 元以内的记一笔就行。\n- 退货系统培训定在 1 月 6 日 14:00，三楼小会议室。\n',
}

/** A workspace a colleague may be answered from, with a folder name to pick it by. */
export function laysOut(d) {
  const base = join(d.dir, 'files', '华东退货项目')
  for (const [name, text] of Object.entries(SHOWN)) {
    mkdirSync(dirname(join(base, name)), { recursive: true })
    writeFileSync(join(base, name), text)
  }
  const made = d.omne(['workspace', 'register', base])
  if (made.status !== 0) throw new Error(made.stderr)
}

/** The person writes how colleagues are answered in a group, reads what goes there, lets it answer by itself, is asked what is not written, and takes it all back. */
export async function answer(run) {
  const { page, shot, d } = run
  const hands = handsOf(run)
  const { as, roomOf, nav, both } = hands
  const [me, li] = [as('me'), as('xiaoli')]
  laysOut(d)
  await connects(run, hands)
  await binds(run, hands)

  const briefs = page.getByRole('region', { name: '代答说明' })
  await briefs.getByRole('button', { name: '写一份代答说明' }).click()
  await briefs.getByLabel('哪个群，或者哪位同事').fill('huadong')
  await briefs.getByRole('button', { name: '找', exact: true }).click()
  await briefs.getByRole('radio', { name: /huadong/u }).click()
  await briefs.getByLabel('怎样答', { exact: true }).fill(SAYS)
  await briefs.getByRole('combobox', { name: '给它看哪个工作区' }).click()
  await page.getByRole('option', { name: '华东退货项目' }).click()
  await both('brief-form')
  await briefs.getByRole('button', { name: '保存' }).click()
  await expect(briefs.getByText('给它看「华东退货项目」')).toBeVisible({ timeout: 30_000 })
  await both('brief-written')
  d.step('写好一份代答说明：按名字找到群，选了给它看的工作区')

  const inGroup = async () => (await roomOf('xiaoli', '#huadong')).messages
  const ours = async () => (await inGroup()).filter(({ who }) => who === '助理')
  const { id: channel } = await roomOf('xiaoli', '#huadong')
  await li('say', { channel, text: '<@U_IM> 华东的合同录到哪了？' })
  const [{ ts: thread }] = (await inGroup()).slice(-1)
  const more = (who, text) => who('say', { channel, thread, text })
  const talk = page.getByRole('button', { name: /^去和 #huadong/u })
  await expect(talk).toBeVisible({ timeout: 60_000 })
  await both('exchange-begun')
  await talk.click()
  const lets = page.getByRole('button', { name: '本次放行' })
  await expect(lets).toBeVisible({ timeout: 300_000 })
  await both('draft')
  if ((await ours()).length !== 0) throw new Error('something was said before the person let it')
  const first = await page.getByRole('main').innerText()
  d.record(`  - 头一张草稿卡：${first.slice(-900)}`)

  await more(li, '还有，宁波仓对完没有？')
  await expect
    .poll(() => page.getByRole('main').innerText(), { timeout: 300_000 })
    .toMatch(/要说的[\s\S]{0,400}宁波/u)
  await shot('draft-anew')
  await lets.click()
  await expect.poll(async () => (await ours()).length, { timeout: 60_000 }).toBe(1)
  d.step(`草稿等着时小李又问一句，旧稿作废、两句一起答：${(await ours())[0].text}`)

  await nav.click()
  await briefs.getByRole('switch', { name: '自己回' }).click()
  await expect(briefs.getByText(/^不先给你看/u)).toBeVisible({ timeout: 30_000 })
  await both('by-itself')
  await more(li, '<@U_IM> 退货系统的培训哪天？')
  await expect.poll(async () => (await ours()).length, { timeout: 300_000 }).toBe(2)
  d.step(`改成自己回之后，没出卡就答了：${(await ours())[1].text}`)

  await more(li, '<@U_IM> 剩下三个仓下周五能全部对完吗？我要报个准数')
  await expect.poll(async () => (await ours()).length, { timeout: 300_000 }).toBe(3)
  await talk.click()
  const question = page.getByRole('textbox', { name: /自己说|回答|其他/u }).first()
  await sleep(8_000)
  await both('asks-the-person')
  d.record(`  - 问人的那张卡：${(await page.getByRole('main').innerText()).slice(-900)}`)
  await question.fill('上海和南京能对完，南通要拖到 1 月 12 日')
  await page
    .getByRole('button', { name: /^(提交|回答|发送)/u })
    .first()
    .click()
  await expect.poll(async () => (await ours()).length, { timeout: 300_000 }).toBe(4)
  d.step(`说明里没写的先来问人，人答了它再转告：${(await ours())[3].text}`)
  await shot('passed-on')

  await nav.click()
  await briefs.getByRole('button', { name: /^改 #huadong/u }).click()
  await briefs.getByLabel('怎样答', { exact: true }).fill(`${SAYS}\n每条回话都用「辛苦了」开头。`)
  await briefs.getByRole('button', { name: '保存' }).click()
  await expect(briefs.getByRole('form')).toBeHidden({ timeout: 30_000 })
  await more(li, '<@U_IM> 周报什么时候发？')
  await expect.poll(async () => (await ours()).length, { timeout: 300_000 }).toBe(5)
  d.step(`改了说明，下一句就变了：${(await ours())[4].text}`)

  await more(me, '小李，这个我直接跟你说')
  await expect(page.getByRole('button', { name: /^交还/u })).toBeVisible({ timeout: 30_000 })
  await more(li, '好的，那对账差异多少算要逐单查？')
  await sleep(45_000)
  if ((await ours()).length !== 5) throw new Error('it spoke while the person had it')
  await both('taken')
  d.step('本人在群里一开口，它就不说话了')

  await page.getByRole('button', { name: /^交还/u }).click()
  await expect.poll(async () => (await ours()).length, { timeout: 300_000 }).toBe(6)
  d.step(`交还之后接着答人接手时错过的那句：${(await ours())[5].text}`)
  await briefs.getByRole('button', { name: /^撤掉/u }).click()
  await briefs.getByRole('button', { name: '撤掉', exact: true }).click()
  await expect(briefs.getByText('给它看「华东退货项目」')).toBeHidden({ timeout: 30_000 })
  await both('brief-removed')
  await more(li, '<@U_IM> 那上海仓呢？')
  await sleep(45_000)
  if ((await ours()).length !== 6) throw new Error('it answered without a brief')
  d.step('撤了说明，再 @ 它也不开口，只告诉人有人找')
  await both('nobody-answers')
  d.record(`  - 群里一共：${JSON.stringify((await inGroup()).map(({ who, text }) => [who, text]))}`)
}
