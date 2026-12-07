import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  SCORECARD_PATH,
  compare,
  gaps,
  renderGaps,
  renderScore,
  score,
  validate,
} from './scorecard.mjs'

const USAGE = `用法：node tools/practice-scorecard/src/cli.mjs <命令> [选项]

命令：
  check                     核对量表的格式与引用，有错时逐条列出并退出 1
  score [--base <提交>]     按主题计分；给了 --base 就和那个提交上的量表比
  gaps [--theme <主题>]     列出判为部分或缺的条目与差距

选项：
  --file <路径>             读这份量表，缺省是 ${SCORECARD_PATH}
  --json                    输出 JSON
  -h, --help                显示本帮助`

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

function load(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function loadAt(ref) {
  const raw = execFileSync('git', ['show', `${ref}:${SCORECARD_PATH}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return JSON.parse(raw)
}

function report(errors, where) {
  process.stderr.write(
    `${where} 不合格，${errors.length} 处：\n${errors.map(error => `- ${error}`).join('\n')}\n`,
  )
}

export function main(argv) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        file: { type: 'string' },
        base: { type: 'string' },
        theme: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${USAGE}\n`)
    return 2
  }
  const { values, positionals } = parsed
  const command = positionals[0]
  if (values.help || command === undefined) {
    process.stdout.write(`${USAGE}\n`)
    return values.help ? 0 : 2
  }
  if (!['check', 'score', 'gaps'].includes(command) || positionals.length > 1) {
    process.stderr.write(`认不出的命令：${positionals.join(' ')}\n\n${USAGE}\n`)
    return 2
  }
  const file = values.file ?? join(repoRoot, SCORECARD_PATH)
  const doc = load(file)
  const errors = validate(doc)
  if (errors.length > 0) {
    report(errors, file)
    return 1
  }
  if (command === 'check') {
    process.stdout.write(`${file} 合格：${doc.practices.length} 条做法。\n`)
    return 0
  }
  if (command === 'gaps') {
    if (values.theme !== undefined && !doc.themes.some(theme => theme.id === values.theme)) {
      process.stderr.write(
        `没有主题 ${values.theme}。可选：${doc.themes.map(theme => theme.id).join('、')}\n`,
      )
      return 2
    }
    const items = gaps(doc, values.theme)
    process.stdout.write(
      values.json ? `${JSON.stringify(items, null, 2)}\n` : `${renderGaps(items)}\n`,
    )
    return 0
  }
  const result = score(doc)
  let comparison
  if (values.base !== undefined) {
    let base
    try {
      base = loadAt(values.base)
    } catch (error) {
      process.stderr.write(
        `取不到 ${values.base} 上的 ${SCORECARD_PATH}：${String(error.stderr ?? error.message).trim()}\n`,
      )
      return 1
    }
    const baseErrors = validate(base)
    if (baseErrors.length > 0) {
      report(baseErrors, `${values.base}:${SCORECARD_PATH}`)
      return 1
    }
    comparison = compare(base, doc)
  }
  process.stdout.write(
    values.json
      ? `${JSON.stringify({ ...result, comparison }, null, 2)}\n`
      : `${renderScore(result, comparison)}\n`,
  )
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
