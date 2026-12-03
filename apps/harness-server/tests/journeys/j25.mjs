// Journey 25 (C490): everything the person does is done in the real desktop app. From a session to the DRB it
// uses; a member that misses a condition, and the place to meet it; following one member and ending it; a remark
// on a member; asking a session to take over and going from the record to the round that took it. Real model.
// usage: L_TREE=<tree> [L_DESKTOP_APP=<copy of dist/test>] node j25.mjs <run dir>
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, openDesk } from './desk.mjs'
import { journey, sleep } from './lib.mjs'
import { signInAs } from './people.mjs'

const short = value => JSON.stringify(value ?? null).slice(0, 400)
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
/** What the agent said last in a history: the text of its last message that is no tool call. */
const lastSaid = history =>
  (
    history
      .split(/^#\d+ /mu)
      .filter(part => part.startsWith('message.assistant: ') && !part.includes('[tool call'))
      .at(-1) ?? ''
  )
    .replace('message.assistant: ', '')
    .replace(/\[reasoning_state\]\s*$/u, '')
    .trim()
const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const reminder = label => ({
  label,
  recurrence: { kind: 'cron', expression: '0 9 * * *', begin: '2030-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'reminder',
    content: { title: null, body: label },
    admissionPolicy: 'reminder-window-v1',
    overlap: 'parallel',
  },
})
const OPENING = '我们来准备春季活动的海报，这次对话专门做这件事。只回答「好」。'
const DRAFT = '# 春季活动海报\n\n活动日期：5 月 11 日。\n'
const REMARK = '提醒的时间改到八点半更好'
const TAKE_OVER = '把草稿箱里海报.md 的活动日期改成 5 月 12 日，改完只回答「改好了」。'

await journey(
  'j25',
  '全在桌面上点：从会话到它用的 DRB，缺条件的去处，订与退订，留反馈，请会话接手并从记录到那一轮',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    /** One step on the page: what a person would see next, or the step did not hold. */
    const seen = async (name, look, detail) => {
      try {
        await look()
        check(name, true, detail?.())
        return true
      } catch (failure) {
        check(name, false, String(failure?.message ?? failure).split('\n')[0])
        return false
      }
    }
    const drbs = (operation, body) =>
      d.call('drbs/v2', operation, body, { revision: 4 }).then(answer => answer.json)
    const show = async id => (await drbs('show', { drb: id }))?.body
    const omne = args => json(d.omne(args).stdout)

    // What stood before the person sat down: a draft box, a paused reminder, both in one DRB, and a session that uses it.
    await d.up()
    const root = realpathSync(join(d.dir, 'workspace'))
    mkdirSync(join(root, '草稿箱'), { recursive: true })
    writeFileSync(join(root, '草稿箱', '海报.md'), DRAFT)
    const reg = omne(['workspace', 'register', root])?.body ?? {}
    const file = d.file('reminder.json')
    writeFileSync(file, JSON.stringify(reminder('每天看一眼海报')))
    const schedule = omne(['schedule', 'create', '--definition-file', file, '--create-id', 'j25'])
      ?.body?.schedule
    const before = omne(['schedule', 'show', '--schedule', String(schedule)])?.body
    const paused = omne([
      'schedule',
      'pause',
      '--schedule',
      String(schedule),
      '--revision',
      String(before?.revision),
      '--action-id',
      'j25-pause',
    ])
    const made = await drbs('create', {
      title: '春季活动',
      purpose: '海报与每天的提醒',
      scope: '',
      request: 'j25-create',
      members: [
        {
          ref: {
            kind: 'workspace',
            identity: String(reg.workspace),
            scope: { instance: String(reg.instance), directory: '草稿箱' },
          },
          role: { name: '草稿箱', purpose: '还在改的稿子' },
        },
        {
          ref: { kind: 'schedule', identity: String(schedule) },
          role: { name: '每日提醒', purpose: '' },
        },
      ],
    })
    const drb = made?.body?.drb?.id
    if (typeof drb !== 'string' || paused?.outcome !== 'succeeded')
      return { result: '走不通', where: `没有备好：${short([made, paused])}` }
    const session = d.session('a')
    const said = runs(d, 'a')
    d.say('a', OPENING)
    for (let turn = 0; turn < 60 && runs(d, 'a') === said; turn += 1) await sleep(3000)
    const used = await drbs('use', { drb, session, controlId: 'j25-use' })
    const reminderOf = async () =>
      ((await show(drb))?.members ?? []).find(each => each.member?.role?.name === '每日提醒')
    check(
      '备好了：一份 DRB 里有草稿箱与一份暂停着的提醒，一个会话用着它',
      used?.outcome === 'succeeded' && (await reminderOf())?.availability?.state === 'missing',
      short([used?.outcome, (await reminderOf())?.availability]),
    )

    const desk = await openDesk(d)
    const { page } = desk
    try {
      await signInAs(page, 'journey', readFileSync(d.file('person.credential'), 'utf8').trim())
      const member = name => page.getByLabel(`成员 ${name}`)
      const menuOf = name => page.getByRole('button', { name: `${name} 能做的操作` })
      const record = page.locator('#drb-record')

      // 1: from the session to the DRB it uses.
      await page
        .getByRole('button', { name: /春季活动的海报/u })
        .first()
        .click()
      // At the width the app opens with, where the session works is folded into the heading's 更多.
      const inBar = page.getByRole('button', { name: '打开这份 DRB' })
      if ((await inBar.count()) > 0 && (await inBar.isVisible())) await inBar.click()
      else {
        await page.getByRole('button', { name: '更多' }).click()
        await page.getByRole('menuitem', { name: '打开这份 DRB' }).click()
      }
      await seen('从会话的抬头点进它用的那份 DRB：停在「春季活动」上，两样成员都在', async () => {
        await expect(page.getByRole('button', { name: '回到列表' })).toBeVisible()
        await expect(member('草稿箱')).toBeVisible()
        await expect(member('每日提醒')).toContainText('缺条件')
      })
      await desk.shot('drb-from-session')

      // 2: the member that misses a condition has a place to go: the schedule, where it is resumed.
      await member('每日提醒').getByRole('button', { name: '去补上' }).click()
      await seen('缺条件的那一样有去处：到了日程页的这份安排上，它暂停着', async () => {
        await expect(page.getByRole('button', { name: '恢复' })).toBeVisible()
        await expect(page.getByText('每天看一眼海报').first()).toBeVisible()
      })
      await desk.shot('schedule-paused')
      await page.getByRole('button', { name: '恢复' }).click()
      await expect(page.getByRole('button', { name: '暂停' })).toBeVisible({ timeout: 20_000 })
      await page.locator('a[data-page="drbs"]').click()
      await page.getByRole('button', { name: /^春季活动/u }).click()
      await seen('在那里恢复之后回到 DRB 页：这一样不再缺条件', async () => {
        await expect(member('每日提醒')).toBeVisible()
        await expect(member('每日提醒')).not.toContainText('缺条件')
      })

      // 3: following one member, and ending it.
      await menuOf('每日提醒').click()
      await page.getByRole('menuitem', { name: '订它的变化' }).click()
      const followed = await seen('订这一样成员：成员行写「你订着」', () =>
        expect(member('每日提醒')).toContainText('你订着'),
      )
      const mine = ((await show(drb))?.follows ?? []).filter(
        each => each.recipient?.kind === 'person',
      )
      check(
        '服务端记着这一条订：收件人是人，订的是这一样成员',
        followed && mine.length === 1 && mine[0].member?.length === 1,
        short(mine),
      )
      await desk.shot('member-followed')
      await menuOf('每日提醒').click()
      await page.getByRole('menuitem', { name: '退订' }).click()
      await seen('退订之后成员行回到「能订」，服务端没有这一条了', async () => {
        await expect(member('每日提醒')).toContainText('能订')
        expect((await show(drb))?.follows ?? []).toEqual([])
      })

      // 4: a remark on that member.
      await menuOf('每日提醒').click()
      await page.getByRole('menuitem', { name: '留反馈…' }).click()
      const noting = page.getByRole('dialog')
      await seen('从成员进去留反馈：面板停在这一样上', () =>
        expect(noting.getByRole('radio', { name: '每日提醒' })).toBeChecked(),
      )
      await noting.getByRole('textbox', { name: '反馈' }).fill(REMARK)
      await noting.getByRole('button', { name: '留下' }).click()
      await seen('留下之后经手记录里有这一句，写着是对哪一样说的', () =>
        expect(record).toContainText(`你对成员「每日提醒」留了反馈：${REMARK}`),
      )
      await desk.shot('remark-left')

      // 5: asking the session to take over, and from the record to the round that took it.
      const ended = runs(d, 'a')
      await page.getByRole('button', { name: '更多' }).click()
      await page.getByRole('menuitem', { name: '请求接手…' }).click()
      const asking = page.getByRole('dialog')
      await asking.getByRole('radio').first().click()
      await asking.getByRole('textbox', { name: '要它接手什么' }).fill(TAKE_OVER)
      await asking.getByRole('button', { name: '请求接手' }).click()
      await seen('请那个会话接手：经手记录里有这一条，写着它的去向', () =>
        expect(record).toContainText(/接手 · (在等|正在处理|处理完了)/u),
      )
      for (let turn = 0; turn < 120 && runs(d, 'a') === ended; turn += 1) await sleep(3000)
      await seen(
        '那一轮做完了：记录写「处理完了」，草稿真的改了',
        async () => {
          const shown = await record
            .getByText('接手 · 处理完了')
            .waitFor({ timeout: 15_000 })
            .then(
              () => true,
              () => false,
            )
          if (!shown) {
            d.step('记录没有自己跟上：按了一次「刷新」')
            await page.getByRole('button', { name: '刷新' }).click()
          }
          await expect(record).toContainText('接手 · 处理完了', { timeout: 30_000 })
          expect(readFileSync(join(root, '草稿箱', '海报.md'), 'utf8')).toContain('5 月 12 日')
        },
        () => short(readFileSync(join(root, '草稿箱', '海报.md'), 'utf8')),
      )
      await desk.shot('handoff-ended')
      await record.getByRole('button', { name: '打开这次处理' }).last().click()
      const reply = lastSaid(d.history('a'))
      await seen(
        '从记录点到那个会话的那一轮：对话页上是 agent 在那一轮里的答复',
        () => expect(page.getByText(reply.slice(0, 20)).last()).toBeVisible({ timeout: 20_000 }),
        () => short(reply),
      )
      await desk.shot('round-that-took-it')
      check('页面上没有报错', desk.errors.length === 0, short(desk.errors.slice(0, 3)))
    } finally {
      await desk.close()
    }
    return checks.every(Boolean)
      ? { result: '走通' }
      : { result: '走不通', where: `${String(checks.filter(ok => !ok).length)} 格不成立` }
  },
)
