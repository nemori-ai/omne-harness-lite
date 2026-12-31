# @omne-harness/assets-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ASSET_CATEGORIES_POINT` · `index.d.ts`
- `AssetRow` · 包 `@omne-harness/assets`
- `ByteRange` · 包 `@omne-harness/assets`
- `CategoryContribution` · 包 `@omne-harness/assets`
- `HeldAssetReads` · 包 `@omne-harness/assets`
- `HeldOpen` · 包 `@omne-harness/assets`
- `HeldPlacing` · `index.d.ts`
- `HeldPoint` · 包 `@omne-harness/assets`
- `ManagedList` · 包 `@omne-harness/assets`
- `PACKAGE_PART_BYTES` · 包 `@omne-harness/assets`
- `PackageReadFailure` · 包 `@omne-harness/assets`
- `StreamingPackageReader` · 包 `@omne-harness/assets`
- `assetCategoriesKey` · `index.d.ts`
- `assetCategoryContributionsKey` · `index.d.ts`
- `assetChangesKey` · `index.d.ts`
- `assetManagementKey` · `index.d.ts`
- `assetPublishingKey` · `index.d.ts`
- `createHeldSync` · `index.d.ts`
- `heldAssetReadsKey` · `index.d.ts`
- `heldEntry` · `index.d.ts`
- `heldPoint` · 包 `@omne-harness/assets`
- `independentSettingsKey` · `index.d.ts`

## 入口 `./cordis` · `cordis.d.ts`

- `AssetCategoriesService` · `cordis.d.ts`
- `AssetCategoryContributionsService` · `external.d.ts`
- `AssetChangeListener` · `cordis.d.ts`
- `AssetChanges` · `cordis.d.ts`
- `AssetChangesService` · `cordis.d.ts`
- `AssetManagementService` · `cordis.d.ts`
- `AssetPublishingService` · `cordis.d.ts`
- `BroughtDefinition` · `cordis.d.ts`
- `HeldAssetReadsService` · `external.d.ts`
- `INDEPENDENT_SETTINGS_POINT` · `cordis.d.ts`
- `IndependentSettingsService` · `cordis.d.ts`
- `assetCategoriesContract` · `cordis.d.ts`
- `assetCategoriesPlugin` · `cordis.d.ts`
- `broughtDefinitionsPlugin` · `cordis.d.ts`
- `categoryContributionPlugin` · `cordis.d.ts`
- `independentSettingsPlugin` · `cordis.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import { type JsonValue, type OfficialAsset, type PackageReader, type CategoryContribution, type HeldHolding, type HeldItem, type HeldPoint, type HeldReading, type CategoryView, type TenantManagement, type TenantPublishing, type TenantCheckOutcome, type TenantCheckRequest, type TenantPublishOutcome, type TenantPublishRequest } from '@omne-harness/assets';
import { type Contract, type Scope } from '@omne-harness/dynamis';
import { type DynamisService } from '@omne-harness/dynamis-cordis/cordis';
import { type createSettingsRegistry, type IndependentSettingsView, type SettingDefinitions } from '@omne-harness/settings';
export declare const assetCategoriesContract: Contract;
export type BroughtDefinition = Readonly<{
    name: string;
    item: Readonly<Pick<HeldItem, 'asset' | 'version'>>;
    body: JsonValue;
    files?: PackageReader;
    directory?: string;
}>;
export declare class AssetCategoriesService extends Service {
    static readonly provide = "assetCategories";
    readonly view: CategoryView;
    readonly held: (capability: Readonly<{
        category: string;
        name: string;
    }>, tenant: string) => HeldReading;
    protected readonly tree: DynamisService;
    protected readonly brought: Set<Readonly<{
        point: string;
        name: string;
        item: HeldItem;
        body: JsonValue;
        files?: PackageReader;
        directory?: string;
    }>>;
    constructor(ctx: Context);
    contribute(category: Omit<CategoryContribution, 'point'>, point: HeldPoint): void;
    holdingsOf(tenant: string, skipped: (holding: HeldHolding) => void): (holdings: readonly HeldHolding[]) => void;
    bring(point: string, held: readonly BroughtDefinition[]): void;
    official(): readonly OfficialAsset[] | 'unavailable';
}
export declare class AssetPublishingService extends Service implements TenantPublishing<unknown> {
    static readonly provide = "assetPublishing";
    private readonly publishing;
    constructor(ctx: Context, publishing: TenantPublishing<unknown>);
    publish(request: TenantPublishRequest<unknown>): Promise<TenantPublishOutcome>;
    check(request: TenantCheckRequest<unknown>): Promise<TenantCheckOutcome>;
}
export declare class AssetManagementService extends Service {
    static readonly provide = "assetManagement";
    readonly management: TenantManagement<unknown>;
    constructor(ctx: Context, management: TenantManagement<unknown>);
}
export type AssetChangeListener = Readonly<{
    changed(): void;
    closed(): void;
}>;
export type AssetChanges = Readonly<{
    subscribe(tenant: string, listener: AssetChangeListener): () => void;
}>;
export declare class AssetChangesService extends Service implements AssetChanges {
    static readonly provide = "assetChanges";
    private readonly changes;
    constructor(ctx: Context, changes: AssetChanges);
    subscribe(tenant: string, listener: AssetChangeListener): () => void;
}
export declare const INDEPENDENT_SETTINGS_POINT = "settings.independent";
type SettingsRegistry = Pick<ReturnType<typeof createSettingsRegistry>, 'registerContribution' | 'releaseContribution'>;
export declare class IndependentSettingsService extends Service {
    static readonly provide = "independentSettings";
    readonly view: IndependentSettingsView;
    protected readonly tree: DynamisService;
    protected readonly registry: SettingsRegistry;
    constructor(ctx: Context, registry: SettingsRegistry, scopeOf: (tenant: string) => Scope, mayProvide?: (providerId: string, fibers: readonly string[]) => boolean);
    contribute(definition: SettingDefinitions): void;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        assetCategories: AssetCategoriesService;
        assetPublishing: AssetPublishingService;
        assetManagement: AssetManagementService;
        assetChanges: AssetChangesService;
        independentSettings: IndependentSettingsService;
    }
}
export declare function independentSettingsPlugin(name: string, definition: SettingDefinitions): Plugin.Object;
export declare const assetCategoriesPlugin: Plugin.Object;
export declare function broughtDefinitionsPlugin(name: string, point: string, held: readonly BroughtDefinition[]): Plugin.Object;
export declare function categoryContributionPlugin(name: string, category: Omit<CategoryContribution, 'point'>, point: HeldPoint): Plugin.Object;
export { AssetCategoryContributionsService, HeldAssetReadsService } from './external.ts';
```

