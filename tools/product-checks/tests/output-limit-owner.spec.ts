import { expect, test } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { outputLimitOwner } from '../src/rules/output-limit-owner.ts'

const line = 'const reserve = BigInt(context.output.provided)'
const check = (path: string) => outputLimitOwner.check([{ path, text: `\n${line}\n` }])

test('runs over the repository', () => expect(REPOSITORY_RULES).toContain(outputLimitOwner))

test.each([
  'packages/context/context-compaction/src/default-measurement.ts',
  'packages/context/request-context-contract/src/budget.ts',
  'apps/harness-server/src/rows/model/budget.ts',
])('reports a read of the output limit outside Model: %s', path =>
  expect(check(path)).toEqual([
    expect.objectContaining({ rule: 'output-limit-owner', path, line: 2 }),
  ]),
)

test.each([
  'packages/model/model-contract/src/output-limit.ts',
  'packages/model/pi-ai-transport/src/chat-completions/request.ts',
  'packages/context/context-compaction/tests/default-plan.spec.ts',
  'tools/product-checks/tests/output-limit-owner.spec.ts',
])('lets Model, tests and tools read it: %s', path => expect(check(path)).toEqual([]))
