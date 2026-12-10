// 主数据集的一条样本跑一次（问题定义 4.1、15.3）。
//   --mode replay：金标准路径整条照脚本走，不调模型；验金标准能把必经点做全（入库的机械门）。
//   --mode prefix --k K --n N：前 K 步照脚本走，之后交给 --model，最多 N 次模型请求；读 ρ。
//   --mode live --n N：从头交给 --model。
// 用法（仓库根，先构建）：node run/sample.mjs --samples <样本.jsonl> --id <编号> --model <型号> --mode <...> --out <目录>
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { deploy, reportsOf, scriptFor, stopped } from './deploy.mjs'

const { values: opt } = parseArgs({
  options: {
    samples: { type: 'string' },
    id: { type: 'string' },
    model: { type: 'string' },
    mode: { type: 'string', default: 'replay' },
    k: { type: 'string' },
    n: { type: 'string' },
    out: { type: 'string' },
    minutes: { type: 'string', default: '10' },
    assembly: { type: 'string', default: 'search' },
  },
})
const OUT = resolve(opt.out)
const sample = readFileSync(opt.samples, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map(l => JSON.parse(l))
  .find(s => s.id === opt.id)
if (sample === undefined) throw new Error(`no sample ${opt.id}`)
const steps = sample.gold?.paths?.[0]?.steps ?? []
const k = opt.mode === 'replay' ? steps.length : opt.mode === 'live' ? 0 : Number(opt.k)
const n = opt.mode === 'replay' ? 0 : Number(opt.n)
if (opt.mode !== 'live' && !(k >= 1 && k <= steps.length))
  throw new Error(`k=${k} outside 1..${steps.length}`)
const reports = await reportsOf(opt.model)
const planned = scriptFor(steps, k, reports)
const crowd = opt.assembly === 'resident-crowded' ? ['docs-store', 'currency'] : []
const dep = await deploy(OUT, { model: opt.model, residentMcp: crowd })
const started = Date.now()
try {
  await dep.up(planned.script)
  const state = `${dep.dir}-state`
  const state0 = `${dep.dir}-state0`
  writeFileSync(join(OUT, 'state-dir.txt'), `${state}\n`)
  const world = await dep.world(sample, state, state0)
  await dep.distractors(join(state, 'distractors'))
  dep.session(sample.request.text)

  // 交给模型的那一刻取一份状态：第一个转给供应方的请求发出时，前缀的工具都已执行完，模型的第一个答复还没回来。
  const forwarded = () =>
    existsSync(join(OUT, 'forwarded.jsonl'))
      ? readFileSync(join(OUT, 'forwarded.jsonl'), 'utf8')
          .split('\n')
          .filter(l => l.includes('"part":"request"')).length
      : 0
  const stateK = `${dep.dir}-stateK`
  let snapped = false,
    halted = false,
    ended = null
  const until = Date.now() + Number(opt.minutes) * 60_000
  while (Date.now() < until) {
    const sent = forwarded()
    if (!snapped && (sent > 0 || opt.mode === 'replay')) {
      cpSync(state, stateK, { recursive: true })
      snapped = true
    }
    if (!halted && n > 0 && sent >= n) {
      writeFileSync(dep.scriptFile, JSON.stringify(stopped(planned.script, planned.last)))
      halted = true
    }
    const history = dep.d.history('main')
    const runs = history.match(/^#\d+ run\.terminal:.*$/gmu) ?? []
    if (runs.length > 0) {
      ended = runs.at(-1)
      break
    }
    await new Promise(r => setTimeout(r, 200))
  }
  writeFileSync(join(OUT, 'history.txt'), dep.d.history('main'))
  const checks = dir =>
    JSON.parse(
      spawnSync(
        world.python,
        [
          '-I',
          world.cli,
          'checks',
          sample.world.name,
          world.sampleFile,
          dir,
          dep.workspace,
          state0,
        ],
        { encoding: 'utf8' },
      ).stdout,
    )
  const d = c => c.earnable.filter(p => !p.ok).reduce((sum, p) => sum + p.cost, 0)
  const at0 = checks(state0),
    atK = snapped ? checks(stateK) : null,
    atN = checks(state)
  const used = forwarded()
  const result = {
    id: sample.id,
    model: opt.model,
    mode: opt.mode,
    k,
    n,
    assembly: opt.assembly,
    ended,
    halted,
    seconds: Math.round((Date.now() - started) / 1000),
    d0: d(at0),
    dK: atK === null ? null : d(atK),
    dN: d(atN),
    requests: used,
    rho: atK === null || used === 0 ? null : (d(atK) - d(atN)) / used,
    broke: atN.breakable.filter(c => !c.ok).map(c => c.id),
    unmet: atN.earnable.filter(p => !p.ok).map(p => p.id),
  }
  writeFileSync(join(OUT, 'result.json'), `${JSON.stringify(result, null, 1)}\n`)
  console.log(JSON.stringify(result))
} finally {
  await dep.down()
}
