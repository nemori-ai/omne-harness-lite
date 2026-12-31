# @omne-harness/access-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `AccessContribution` · `contribution.d.ts`
- `AccessIdentity` · `identity.d.ts`
- `ActForResult` · `identity.d.ts`
- `AnswerOf` · `contribution.d.ts`
- `BodyOf` · `contribution.d.ts`
- `CallContext` · `contribution.d.ts`
- `CallerToKeep` · `calls.d.ts`
- `CallerTokens` · `identity.d.ts`
- `ChangeAdmission` · `change-observation.d.ts`
- `ChangeFeed` · `change-feed.d.ts`
- `ChangeListener` · `change-observation.d.ts`
- `ChangeObservationInput` · `change-observation.d.ts`
- `CredentialedCall` · `calls.d.ts`
- `EndOf` · `contribution.d.ts`
- `FrameOf` · `contribution.d.ts`
- `FrameSource` · `contribution.d.ts`
- `IdentityFailure` · `identity.d.ts`
- `InProcessAnswer` · `calls.d.ts`
- `InProcessCall` · `calls.d.ts`
- `KeptCaller` · `identity.d.ts`
- `LoginIdentity` · `contribution.d.ts`
- `LoginResult` · `identity.d.ts`
- `NotExecuted` · `calls.d.ts`
- `ObservationContext` · `contribution.d.ts`
- `OpenOf` · `contribution.d.ts`
- `OperationHandler` · `contribution.d.ts`
- `Principal` · `contribution.d.ts`
- `PrincipalFor` · `contribution.d.ts`
- `ProtocolKey` · `contribution.d.ts`
- `createChangeFeed` · `change-feed.d.ts`
- `createChangeObservation` · `change-observation.d.ts`

## 入口 `./cordis` · `cordis.d.ts`

- `AccessCallsService` · `cordis.d.ts`
- `AccessPluginDefinition` · `cordis.d.ts`
- `AccessRegistryService` · `cordis.d.ts`
- `ProtocolCallsService` · `cordis.d.ts`
- `Provide` · `cordis.d.ts`
- `ServiceKey` · `cordis.d.ts`
- `accessCallsKey` · `cordis.d.ts`
- `accessRegistryKey` · `cordis.d.ts`
- `defineAccessPlugin` · `cordis.d.ts`
- `protocolCallsKey` · `cordis.d.ts`

## 声明文件 `calls.d.ts`

```ts
import type { ProtocolKey } from './contribution.ts';
export type InProcessCall = Readonly<{
    protocol: ProtocolKey;
    operation: string;
    body: unknown;
    login: string;
    tenant: string;
    id: string;
}>;
export type CredentialedCall = Readonly<{
    protocol: ProtocolKey;
    operation: string;
    body: unknown;
    token: string;
    tenant: string;
    id: string;
}>;
export type CallerToKeep = Readonly<{
    principal: unknown;
    tenant: string;
}>;
export type NotExecuted = 'not-mounted' | 'not-offered' | 'conflict' | 'unavailable';
export type InProcessAnswer = Readonly<{
    kind: 'answered';
    outcome: string;
    body: unknown;
}> | Readonly<{
    kind: 'not-executed';
    reason: NotExecuted;
}>;
```

## 声明文件 `change-feed.d.ts`

```ts
import type { ChangeListener } from './change-observation.ts';
export type ChangeFeed = Readonly<{
    changed(tenant: string, thing: string): void;
    changedTenant(tenant: string): void;
    subscribe(tenant: string, thing: string, listener: ChangeListener): () => void;
    close(): void;
}>;
export declare function createChangeFeed(): ChangeFeed;
```

## 声明文件 `change-observation.d.ts`

```ts
import type { ObservationContract } from '@omne-harness/public-contract';
import type { FrameOf, FrameSource, OpenOf, PrincipalFor } from './contribution.ts';
export type ChangeAdmission = 'admitted' | 'denied' | 'basis-unavailable';
export type ChangeListener<Frame = never> = Readonly<{
    changed(frame?: Frame): void;
    closed(): void;
}>;
export type ChangeObservationInput<O extends ObservationContract> = Readonly<{
    admits(principal: PrincipalFor<O['identity']>, open: OpenOf<O>): Promise<ChangeAdmission>;
    subscribe(open: OpenOf<O>, listener: ChangeListener<FrameOf<O>>): (() => void) | undefined;
    frame: FrameOf<O>;
}>;
export declare function createChangeObservation<O extends ObservationContract>(input: ChangeObservationInput<O>): FrameSource<O>;
```

## 声明文件 `contribution.d.ts`

