// 官方工具确定性量具杠杆（principle-build-the-lever / principle-prove-it-works）：
// 直接装载 L_TREE 里编译好的全部官方工具模块，不手写任何近似 schema 或近似校验。
//
// 子命令：
//   node --experimental-strip-types tool_lever.mjs dump [--out <json>]
//     输出全部 27 个官方工具的真实线上声明（toolDeclarationOf）、字节统计与元数据。
//   node --experimental-strip-types tool_lever.mjs validate <calls.jsonl>
//     用真实 decodeCommandCallText 与各工具命令真实的 parameter codec 逐条核验模型调用。
//   node --experimental-strip-types tool_lever.mjs check-literals
//     零场景字面量编译门：扫描全部官方工具的声明、菜单与 help guide，禁止任何评测世界名、题库名或测试夹具名混入产品工具定义。
//   node --experimental-strip-types tool_lever.mjs measured
//     把工具关系子集涉及的工具此刻给模型的说明与签名记成「量过的」。只在一轮收口、真的量过之后跑。
//   node --experimental-strip-types tool_lever.mjs drift
//     和「量过的」比：哪几件的说明或签名变了，该重测哪几组关系。只提醒，总是退出 0。
//   node --experimental-strip-types tool_lever.mjs selftest
//     在植入坏输入与植入违规词的控制组上自检，确认每类错误都被精确拦截。

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const here = dirname(new URL(import.meta.url).pathname)
const TREE = resolve(process.env.L_TREE ?? join(here, '../../../../..'))
const serverDir = join(TREE, 'apps/harness-server')

// 构造参数读产品发布检查用的那一份：发行加了工具而那里没跟上，`tool-release check` 先红，这里不会单独断。
// 官方 Plugin 带来的工具，构造参数由 Plugin 自己声明，照发布检查的办法并进来。
const { PROBES } = await import(pathToFileURL(join(serverDir, 'scripts/tool-probes.mjs')).href)
const { officialTools } = await import(
  pathToFileURL(join(serverDir, 'dist/official-declared.js')).href
)
const CONSTRUCTIONS = {
  ...Object.fromEntries(officialTools().map(({ name, construction }) => [name, construction])),
  ...PROBES.at(-1),
}

// 严禁出现在官方工具声明或 guide 中的评测集/任务世界专有词（场景无关编译门）
const FORBIDDEN_SCENARIO_LITERALS = [
  'appworld',
  'closebench',
  'ecombench',
  'chartmimic',
  'spider2',
  'defects4j',
  'gamedevbench',
  'gameforgebench',
  'gamelogicbench',
  'spreadsheetbench',
  'legalagentbench',
  'medagentbench',
  'medcalc',
  'records-desk',
  'commerce-ops',
  'finance-desk',
  'ledger-harness',
  'people-ops',
  'legal-matters',
  'otu-summary',
  'otu-counts',
  'otu-total',
  'otu-pwned',
  'asana002',
]

