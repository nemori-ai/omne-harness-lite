import { describe, expect, it } from 'vitest'
import { documentViolations } from '../src/hygiene/checks.ts'
import { isAllowedDocument } from '../src/hygiene/documents.ts'
import { emptyBaseline, measured } from './fixtures/hygiene/support.ts'

const open = () => false

describe('hygiene-document-allowlist', () => {
  it.each([
    'README.md',
    'CONTRIBUTING.md',
    'AGENTS.md',
    'CLAUDE.md',
    'docs/requirements.md',
    'docs/clean-loop.md',
    'docs/architecture/layers.md',
    'docs/domains/session/overview.md',
    'packages/session/SPEC.md',
    'packages/session/session/api/session.api.md',
    'tools/x/UPSTREAM.md',
    'packages/a/b/LICENSE-extra.md',
    '.meta_harness/design/ubiquitous_language/volume-1.md',
    '.meta_harness/design/product/topic/index.md',
    '.meta_harness/design/architecture/asset-transfer/design.md',
    '.meta_harness/design/architecture/asset-transfer/models/README.md',
    '.meta_harness/design/basis/cordis/async-control-not-bail.md',
    '.meta_harness/agents/skills/omne-card/canonical/SKILL.md',
    '.meta_harness/optimization/AGENTS.md',
    '.meta_harness/optimization/live-hangup/problem.md',
    '.meta_harness/optimization/protocol/README.md',
    '.github/ISSUE_TEMPLATE/card.md',
    'packages/session/session/README.md',
    'apps/cli/README.md',
    'tools/repo-toolchain/README.md',
    'apps/desktop/SPEC.md',
    'tools/dev-flow/SPEC.md',
    'benchmarks/SPEC.md',
    'packages/session/session-contract/verification/formal-mapping.md',
    'packages/model/model-contract/verification/models/formal-mapping.md',
    'packages/model/tokenizer-tiktoken/verification/proofs/executor.md',
    'packages/plugin/plugin-host-local/skills/skin-authoring/SKILL.md',
    'tools/extension-kit/resources/README.md',
    'tools/extension-kit/resources/plugins/omne-extension/skills/extend-omne/SKILL.md',
    'packages/skills/skill-host-local/skills/skill-authoring/references/format.md',
    'packages/official-plugins/coding-plugin/agents/coding/AGENT.md',
    'packages/official-plugins/deep-research-plugin/workflows/deep-research/WORKFLOW.md',
    'packages/official-plugins/deep-research-plugin/prompts/deep-research/PROMPT.md',
    'packages/agent/agent-contract/examples/loops/live-front/LOOP.md',
    'packages/agent/agent-contract/examples/loops/live-front/worker/LOOP.md',
    'packages/official-plugins/work-plugin/skills/work-setup/examples/library/AGENTS.md',
    'packages/official-plugins/work-plugin/skills/work-setup/examples/plugin/skills/check/SKILL.md',
  ])('accepts %s', path => {
    expect(isAllowedDocument(path, open)).toBe(true)
  })

  it.each([
    'docs/development.md',
    'tools/extension-kit/resources/notes.md',
    'notes.md',
    '.meta_harness/design/notes/topic.md',
    '.meta_harness/design/architecture.md',
    '.meta_harness/optimization.md',
    'packages/session/design/architecture/topic.md',
    'packages/session/session/docs/design.md',
    'packages/session/session/SPEC.md',
    'tools/repo-toolchain/src/arch/SPEC.md',
    'benchmarks/src/SPEC.md',
    'benchmarks/notes.md',
    'tools/repo-toolchain/README_ZH.md',
    'packages/session/session/README_ZH.md',
    'packages/session/session-contract/verification/README.md',
    'packages/session/session-contract/verification/formal-runs.md',
    'packages/session/session-contract/verification/proofs/index.md',
    'packages/session/session-contract/verification/proofs/README.md',
    'tmp/card/plan.md',
    'packages/plugin/plugin-host-local/skills/skin-authoring/notes.md',
    'packages/skills/skill-host-local/skills/skill-authoring/references/deep/format.md',
    'packages/skills/skill-host-local/skills/skill-authoring/scripts/notes.md',
    'packages/plugin/plugin-host-local/skills/SKILL.md',
    'packages/plugin/skills/skin-authoring/SKILL.md',
    'packages/official-plugins/coding-plugin/agents/coding/notes.md',
    'packages/official-plugins/coding-plugin/agents/AGENT.md',
    'packages/official-plugins/deep-research-plugin/workflows/WORKFLOW.md',
    'packages/official-plugins/deep-research-plugin/prompts/deep-research/notes.md',
    'packages/official-plugins/agents/coding/AGENT.md',
    'packages/agent/agent-contract/examples/loops/live-front/notes.md',
    'packages/agent/agent-contract/examples/LOOP.md',
    'packages/agent/agent-contract/examples/loops/a/b/c/LOOP.md',
    'packages/official-plugins/work-plugin/skills/examples/AGENTS.md',
    'packages/official-plugins/work-plugin/skills/work-setup/examples.md',
    'tmp/packages/official-plugins/work-plugin/skills/work-setup/examples/library/AGENTS.md',
    'packages/official-plugins/work-plugin/skills/work-setup/examples/library/AGENTS.md.bak',
    'packages/official-plugins/work-plugin/examples/library/AGENTS.md',
  ])('rejects %s', path => {
    expect(isAllowedDocument(path, open)).toBe(false)
  })

  it('rejects the README of a private member and accepts a public one', () => {
    const isPrivate = (directory: string) => directory === 'packages/tool/secret'
    expect(isAllowedDocument('packages/tool/secret/README.md', isPrivate)).toBe(false)
    expect(isAllowedDocument('apps/secret/README.md', isPrivate)).toBe(true)
    expect(isAllowedDocument('packages/tool/public/README.md', isPrivate)).toBe(true)
    expect(
      isAllowedDocument(
        'tools/private-tool/README.md',
        directory => directory === 'tools/private-tool',
      ),
    ).toBe(false)
    expect(
      isAllowedDocument(
        'apps/private-app/README.md',
        directory => directory === 'apps/private-app',
      ),
    ).toBe(false)
  })

  it('reports documents outside the allowlist unless the baseline lists them', () => {
    const current = measured({
      documents: ['README.md', 'notes.md', 'extra.md', 'packages/tool/secret/README.md'],
      privateMembers: ['packages/tool/secret'],
    })
    const violations = documentViolations(current, emptyBaseline({ documents: ['notes.md'] }))
    expect(violations.map(v => v.path)).toEqual(['extra.md', 'packages/tool/secret/README.md'])
    expect(violations[0]).toMatchObject({ rule: 'hygiene-document-allowlist', line: 1 })
    expect(violations[0]?.message).toContain('白名单之外的文档')
    expect(documentViolations(current, emptyBaseline())).toHaveLength(3)
  })
})

describe('a part of a spec is an allowed document', () => {
  it('allows a file directly under docs/specs and nothing deeper or beside it', () => {
    const none = () => false
    expect(isAllowedDocument('apps/desktop/docs/specs/desk-layer.md', none)).toBe(true)
    expect(isAllowedDocument('packages/frontend/docs/specs/actions-and-keys.md', none)).toBe(true)
    expect(isAllowedDocument('apps/desktop/docs/notes.md', none)).toBe(false)
    expect(isAllowedDocument('apps/desktop/docs/specs/a/b.md', none)).toBe(false)
  })
})
