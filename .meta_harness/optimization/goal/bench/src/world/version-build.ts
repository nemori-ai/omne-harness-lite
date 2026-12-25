import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  EXAMINER_FILE,
  buildCurrentReleaseVersion,
  readAgentFile,
  writeAgentFile,
  type PanelModel,
  type Version,
} from '../version.ts'

const REPO = resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..')
const DEFAULT_AGENT_FILE = join(
  REPO,
  'packages/official-agents/official-agents/agents/general-purpose/AGENT.md',
)

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The definition the working sessions of a stage run under, held by the tenant of that stage alone. */
export const FOREGROUND = 'goal-bench'

/** The AGENT.md of the foreground: the definition a person gets who names none, on another model and with the driving skill of the version resident. */
export function foregroundDefinition(version: Version, model: PanelModel | string): string {
  const { fields, text } = readAgentFile(readFileSync(DEFAULT_AGENT_FILE, 'utf8'))
  const named = (fields['references'] ?? []) as readonly object[]
  const skill = version.drivingSkill
  return writeAgentFile({
    text,
    fields: {
      ...fields,
      name: FOREGROUND,
      defaultModel: { name: model },
      references: [
        ...named,
        ...(skill === null ? [] : [{ category: 'skill', name: skill.name, resident: true }]),
      ],
    },
  })
}

/** The AGENT.md of the examiner of the release with the instructions of a version in place of its own; as it is when they are the same. */
export function examinerDefinition(version: Version, released: string): string {
  const { fields, text } = readAgentFile(released)
  const wanted = version.examiner.instructions.map(block => block.text).join('\n\n')
  return wanted === text ? released : writeAgentFile({ fields, text: wanted })
}

const PRODUCT = [
  'packages/goal/goal-contract',
  'packages/goal/goal-session',
  EXAMINER_FILE,
  'apps/harness-server/config/tool-release.json',
]
const STAMP = join(REPO, 'tmp/goal-hillclimb/synced-packages.sha256')

/** The changes in the product files a sync would overwrite, unless an earlier sync made them itself. */
export function strangersIn(status: string, stamped: boolean): readonly string[] {
  return stamped ? [] : status.split('\n').filter(line => line.trim() !== '')
}

function checkout(): void {
  const status = spawnSync('git', ['status', '--porcelain', '--', ...PRODUCT], {
    cwd: REPO,
    encoding: 'utf8',
  })
  const strangers = strangersIn(status.stdout, existsSync(STAMP))
  if (status.status !== 0 || strangers.length > 0)
    throw new Error(
      `the goal packages have changes a run would overwrite:\n${strangers.join('\n')}`,
    )
  const done = spawnSync('git', ['checkout', 'HEAD', '--', ...PRODUCT], {
    cwd: REPO,
    encoding: 'utf8',
  })
  if (done.status !== 0) throw new Error(`the goal packages were not restored: ${done.stderr}`)
}

/** The product as it is committed, in source and in dist: what a deployment from this tree has again after a run. */
export function restoreProductPackages(): void {
  if (!existsSync(STAMP)) return
  checkout()
  buildProductPackages()
  rmSync(STAMP)
}

