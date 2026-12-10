// `session` 参加者读的索引表归 `execution-record` 所有，两者必须同在一个组合里，否则提供者核对参加者时
// 报 `read_table_unowned`。
import {
  hitlSqlMaterials,
  independentWaitSqlMaterials,
} from '@omne-harness/human-intervention-local'
import { MODEL_PARTICIPANT } from '@omne-harness/model-storage-sql'
import { SESSION_DIRECTORY } from '@omne-harness/session-storage-sql'
import {
  SESSION_LOG_PARTICIPANTS,
  SESSION_PERMISSION_GUARD,
  SESSION_RUN_LIVE_GUARD,
} from '@omne-harness/session-storage-sql/participants'
import { TOOL_PARTICIPANT, TOOL_WAIT_OPEN_GUARD } from '@omne-harness/tool-storage-sql'
import {
  combinationManifest,
  manifestDigest,
  type SqlMaterialCatalog,
} from '@omne-harness/sql-contract'

const HITL_PARTICIPANTS = [
  ...hitlSqlMaterials().participants,
  ...independentWaitSqlMaterials().participants,
].map(participant => participant.participant)

// One combination per owner: a commit touches the participants of one domain only.
export const SESSION_DOMAIN_PARTICIPANTS: readonly string[] = [
  ...SESSION_LOG_PARTICIPANTS,
  SESSION_RUN_LIVE_GUARD,
  SESSION_PERMISSION_GUARD,
].toSorted()

export const SLOT_DOMAIN_PARTICIPANTS: readonly string[] = [
  MODEL_PARTICIPANT,
  TOOL_PARTICIPANT,
  TOOL_WAIT_OPEN_GUARD,
].toSorted()

export const TENANT_DOMAIN_PARTICIPANTS: readonly string[] = [
  ...HITL_PARTICIPANTS,
  SESSION_DIRECTORY,
].toSorted()

export type CompositeManifest =
  | Readonly<{ kind: 'manifest'; digest: string }>
  | Readonly<{ kind: 'invalid'; diagnostic: string }>

export function compositeManifestDigest(
  catalog: SqlMaterialCatalog,
  participants: readonly string[] = TENANT_DOMAIN_PARTICIPANTS,
): CompositeManifest {
  const judged = combinationManifest({ catalog, participants })
  switch (judged.kind) {
    case 'manifest':
      return { kind: 'manifest', digest: manifestDigest(judged.manifest) }
    case 'material_unavailable':
      return { kind: 'invalid', diagnostic: `material_unavailable: ${judged.participant}` }
    case 'combination_invalid':
      return {
        kind: 'invalid',
        diagnostic: `combination_invalid: ${judged.problems.map(problem => problem.kind).join(', ')}`,
      }
  }
}
