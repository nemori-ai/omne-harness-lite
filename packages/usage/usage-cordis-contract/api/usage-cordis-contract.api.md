# @omne-harness/usage-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `SourcesNow` · `index.d.ts`
- `UsageSources` · `index.d.ts`

## 入口 `./cordis` · `cordis.d.ts`

- `USAGE_SOURCES_POINT` · `cordis.d.ts`
- `UsageService` · `cordis.d.ts`
- `UsageSessionScopeService` · `cordis.d.ts`
- `UsageSourcesService` · `cordis.d.ts`
- `usageKey` · `cordis.d.ts`
- `usageSessionScopeKey` · `cordis.d.ts`
- `usageSourcesKey` · `cordis.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context as CordisContext } from '@deepseek-ai/cordis';
import type { Usage, UsageSessionScope, UsageSource } from '@omne-harness/usage-contract';
import type { SourcesNow, UsageSources } from './index.ts';
export declare abstract class UsageService<P> extends Service implements Usage<P> {
    static readonly provide = "usage";
    constructor(ctx: CordisContext);
    abstract readonly query: Usage<P>['query'];
    abstract readonly records: Usage<P>['records'];
    abstract readonly occupancy: Usage<P>['occupancy'];
}
export declare const usageKey = "usage";
export declare const USAGE_SOURCES_POINT = "usage.sources";
export declare class UsageSourcesService<P> extends Service implements UsageSources<P> {
    static readonly provide = "usageSources";
    static readonly inject: string[];
    private readonly tree;
    constructor(ctx: CordisContext);
    register(source: UsageSource<P>): void;
    current(): SourcesNow<P>;
}
export declare const usageSourcesKey = "usageSources";
export declare abstract class UsageSessionScopeService<P> extends Service implements UsageSessionScope<P> {
    static readonly provide = "usageSessionScope";
    constructor(ctx: CordisContext);
    abstract readonly resolve: UsageSessionScope<P>['resolve'];
}
export declare const usageSessionScopeKey = "usageSessionScope";
declare module '@deepseek-ai/cordis' {
    interface Context {
        usage: UsageService<unknown>;
        usageSources: UsageSourcesService<unknown>;
        usageSessionScope: UsageSessionScopeService<unknown>;
    }
}
```

## 声明文件 `index.d.ts`

```ts
import type { UsageSource } from '@omne-harness/usage-contract';
export type SourcesNow<P> = Readonly<{
    kind: 'read';
    sources: readonly UsageSource<P>[];
}> | Readonly<{
    kind: 'unreadable';
    what: string;
    why: string;
}>;
export interface UsageSources<P> {
    current(): SourcesNow<P>;
}
```
