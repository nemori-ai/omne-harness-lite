import type { Context } from '@deepseek-ai/cordis'
import type {
  CallerToKeep,
  CredentialedCall,
  InProcessAnswer,
  InProcessCall,
  KeptCaller,
} from '@omne-harness/access-cordis-contract'
import {
  AccessCallsService,
  ProtocolCallsService,
} from '@omne-harness/access-cordis-contract/cordis'

/** @owner packages/access/server-entry */
export class AccessCallsProvider extends AccessCallsService {
  private readonly calls: (input: InProcessCall) => Promise<InProcessAnswer>

  constructor(ctx: Context, calls: (input: InProcessCall) => Promise<InProcessAnswer>) {
    super(ctx)
    this.calls = calls
  }

  override call(input: InProcessCall): Promise<InProcessAnswer> {
    return this.calls(input)
  }
}

/** @owner packages/access/server-entry */
export class ProtocolCallsProvider extends ProtocolCallsService {
  private readonly entry: Pick<ServerEntryCalls, 'callWithToken' | 'keepCaller'>

  constructor(ctx: Context, entry: Pick<ServerEntryCalls, 'callWithToken' | 'keepCaller'>) {
    super(ctx)
    this.entry = entry
  }

  override call(input: CredentialedCall): Promise<InProcessAnswer> {
    return this.entry.callWithToken(input)
  }

  override keep(input: CallerToKeep): Promise<KeptCaller> {
    return this.entry.keepCaller(input)
  }
}

type ServerEntryCalls = Readonly<{
  callWithToken(input: CredentialedCall): Promise<InProcessAnswer>
  keepCaller(input: CallerToKeep): Promise<KeptCaller>
}>
