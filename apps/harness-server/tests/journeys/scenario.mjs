// What the scenario journeys share: the person works only in the real desktop app,
// types what a person types, answers the cards on the page, and the take follows. The session is read through
// the CLI of the same person to know when a turn ends.
import { readFileSync, writeFileSync } from 'node:fs'
import { expect } from './desk.mjs'
import { sleep } from './lib.mjs'

const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The person's tenant as the CLI writes it: a session the app made is not known to the CLI, so its reads name the owner. */
export const tenantOf = d => {
  const { tenantId } = JSON.parse(readFileSync(d.file('omne-home/login.json'), 'utf8'))
  return typeof tenantId === 'string' ? tenantId : JSON.stringify(tenantId)
}

function owned(d, verb, name) {
  const done = d.omne([verb, '--session', d.read(`${name}.id`).trim(), '--tenant', tenantOf(d)])
  if (done.status !== 0) throw new Error(`omne ${verb} of ${name}: ${done.stderr.slice(0, 300)}`)
  return done.stdout
}

export const historyOf = (d, name) => owned(d, 'read-history', name)
export const cardsOf = (d, name) => json(owned(d, 'list-cards', name))?.body?.items ?? []

export const sessionIds = d =>
  new Set(d.omne(['list-sessions']).stdout.match(/[0-9a-f]{64}/gu) ?? [])

const keyed = (text, key) =>
  text.match(new RegExp(`"key":"${key}","value":\\{"kind":"string","value":"([^"]+)"`, 'u'))?.[1]

/** The calls in a history, as `<tool> <command>` and, through Tools, the target, in order. */
export function callsIn(history) {
  return [...history.matchAll(/\[tool call (\S+) \S+\] ([^\n]*)/gu)].map(([, tool, rest]) =>
    [tool, keyed(rest, 'command'), tool === 'Tools' ? keyed(rest, 'name') : undefined]
      .filter(Boolean)
      .join(' '),
  )
}

export const assistantSaid = history =>
  (
    history
      .split(/^#\d+ /mu)
      .filter(part => part.startsWith('message.assistant: ') && !part.includes('[tool call'))
      .at(-1) ?? ''
  )
    .replace('message.assistant: ', '')
    .replace(/\[reasoning_state\]\s*$/u, '')
    .trim()

/** Opens a new session in the app, says `text` and answers the id of the session it made. */
export async function newSessionSaying(d, page, take, text, name) {
  const before = sessionIds(d)
  await page.getByRole('button', { name: '新建会话' }).click()
  const box = page.getByRole('combobox', { name: '输入消息' })
  await expect(box).toBeVisible({ timeout: 30_000 })
  await box.fill(text)
  take.mark(`人：${text}`)
  await box.press('Enter')
  for (let turn = 0; turn < 60; turn += 1) {
    const made = [...sessionIds(d)].filter(id => !before.has(id))
    if (made.length === 1) {
      d.record(`- 会话 ${name}：\`${made[0]}\``)
      writeFileSync(d.file(`${name}.id`), made[0])
      return made[0]
    }
    await sleep(1000)
  }
  throw new Error('the app made no session')
}

/** Answers the pending cards of the open session on the page, as a person does: a choice it recommends or the first one; words when there is no choice. */
export async function answerOnPage(d, page, take) {
  const area = page.getByRole('region', { name: '这个会话待答的问题' })
  await expect(area).toBeVisible({ timeout: 30_000 })
  const cards = area.locator('article[data-card]:visible')
  const count = await cards.count()
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index)
    const title = (
      await card
        .locator('h3')
        .first()
        .innerText()
        .catch(() => '')
    ).trim()
    const rows = card.getByRole('radio')
    const buttons = card.locator('.hitl-answer button:not(.hitl-decline-link)')
    let answer
    if ((await rows.count()) > 0) {
      const labels = await rows.allInnerTexts()
      const pick = Math.max(
        0,
        labels.findIndex(label => /推荐|recommended/iu.test(label)),
      )
      await rows.nth(pick).click()
      answer = labels[pick] ?? `第 ${String(pick + 1)} 项`
    } else if ((await buttons.count()) > 0) {
      const labels = await buttons.allInnerTexts()
      const pick = Math.max(
        0,
        labels.findIndex(label => /允许|推荐|好|是/u.test(label)),
      )
      await buttons.nth(pick).click()
      answer = labels[pick]
    } else {
      answer = '你看着办就行。'
      await card.getByRole('textbox', { name: '用自己的话回答' }).fill(answer)
    }
    take.mark(`人答卡「${title.slice(0, 30)}」：${String(answer).trim().slice(0, 30)}`)
    d.step(`答卡「${title}」：${String(answer).trim()}`)
  }
  const submit = area.getByRole('button', { name: '提交' })
  if ((await submit.count()) > 0 && (await submit.first().isEnabled())) await submit.first().click()
}

/** Follows the session `name` until it has `count` ended runs, answering its cards on the page; marks each call. */
export async function follow(d, page, take, name, count, minutes) {
  const until = Date.now() + minutes * 60_000
  let seen = 0
  let cardsAnswered = 0
  while (Date.now() < until) {
    const history = historyOf(d, name)
    const calls = callsIn(history)
    for (const call of calls.slice(seen)) take.mark(`agent 调 ${call}`)
    seen = calls.length
    const ended = (history.match(/^#\d+ run\.terminal:/gmu) ?? []).length
    if (ended >= count) return { ended, calls, cardsAnswered, history }
    if (cardsOf(d, name).length > 0) {
      await answerOnPage(d, page, take)
      cardsAnswered += 1
      await sleep(4000)
      continue
    }
    await sleep(4000)
  }
  return { timeout: true, calls: callsIn(historyOf(d, name)), cardsAnswered }
}

/** The names of the plugins the person holds. */
export function pluginNames(d) {
  return d
    .omne(['asset', 'list', 'plugin'])
    .stdout.split('\n')
    .slice(1)
    .map(line => line.trim().split(/\s{2,}/u)[0])
    .filter(name => name !== undefined && name !== '')
}

/** The usage of one session from `query-usage`, kept as `<name>.usage.json`: model calls, tokens by kind, cost. */
export function usageOf(d, name, since) {
  const done = d.omne([
    'query-usage',
    '--since',
    since,
    '--before',
    new Date(Date.now() + 60_000).toISOString(),
    '--zone',
    'UTC',
    '--session',
    d.read(`${name}.id`).trim(),
  ])
  writeFileSync(d.file(`${name}.usage.json`), done.stdout || done.stderr)
  const total = json(done.stdout)?.body?.total
  if (total === undefined) return { status: done.status, tokens: {} }
  const tokens = Object.fromEntries(
    Object.entries(total.tokens ?? {}).map(([kind, value]) => [kind, Number(value.known)]),
  )
  const cost = (total.cost?.sums ?? []).map(sum => `${sum.known} ${sum.unit}`).join(', ')
  return { status: done.status, modelCalls: total.calls, tokens, cost }
}
