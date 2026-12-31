const FIXED = new Set(['README.md', 'CONTRIBUTING.md', 'AGENTS.md', 'CLAUDE.md'])

const ALWAYS: readonly RegExp[] = [
  /^docs\/requirements\.md$/u,
  /^docs\/clean-loop\.md$/u,
  /^docs\/architecture\/.+/u,
  /^docs\/domains\/.+/u,
  /^(packages|apps|tools)\/[^/]+\/SPEC\.md$/u,
  /^(packages|apps|tools)\/[^/]+\/docs\/specs\/[a-z0-9][a-z0-9-]*\.md$/u,
  /^benchmarks\/SPEC\.md$/u,
  /(^|\/)api\/[^/]+\.api\.md$/u,
  /(^|\/)verification\/(.+\/)?formal-mapping\.md$/u,
  /(^|\/)verification\/(.+\/)?proofs\/(?!README\.md$|index\.md$)[^/]+\.md$/u,
  /(^|\/)UPSTREAM\.md$/u,
  /(^|\/)LICENSE[^/]*\.md$/u,
  /^\.meta_harness\/design\/ubiquitous_language\/.+/u,
  /^\.meta_harness\/design\/product\/.+/u,
  /^\.meta_harness\/agents\/skills\/.+/u,
  /^\.meta_harness\/optimization\/.+/u,
  /^\.github\/.+/u,
  /^(packages\/[^/]+\/[^/]+|apps\/[^/]+)\/skills\/[^/]+\/(SKILL|references\/[^/]+)\.md$/u,
  /^packages\/[^/]+\/[^/]+\/skills\/[^/]+\/examples\/.+\.md$/u,
  /^tools\/[^/]+\/resources\/(README|plugins\/[^/]+\/skills\/[^/]+\/SKILL)\.md$/u,
  /^packages\/[^/]+\/[^/]+\/agents\/[^/]+\/AGENT\.md$/u,
  /^packages\/[^/]+\/[^/]+\/workflows\/[^/]+\/WORKFLOW\.md$/u,
  /^packages\/[^/]+\/[^/]+\/prompts\/[^/]+\/PROMPT\.md$/u,
  /^packages\/[^/]+\/[^/]+\/examples\/loops\/[^/]+\/([^/]+\/)?LOOP\.md$/u,
]

const RESERVED_DESIGN: readonly RegExp[] = [
  /^\.meta_harness\/design\/architecture\/.+/u,
  /^\.meta_harness\/design\/basis\/.+/u,
]

const PUBLIC_README = /^(packages\/[^/]+\/[^/]+|apps\/[^/]+|tools\/[^/]+)\/README\.md$/u

export const DOCUMENT_MESSAGE =
  '白名单之外的文档。约束只有四样：架构与领域边界、规格、静态检查、形式化证明；别的不进仓库'

export function isAllowedDocument(
  path: string,
  isPrivateMember: (directory: string) => boolean,
): boolean {
  if (FIXED.has(path)) return true
  if (ALWAYS.some(pattern => pattern.test(path))) return true
  if (RESERVED_DESIGN.some(pattern => pattern.test(path))) return true
  const readme = PUBLIC_README.exec(path)
  return readme?.[1] !== undefined && !isPrivateMember(readme[1])
}

export function outsideAllowlist(
  paths: readonly string[],
  isPrivateMember: (directory: string) => boolean,
): string[] {
  return paths.filter(path => !isAllowedDocument(path, isPrivateMember))
}
