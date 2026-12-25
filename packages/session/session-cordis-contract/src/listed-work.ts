import type {
  ContextBlockKey,
  NeedBinding,
  StaticContribution,
  SupplyAnswer,
} from '@omne-harness/runtime-context-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { z } from 'zod'

/** The works of a tenant something holds of, each by its line, with what is told where that shuts a command. */
export const listedWorkSchema = z
  .array(z.strictObject({ line: z.string().min(1), says: z.string().min(1).nullable() }).readonly())
  .readonly()
export type ListedWork = z.infer<typeof listedWorkSchema>

/** Session needs to know which works go on by themselves now, driven by somebody in place of the person: a round of one is unattended. */
export const DRIVEN_WORK_NEED = 'session.driven-work'

export type ListedWorkSource = Readonly<{
  /** The key of the block, of whoever has the list. */
  key: ContextBlockKey
  /** The need it answers, in the words of whoever reads it. */
  need: string
  purpose: string
  read(tenant: TenantId): Promise<SupplyAnswer<ListedWork>>
}>

/** A list of works as a block of the tenant-level scope, bound to the one need it answers. An empty list is a value; a list that cannot be read is not. */
export function listedWorkContribution(source: ListedWorkSource): StaticContribution {
  const { key, need, purpose } = source
  const bound: NeedBinding = Object.freeze({
    key,
    need: Object.freeze({
      name: need,
      shape: listedWorkSchema,
      consumer: 'coordinator',
      purpose,
      necessity: 'optional',
    }),
  })
  return Object.freeze({
    blocks: [
      Object.freeze({
        declaration: Object.freeze({
          key,
          kind: 'supplied',
          schema: listedWorkSchema,
          consumers: ['coordinator'],
          required: true,
          disclosure: 'plain',
          carriesPrevious: false,
          volatility: 'per-read',
          recovery: 'reread',
        } as const),
        supply: ({ tenant }: Readonly<{ tenant: TenantId }>) => source.read(tenant),
      }),
    ],
    needs: [bound],
  })
}
