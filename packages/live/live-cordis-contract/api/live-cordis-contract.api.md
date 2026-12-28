# @omne-harness/live-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

（无）

## 入口 `./cordis` · `cordis.d.ts`

- `INTAKE_SOURCE_EXAMPLE` · `cordis.d.ts`
- `LiveDeviceLegs` · `cordis.d.ts`
- `LiveLegsService` · `cordis.d.ts`
- `ScopeOf` · `cordis.d.ts`
- `declareIntakeSources` · `cordis.d.ts`
- `intakeSourcesContract` · `cordis.d.ts`
- `intakeSourcesOn` · `cordis.d.ts`
- `liveLegsKey` · `cordis.d.ts`
- `putIntakeSource` · `cordis.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context } from '@deepseek-ai/cordis';
import { type Contract, type Scope } from '@omne-harness/dynamis';
import { type DynamisService } from '@omne-harness/dynamis-cordis/cordis';
import { type IntakeListing, type IntakeSource, type LiveIntake, type LiveLegs, type TenantId } from '@omne-harness/live-contract';
export type LiveDeviceLegs = Pick<LiveLegs, 'offer' | 'recognize' | 'leave' | 'lose' | 'subscribe' | 'holds'> & LiveIntake;
export declare abstract class LiveLegsService extends Service implements LiveDeviceLegs {
    static readonly provide = "liveLegs";
    constructor(ctx: Context);
    abstract readonly offer: LiveLegs['offer'];
    abstract readonly recognize: LiveLegs['recognize'];
    abstract readonly leave: LiveLegs['leave'];
    abstract readonly lose: LiveLegs['lose'];
    abstract readonly subscribe: LiveLegs['subscribe'];
    abstract readonly holds: LiveLegs['holds'];
    abstract readonly sources: LiveIntake['sources'];
    abstract readonly switch: LiveIntake['switch'];
}
export declare const liveLegsKey = "liveLegs";
export declare const INTAKE_SOURCE_EXAMPLE: string;
export declare const intakeSourcesContract: Contract;
export type ScopeOf = (tenant: TenantId) => Scope;
export declare function intakeSourcesOn(tree: Pick<DynamisService, 'registry'>, scopeOf: ScopeOf): (tenant: TenantId) => IntakeListing;
export declare function declareIntakeSources(ctx: Context): void;
export declare function putIntakeSource(ctx: Context, source: IntakeSource): void;
```

## 声明文件 `index.d.ts`

```ts
export {};
```
