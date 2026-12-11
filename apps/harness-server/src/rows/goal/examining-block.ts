import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { NeedBinding, SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract'
import {
  createSessionBlockPlugin,
  type SessionBlockPluginInput,
} from '@omne-harness/session-adapters/cordis'
import type { Adoption, SessionAccess, WorkSnapshot } from '@omne-harness/session-contract'
import { z } from 'zod'
import { goalClosedCommands } from '../../entry/meta-capabilities.ts'
import { residentDefinitions } from '../session-ad03/closed-commands.ts'
import type { SessionScopeBlock } from '../session-ad03/modes.ts'
import { goalStandingOf } from './examines.ts'
import { GOAL_EXAMINING_KEY, goalExaminingProducer } from './examining-producer.ts'

const text = z.string().min(1)
/** Whether the session examines for a goal that is not settled (null: no goal can be worked on or examined here), and the commands that closes now. */
export const goalExaminingSchema = z
  .strictObject({
    examining: z.boolean().nullable(),
    closed: z
      .array(z.strictObject({ tool: text, command: text.nullable(), reason: text }).readonly())
      .readonly(),
  })
  .readonly()
export type GoalExamining = z.infer<typeof goalExaminingSchema>

declare module '@omne-harness/runtime-context-contract' {
  interface ContextBlocks {
    'goal.examining': GoalExamining
  }
}

export const goalExaminingDescriptor = Object.freeze({
  key: GOAL_EXAMINING_KEY,
  kind: 'supplied',
  schema: goalExaminingSchema,
  consumers: ['model'],
  required: true,
  disclosure: 'plain',
  carriesPrevious: false,
  volatility: 'stable',
  recovery: 'persisted',
} satisfies SuppliedBlockDescriptor<typeof GOAL_EXAMINING_KEY, GoalExamining>)

export const goalExaminingModelBinding = Object.freeze({
  key: GOAL_EXAMINING_KEY,
  need: Object.freeze({
    name: 'goal.examining-for-model',
    shape: goalExaminingSchema,
    consumer: 'model',
    purpose:
      'The model is told whether its session examines for a goal, and the commands that closes',
    necessity: 'required',
  }),
} satisfies NeedBinding<typeof GOAL_EXAMINING_KEY, GoalExamining>)

export const goalExaminingBindings = Object.freeze([goalExaminingModelBinding])
export const goalExaminingBlock = Object.freeze({
  key: GOAL_EXAMINING_KEY,
  producer: goalExaminingProducer,
  declaration: goalExaminingDescriptor,
})

export const GOAL_EXAMINING_BLOCK: Adoption = Object.freeze({
  owner: '@omne-harness/harness-server',
  name: 'goal.examining-block',
  revision: '1',
  digest: `sha256:${createHash('sha256')
    .update(JSON.stringify(z.toJSONSchema(goalExaminingSchema)))
    .digest('hex')}`,
})

/** The value of the block for a session now; undefined while the goal domain or the tools of the session cannot be read. */
export async function goalExaminingOf(
  ctx: Context,
  access: SessionAccess<unknown>,
  work: Pick<WorkSnapshot, 'residents'>,
): Promise<GoalExamining | undefined> {
  const standing = await goalStandingOf(ctx, access, access.session)
  if ('failure' in standing) return undefined
  const definitions = await residentDefinitions(ctx, access, work.residents)
  if (definitions === undefined) return undefined
  return {
    examining: standing.ok.examining ?? null,
    closed: goalClosedCommands(definitions, standing.ok.examining, standing.ok.goalActive),
  }
}

type Coordinator = SessionBlockPluginInput<typeof GOAL_EXAMINING_KEY, GoalExamining>['coordinator']

/** The block as the session-scope installation mounts it for a tenant. */
export function goalExaminingScopeBlock(ctx: Context, coordinator: Coordinator): SessionScopeBlock {
  return {
    plugin: (tenant, principal) =>
      createSessionBlockPlugin({
        name: 'goal-examining-block',
        block: goalExaminingBlock,
        tenant,
        principal,
        coordinator,
        value: (access, work) => goalExaminingOf(ctx, access, work),
      }),
  }
}