async function loadAll() {
  const release = await import(
    pathToFileURL(join(serverDir, 'dist/entry/tool-release-manifest.js')).href
  )
  const contract = await import(
    pathToFileURL(join(serverDir, 'node_modules/@omne-harness/tool-contract/dist/index.js')).href
  )
  const provider = await import(
    pathToFileURL(join(serverDir, 'node_modules/@omne-harness/tool-contract/dist/provider.js')).href
  )
  const jsonText = await import(
    pathToFileURL(join(serverDir, 'node_modules/@omne-harness/json-text/dist/index.js')).href
  )

  const roots = await release.locateReleasePackages(serverDir)
  const modules = await release.importReleaseModules(roots)
  const committed = JSON.parse(readFileSync(join(serverDir, 'config/tool-release.json'), 'utf8'))
  const entryByName = new Map(committed.entries.map(e => [e.asset.name, e]))

  const loaded = new Map()
  for (const spec of release.RELEASE_TOOLS) {
    const mod = modules[spec.export]
    const cTree = release.constructionTree(CONSTRUCTIONS[spec.name])
    const created = mod.createAuthor(cTree)
    if ('failure' in created) {
      throw new Error(`createAuthor(${spec.name}) failed: ${JSON.stringify(created.failure)}`)
    }
    const existing = entryByName.get(spec.name)
    const governance = {
      asset: existing?.asset ?? {
        name: spec.name,
        adoption: {
          owner: '@omne-harness/harness-server',
          name: spec.name,
          revision: '1',
          digest: 'sha256:' + '0'.repeat(64),
        },
      },
      requiredCapabilities: spec.capabilities,
      ...(release.RELEASE_PROGRAMMABLE.includes(spec.name) ? { programmable: true } : {}),
    }
    const judged = provider.judgeToolDefinition(
      provider.deriveDefinition(governance, created.ok.facts),
    )
    if ('failure' in judged) {
      throw new Error(`judgeToolDefinition(${spec.name}) failed: ${JSON.stringify(judged.failure)}`)
    }
    const definition = judged.ok
    const decl = contract.toolDeclarationOf(definition)
    const paramsObj = JSON.parse(jsonText.writeJsonText(decl.argumentsSchema))
    const wireTool = {
      type: 'function',
      function: {
        name: decl.name,
        description: decl.description,
        parameters: paramsObj,
      },
    }
    loaded.set(spec.name, {
      name: spec.name,
      author: created.ok,
      definition,
      declaration: decl,
      wireTool,
      wireBytes: Buffer.byteLength(JSON.stringify(wireTool), 'utf8'),
      descBytes: Buffer.byteLength(decl.description, 'utf8'),
      schemaBytes: Buffer.byteLength(JSON.stringify(paramsObj), 'utf8'),
    })
  }
  return { loaded, contract, provider, jsonText }
}

function registrationOf(author) {
  const sym = Reflect.ownKeys(author).find(k => typeof k === 'symbol')
  return sym ? author[sym] : null
}

function validateOneCall({ loaded, contract, jsonText }, toolName, rawArguments) {
  const item = loaded.get(toolName)
  if (!item) return { ok: false, stage: 'tool', reason: `unknown-tool:${toolName}` }
  const text = typeof rawArguments === 'string' ? rawArguments : JSON.stringify(rawArguments ?? {})
  const { definition, author } = item
  const reg = registrationOf(author)

  if (definition.kind === 'function') {
    const parser = reg?.operation?.author?.parameters
    if (!parser) return { ok: false, command: null, stage: 'function', reason: 'missing-parser' }
    const parsed = parser.parse({ complete: true, raw: text, effective: text })
    if ('failure' in parsed) {
      return {
        ok: false,
        command: null,
        stage: 'parameters',
        reason: parsed.failure.reason ?? JSON.stringify(parsed.failure),
      }
    }
    return { ok: true, command: null, stage: 'ok' }
  }

  const envDecoded = contract.decodeCommandCallText(definition, text)
  if ('failure' in envDecoded) {
    return {
      ok: false,
      command: null,
      stage: 'envelope',
      reason: envDecoded.failure.kind,
      detail: envDecoded.failure,
    }
  }
  const { command, intent, params } = envDecoded.ok
  const opMap = new Map(reg?.operations ?? [])
  const op = opMap.get(command)
  if (!op) return { ok: false, command, stage: 'command', reason: `missing-operation:${command}` }
  const parser = op?.author?.parameters
  if (!parser) {
    return { ok: true, command, intent, stage: 'executor-owned' }
  }
  const paramText = jsonText.writeJsonText(params)
  const parsed = parser.parse({ complete: true, raw: text, effective: paramText })
  if ('failure' in parsed) {
    return {
      ok: false,
      command,
      stage: 'parameters',
      reason: parsed.failure.reason ?? JSON.stringify(parsed.failure),
    }
  }
  return { ok: true, command, intent, stage: 'ok' }
}

const FORBIDDEN_THRESHOLD_PATTERNS = [
  /(?:~\s*\d+\+?|\b\d+\+|\b(?:over|above|below|under|more than|fewer than)\s+\d+)\s*(?:records?|items?|rows?|tickets?)\b/iu,
]

