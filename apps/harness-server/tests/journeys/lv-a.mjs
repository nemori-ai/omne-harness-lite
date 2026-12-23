// Live line, segment A: a session is created with a model and a reasoning effort, a spawned sub agent takes
// the definition, the model and the effort of its dispatcher, and the loop help names the new node and fields.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { askAgent, brief } from './common.mjs'
import { journey, sleep } from './lib.mjs'

const SESSION = 'session/v1'
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

await journey('lv-a', '甲段：建会话与派发的参数补全', async d => {
  await d.up()
  const session = (operation, body) => d.call(SESSION, operation, body, { revision: 9 })
  // The creation acts for the tenant of the login: its body names no tenant.
  const create = body =>
    d.call(SESSION, 'create-session', body, { revision: 9, plain: true }).then(a => a.json)
  const listed = (await d.call('model/v1', 'list-models', {}, { revision: 5 })).json
  const models = listed?.body?.models ?? []
  const model = models.find(
    each =>
      each.selectable &&
      each.credential === 'available' &&
      (each.reasoningEfforts ?? []).length > 0,
  )
  if (model === undefined)
    return { result: '走不通', where: `没有带推理强度的可选模型：${brief(listed)}` }
  const effort = model.reasoningEfforts.at(-1)
  d.step(
    `选的模型 ${model.route}，推理强度 ${effort}（它支持 ${model.reasoningEfforts.join('、')}）`,
  )

  // C101: the creation carries the effort; the first selection the session stands at is that one.
  const created = await create({
    createCallId: randomUUID(),
    definition: 'coding',
    model: model.route,
    reasoningEffort: effort,
    purpose: 'lv-a',
  })
  const parent = created?.body?.session
  d.step(`建会话带模型与强度：${brief(created)}`)
  if (typeof parent !== 'string') return { result: '走不通', where: 'C101：没有建出会话' }
  const stands = (await session('read-model-selection', { session: parent })).json
  d.step(`读它的模型选择：${brief(stands)}`)
  if (stands?.body?.model !== model.route || stands?.body?.reasoningEffort !== effort)
    return { result: '走不通', where: 'C101：会话起初的选择不是建会话时带的那一份' }
  const alone = await create({
    createCallId: randomUUID(),
    definition: 'coding',
    reasoningEffort: effort,
    purpose: 'lv-a',
  })
  d.step(`只带强度不带模型：${brief(alone)}`)
  if (alone?.outcome !== 'invalid' || alone?.body?.model?.reason !== 'effort-without-model')
    return { result: '走不通', where: 'C101：只带强度不带模型没有被拒' }
  const unsupported = EFFORTS.find(each => !model.reasoningEfforts.includes(each))
  if (unsupported !== undefined) {
    const refused = (
      await session('create-session', {
        createCallId: randomUUID(),
        definition: 'coding',
        model: model.route,
        reasoningEffort: unsupported,
        purpose: 'lv-a',
      })
    ).json
    d.step(`型号不支持的一档 ${unsupported}：${brief(refused)}`)
    if (refused?.outcome !== 'invalid' || refused?.body?.model?.reason !== 'unsupported-effort')
      return { result: '走不通', where: 'C101：型号不支持的一档没有被拒' }
  } else d.step('这个型号五档都支持，不支持的一档这一步没有可验的')

  // C104: the agent of that session spawns a sub agent and names nothing; the child takes what the parent has.
  // The CLI did not create this session, so each command names its tenant.
  const login = JSON.parse(readFileSync(join(d.dir, 'omne-home', 'login.json'), 'utf8'))
  const tenant =
    typeof login.tenantId === 'string' ? login.tenantId : JSON.stringify(login.tenantId)
  const of = (verb, id, more = []) => d.omne([verb, '--session', id, '--tenant', tenant, ...more])
  const sessions = () => new Set(d.omne(['list-sessions']).stdout.match(/[0-9a-f]{64}/gu) ?? [])
  const before = sessions()
  const sent = of('send-input', parent, [
    '--text',
    '只在这个工作目录里做：用分叉的方式派一个子 agent，不要给它指定 agent 定义、模型和推理强度，让它只回答「2 加 3 等于几」。等它的报告回来，把它的回答原样告诉我。',
  ])
  d.step(`发输入：退出 ${String(sent.status)} ${sent.stderr.slice(0, 200)}`)
  if (sent.status !== 0) return { result: '走不通', where: 'C104：输入没有发出去' }
  let history = ''
  for (const until = Date.now() + 12 * 60_000; Date.now() < until; await sleep(5000)) {
    history = of('read-history', parent).stdout
    if (/^#\d+ run\.terminal:/mu.test(history)) break
  }
  const called =
    /\[tool call ([A-Za-z]+) [^\]]*\] \{"entries":\[\{"key":"command","value":\{"kind":"string","value":"([a-z-]+)"/gu
  const calls = [...history.matchAll(called)].map(([, tool, command]) => `${tool} ${command}`)
  d.step(
    `这一轮结束了没有：${String(/^#\d+ run\.terminal:/mu.test(history))}；工具调用：${calls.join('、')}`,
  )
  if (!calls.includes('Agents dispatch'))
    return { result: '走不通', where: `C104：agent 没有派发：${calls.join('、')}` }
  const children = [...sessions()].filter(id => !before.has(id) && id !== parent)
  d.step(`新出现的会话：${children.join('、')}`)
  if (children.length === 0) return { result: '走不通', where: 'C104：没有子会话' }
  const child = (await session('read-model-selection', { session: children[0] })).json
  d.step(`子会话的模型选择：${brief(child)}`)
  if (child?.body?.model !== model.route || child?.body?.reasoningEffort !== effort)
    return { result: '走不通', where: 'C104：分叉出去的子会话没有沿用派发方的模型与推理强度' }

  // C106, C107: what an agent reads when it asks how a loop definition is written.
  const helped = await askAgent(
    d,
    'help',
    '看一下「怎样写一份环定义」的帮助。把里面讲 agent 节点和 select_loop 节点的那两条原样抄给我，不要改写。',
  )
  d.step(`环的帮助里的两条：${helped.text.slice(0, 900)}`)
  const names = ['select_loop', 'spawn', 'model', 'effort']
  const missing = names.filter(name => !helped.text.includes(name))
  return missing.length === 0
    ? { result: '走通', where: '' }
    : { result: '走不通', where: `C106、C107：帮助里没有 ${missing.join('、')}` }
})
