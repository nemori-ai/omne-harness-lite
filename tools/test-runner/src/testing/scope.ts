import { isLegacyDirectory, isLegacyFile } from '@omne-harness/repo-toolchain/core/check-scope'
import type { AffectedRules } from './config.ts'
import type { FailedFile } from './test-retry.ts'
import type { LockfileAffectedMember, LockfileImpact } from './lockfile-impact.ts'
import { ownerOf, type WorkspaceMember } from '@omne-harness/repo-toolchain/core/workspace'
import { patternToRegExp } from './path-pattern.ts'

export const LOCKFILE_PATH = 'pnpm-lock.yaml'
export const WORKSPACE_PATH = 'pnpm-workspace.yaml'
const DEPENDENCY_MANIFESTS: ReadonlySet<string> = new Set([LOCKFILE_PATH, WORKSPACE_PATH])
export const ENGINE_MEMBER = 'tools/test-runner'

export type LockfileJudge = () => LockfileImpact

const firstMatch = (path: string, patterns: readonly string[]) =>
  patterns.find(pattern => patternToRegExp(pattern).test(path))

export type FileCategory =
  | 'excluded'
  | 'global'
  | 'lockfile'
  | 'reader'
  | 'member'
  | 'python'
  | 'resident'
  | 'unclassified'

export interface ClassifiedFile {
  readonly path: string
  readonly category: FileCategory
  readonly rule?: string
  readonly reads: readonly { readonly pattern: string; readonly members: readonly string[] }[]
  readonly owner?: string
  readonly documentOf?: string
  /** The member whose formal model it is: read by the model checker of that member, by none of its tests. */
  readonly modelOf?: string
  readonly python?: string
}

export function classify(
  path: string,
  members: readonly WorkspaceMember[],
  rules: AffectedRules,
): ClassifiedFile {
  if (isLegacyFile(path)) return { path, category: 'excluded', reads: [] }
  const global = firstMatch(path, rules.globalPaths)
  if (global !== undefined)
    return {
      path,
      category: DEPENDENCY_MANIFESTS.has(path) ? 'lockfile' : 'global',
      rule: global,
      reads: [],
    }
  const reads = rules.readers.flatMap(reader => {
    const pattern = firstMatch(path, reader.paths)
    return pattern === undefined ? [] : [{ pattern, members: reader.members }]
  })
  const memberOwner = ownerOf(path, members)
  const memberFile = (patterns: readonly string[]) =>
    memberOwner === undefined ? undefined : firstMatch(path, patterns)
  const memberDocument = memberFile(rules.memberDocuments)
  const memberModel = memberFile(rules.memberModels)
  const untested = memberDocument ?? memberModel
  const owner = untested === undefined ? memberOwner?.path : undefined
  const python = firstMatch(path, rules.pythonPaths)
  const documentOf = memberDocument === undefined ? undefined : memberOwner?.path
  const modelOf = memberModel === undefined ? undefined : memberOwner?.path
  const effects = {
    reads,
    ...(owner === undefined ? {} : { owner }),
    ...(documentOf === undefined ? {} : { documentOf }),
    ...(modelOf === undefined ? {} : { modelOf }),
    ...(python === undefined ? {} : { python }),
  }
  const firstRead = reads[0]
  if (firstRead !== undefined)
    return { path, category: 'reader', rule: firstRead.pattern, ...effects }
  if (owner !== undefined) return { path, category: 'member', rule: owner, ...effects }
  if (python !== undefined) return { path, category: 'python', rule: python, ...effects }
  if (untested !== undefined) return { path, category: 'resident', rule: untested, ...effects }
  const resident = firstMatch(path, rules.residentPaths)
  if (resident !== undefined) return { path, category: 'resident', rule: resident, reads }
  return { path, category: 'unclassified', reads }
}

export type Dependents = (members: readonly string[]) => ReadonlySet<string>

export interface DocumentsOnlyMember {
  readonly path: string
  readonly files: readonly string[]
}

