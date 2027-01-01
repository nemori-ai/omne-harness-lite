import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { z } from 'zod'
import { json } from './encoding.ts'
import {
  STANDALONE_LIST,
  STANDALONE_PAGE,
  standaloneListRequestSchema,
} from './standalone-read-schema.ts'
import { StandaloneRecordSchema } from './standalone-schema.ts'

/** The targets of one tenant that are open now, page by page in the order of their keys. */
export default {
  ...STANDALONE_LIST,
  read(raw, port) {
    const { domain, scopeRef, after } = standaloneListRequestSchema.parse(raw)
    if (domain.scope.kind !== 'tenant' || scopeRef !== domain.scope.tenant)
      return { kind: 'read', output: { kind: 'rejected', reason: 'forbidden' } }
    const { rows } = port.execute(
      'SELECT target_key, record FROM st_targets WHERE scope_ref = ? AND retired = 0 AND target_key > ? ORDER BY target_key LIMIT ?',
      [scopeRef, after ?? '', STANDALONE_PAGE],
    )
    const last = rows.length < STANDALONE_PAGE ? undefined : rows.at(-1)?.[0]
    return {
      kind: 'read',
      output: json({
        kind: 'targets',
        targets: rows.map(row => {
          const { projection } = StandaloneRecordSchema.parse(JSON.parse(z.string().parse(row[1])))
          return { target: projection.target, ownerRevision: projection.ownerRevision }
        }),
        next: last === undefined ? null : z.string().parse(last),
      }),
    }
  },
} satisfies ReadHandlerModule