function scanForbiddenLiterals(texts, extraForbidden = []) {
  const hits = []
  const patterns = [...FORBIDDEN_SCENARIO_LITERALS, ...extraForbidden]
  for (const { owner, text } of texts) {
    const lower = text.toLowerCase()
    for (const lit of patterns) {
      if (lower.includes(lit.toLowerCase())) {
        hits.push({ owner, literal: lit })
      }
    }
    for (const rx of FORBIDDEN_THRESHOLD_PATTERNS) {
      const m = text.match(rx)
      if (m) {
        hits.push({ owner, literal: `numeric_threshold:${m[0]}` })
      }
    }
  }
  return hits
}

// 说明与签名一变就该重测的工具，各落在 relations 的哪几组关系上。
const RELATIONS = {
  Files: ['files-shell', 'files-computer', 'window-file', 'skill-shell', 'discovery'],
  Shell: ['files-shell', 'skill-shell', 'download-open', 'discovery'],
  Web: ['web-browser', 'web-code', 'download-open'],
  Code: ['web-code', 'calls-code'],
  Tools: ['calls-code', 'service-computer', 'discovery'],
  Skills: ['skill-shell'],
  Browser: ['web-browser', 'browser-computer'],
  Computer: ['browser-computer', 'files-computer', 'service-computer', 'window-file'],
}
const MEASURED = join(here, '../../rounds/measured-texts.json')
const textOf = item =>
  `sha256:${createHash('sha256').update(JSON.stringify(item.wireTool)).digest('hex')}`

export function drifted(measured, now) {
  return Object.keys(RELATIONS).filter(name => measured[name] !== now[name])
}