function documentsOnlyMembers(
  files: readonly ClassifiedFile[],
  members: readonly { readonly path: string }[],
  owners: ReadonlySet<string>,
): DocumentsOnlyMember[] {
  return members.flatMap(member => {
    if (owners.has(member.path)) return []
    const documents = files
      .filter(file => (file.documentOf ?? file.modelOf) === member.path)
      .map(file => file.path)
    return documents.length === 0 ? [] : [{ path: member.path, files: documents }]
  })
}

type Narrowed =
  | { readonly affected: ReadonlySet<string> }
  | { readonly unexplained: readonly string[] }

function withoutDocumentSeeds(
  affected: ReadonlySet<string>,
  owners: ReadonlySet<string>,
  documentsOnly: readonly DocumentsOnlyMember[],
  dependents: Dependents | undefined,
): Narrowed {
  if (documentsOnly.length === 0) return { affected }
  if (dependents === undefined)
    throw new Error(
      `${sample(documentsOnly.map(member => member.path))} 只改了文档或形式模型，要拿掉它们带出的下游，但没有给出 turbo 的依赖图`,
    )
  const kept = dependents([...owners])
  const dropped = dependents(documentsOnly.map(member => member.path))
  const unexplained = [...affected].filter(member => !kept.has(member) && !dropped.has(member))
  if (unexplained.length > 0) return { unexplained }
  return {
    affected: new Set([...affected].filter(member => kept.has(member) || !dropped.has(member))),
  }
}

export interface PlannedMember {
  readonly path: string
  readonly changed: readonly string[]
  readonly reads: readonly { readonly path: string; readonly pattern: string }[]
  readonly downstream?: true
  readonly lockfile?: Omit<LockfileAffectedMember, 'path'>
}

/** A member whose formal model changed: no step of a check runs it, so the plan says who has to. */
export interface FormalModels {
  readonly path: string
  readonly files: readonly string[]
  readonly hasCommand: boolean
}

const MODEL_COMMAND = 'verify:formal'

function changedModels(
  files: readonly ClassifiedFile[],
  members: readonly WorkspaceMember[],
): FormalModels[] {
  return members.flatMap(member => {
    const own = files.filter(file => file.modelOf === member.path).map(file => file.path)
    return own.length === 0
      ? []
      : [
          {
            path: member.path,
            files: own,
            hasCommand: member.scripts[MODEL_COMMAND] !== undefined,
          },
        ]
  })
}

export type BuildReason = 'selected' | 'resident'

export interface CheckPlan {
  readonly mode: 'full' | 'scoped'
  readonly reason: string
  readonly files: readonly ClassifiedFile[]
  readonly members: readonly PlannedMember[]
  readonly build: readonly { readonly path: string; readonly reason: BuildReason }[]
  readonly typecheck: readonly string[]
  readonly test: readonly string[]
  readonly acceptance: readonly string[]
  readonly python: { readonly run: boolean; readonly reason: string }
  /** Members of which only documents or formal models changed: they are not selected. */
  readonly documentsOnly?: readonly DocumentsOnlyMember[]
  readonly formalModels?: readonly FormalModels[]
  readonly lockfile?: string
  readonly testResume?: { readonly files: readonly FailedFile[] }
}

export const RESIDENT_STEPS = [
  'check:agents',
  'check:docs',
  'check:design',
  'acceptance:lock',
  'format:check',
  'check:declarations',
  'contract-check',
  'lint:rules',
  'lint:oxlint',
  'lint:deps',
] as const

export function sample(paths: readonly string[], top = 5): string {
  return paths.length <= top
    ? paths.join('、')
    : `${paths.slice(0, top).join('、')} 等 ${paths.length} 个`
}

const withScript = (members: readonly WorkspaceMember[], script: string, among?: Set<string>) =>
  members
    .filter(member => member.scripts[script] !== undefined)
    .filter(member => among === undefined || among.has(member.path))
    .map(member => member.path)

