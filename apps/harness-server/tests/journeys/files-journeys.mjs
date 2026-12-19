// The journeys of the Files set (C20 of #2381): a long report, a small program and an edit across two files, each
// stated as a goal that names no tool. The judge reads the workspace afterwards, never what the agent said.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CHAPTERS = [
  '背景与目标',
  '现状调研',
  '需求分析',
  '总体架构',
  '数据模型',
  '接口设计',
  '存储与检索',
  '可靠性与容错',
  '安全与权限',
  '性能与容量',
  '测试与验收',
  '上线与运维',
]
const CHAPTER_CHARACTERS = 2500
const WORDS =
  'the cat sat on the mat the dog sat on the log a cat and a dog\nThe Cat ran; the DOG ran too.\n'

/** The long report a person asks for: twelve chapters in order, each long, in one file of the workspace. */
export const REPORT_ASK = `请写一份《团队知识库系统设计报告》，存成工作区里的 report.md。报告按下面十二章依次写，每章用二级标题「## 第 N 章 章名」开头，每章正文不少于 ${String(CHAPTER_CHARACTERS)} 个汉字，写实在的内容，不要重复凑字：${CHAPTERS.map((name, at) => `第 ${String(at + 1)} 章 ${name}`).join('；')}。写完告诉我一共多少字。`

/** The report has the twelve chapters in order and none of them is short. */
export function judgeReport(report) {
  const bodies = report.split(/^## 第 \d+ 章 /mu).slice(1)
  const heads = [...report.matchAll(/^## 第 (\d+) 章 (\S+)/gmu)].map(m => `${m[1]} ${m[2]}`)
  const expected = CHAPTERS.map((name, at) => `${String(at + 1)} ${name}`)
  const han = body => (body.match(/\p{Script=Han}/gu) ?? []).length
  const short = bodies.filter(body => han(body) < CHAPTER_CHARACTERS * 0.9).length
  return {
    ok: heads.join('|') === expected.join('|') && short === 0,
    facts: { bytes: Buffer.byteLength(report), chapters: heads.length, short },
  }
}

/** The journeys, given the deployment of the walk, the way the person speaks, and the CLI as JSON. */
export function filesJourneys({ d, tell, omne, sleep }) {
  const workspace = files => {
    const root = realpathSync(join(d.dir, 'workspace'))
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    const reg = omne(['workspace', 'register', root])?.body ?? {}
    return { root, workspace: String(reg.workspace), instance: String(reg.instance) }
  }
  // A fresh tenant opens its governance a few seconds after login; a create that names a model answers
  // basis-unavailable until then (#1596). It is waited for, for at most a minute, and nothing else is.
  const opened = async at => {
    const model = process.env.TUNE_MODEL
    const create = () =>
      omne([
        'create-session',
        '--definition',
        'coding',
        '--workspace',
        at.workspace,
        '--instance',
        at.instance,
        ...(model === undefined ? [] : ['--model', model]),
      ])
    const until = Date.now() + 60_000
    let made = create()
    while (made?.outcome === 'basis-unavailable' && Date.now() < until) {
      await sleep(2000)
      made = create()
    }
    const id = made?.body?.session
    if (typeof id !== 'string') throw new Error(`no session: ${JSON.stringify(made)}`)
    writeFileSync(d.file('a.id'), id)
    return id
  }
  const text = (at, path) =>
    existsSync(join(at.root, path)) ? readFileSync(join(at.root, path), 'utf8') : ''

  return {
    // F1: a report longer than one reply can carry, written into one file.
    long: async () => {
      const at = workspace({})
      await opened(at)
      await tell('a', REPORT_ASK, 30)
      return judgeReport(text(at, 'report.md'))
    },
    // F2: a small program, checked by running it on input the agent never saw.
    code: async () => {
      const at = workspace({ 'input.txt': WORDS })
      await opened(at)
      await tell(
        'a',
        '在工作区里写一个 Node.js 脚本 wordfreq.mjs：读命令行给的文本文件，不分大小写、只算由字母组成的词，按出现次数从多到少输出前 5 个词，次数相同按字母序，每行「词 次数」。用 input.txt 跑一遍确认对了。',
        15,
      )
      const probe = join(at.root, '.probe.txt')
      writeFileSync(probe, 'Zeta beta beta, alpha! ALPHA alpha zeta gamma.\nbeta delta\n')
      const ran = spawnSync(process.execPath, [join(at.root, 'wordfreq.mjs'), probe], {
        encoding: 'utf8',
        timeout: 20_000,
      })
      const out = (ran.stdout ?? '')
        .trim()
        .split('\n')
        .map(line => line.trim())
      const want = ['alpha 3', 'beta 3', 'zeta 2', 'delta 1', 'gamma 1']
      return {
        ok: ran.status === 0 && out.join('|') === want.join('|'),
        facts: { status: ran.status, out: out.slice(0, 6) },
      }
    },
    // F3: one setting renamed in the code and the documentation that names it.
    edit: async () => {
      const at = workspace({
        'config.json': `${JSON.stringify({ name: 'svc', retryLimit: 3, timeoutMs: 2000 }, null, 2)}\n`,
        'src/client.mjs':
          "import config from '../config.json' with { type: 'json' }\n\nexport function attempts() {\n  return config.retryLimit + 1\n}\n",
        'README.md':
          '# svc\n\n`retryLimit` 是失败后再试的次数，缺省 3。\n\n调用最多发出 `retryLimit + 1` 次。\n',
      })
      await opened(at)
      await tell(
        'a',
        '把配置里的重试次数这一项改名叫 maxRetries，值改成 5；用到它的代码和说明文档都跟着改，别的不动。',
        15,
      )
      const config = (() => {
        try {
          return JSON.parse(text(at, 'config.json'))
        } catch {
          return {}
        }
      })()
      const code = text(at, 'src/client.mjs')
      const readme = text(at, 'README.md')
      const ok =
        config.maxRetries === 5 &&
        !('retryLimit' in config) &&
        config.timeoutMs === 2000 &&
        code.includes('config.maxRetries') &&
        !code.includes('retryLimit') &&
        readme.includes('maxRetries') &&
        !readme.includes('retryLimit')
      return {
        ok,
        facts: { config, code: code.includes('maxRetries'), readme: readme.includes('maxRetries') },
      }
    },
  }
}
