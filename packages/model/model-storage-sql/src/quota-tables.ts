// The tenant's share split per execution slot, and the numbered ask and give messages each side
// applied so that a repeated message changes nothing. Both tables are keyed by tenant first.
export const QUOTA_TABLES: readonly string[] = ['md_quota', 'md_quota_message']

export const QUOTA_MIGRATION = Object.freeze({ owner: 'model', id: '005-model-quota' })

export const QUOTA_STATEMENTS: readonly string[] = [
  `CREATE TABLE md_quota (
    tenant TEXT NOT NULL, slot TEXT NOT NULL, allocated INTEGER NOT NULL, promised INTEGER NOT NULL,
    PRIMARY KEY (tenant, slot), CHECK (allocated >= 0), CHECK (promised >= 0)) STRICT`,
  `CREATE TABLE md_quota_message (
    tenant TEXT NOT NULL, slot TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL,
    PRIMARY KEY (tenant, slot, kind, message), CHECK (kind IN ('ask', 'give'))) STRICT`,
]