## 声明文件 `external.d.ts`

```ts
import { Service, type Context } from '@deepseek-ai/cordis';
import type { CategoryContribution, HeldAssetReads, HeldOpen, HeldPoint, ManagedList } from '@omne-harness/assets';
import type { AssetCategoriesService } from './cordis.ts';
export declare class HeldAssetReadsService extends Service implements HeldAssetReads<unknown> {
    static readonly provide = "heldAssetReads";
    private readonly reads;
    constructor(ctx: Context, reads: HeldAssetReads<unknown>);
    list(input: Parameters<HeldAssetReads<unknown>['list']>[0]): Promise<ManagedList>;
    open(input: Parameters<HeldAssetReads<unknown>['open']>[0]): Promise<HeldOpen>;
}
export declare class AssetCategoryContributionsService extends Service {
    static readonly provide = "assetCategoryContributions";
    protected readonly categories: AssetCategoriesService;
    constructor(ctx: Context, categories: AssetCategoriesService);
    contribute(category: Omit<CategoryContribution, 'point'>, point: HeldPoint): void;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        heldAssetReads: HeldAssetReadsService;
        assetCategoryContributions: AssetCategoryContributionsService;
    }
}
```

## 声明文件 `index.d.ts`

```ts
import type { HeldHolding, HeldItem, HeldScope } from '@omne-harness/assets';
import type { Entry } from '@omne-harness/dynamis';
export declare const assetCategoriesKey = "assetCategories";
export declare const assetPublishingKey = "assetPublishing";
export declare const assetManagementKey = "assetManagement";
export declare const assetChangesKey = "assetChanges";
export declare const independentSettingsKey = "independentSettings";
export declare const heldAssetReadsKey = "heldAssetReads";
export declare const assetCategoryContributionsKey = "assetCategoryContributions";
export { PACKAGE_PART_BYTES, PackageReadFailure, heldPoint, type AssetRow, type ByteRange, type CategoryContribution, type HeldAssetReads, type HeldOpen, type HeldPoint, type ManagedList, type StreamingPackageReader, } from '@omne-harness/assets';
export declare const ASSET_CATEGORIES_POINT = "assets.categories";
export declare function heldEntry(point: string, name: string, scope: HeldScope, held: HeldItem): Entry<HeldItem>;
export type HeldPlacing = Readonly<{
    put(entry: Entry<HeldItem>): () => unknown;
    pointOf(category: string): string | undefined;
    scope: HeldScope;
    skipped(holding: HeldHolding): void;
}>;
export declare function createHeldSync(placing: HeldPlacing): (holdings: readonly HeldHolding[]) => void;
```
