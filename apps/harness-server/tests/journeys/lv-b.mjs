// Live line, segment B: on a real deployment a tenant turns the live model on and gives its key; a session
// that is switched to the official loop `live` with no call to answer goes back to its loop, hands the
// typed input back, and the loop it had answers it on a retry. No call is opened: this costs nothing upstream.
// The key comes from GPT_LIVE_API_KEY of this process and goes to the CLI by standard input only.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { brief } from './common.mjs'
import { journey, sleep } from './lib.mjs'

const LIVE = 'gpt-live-1.1'
const key = process.env.GPT_LIVE_API_KEY ?? ''
delete process.env.GPT_LIVE_API_KEY

await journey('lv-b', '乙段：live 型号可选；没有通话可开时环换回去', async d => {
  if (key === '') return { result: '走不通', where: '这个进程没有 GPT_LIVE_API_KEY' }
  await d.up()
  const login = JSON.parse(readFileSync(join(d.dir, 'omne-home', 'login.json'), 'utf8'))
  const tenant =
    typeof login.tenantId === 'string' ? login.tenantId : JSON.stringify(login.tenantId)
  const live = async () =>
    (await d.call('model/v1', 'list-models', { kind: 'live' }, { revision: 5 })).json?.body
      ?.models ?? []
  const of = () => live().then(models => models.find(each => each.route.endsWith(LIVE)))

  const before = await of()
  d.step(`起初的 live 型号：${brief(before ?? null)}`)
  const on = d.omne([
    'setting',
    'set',
    'model-provider:openai',
    'model-switches',
    '--value',
    JSON.stringify({ live: { [LIVE]: true } }),
  ])
  d.step(`打开开关：退出 ${String(on.status)} ${on.stderr.slice(0, 200)}`)
  // The secret goes in by standard input; nothing of this command is recorded but its exit code.
  const keyed = spawnSync(
    process.execPath,
    [d.cliBin(), 'setting', 'set', 'model-provider:openai', 'apiKey'],
    { env: d.env(), cwd: d.dir, input: `${key}\n`, encoding: 'utf8' },
  )
  d.step(`给密钥：退出 ${String(keyed.status)}`)
  const after = await of()
  d.step(`之后的 live 型号：${brief(after ?? null)}`)
  if (after?.selectable !== true || after?.credential !== 'available')
    return { result: '走不通', where: 'C204：打开开关并给了密钥之后 live 型号仍不可选' }

  const id = d.session('anchor')
  const say = text => d.omne(['send-input', '--session', id, '--tenant', tenant, '--text', text])
  const history = () => d.omne(['read-history', '--session', id, '--tenant', tenant]).stdout
  const terminals = () => history().match(/^#\d+ run\.terminal:[^\n]*/gmu) ?? []
  const until = async (count, minutes = 6) => {
    for (const end = Date.now() + minutes * 60_000; Date.now() < end; await sleep(4000))
      if (terminals().length >= count) return true
    return false
  }
  const selected = async () =>
    (await d.call('session/v1', 'read-loop-selection', { session: id }, { revision: 9 })).json?.body
      ?.loop

  say('只在这个工作目录里做：记住这个词：海獭。只回答「记住了」。')
  await until(1)
  d.step(`文字的一轮：${terminals().at(-1) ?? '没有结束'}；选的环 ${String(await selected())}`)

  const switched = say('/loop live')
  d.step(`人手动选 live 环：退出 ${String(switched.status)} ${switched.stdout.slice(0, 200)}`)
  const now = await selected()
  d.step(`选的环：${String(now)}`)
  if (now !== 'live') return { result: '走不通', where: 'C204：有可选的 live 型号时改选不到 live' }

  say('只回答：我刚才让你记住的词是什么？')
  await until(2)
  const fell = terminals().at(-1) ?? ''
  const back = await selected()
  d.step(`live 环那一轮：${fell}；之后选的环 ${String(back)}`)
  if (back === 'live') return { result: '走不通', where: '没有通话可开时环没有换回去' }
  if (!/failed/u.test(fell))
    return { result: '走不通', where: `取到了人的输入的那一轮没有以失败收尾：${fell}` }

  const retried = d.omne(['retry-run', '--session', id, '--tenant', tenant])
  d.step(
    `重试：退出 ${String(retried.status)} ${retried.stdout.slice(0, 160)}${retried.stderr.slice(0, 160)}`,
  )
  if (retried.status !== 0) say('只回答：我刚才让你记住的词是什么？')
  await until(3)
  const text = history()
  const answered = /message\.assistant:[^\n]*海獭/u.test(
    text.slice(text.lastIndexOf('run.started')),
  )
  d.step(`原来的环答了没有：${String(answered)}；${terminals().at(-1) ?? ''}`)
  return answered
    ? { result: '走通', where: '' }
    : { result: '走不通', where: '换回去之后原来的环没有答出那句话' }
})
