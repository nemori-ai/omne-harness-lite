import { Service, type Context } from '@deepseek-ai/cordis'
import type { Failure } from '@omne-harness/agent-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'

/** A value a record of a session refers to, read by its tenant and digest from the rows the execution record of that session keeps. */
export type ReadKeptValue = (
  input: Readonly<{ tenant: TenantId; digest: string; session?: string | undefined }>,
) => Promise<Outcome<JsonValue, Failure>>

export const sessionKeptValuesKey = 'sessionKeptValues'
declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionKeptValues: SessionKeptValues
  }
}

export class SessionKeptValues extends Service {
  readonly read: ReadKeptValue
  constructor(ctx: Context, read: ReadKeptValue) {
    super(ctx, sessionKeptValuesKey)
    this.read = read
  }
}
