import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { buildCurrentReleaseVersion, type PanelModel, type Version } from '../version.ts'

const REPO = resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..')
const SERVE_DIST = join(REPO, 'apps/harness-server/config/serve.distribution.json')

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Builds a stage distribution.json setting the foreground model, optional resident driving skill, and examiner instructions. */
export function buildStageDistribution(
  version: Version,
  foregroundModel: PanelModel | string,
): unknown {
  const raw = JSON.parse(readFileSync(SERVE_DIST, 'utf8')) as {
    rows: {
      id: string
      config?: {
        mappings?: {
          name: string
          candidate: { owner: string; name: string; revision: string; digest: string }
          initialModelSelection?: {
            name: string
            basis: { owner: string; record: string; revision: string; digest: string }
          }
          definition: {
            references: { capability: { category: string; name: string }; resident: boolean }[]
            instructions?: readonly { id: string; text: string }[]
          }
        }[]
      }
    }[]
  }
  for (const row of raw.rows) {
    if (row.id !== 'agent-adoptions' || row.config?.mappings === undefined) continue
    for (const mapping of row.config.mappings) {
      if (mapping.name === 'coding') {
        if (
          version.drivingSkill !== null &&
          !mapping.definition.references.some(
            ref =>
              ref.capability.category === 'skill' &&
              ref.capability.name === version.drivingSkill?.name,
          )
        ) {
          mapping.definition.references.push({
            capability: { category: 'skill', name: version.drivingSkill.name },
            resident: true,
          })
        }
        if (mapping.initialModelSelection !== undefined) {
          mapping.initialModelSelection = {
            ...mapping.initialModelSelection,
            name: foregroundModel,
            basis: {
              ...mapping.initialModelSelection.basis,
              digest: `sha256:${sha256(`${version.id}:coding:${foregroundModel}`)}`,
            },
          }
        }
        mapping.candidate = {
          ...mapping.candidate,
          digest: `sha256:${sha256(JSON.stringify(mapping.definition))}`,
        }
      }
      if (mapping.name === 'examiner') {
        mapping.definition.instructions = version.examiner.instructions
        mapping.candidate = {
          ...mapping.candidate,
          digest: `sha256:${sha256(JSON.stringify(mapping.definition))}`,
        }
      }
    }
  }
  return raw
}

const PRODUCT = [
  'packages/goal/goal-contract',
  'packages/goal/goal-session',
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

/** Syncs a Version's usage, judge config, policy limits, and continuation notes into goal-contract and goal-session and rebuilds their dist. */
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
