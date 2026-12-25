# @omne-harness/drb-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

（无）

## 入口 `./cordis` · `cordis.d.ts`

- `DRB_WRITES` · `cordis.d.ts`
- `DrbChangeListener` · `cordis.d.ts`
- `DrbChangesService` · `cordis.d.ts`
- `DrbPortsService` · `cordis.d.ts`
- `DrbResourcesService` · `cordis.d.ts`
- `DrbService` · `cordis.d.ts`
- `DrbWrite` · `cordis.d.ts`
- `RESOURCE_KIND_EXAMPLE` · `cordis.d.ts`
- `ScopeOf` · `cordis.d.ts`
- `drbChangesKey` · `cordis.d.ts`
- `drbKey` · `cordis.d.ts`
- `drbPortsKey` · `cordis.d.ts`
- `drbResourcesKey` · `cordis.d.ts`
- `putResourceKind` · `cordis.d.ts`
- `resourceKindProblem` · `cordis.d.ts`
- `resourcesOn` · `cordis.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context } from '@deepseek-ai/cordis';
import { type DrbId, type DrbPorts, type DrbServices, type KindLookup, type ResourceKind, type ResourceKinds, type TenantId } from '@omne-harness/drb-contract';
import { type Scope } from '@omne-harness/dynamis';
import { type DynamisService } from '@omne-harness/dynamis-cordis/cordis';
export declare abstract class DrbService extends Service implements DrbServices {
    static readonly provide = "drb";
    constructor(ctx: Context);
    abstract readonly manage: DrbServices['manage'];
    abstract readonly use: DrbServices['use'];
    abstract readonly operate: DrbServices['operate'];
    abstract readonly close: DrbServices['close'];
    abstract readonly attached: DrbServices['attached'];
    abstract readonly selection: DrbServices['selection'];
    abstract readonly outbox: DrbServices['outbox'];
}
export declare const drbKey = "drb";
export declare const RESOURCE_KIND_EXAMPLE: string;
export declare function resourceKindProblem(item: unknown): string | null;
export type ScopeOf = (tenant: TenantId) => Scope;
export declare function resourcesOn(tree: Pick<DynamisService, 'registry'>, scopeOf: ScopeOf): ResourceKinds;
export declare function putResourceKind(ctx: Context, name: string, kind: ResourceKind): void;
export declare abstract class DrbResourcesService extends Service implements ResourceKinds {
    static readonly provide = "drbResources";
    constructor(ctx: Context);
    register(name: string, kind: ResourceKind): void;
    abstract lookup(name: string, tenant: TenantId): KindLookup;
    abstract list(tenant: TenantId): ReturnType<ResourceKinds['list']>;
}
export declare const drbResourcesKey = "drbResources";
export declare abstract class DrbPortsService extends Service {
    static readonly provide = "drbPorts";
    constructor(ctx: Context);
    attach<K extends keyof DrbPorts>(name: K, port: NonNullable<DrbPorts[K]>): void;
    protected abstract hold<K extends keyof DrbPorts>(name: K, port: NonNullable<DrbPorts[K]>): () => void;
    abstract current(): DrbPorts;
}
export declare const drbPortsKey = "drbPorts";
export declare const DRB_WRITES: readonly [
    'create',
    'adjust',
    'sleep',
    'operation',
    'note',
    'close',
    'attach',
    'attachEnd',
    'pending',
    'dropOutbox'
];
export type DrbWrite = (typeof DRB_WRITES)[number];
export type DrbChangeListener = (tenant: TenantId, write?: DrbWrite, drb?: DrbId) => void;
export declare abstract class DrbChangesService extends Service {
    static readonly provide = "drbChanges";
    constructor(ctx: Context);
    abstract subscribe(listener: DrbChangeListener): () => void;
}
export declare const drbChangesKey = "drbChanges";
declare module '@deepseek-ai/cordis' {
    interface Events {
        'drb-cordis-contract/users-changed'(tenant: TenantId, how: 'moved' | 'busy'): void;
    }
}
```

## 声明文件 `index.d.ts`

```ts
export {};
```