/** Syncs a Version's usage, judge config, policy limits, continuation notes and examiner instructions into the goal packages and rebuilds the dist of those that have one. */
export function syncVersionToProductPackages(version: Version): void {
  const headSha = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: REPO,
    encoding: 'utf8',
  }).stdout.trim()
  const pkgHash = sha256(
    JSON.stringify({
      headSha,
      usage: version.usage,
      judge: version.judge,
      policy: version.policy,
      notes: version.notes,
      examiner: version.examiner.instructions,
    }),
  )
  const stampFile = STAMP
  mkdirSync(dirname(stampFile), { recursive: true })
  if (
    existsSync(stampFile) &&
    readFileSync(stampFile, 'utf8').trim() === pkgHash &&
    existsSync(join(REPO, 'packages/goal/goal-contract/dist/index.js')) &&
    existsSync(join(REPO, 'packages/goal/goal-session/dist/index.js'))
  ) {
    return
  }
  const anchor = buildCurrentReleaseVersion()
  checkout()
  writeFileSync(stampFile, 'under way\n')

  if (version.usage !== anchor.usage) {
    const usageFile = join(REPO, 'packages/goal/goal-contract/src/usage.ts')
    writeFileSync(
      usageFile,
      [
        "/** How an agent works with goals: what the person wants and what usually works. The tool's guide and the prompt of `/goal` are this one text. */",
        `export const GOAL_USAGE = ${JSON.stringify(version.usage)}\n`,
      ].join('\n'),
    )
  }

  if (JSON.stringify(version.judge) !== JSON.stringify(anchor.judge)) {
    const materialFile = join(REPO, 'packages/goal/goal-contract/src/judge/material.ts')
    const matText = readFileSync(materialFile, 'utf8')
    const marker = 'export const DEFAULT_JUDGE_CONFIG: JudgeConfig ='
    const idx = matText.indexOf(marker)
    if (idx < 0) throw new Error('DEFAULT_JUDGE_CONFIG marker not found in material.ts')
    writeFileSync(
      materialFile,
      `${matText.slice(0, idx)}${marker} Object.freeze(${JSON.stringify(version.judge, null, 2)} as JudgeConfig)\n`,
    )
  }

  if (version.policy.stallLimit !== anchor.policy.stallLimit) {
    const verdictFile = join(REPO, 'packages/goal/goal-contract/src/verdict.ts')
    writeFileSync(
      verdictFile,
      readFileSync(verdictFile, 'utf8').replace(
        /export const STALL_LIMIT = \d+/u,
        `export const STALL_LIMIT = ${String(version.policy.stallLimit)}`,
      ),
    )
  }

  if (
    version.policy.defaultRounds !== anchor.policy.defaultRounds ||
    version.policy.defaultExaminations !== anchor.policy.defaultExaminations
  ) {
    const validateFile = join(REPO, 'packages/goal/goal-contract/src/validate.ts')
    writeFileSync(
      validateFile,
      readFileSync(validateFile, 'utf8')
        .replace(
          /export const DEFAULT_BUDGET_ROUNDS = \d+/u,
          `export const DEFAULT_BUDGET_ROUNDS = ${String(version.policy.defaultRounds)}`,
        )
        .replace(
          /export const DEFAULT_BUDGET_EXAMINATIONS = \d+/u,
          `export const DEFAULT_BUDGET_EXAMINATIONS = ${String(version.policy.defaultExaminations)}`,
        ),
    )
  }

  if (
    version.notes.startPrefix !== anchor.notes.startPrefix ||
    version.notes.continueFooter !== anchor.notes.continueFooter
  ) {
    const inputsFile = join(REPO, 'packages/goal/goal-session/src/inputs.ts')
    writeFileSync(
      inputsFile,
      readFileSync(inputsFile, 'utf8')
        .replace(
          JSON.stringify(anchor.notes.startPrefix),
          JSON.stringify(version.notes.startPrefix),
        )
        .replace(
          JSON.stringify(anchor.notes.continueFooter),
          JSON.stringify(version.notes.continueFooter),
        ),
    )
  }

  const examinerFile = join(REPO, EXAMINER_FILE)
  writeFileSync(examinerFile, examinerDefinition(version, readFileSync(examinerFile, 'utf8')))

  buildProductPackages()
  writeFileSync(stampFile, `${pkgHash}\n`)
}

function buildProductPackages(): void {
  for (const pkg of [
    '@omne-harness/goal-contract',
    '@omne-harness/goal',
    '@omne-harness/goal-command',
    '@omne-harness/goal-session',
    '@omne-harness/goal-tools',
  ]) {
    const built = spawnSync('pnpm', ['--filter', pkg, 'run', 'build'], {
      cwd: REPO,
      encoding: 'utf8',
    })
    if (built.status !== 0) {
      throw new Error(`build ${pkg} failed: ${built.stderr}\n${built.stdout}`)
    }
  }
  const toolManifest = spawnSync(process.execPath, ['scripts/tool-release.mjs', 'write'], {
    cwd: join(REPO, 'apps/harness-server'),
    encoding: 'utf8',
  })
  if (toolManifest.status !== 0) {
    throw new Error(`tool-release write failed: ${toolManifest.stderr}\n${toolManifest.stdout}`)
  }
}