function checkRuleMembers(members: readonly WorkspaceMember[], rules: AffectedRules): void {
  const known = new Set(members.map(member => member.path))
  const named = [
    ...rules.readers.flatMap(reader => reader.members),
    ...rules.residentBuild.map(entry => entry.member),
  ]
  const missing = [...new Set(named.filter(path => !known.has(path)))]
  if (missing.length > 0) throw new Error(`影响面规则点名了不存在的成员：${missing.join('、')}`)
}

function fullPlan(
  members: readonly WorkspaceMember[],
  files: readonly ClassifiedFile[],
  reason: string,
  rules: AffectedRules,
): CheckPlan {
  const active = members.filter(member => !isLegacyDirectory(member.path))
  return {
    mode: 'full',
    reason,
    files,
    members: [],
    build: buildList(new Set(active.map(member => member.path)), members, rules),
    typecheck: withScript(active, 'typecheck'),
    test: withScript(active, 'test'),
    acceptance: withScript(active, 'acceptance'),
    python: { run: true, reason: '全量' },
    documentsOnly: [],
    formalModels: changedModels(files, active),
  }
}

function selectMembers(
  files: readonly ClassifiedFile[],
  members: readonly WorkspaceMember[],
  affected: ReadonlySet<string>,
  lockfile: ReadonlyMap<string, LockfileAffectedMember>,
): PlannedMember[] {
  const changed = new Map<string, string[]>()
  const reads = new Map<string, { path: string; pattern: string }[]>()
  for (const file of files) {
    if (file.owner !== undefined)
      changed.set(file.owner, [...(changed.get(file.owner) ?? []), file.path])
    for (const hit of file.reads)
      for (const member of hit.members)
        reads.set(member, [...(reads.get(member) ?? []), { path: file.path, pattern: hit.pattern }])
  }
  return members.flatMap(member => {
    const own = changed.get(member.path) ?? []
    const read = reads.get(member.path) ?? []
    const viaLockfile = lockfile.get(member.path)
    const byTurbo = affected.has(member.path)
    if (own.length === 0 && read.length === 0 && !byTurbo && viaLockfile === undefined) return []
    return [
      {
        path: member.path,
        changed: own,
        reads: read,
        ...(viaLockfile === undefined
          ? {}
          : {
              lockfile: {
                importerChanged: viaLockfile.importerChanged,
                packages: viaLockfile.packages,
              },
            }),
        ...(byTurbo && own.length === 0 && viaLockfile === undefined
          ? { downstream: true as const }
          : {}),
      },
    ]
  })
}

function buildList(
  selected: ReadonlySet<string>,
  members: readonly WorkspaceMember[],
  rules: AffectedRules,
): CheckPlan['build'] {
  const resident = new Set(rules.residentBuild.map(entry => entry.member))
  return members
    .filter(member => member.scripts['build'] !== undefined)
    .flatMap(member => {
      const reason: BuildReason | undefined = selected.has(member.path)
        ? 'selected'
        : resident.has(member.path)
          ? 'resident'
          : undefined
      return reason === undefined ? [] : [{ path: member.path, reason }]
    })
}

function scopedReason(
  files: readonly ClassifiedFile[],
  planned: readonly PlannedMember[],
  documentsOnly: number,
  python: boolean,
): string {
  if (files.length === 0) return '基线以来没有改动'
  const documents =
    documentsOnly === 0 ? '' : `；只改了文档或形式模型、不选的成员 ${documentsOnly} 个`
  if (planned.length === 0)
    return (
      (python
        ? `只跑 pytest：${files.length} 个改动文件里有 Python 工具读的，没有成员受影响`
        : `只需常驻检查：${files.length} 个改动文件都只被常驻检查读`) + documents
    )
  const own = planned.filter(member => member.changed.length > 0).length
  const viaLockfile = planned.filter(member => member.lockfile !== undefined).length
  const readers = planned.filter(
    member =>
      member.changed.length === 0 && member.lockfile === undefined && member.reads.length > 0,
  )
  const dependents = planned.filter(
    member => member.downstream === true && member.reads.length === 0,
  )
  return (
    `${files.length} 个改动文件，成员 ${planned.length} 个` +
    `（自己改了 ${own} 个、锁文件里依赖变了 ${viaLockfile} 个、依赖方 ${dependents.length} 个、只因读者规则 ${readers.length} 个）` +
    documents +
    `；pytest ${python ? '跑' : '不跑'}`
  )
}