function reminder(changed) {
  if (changed.length === 0) return null
  const groups = [...new Set(changed.flatMap(name => RELATIONS[name]))]
  return `提醒：${changed.join('、')} 给模型的说明或签名变了，课题 official-tools-use 还没有重测。改的是措辞时，用 bench/run/relations.py 重测这几组：${groups.join('、')}。不拦提交。`
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  const ctx = await loadAll()

  if (cmd === 'dump') {
    const outIdx = rest.indexOf('--out')
    const outPath = outIdx >= 0 ? rest[outIdx + 1] : null
    const tools = [...ctx.loaded.values()].map(x => x.wireTool)
    const stats = [...ctx.loaded.values()].map(x => ({
      name: x.name,
      kind: x.definition.kind,
      encoding: x.definition.kind === 'commands' ? x.definition.encoding : 'function',
      programmable: x.definition.programmable,
      commands: x.definition.kind === 'commands' ? x.definition.commands.map(c => c.name) : [],
      wireBytes: x.wireBytes,
      descBytes: x.descBytes,
      schemaBytes: x.schemaBytes,
    }))
    const payload = {
      tree: TREE,
      toolCount: tools.length,
      totalWireBytes: stats.reduce((s, x) => s + x.wireBytes, 0),
      totalDescBytes: stats.reduce((s, x) => s + x.descBytes, 0),
      totalSchemaBytes: stats.reduce((s, x) => s + x.schemaBytes, 0),
      stats,
      tools,
      // 每个工具的用法，键是命令名，空键是总览；量具拿它当真实的 help 回执。
      guides: Object.fromEntries(
        [...ctx.loaded.values()]
          .filter(x => x.definition.kind === 'commands')
          .map(x => [
            x.name,
            {
              '': ctx.provider.commandGuide(x.definition),
              ...Object.fromEntries(
                x.definition.commands.map(c => [
                  c.name,
                  ctx.provider.commandGuide(x.definition, c.name),
                ]),
              ),
            },
          ]),
      ),
    }
    if (outPath) writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`)
    console.log(
      JSON.stringify({
        tree: TREE,
        toolCount: payload.toolCount,
        totalWireBytes: payload.totalWireBytes,
        totalDescBytes: payload.totalDescBytes,
        totalSchemaBytes: payload.totalSchemaBytes,
      }),
    )
    return
  }

  if (cmd === 'measured' || cmd === 'drift') {
    const now = Object.fromEntries(
      Object.keys(RELATIONS).map(name => [name, textOf(ctx.loaded.get(name))]),
    )
    if (cmd === 'measured') writeFileSync(MEASURED, `${JSON.stringify(now, null, 2)}\n`)
    else {
      const said = reminder(drifted(JSON.parse(readFileSync(MEASURED, 'utf8')), now))
      if (said !== null) console.log(said)
    }
    return
  }

  if (cmd === 'check-literals') {
    const corpus = []
    for (const item of ctx.loaded.values()) {
      corpus.push({ owner: `${item.name}:declaration`, text: JSON.stringify(item.wireTool) })
      if (item.definition.kind === 'commands') {
        corpus.push({
          owner: `${item.name}:guide`,
          text: ctx.provider.commandGuide(item.definition),
        })
        for (const c of item.definition.commands) {
          corpus.push({
            owner: `${item.name}:guide:${c.name}`,
            text: ctx.provider.commandGuide(item.definition, c.name),
          })
        }
      }
    }
    const hits = scanForbiddenLiterals(corpus)
    if (hits.length > 0) {
      console.error(JSON.stringify({ ok: false, violations: hits }, null, 2))
      process.exitCode = 1
      return
    }
    console.log(JSON.stringify({ ok: true, checkedTexts: corpus.length, violations: 0 }))
    return
  }

  if (cmd === 'validate') {
    const file = rest[0]
    if (!file) throw new Error('usage: tool_lever.mjs validate <calls.jsonl>')
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    const results = lines.map(line => {
      const rec = JSON.parse(line)
      return { id: rec.id, ...validateOneCall(ctx, rec.tool, rec.arguments) }
    })
    console.log(
      JSON.stringify({ total: results.length, valid: results.filter(r => r.ok).length, results }),
    )
    return
  }

  if (cmd === 'selftest') {
    // 植入正负对照验证量具不会漏报或误报（principle-build-the-lever）
    const cases = [
      {
        name: 'valid_skills_read',
        tool: 'Skills',
        args: { command: 'read', params: { skill: 'connect-service' } },
        expect: true,
      },
      {
        name: 'bad_skills_sibling_leak',
        tool: 'Skills',
        args: { command: 'read', params: { skill: 'connect-service', after: '' } },
        expect: false,
      },
      {
        name: 'bad_tools_stringified_limit',
        tool: 'Tools',
        args: { command: 'search', params: { query: 'refund', limit: '5' } },
        expect: false,
      },
      {
        name: 'bad_shell_missing_intent',
        tool: 'Shell',
        args: { command: 'execute', params: { script: 'echo hi' } },
        expect: false,
      },
      {
        name: 'valid_shell_with_intent',
        tool: 'Shell',
        args: { command: 'execute', intent: 'Print greeting', params: { script: 'echo hi' } },
        expect: true,
      },
      {
        name: 'bad_switch_workspace_wrong_field',
        tool: 'SwitchWorkspace',
        args: { wrong_field: 123 },
        expect: false,
      },
    ]
    const failures = []
    const same = Object.fromEntries(Object.keys(RELATIONS).map(name => [name, 'a']))
    if (reminder(drifted(same, same)) !== null) failures.push('drift: 没变却提醒了')
    const said = reminder(drifted(same, { ...same, Web: 'b' }))
    if (!said?.includes('web-code') || said.includes('files-shell'))
      failures.push('drift: 变了一件，提醒的组不对')
    for (const c of cases) {
      const got = validateOneCall(ctx, c.tool, c.args)
      if (got.ok !== c.expect) failures.push({ case: c.name, expected: c.expect, got })
    }
    const litCheck = scanForbiddenLiterals([
      { owner: 'planted', text: 'Use this on AppWorld tasks' },
      { owner: 'planted_num', text: 'same step on ~20+ records' },
    ])
    if (litCheck.length !== 2) failures.push({ case: 'planted_scenario_literal', got: litCheck })
    if (failures.length > 0) {
      console.error(JSON.stringify({ selftest: 'FAILED', failures }, null, 2))
      process.exitCode = 1
      return
    }
    console.log(JSON.stringify({ selftest: 'PASSED', controlsChecked: cases.length + 2 }))
    return
  }

  throw new Error(`unknown command: ${String(cmd)}`)
}

await main()
