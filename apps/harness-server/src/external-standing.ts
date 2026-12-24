import type { Admission } from './external-rows.ts'
import { mapFiberState, type LoadedRow } from './readiness.ts'

/** The name under which a row asks whether every external row of the tree is up. */
export const EXTERNAL_ROWS_KEY = 'harness-server.externalRows'
export type ExternalRowsUp = () => boolean

/** Whether every external row the tree names is up. Readiness does not wait for them, so one may come late, be refused or fail; one the operator took away is no longer asked for. */
export const externalsUp = (
  admissions: readonly Pick<Admission, 'kind'>[],
  mounted: readonly Pick<LoadedRow, 'fiber'>[],
): boolean =>
  admissions.every(({ kind }) => kind === 'admitted') &&
  mounted.every(({ fiber }) => mapFiberState(fiber.state) === 'ACTIVE')