type LockfileSeeds =
  | { readonly full: string }
  | { readonly members: ReadonlyMap<string, LockfileAffectedMember>; readonly reason: string }

function lockfileSeeds(
  files: readonly ClassifiedFile[],
  active: readonly WorkspaceMember[],
  judge: LockfileJudge | undefined,
): LockfileSeeds | undefined {
  const manifests = files.filter(file => file.category === 'lockfile').map(file => file.path)
  if (manifests.length === 0) return undefined
  const changed = manifests.join('、')
  if (judge === undefined) return { full: `${changed} 有改动，没有依赖清单判定，判为全量` }
  const impact = judge()
  if (impact.kind === 'full') return { full: `${changed} 有改动：${impact.reason}` }
  if (impact.kind === 'unchanged') return { members: new Map(), reason: impact.reason }
  const known = new Set(active.map(member => member.path))
  return {
    members: new Map(
      impact.members.filter(member => known.has(member.path)).map(member => [member.path, member]),
    ),
    reason: impact.reason,
  }
}

export function planCheck(
  changedPaths: readonly string[],
  members: readonly WorkspaceMember[],
  rules: AffectedRules,
  affected: ReadonlySet<string>,
  full = false,
  dependents?: Dependents,
  judgeLockfile?: LockfileJudge,
): CheckPlan {
  checkRuleMembers(members, rules)
  const files = [...new Set(changedPaths)].sort().map(path => classify(path, members, rules))
  if (full) return fullPlan(members, files, 'FULL=1：要求全量', rules)
  const globals = files.filter(file => file.category === 'global')
  const first = globals[0]
  if (first !== undefined)
    return fullPlan(
      members,
      files,
      `全局文件 ${first.path} 有改动（命中 ${first.rule ?? ''}）` +
        (globals.length > 1 ? `，另有 ${globals.length - 1} 个全局文件` : '') +
        (files.some(file => file.category === 'lockfile') ? '，另有依赖清单' : ''),
      rules,
    )
  const active = members.filter(member => !isLegacyDirectory(member.path))
  const lockfile = lockfileSeeds(files, active, judgeLockfile)
  if (lockfile !== undefined && 'full' in lockfile)
    return fullPlan(members, files, lockfile.full, rules)
  const unknown = files.filter(file => file.category === 'unclassified').map(file => file.path)
  if (unknown.length > 0)
    return fullPlan(
      members,
      files,
      `${unknown.length} 个改动文件不在任何规则里，影响面未知：${sample(unknown)}`,
      rules,
    )

  const viaLockfile = lockfile?.members ?? new Map<string, LockfileAffectedMember>()
  if (viaLockfile.size > 0 && dependents === undefined)
    throw new Error(
      `锁文件改动映射到 ${sample([...viaLockfile.keys()])}，要按依赖图带上它们的下游，但没有给出 turbo 的依赖图`,
    )
  const lockfileClosure =
    viaLockfile.size > 0 && dependents !== undefined
      ? dependents([...viaLockfile.keys()])
      : new Set<string>()
  if (viaLockfile.has(ENGINE_MEMBER) || lockfileClosure.has(ENGINE_MEMBER))
    return fullPlan(
      members,
      files,
      `${LOCKFILE_PATH} 有改动：${lockfile?.reason ?? ''}；${ENGINE_MEMBER} 自己的依赖变了，引擎不能给自己划范围，判为全量`,
      rules,
    )
  const owners = new Set(files.flatMap(file => (file.owner === undefined ? [] : [file.owner])))
  const seeds = new Set([...owners, ...viaLockfile.keys()])
  const documents = documentsOnlyMembers(files, active, seeds)
  const turboSelectsAll = files.some(file => file.path === WORKSPACE_PATH)
  if (turboSelectsAll && seeds.size > 0 && dependents === undefined)
    throw new Error(
      `${WORKSPACE_PATH} 有改动，要从 ${sample([...seeds])} 按依赖图算下游，但没有给出 turbo 的依赖图`,
    )
  const selectedByGraph =
    turboSelectsAll && dependents !== undefined ? dependents([...seeds]) : new Set(seeds)
  const candidates = turboSelectsAll ? selectedByGraph : new Set([...affected, ...lockfileClosure])
  const narrowed = withoutDocumentSeeds(candidates, seeds, documents, dependents)
  const unexplained = 'unexplained' in narrowed ? narrowed.unexplained : []
  const planned = selectMembers(
    files,
    active,
    'unexplained' in narrowed ? candidates : narrowed.affected,
    viaLockfile,
  )
  const selected = new Set(planned.map(member => member.path))
  const unselected = documents.filter(member => !selected.has(member.path))
  const pythonHits = files.filter(file => file.python !== undefined)
  return {
    mode: 'scoped',
    reason:
      scopedReason(files, planned, unselected.length, pythonHits.length > 0) +
      (unexplained.length === 0
        ? ''
        : `；turbo 选中的成员里有 ${unexplained.length} 个这里解释不了（${sample(unexplained)}），` +
          '照 turbo 的名单跑，没有拿掉文档带出的下游'),
    files,
    members: planned,
    build: buildList(selected, members, rules),
    typecheck: withScript(members, 'typecheck', selected),
    test: withScript(members, 'test', selected),
    acceptance: withScript(members, 'acceptance', selected),
    python:
      pythonHits.length > 0
        ? {
            run: true,
            reason: `${sample(
              pythonHits.map(file => file.path),
              3,
            )} 命中 Python 工具的路径（${pythonHits[0]?.python ?? ''}）`,
          }
        : { run: false, reason: '没有改动命中 Python 工具的路径' },
    documentsOnly: unselected,
    formalModels: changedModels(files, active),
    ...(lockfile === undefined ? {} : { lockfile: lockfile.reason }),
  }
}

