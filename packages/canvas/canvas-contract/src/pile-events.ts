import { z } from 'zod'
import {
  canvasIdSchema,
  instantSchema,
  moverSchema,
  pileIdSchema,
  type TenantId,
} from './values.ts'

/** What one write did to one pile, in the order in which the first that holds is the one told. */
export const PILE_HAPPENINGS = [
  'piled',
  'entered',
  'left',
  'renamed',
  'moved',
  'scattered',
] as const
export type PileHappening = (typeof PILE_HAPPENINGS)[number]

/** One pile changed by one write: kept in the commit of that write until it is told outside. */
export const pileEventSchema = z.strictObject({
  canvas: canvasIdSchema,
  revision: z.number().int().positive(),
  pile: pileIdSchema,
  what: z.enum(PILE_HAPPENINGS),
  name: z.string().nullable(),
  by: moverSchema,
  when: instantSchema,
})
export type PileEvent = z.infer<typeof pileEventSchema>

/** How the outside answered one telling. `taken` and `refused` settle the event; the others keep it. */
export type PileToldAnswer =
  | Readonly<{ kind: 'taken' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown' }>

/** Where the canvas tells that a pile changed. The canvas does not know who listens. */
export interface CanvasPileChanges {
  told(tenant: TenantId, event: PileEvent): Promise<PileToldAnswer>
}