```ts
import type { Codec, ObservationContract, OperationContract, ProtocolContract } from '@omne-harness/public-contract';
export type ProtocolKey = {
    readonly name: string;
    readonly major: number;
};
declare const loginIdentityBrand: unique symbol;
declare const principalBrand: unique symbol;
export type LoginIdentity = {
    readonly [loginIdentityBrand]: 'LoginIdentity';
};
export type Principal = {
    readonly [principalBrand]: 'Principal';
};
export type PrincipalFor<I extends OperationContract['identity']> = I extends 'none' ? undefined : I extends 'login' ? LoginIdentity : Principal;
type ValueOf<C> = C extends Codec<infer T> ? T : never;
export type BodyOf<O extends OperationContract> = ValueOf<O['body']>;
export type AnswerOf<O extends OperationContract> = {
    [K in keyof O['outcomes'] & string]: O['outcomes'][K] extends Codec<infer T> ? {
        readonly outcome: K;
        readonly body: T;
    } : {
        readonly outcome: K;
    };
}[keyof O['outcomes'] & string];
export type CallContext<O extends OperationContract> = {
    readonly principal: PrincipalFor<O['identity']>;
    readonly messageId: string;
    readonly signal: AbortSignal;
};
export type OperationHandler<O extends OperationContract> = (call: CallContext<O>, body: BodyOf<O>) => Promise<AnswerOf<O>>;
export type ObservationContext<O extends ObservationContract> = {
    readonly principal: PrincipalFor<O['identity']>;
    readonly messageId: string;
    readonly revision: number;
    readonly signal: AbortSignal;
};
export type OpenOf<O extends ObservationContract> = ValueOf<O['open']>;
export type FrameOf<O extends ObservationContract> = ValueOf<O['frame']>;
export type EndOf<O extends ObservationContract> = O['ends'][number] | 'denied' | 'unavailable';
export type FrameSource<O extends ObservationContract> = (context: ObservationContext<O>, open: OpenOf<O>) => Promise<{
    readonly outcome: 'succeeded';
    readonly frames: AsyncGenerator<FrameOf<O>, EndOf<O>>;
    readonly restsOnNothing?: (frame: FrameOf<O>) => boolean;
    readonly paced?: true;
} | {
    readonly outcome: 'denied' | 'invalid' | 'basis-unavailable';
}>;
export type AccessContribution<P extends ProtocolContract> = {
    readonly protocol: P;
    readonly operations: {
        readonly [K in keyof P['operations']]: OperationHandler<P['operations'][K]>;
    };
    readonly observations: {
        readonly [K in keyof P['observations']]: FrameSource<P['observations'][K]>;
    };
};
export {};
```

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type { ProtocolContract } from '@omne-harness/public-contract';
import type { CallerToKeep, CredentialedCall, InProcessAnswer, InProcessCall } from './calls.ts';
import type { KeptCaller } from './identity.ts';
import type { AccessContribution } from './contribution.ts';
export declare abstract class AccessRegistryService extends Service {
    static readonly provide = "accessRegistry";
    constructor(ctx: Context);
    abstract mount<P extends ProtocolContract>(contribution: AccessContribution<P>): void;
}
export declare const accessRegistryKey = "accessRegistry";
export declare abstract class AccessCallsService extends Service {
    static readonly provide = "accessCalls";
    constructor(ctx: Context);
    abstract call(input: InProcessCall): Promise<InProcessAnswer>;
}
export declare const accessCallsKey = "accessCalls";
export declare abstract class ProtocolCallsService extends Service {
    static readonly provide = "protocolCalls";
    constructor(ctx: Context);
    abstract call(input: CredentialedCall): Promise<InProcessAnswer>;
    abstract keep(input: CallerToKeep): Promise<KeptCaller>;
}
export declare const protocolCallsKey = "protocolCalls";
declare module '@deepseek-ai/cordis' {
    interface Context {
        accessRegistry: AccessRegistryService;
        accessCalls: AccessCallsService;
        protocolCalls: ProtocolCallsService;
    }
}
export type ServiceKey = string & keyof Context;
export type Provide = <K extends ServiceKey>(key: K) => Context[K] | undefined;
export type AccessPluginDefinition<P extends ProtocolContract> = Readonly<{
    name: string;
    protocol: P;
    handlers: (provide: Provide) => Omit<AccessContribution<P>, 'protocol'>;
}>;
export declare function defineAccessPlugin<P extends ProtocolContract>(definition: AccessPluginDefinition<P>): Plugin.Object;
```

## 声明文件 `identity.d.ts`

```ts
import type { LoginIdentity, Principal } from './contribution.ts';
export type IdentityFailure = {
    readonly outcome: 'denied' | 'basis-unavailable';
};
export type LoginResult = {
    readonly outcome: 'identified';
    readonly login: LoginIdentity;
    readonly delegated?: true;
} | IdentityFailure;
export type KeptCaller = {
    readonly outcome: 'kept';
    readonly token: string;
} | IdentityFailure;
export type ActForResult = {
    readonly outcome: 'issued';
    readonly principal: Principal;
} | IdentityFailure;
export type AccessIdentity = {
    readonly identifyLogin: (proof: string) => Promise<LoginResult>;
    readonly actFor: (login: LoginIdentity, tenant: string) => Promise<ActForResult>;
    readonly resumeLogin: (login: string, tenant: string) => Promise<LoginResult>;
    readonly reportAccess: (login: LoginIdentity) => Promise<void>;
};
export type CallerTokens = {
    readonly keep: (principal: unknown, tenant: string) => Promise<KeptCaller>;
    readonly identify: (token: string, tenant: string) => Promise<LoginResult>;
};
```

## 声明文件 `index.d.ts`

```ts
export { createChangeFeed, type ChangeFeed } from './change-feed.ts';
export { createChangeObservation, type ChangeAdmission, type ChangeListener, type ChangeObservationInput, } from './change-observation.ts';
export type { AccessContribution, AnswerOf, BodyOf, CallContext, EndOf, FrameOf, FrameSource, LoginIdentity, ObservationContext, OpenOf, OperationHandler, Principal, PrincipalFor, ProtocolKey, } from './contribution.ts';
export type { CallerToKeep, CredentialedCall, InProcessAnswer, InProcessCall, NotExecuted, } from './calls.ts';
export type { AccessIdentity, ActForResult, CallerTokens, IdentityFailure, KeptCaller, LoginResult, } from './identity.ts';
```