const CATEGORY_NAMES: Readonly<Record<FileCategory, string>> = {
  excluded: '退役目录，排除',
  global: '全局',
  lockfile: '依赖清单',
  unclassified: '未归类',
  reader: '读者',
  member: '成员文件',
  python: 'Python 工具',
  resident: '只需常驻检查',
}

function whyMember(member: PlannedMember): string {
  const parts: string[] = []
  if (member.changed.length > 0) parts.push(`自己改了 ${sample(member.changed, 2)}`)
  if (member.lockfile !== undefined)
    parts.push(
      member.lockfile.packages.length === 0
        ? '锁文件里它的 importer 条目变了'
        : `锁文件里它依赖的 ${sample(member.lockfile.packages, 2)} 变了` +
            (member.lockfile.importerChanged ? '（importer 条目也变了）' : ''),
    )
  if (member.reads.length > 0)
    parts.push(
      `测试读 ${sample(
        member.reads.map(read => `${read.path}（${read.pattern}）`),
        2,
      )}`,
    )
  if (member.downstream === true) parts.push('依赖了改动过代码的成员（turbo --affected）')
  return parts.join('；')
}

/** What no step tests: members with only documents or models changed, and the models someone has to run. */
function untestedLines(plan: CheckPlan, configPath: string): string[] {
  const lines: string[] = []
  const documents = plan.documentsOnly ?? []
  if (documents.length > 0) {
    lines.push(
      `只改了文档或形式模型、不选的成员（这两样没有用例读，不算成员改动，也不带下游；依据：${configPath} 的 affected.memberDocuments 与 memberModels）：`,
    )
    for (const member of documents)
      lines.push(`  ${member.path}：只改了 ${sample(member.files, 2)}`)
  }
  const models = plan.formalModels ?? []
  if (models.length > 0) {
    lines.push('改了形式模型的成员：检查不跑模型，要另跑；没有形式工具时写「未执行」：')
    for (const { path, files, hasCommand } of models)
      lines.push(
        `  ${path}：${
          hasCommand
            ? `pnpm --dir ${path} run ${MODEL_COMMAND}`
            : `没有 ${MODEL_COMMAND}，照它 verification/ 下的说明跑`
        }（改了 ${sample(files, 2)}）`,
      )
  }
  return lines
}

