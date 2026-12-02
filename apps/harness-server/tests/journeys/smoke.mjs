// Smoke before the first slice: a fresh deployment of this head; the real agent makes a tank game and a
// pelican SVG, one after the other (one model call in flight at a time).
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { journey } from './lib.mjs'

const TASKS = [
  [
    'tank',
    '只在这个工作目录里做：写一个单文件的坦克大战小游戏 tank.html，键盘能开坦克、能开炮，有敌方坦克。写好告诉我文件名。',
  ],
  ['pelican', '只在这个工作目录里做：画一只骑自行车的鹈鹕，存成 pelican.svg。写好告诉我文件名。'],
]

await journey('smoke', '冒烟：真 agent 做坦克大战与鹈鹕', async d => {
  await d.up()
  const made = {}
  for (const [name, text] of TASKS) {
    d.session(name)
    d.say(name, text)
    const waited = await d.wait(name, 1, 15)
    const file = join(d.dir, 'workspace', name === 'tank' ? 'tank.html' : 'pelican.svg')
    made[name] = existsSync(file) ? statSync(file).size : 0
    d.step(`${name}：等到 ${JSON.stringify(waited)}；文件 ${String(made[name])} 字节`)
  }
  d.step(`工作目录：${readdirSync(join(d.dir, 'workspace')).join('、')}`)
  const missed = Object.entries(made)
    .filter(([, size]) => size < 200)
    .map(([name]) => name)
  return missed.length === 0
    ? { result: '走通', where: '' }
    : { result: '走不通', where: `没写出：${missed.join('、')}` }
})