export function describeCheckPlan(
  plan: CheckPlan,
  rules: AffectedRules,
  configPath: string,
): string[] {
  const lines = [`判为${plan.mode === 'full' ? '全量' : '按影响面'}：${plan.reason}`]
  for (const category of Object.keys(CATEGORY_NAMES) as FileCategory[]) {
    const files = plan.files.filter(file => file.category === category)
    if (files.length === 0) continue
    const rulesHit = [...new Set(files.map(file => file.rule).filter(rule => rule !== undefined))]
    lines.push(
      `  ${CATEGORY_NAMES[category]} ${files.length} 个：${sample(
        files.map(file => file.path),
        3,
      )}` + (rulesHit.length === 0 ? '' : `（命中 ${sample(rulesHit, 3)}）`),
    )
  }
  lines.push(`  规则：${configPath} 的 affected`)
  if (plan.lockfile !== undefined) lines.push(`  锁文件：${plan.lockfile}`)

  const residentOnly = plan.mode === 'scoped' && plan.members.length === 0 && !plan.python.run
  if (residentOnly && plan.files.length > 0)
    lines.push(
      '判为只需常驻检查，跳过了类型检查、成员测试、验收、pytest；构建只做常驻检查需要的成员' +
        `（依据：${configPath} 的 affected.residentPaths、memberDocuments 与 memberModels）`,
    )
  lines.push('步骤：')
  lines.push(`  常驻：${RESIDENT_STEPS.join('、')}`)
  lines.push(`  pytest：${plan.python.run ? '跑' : '跳过'}——${plan.python.reason}`)
  if (plan.mode === 'full') {
    lines.push(`  构建：${plan.build.length} 个计划成员，含必要依赖准备`)
    lines.push(`  类型检查：全部 ${plan.typecheck.length} 个在役成员`)
    lines.push(`  成员测试：全部 ${plan.test.length} 个成员的快层，快层通过才跑慢层`)
  } else {
    const resident = plan.build.filter(entry => entry.reason === 'resident').map(e => e.path)
    const forTests = plan.build.filter(entry => entry.reason === 'selected').map(e => e.path)
    const residentWhy = rules.residentBuild
      .filter(entry => resident.includes(entry.member))
      .map(entry => entry.why)
    const residentNote =
      resident.length === 0
        ? ''
        : `${resident.join('、')}——常驻检查需要${residentWhy.length > 0 ? `：${residentWhy.join('；')}` : ''}`
    lines.push(
      forTests.length === 0
        ? `  构建：只构建 ${residentNote}`
        : `  构建：${plan.build.length} 个——被选中的成员 ${sample(forTests, 6)}，turbo 先构建它们的上游` +
            (resident.length === 0 ? '' : `；另有 ${residentNote}`),
    )
    lines.push(
      plan.typecheck.length === 0
        ? '  类型检查：跳过——没有被选中的成员'
        : `  类型检查：${plan.typecheck.length} 个成员`,
    )
    lines.push(
      plan.test.length === 0
        ? '  成员测试：没有要跑的成员'
        : `  成员测试：${plan.test.length} 个成员的快层，快层通过才跑慢层`,
    )
  }
  lines.push(
    plan.acceptance.length === 0
      ? '  验收：跳过——本次影响面不含带验收的成员'
      : `  验收：${plan.acceptance.join('、')}`,
  )
  if (plan.mode === 'scoped' && plan.members.length > 0) {
    lines.push('被选中的成员：')
    for (const member of plan.members) lines.push(`  ${member.path}：${whyMember(member)}`)
  }
  lines.push(...untestedLines(plan, configPath))
  return lines
}
