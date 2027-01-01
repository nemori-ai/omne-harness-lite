# @omne-harness/plugin-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `Absent` · `side-state.d.ts`
- `Arity` · `judge-member.d.ts`
- `Aside` · `side-state.d.ts`
- `BACK_IN_EFFECT` · `says.d.ts`
- `Bound` · `ports.d.ts`
- `Caller` · `judge-member.d.ts`
- `CredentialPlace` · 包 `@omne-harness/credential-place`
- `DataMember` · `manifest.d.ts`
- `DirectoryMember` · `manifest.d.ts`
- `FAILURES_KEPT` · `failure.d.ts`
- `FAILURE_SAYS_LIMIT` · `failure.d.ts`
- `FILE_SUFFIXES` · `package.d.ts`
- `Failure` · `failure.d.ts`
- `FailureMoment` · `failure.d.ts`
- `FloorPort` · `floor.d.ts`
- `FloorStanding` · `floor.d.ts`
- `GuestItem` · `judge-member.d.ts`
- `HandedEntry` · `plugin-protocol.d.ts`
- `IMAGE_HEAD_BYTES` · `package.d.ts`
- `IMAGE_SUFFIXES` · `package.d.ts`
- `ITEM_WAITS` · `says.d.ts`
- `JsonValue` · `manifest.d.ts`
- `Judgment` · `judge-member.d.ts`
- `Kept` · `loader.d.ts`
- `Listed` · `loader.d.ts`
- `Loader` · `loader.d.ts`
- `LoaderDeps` · `loader.d.ts`
- `MANIFEST_FILE` · `manifest.d.ts`
- `MANIFEST_SCHEMA` · `manifest.d.ts`
- `MODULE_HEAD_BYTES` · `package.d.ts`
- `MODULE_SUFFIXES` · `package.d.ts`
- `ManifestRead` · `manifest.d.ts`
- `Member` · `manifest.d.ts`
- `MemberPlace` · `manifest.d.ts`
- `ModuleMember` · `manifest.d.ts`
- `NO_FLOOR` · `floor.d.ts`
- `Named` · `member-name.d.ts`
- `OAuthClientDeclaration` · `manifest.d.ts`
- `Offered` · `wanted.d.ts`
- `OperatorRow` · `manifest.d.ts`
- `OperatorRowView` · `plugin-protocol.d.ts`
- `Outbound` · `manifest.d.ts`
- `OutboundCredential` · `manifest.d.ts`
- `Outcome` · `loader.d.ts`
- `PLUGIN_WAITS` · `says.d.ts`
- `PackageFile` · `package.d.ts`
- `PackageJudgment` · `package.d.ts`
- `PlacedMember` · `package.d.ts`
- `PluginFailureLine` · `plugin-protocol.d.ts`
- `PluginKind` · `manifest.d.ts`
- `PluginManifest` · `manifest.d.ts`
- `PluginProtocol` · `plugin-protocol.d.ts`
- `PluginRefusal` · `plugin-protocol.d.ts`
- `PluginSpot` · `plugin-protocol.d.ts`
- `PointRules` · `judge-member.d.ts`
- `Port` · `ports.d.ts`
- `PortAnswer` · `ports.d.ts`
- `PortCallGuard` · `ports.d.ts`
- `PortData` · `ports.d.ts`
- `PortFactory` · `ports.d.ts`
- `PortGuard` · `failure.d.ts`
- `PortStanding` · `ports.d.ts`
- `Reason` · `judge-member.d.ts`
- `ReportedPoint` · `plugin-protocol.d.ts`
- `ReportedPointContract` · `plugin-protocol.d.ts`
- `ReportedPort` · `plugin-protocol.d.ts`
- `Reporting` · `failure.d.ts`
- `STRIKES_START` · `strikes.d.ts`
- `Side` · `manifest.d.ts`
- `SideEffect` · `side-state.d.ts`
- `SideEvent` · `side-state.d.ts`
- `SideName` · `manifest.d.ts`
- `SideState` · `side-state.d.ts`
- `SideStep` · `side-state.d.ts`
- `StockedPluginView` · `plugin-protocol.d.ts`
- `StrikeEvent` · `strikes.d.ts`
- `StrikeStep` · `strikes.d.ts`
- `Strikes` · `strikes.d.ts`
- `Target` · `judge-member.d.ts`
- `UNWANTED` · `side-state.d.ts`
- `Wanted` · `wanted.d.ts`
- `Way` · `judge-member.d.ts`
- `bindPorts` · `ports.d.ts`
- `callerBound` · `judge-member.d.ts`
- `conflictSays` · `says.d.ts`
- `createLoader` · `loader.d.ts`
- `failureOf` · `failure.d.ts`
- `failureSays` · `failure.d.ts`
- `fiberOf` · `floor.d.ts`
- `fileRefs` · `package.d.ts`
- `floorKeyOf` · `floor.d.ts`
- `genericItem` · `judge-member.d.ts`
- `guestItem` · `judge-member.d.ts`
- `heldOf` · `floor.d.ts`
- `hostOf` · `manifest.d.ts`
- `imageFault` · `package.d.ts`
- `insidePackage` · `manifest.d.ts`
- `isBoundPorts` · `ports.d.ts`
- `itemFault` · `judge-member.d.ts`
- `judgeMember` · `judge-member.d.ts`
- `judgePackage` · `package.d.ts`
- `lacksText` · `side-state.d.ts`
- `memberDigest` · `package.d.ts`
- `memberKind` · `manifest.d.ts`
- `memberName` · `member-name.d.ts`
- `membersOf` · `package.d.ts`
- `moduleFault` · `package.d.ts`
- `optionalFault` · `manifest.d.ts`
- `pluginOfFiber` · `floor.d.ts`
- `pluginProtocol` · `plugin-protocol.d.ts`
- `pointThere` · `side-state.d.ts`
- `pointsThere` · `side-state.d.ts`
- `portMisfit` · `failure.d.ts`
- `readManifest` · `manifest.d.ts`
- `reasonText` · `judge-member.d.ts`
- `recentFailures` · `failure.d.ts`
- `reportingTo` · `failure.d.ts`
- `rivalIn` · `says.d.ts`
- `samePresent` · `side-state.d.ts`
- `standingOf` · `floor.d.ts`
- `stepSide` · `side-state.d.ts`
- `stepStrikes` · `strikes.d.ts`
- `wantedOf` · `wanted.d.ts`
- `wayOf` · `judge-member.d.ts`
- `wrapGuest` · `failure.d.ts`

## 声明文件 `failure.d.ts`

```ts
import { type Misfit, type Shape } from '@omne-harness/shape';
export type FailureMoment = 'load' | 'call' | 'return' | 'draw' | 'event' | 'port';
export type Failure = Readonly<{
    member: Readonly<{
        point: string;
        key: string;
        id: string;
    }>;
    version: string;
    moment: FailureMoment;
    when: string;
    says: string;
}>;
export declare const FAILURE_SAYS_LIMIT = 240;
export declare const FAILURES_KEPT = 20;
export declare function failureSays(says: string): string;
export declare function recentFailures(kept: readonly Failure[], added?: Failure): readonly Failure[];
export declare function failureOf(member: Failure['member'], version: string, moment: FailureMoment, when: string, thrown: unknown): Failure;
export type Recorder = (failure: Failure) => void;
export type GuestCall = Readonly<{
    member: Failure['member'];
    version: string;
    now: () => string;
    record: Recorder;
}>;
export declare function wrapGuest(call: GuestCall, at: readonly (string | number)[], returns: (answered: unknown) => string | null, fn: (...args: never[]) => unknown): (...args: never[]) => unknown;
export type PortGuard = Readonly<{
    takes?: Shape;
    carriesCredential?: true;
}>;
export declare function portMisfit(method: PortGuard, input: unknown): Misfit | null;
export type Reporting = Readonly<{
    failed: (moment: FailureMoment, says: string, at?: readonly (string | number)[]) => void;
}>;
export declare function reportingTo(member: Failure['member'], version: string, now: () => string, record: Recorder): Reporting;
```

## 声明文件 `floor.d.ts`

```ts
import type { Kept } from './loader.ts';
export type FloorPort = Readonly<{
    ready?: (tenant: string) => Promise<void>;
    rise(tenant: string): Readonly<{
        want: readonly string[];
        held: boolean;
        stopped?: readonly string[];
        reasons?: Readonly<Record<string, string>>;
    }>;
    want(tenant: string, key: string): void;
    unwant(tenant: string, key: string): void;
    settle(tenant: string): void;
    stop?(tenant: string, key: string, reason: string): void;
}>;
export declare const NO_FLOOR: FloorPort;
export declare const fiberOf: (name: string) => string;
export declare const pluginOfFiber: (fiber: string) => string | undefined;
export declare const floorKeyOf: (name: string, version: string) => string;
export declare function heldOf(keys: readonly string[]): ReadonlyMap<string, string>;
export type FloorStanding = Readonly<{
    wanted: ReadonlySet<string>;
    held: ReadonlySet<string>;
    loading: boolean;
}>;
export declare function standingOf(states: ReadonlyMap<string, Kept>): FloorStanding;
```

## 声明文件 `index.d.ts`

```ts
export type { CredentialPlace } from '@omne-harness/credential-place';
export { MANIFEST_FILE, MANIFEST_SCHEMA, hostOf, insidePackage, memberKind, optionalFault, readManifest, type DataMember, type DirectoryMember, type JsonValue, type ManifestRead, type Member, type MemberPlace, type ModuleMember, type Outbound, type OAuthClientDeclaration, type OutboundCredential, type PluginKind, type OperatorRow, type PluginManifest, type Side, type SideName, } from './manifest.ts';
export { FILE_SUFFIXES, IMAGE_HEAD_BYTES, IMAGE_SUFFIXES, MODULE_HEAD_BYTES, MODULE_SUFFIXES, fileRefs, imageFault, judgePackage, memberDigest, moduleFault, membersOf, type PackageFile, type PackageJudgment, type PlacedMember, } from './package.ts';
export { pluginProtocol, type PluginProtocol, type ReportedPoint, type ReportedPort, type HandedEntry, type PluginFailureLine, type PluginRefusal, type PluginSpot, type OperatorRowView, type StockedPluginView, type ReportedPointContract, } from './plugin-protocol.ts';
export { UNWANTED, lacksText, pointThere, pointsThere, samePresent, stepSide, type Absent, type Aside, type SideEffect, type SideEvent, type SideState, type SideStep, } from './side-state.ts';
export { NO_FLOOR, fiberOf, floorKeyOf, heldOf, pluginOfFiber, standingOf, type FloorPort, type FloorStanding, } from './floor.ts';
export { createLoader, type Kept, type Listed, type Loader, type LoaderDeps, type Outcome, } from './loader.ts';
export { STRIKES_START, stepStrikes, type StrikeEvent, type StrikeStep, type Strikes, } from './strikes.ts';
export { memberName, type Named } from './member-name.ts';
export { BACK_IN_EFFECT, ITEM_WAITS, PLUGIN_WAITS, conflictSays, rivalIn } from './says.ts';
export { wantedOf, type Offered, type Wanted } from './wanted.ts';
export { callerBound, genericItem, itemFault, judgeMember, guestItem, reasonText, wayOf, type Arity, type Caller, type GuestItem, type Judgment, type PointRules, type Reason, type Target, type Way, } from './judge-member.ts';
export { bindPorts, isBoundPorts, type Bound, type Port, type PortAnswer, type PortCallGuard, type PortData, type PortFactory, type PortStanding, } from './ports.ts';
export { FAILURES_KEPT, FAILURE_SAYS_LIMIT, failureOf, portMisfit, failureSays, recentFailures, reportingTo, wrapGuest, type Failure, type FailureMoment, type PortGuard, type Reporting, } from './failure.ts';
```

## 声明文件 `judge-member.d.ts`

```ts
import { type FunctionShape, type Misfit, type Path, type Shape } from '@omne-harness/shape';
import type { Member } from './manifest.ts';
import type { Bound } from './ports.ts';
import type { Absent } from './side-state.ts';
type FieldKind = 'string' | 'number' | 'boolean' | 'function' | 'object' | 'array';
export type Arity = 'one' | 'list' | 'keyed-one' | 'keyed-list';
export type PointRules = Readonly<{
    arity: Arity;
    binding: 'build' | 'run';
    item: Readonly<{
        kind: 'data' | 'pure' | 'effect';
        fields: Readonly<Record<string, FieldKind>>;
        shape?: Shape;
    }>;
    keyShape?: Shape;
    scopes?: 'all' | Readonly<{
        only: 'deployment';
        why: string;
        note: string;
    }>;
    caller?: Caller;
}>;
export type Caller = 'none' | Readonly<{
    argument: number;
    field: string;
}>;
export type Target = Readonly<{
    kind: 'absent';
}> | Readonly<{
    kind: 'point';
    rules: PointRules;
    form: boolean;
}> | Readonly<{
    kind: 'category';
    takes: 'data' | 'directory';
}> | Readonly<{
    kind: 'category';
    takes: 'none';
    why: string;
}>;
export type Way = 'data' | 'directory' | 'code';
export type Reason = Readonly<{
    kind: 'absent';
    absent: Absent;
}> | Readonly<{
    kind: 'closed';
    why: string;
    note: string;
}> | Readonly<{
    kind: 'fixed';
}> | Readonly<{
    kind: 'wrong-way';
    takes: Way;
    gives: Way;
}> | Readonly<{
    kind: 'threw';
    detail: string;
}> | Readonly<{
    kind: 'refused';
    detail: string;
}> | Readonly<{
    kind: 'misfit';
    misfit: Misfit;
}>;
export type Judgment = Readonly<{
    kind: 'data';
}> | Readonly<{
    kind: 'held';
    way: 'data' | 'directory';
}> | Readonly<{
    kind: 'code';
    form: 'special' | 'generic';
}> | Readonly<{
    kind: 'not';
    reason: Reason;
}>;
export declare const wayOf: (member: Member) => Way;
export declare function itemFault(rules: PointRules, item: unknown): string | null;
export declare function judgeMember(target: Target, member: Member): Judgment;
export declare function reasonText(reason: Reason): string;
export declare function genericItem(rules: PointRules, given: unknown, spot?: Readonly<{
    id?: string;
    rank?: number;
}>): Readonly<{
    item: object;
}> | Reason;
export declare function callerBound(item: object, caller: Caller | undefined, bind: (principal: unknown) => Bound): object;
export type GuestItem = Readonly<{
    ok: Readonly<Record<string, unknown>>;
}> | Readonly<{
    failure: Misfit;
}>;
export declare function guestItem(rules: PointRules, returned: unknown, wrap: (at: Path, shape: FunctionShape, fn: (...args: never[]) => unknown) => unknown): GuestItem;
export {};
```

## 声明文件 `loader.d.ts`

```ts
import type { Member, PluginKind } from './manifest.ts';
import { type Absent, type Aside, type SideState } from './side-state.ts';
export type Listed = Readonly<{
    name: string;
    version: string;
    kind?: PluginKind;
    members: readonly Member[];
    needs?: readonly string[];
    fault?: string;
    present?: readonly string[];
}>;
export type Kept = Exclude<SideState, {
    kind: 'unwanted';
}>;
export type Outcome = Readonly<{
    kind: 'installed';
    remove: () => unknown;
    aside?: readonly Aside[];
}> | Readonly<{
    kind: 'failed';
    reason: string;
}> | Readonly<{
    kind: 'waiting';
    lacks: readonly Absent[];
    until?: Promise<unknown>;
}> | Readonly<{
    kind: 'held';
}>;
export type LoaderDeps = Readonly<{
    install: (listed: Listed) => Promise<Outcome>;
    held?: ReadonlyMap<string, string>;
    reasons?: ReadonlyMap<string, string>;
}>;
export type Loader = Readonly<{
    converge(list: readonly Listed[]): void;
    states(): ReadonlyMap<string, Kept>;
    held(): ReadonlyMap<string, string>;
    appeared(name: string): void;
    renewed(): void;
    lost(name: string, lacks: readonly Absent[]): void;
    halt(name: string, version: string, reason: string): void;
    watch(listener: () => void): () => void;
    idle(): Promise<void>;
    stop(): Promise<void>;
}>;
export declare function createLoader(deps: LoaderDeps): Loader;
```

## 声明文件 `manifest.d.ts`

```ts
import { type CredentialPlacement } from '@omne-harness/credential-place';
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | Readonly<{
    [key: string]: JsonValue;
}>;
export declare const MANIFEST_FILE = "plugin.json";
export declare const MANIFEST_SCHEMA = 1;
export type MemberPlace = Readonly<{
    point: string;
    key: string;
    id?: string;
    rank?: number;
    title?: string;
    optional?: true;
}>;
export type DataMember = MemberPlace & Readonly<{
    data: JsonValue;
}>;
export type DirectoryMember = MemberPlace & Readonly<{
    directory: string;
}>;
export type ModuleMember = MemberPlace & Readonly<{
    module: string;
    export: string;
}>;
export type Member = DataMember | DirectoryMember | ModuleMember;
export type SideName = 'client' | 'server';
export type PluginKind = 'skin';
export type OutboundCredential = Readonly<{
    name: string;
    title: string;
}> & CredentialPlacement;
export type Outbound = Readonly<{
    hosts: readonly string[];
    credentials?: readonly OutboundCredential[];
}>;
export type OAuthClientDeclaration = Readonly<{
    issuer: string;
    title: string;
}>;
export type Side = Readonly<{
    needs?: readonly string[];
    members: readonly Member[];
    outbound?: Outbound;
    oauth?: Readonly<{
        clients: readonly OAuthClientDeclaration[];
    }>;
}>;
export type OperatorRow = Readonly<{
    id: string;
    title: string;
    directory: string;
    requires: readonly string[];
}>;
export type PluginManifest = Readonly<{
    schema: typeof MANIFEST_SCHEMA;
    name: string;
    summary: string;
    kind?: PluginKind;
    client?: Side;
    server?: Side;
    operator?: Readonly<{
        rows: readonly OperatorRow[];
    }>;
    writtenFor?: Readonly<Record<string, string>>;
}>;
export type ManifestRead = Readonly<{
    kind: 'read';
    manifest: PluginManifest;
    unread: readonly string[];
}> | Readonly<{
    kind: 'refused';
    reason: string;
}>;
declare const WAYS: readonly [
    'data',
    'directory',
    'module'
];
export declare function insidePackage(path: string): boolean;
export declare function memberKind(member: Member): (typeof WAYS)[number];
export declare const hostOf: (point: string) => string;
export declare function optionalFault(name: string, member: Member, side: SideName, at: string, official?: (host: string) => boolean): string | undefined;
export declare function readManifest(text: string): ManifestRead;
export {};
```

## 声明文件 `member-name.d.ts`

```ts
export type Named = Readonly<{
    title?: string | null;
    point: string;
    pointTitle?: string | null;
    key: string;
    id?: string | null;
}>;
export declare function memberName(member: Named): string;
```

## 声明文件 `package.d.ts`

```ts
import { type Member, type PluginManifest, type SideName } from './manifest.ts';
export declare const FILE_SUFFIXES: readonly [
    '.js',
    '.css',
    '.json',
    '.wasm'
];
export declare const IMAGE_SUFFIXES: readonly [
    '.png',
    '.jpg',
    '.webp',
    '.avif',
    '.svg'
];
export declare const IMAGE_HEAD_BYTES = 1024;
export declare function imageFault(path: string, head: Uint8Array): string | null;
export declare const MODULE_SUFFIXES: readonly [
    '.wasm'
];
export declare const MODULE_HEAD_BYTES: number;
export declare function moduleFault(path: string, head: Uint8Array): string | null;
export declare function fileRefs(value: string): readonly string[];
export type PackageFile = Readonly<{
    path: string;
    digest: string;
}>;
export type PackageJudgment = Readonly<{
    ok: true;
}> | Readonly<{
    ok: false;
    reason: string;
}>;
export type PlacedMember = Readonly<{
    at: string;
    side: SideName;
    member: Member;
}>;
export declare const membersOf: (manifest: PluginManifest) => readonly PlacedMember[];
export declare function judgePackage(manifest: PluginManifest, files: readonly PackageFile[]): PackageJudgment;
export declare function memberDigest(member: Member, files: readonly PackageFile[]): string;
```

## 声明文件 `plugin-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const refusal: {
    readonly kind: 'object';
    readonly fields: {
        readonly at: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly target: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly rejection: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly at: {
                        readonly rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'string';
                                    },
                                    {
                                        readonly kind: 'count';
                                    }
                                ];
                            };
                        };
                    };
                    readonly given: {
                        readonly rule: {
                            readonly kind: 'string';
                        };
                    };
                    readonly allows: {
                        readonly rule: {
                            readonly kind: 'string';
                        };
                    };
                };
            };
        };
    };
};
declare const spot: {
    readonly kind: 'object';
    readonly fields: {
        readonly point: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly key: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly id: {
            readonly rule: {
                readonly kind: 'text';
            };
            readonly optional: true;
        };
    };
};
declare const failure: {
    readonly kind: 'object';
    readonly fields: {
        readonly point: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly key: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly moment: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "load",
                    "call",
                    "return",
                    "draw",
                    "event",
                    "port"
                ];
            };
        };
        readonly when: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly says: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
declare const handedEntry: {
    readonly kind: 'object';
    readonly fields: {
        readonly name: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly kind: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "part",
                    "function",
                    "value",
                    "type",
                    "object"
                ];
            };
        };
        readonly says: {
            rule: {
                readonly kind: 'string';
            };
        };
    };
};
declare const point: {
    readonly kind: 'object';
    readonly fields: {
        readonly name: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly summary: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly contract: {
            readonly rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly arity: {
                        rule: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "one",
                                "list",
                                "keyed-one",
                                "keyed-list"
                            ];
                        };
                    };
                    readonly keyFrom: {
                        rule: {
                            readonly kind: 'one-of';
                            readonly rules: readonly [
                                {
                                    readonly kind: 'text';
                                },
                                {
                                    readonly kind: 'null';
                                }
                            ];
                        };
                    };
                    readonly key: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly gives: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly item: {
                        rule: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly kind: {
                                    rule: {
                                        readonly kind: 'literal';
                                        readonly values: readonly [
                                            "data",
                                            "pure",
                                            "effect"
                                        ];
                                    };
                                };
                                readonly fields: {
                                    rule: {
                                        readonly kind: 'array';
                                        readonly item: {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly name: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "string",
                                                            "number",
                                                            "boolean",
                                                            "function",
                                                            "object",
                                                            "array"
                                                        ];
                                                    };
                                                };
                                            };
                                        };
                                    };
                                };
                                readonly shape: {
                                    readonly rule: {
                                        readonly kind: 'string';
                                    };
                                    readonly optional: true;
                                    readonly since: 11;
                                };
                            };
                        };
                    };
                    readonly keyShape: {
                        readonly rule: {
                            readonly kind: 'string';
                        };
                        readonly optional: true;
                        readonly since: 11;
                    };
                    readonly trial: {
                        readonly rule: {
                            readonly kind: 'string';
                        };
                        readonly optional: true;
                        readonly since: 11;
                    };
                    readonly resolve: {
                        rule: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "conflict",
                                "most-specific"
                            ];
                        };
                    };
                    readonly binding: {
                        rule: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "build",
                                "run"
                            ];
                        };
                    };
                    readonly onError: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly version: {
                        rule: {
                            readonly kind: 'count';
                        };
                    };
                    readonly revision: {
                        rule: {
                            readonly kind: 'count';
                        };
                    };
                    readonly example: {
                        rule: {
                            readonly kind: 'one-of';
                            readonly rules: readonly [
                                {
                                    readonly kind: 'text';
                                },
                                {
                                    readonly kind: 'null';
                                }
                            ];
                        };
                    };
                    readonly scopes: {
                        readonly rule: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly only: {
                                    rule: {
                                        readonly kind: 'literal';
                                        readonly values: readonly [
                                            "deployment"
                                        ];
                                    };
                                };
                                readonly why: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly note: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                            };
                        };
                        readonly optional: true;
                        readonly since: 3;
                    };
                    readonly title: {
                        readonly rule: {
                            readonly kind: 'text';
                        };
                        readonly optional: true;
                        readonly since: 4;
                    };
                };
            };
            readonly optional: true;
            readonly since: 2;
        };
        readonly dataKeys: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly name: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly now: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'text';
                                    },
                                    {
                                        readonly kind: 'null';
                                    }
                                ];
                            };
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 2;
        };
        readonly form: {
            readonly rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly gives: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly example: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 3;
        };
    };
};
declare const reportedPort: {
    readonly kind: 'object';
    readonly fields: {
        readonly key: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly methods: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly name: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly takes: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly answers: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly says: {
                            readonly rule: {
                                readonly kind: 'string';
                            };
                            readonly optional: true;
                        };
                    };
                };
            };
        };
        readonly example: {
            readonly rule: {
                readonly kind: 'string';
            };
            readonly optional: true;
        };
    };
};
declare const operatorRow: {
    readonly kind: 'object';
    readonly fields: {
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly title: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly requires: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'text';
                };
            };
        };
        readonly pin: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly files: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly bytes: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly state: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "absent",
                    "added",
                    "other"
                ];
            };
        };
        readonly running: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "yes",
                            "no"
                        ];
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly detail: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'text';
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
    };
};
declare const stocked: {
    readonly kind: 'object';
    readonly fields: {
        readonly name: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly summary: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly version: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly standing: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "absent",
                    "held",
                    "disabled",
                    "other"
                ];
            };
        };
        readonly places: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly side: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "client",
                                    "server"
                                ];
                            };
                        };
                        readonly point: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly key: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly id: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                            readonly optional: true;
                        };
                        readonly title: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                            readonly optional: true;
                        };
                        readonly code: {
                            readonly rule: {
                                readonly kind: "boolean";
                            };
                        };
                    };
                };
            };
        };
        readonly needs: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'text';
                };
            };
        };
        readonly hosts: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'text';
                };
            };
        };
    };
};
export declare const pluginProtocol: {
    readonly operations: {
        readonly 'list-wanted': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly plugins: readonly {
                        readonly files: readonly {
                            readonly bytes: number;
                            readonly digest: string;
                            readonly path: string;
                        }[];
                        readonly manifest: string;
                        readonly name: string;
                        readonly version: string;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly side: "client" | "server";
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-file': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly bytes: number;
                    readonly next: number | null;
                    readonly part: Uint8Array<ArrayBufferLike>;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly reason: "file" | "plugin";
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly limit: number;
                readonly name: string;
                readonly offset: number;
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly version: string;
            }>;
        };
        readonly 'report-loaded': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly countsAsAccess: true;
            readonly effect: "commit";
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly client: string;
                readonly entries?: readonly {
                    readonly kind: "function" | "object" | "part" | "type" | "value";
                    readonly name: string;
                    readonly says: string;
                }[];
                readonly form?: string;
                readonly handed?: readonly string[];
                readonly parts: readonly {
                    readonly closed?: {
                        readonly note: string;
                        readonly why: "locked" | "no-tenant" | "speaks-as-system";
                    };
                    readonly depths: readonly ("render" | "style" | "tokens")[];
                    readonly label: string;
                    readonly name: string;
                    readonly summary: string;
                    readonly within: string | null;
                }[];
                readonly plugins: readonly {
                    readonly elsewhere?: readonly {
                        readonly id?: string;
                        readonly key: string;
                        readonly point: string;
                    }[];
                    readonly failures?: readonly {
                        readonly id: string;
                        readonly key: string;
                        readonly moment: "call" | "draw" | "event" | "load" | "port" | "return";
                        readonly point: string;
                        readonly says: string;
                        readonly when: string;
                    }[];
                    readonly name: string;
                    readonly notCarried?: readonly {
                        readonly id?: string;
                        readonly key: string;
                        readonly point: string;
                    }[];
                    readonly reason: string | null;
                    readonly refused?: readonly {
                        readonly at: string;
                        readonly rejection: {
                            readonly allows: string;
                            readonly at: readonly (string | number)[];
                            readonly given: string;
                        };
                        readonly target: string;
                    }[];
                    readonly state: "failed" | "held" | "loaded";
                    readonly version: string;
                    readonly waiting?: readonly string[];
                }[];
                readonly points: readonly {
                    readonly contract?: {
                        readonly arity: "keyed-list" | "keyed-one" | "list" | "one";
                        readonly binding: "build" | "run";
                        readonly example: string | null;
                        readonly gives: string;
                        readonly item: {
                            readonly fields: readonly {
                                readonly kind: "array" | "boolean" | "function" | "number" | "object" | "string";
                                readonly name: string;
                            }[];
                            readonly kind: "data" | "effect" | "pure";
                            readonly shape?: string;
                        };
                        readonly key: string;
                        readonly keyFrom: string | null;
                        readonly keyShape?: string;
                        readonly onError: string;
                        readonly resolve: "conflict" | "most-specific";
                        readonly revision: number;
                        readonly scopes?: {
                            readonly note: string;
                            readonly only: "deployment";
                            readonly why: string;
                        };
                        readonly title?: string;
                        readonly trial?: string;
                        readonly version: number;
                    };
                    readonly dataKeys?: readonly {
                        readonly name: string;
                        readonly now: string | null;
                    }[];
                    readonly form?: {
                        readonly example: string;
                        readonly gives: string;
                    };
                    readonly name: string;
                    readonly summary: string;
                }[];
                readonly ports?: readonly {
                    readonly example?: string;
                    readonly key: string;
                    readonly methods: readonly {
                        readonly answers: string;
                        readonly name: string;
                        readonly says?: string;
                        readonly takes: string;
                    }[];
                }[];
                readonly runtime?: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-reports': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly clients: readonly {
                        readonly client: string;
                        readonly entries?: readonly {
                            readonly kind: "function" | "object" | "part" | "type" | "value";
                            readonly name: string;
                            readonly says: string;
                        }[];
                        readonly form?: string;
                        readonly handed?: readonly string[];
                        readonly parts: readonly {
                            readonly closed?: {
                                readonly note: string;
                                readonly why: "locked" | "no-tenant" | "speaks-as-system";
                            };
                            readonly depths: readonly ("render" | "style" | "tokens")[];
                            readonly label: string;
                            readonly name: string;
                            readonly summary: string;
                            readonly within: string | null;
                        }[];
                        readonly plugins: readonly {
                            readonly elsewhere?: readonly {
                                readonly id?: string;
                                readonly key: string;
                                readonly point: string;
                            }[];
                            readonly failures?: readonly {
                                readonly id: string;
                                readonly key: string;
                                readonly moment: "call" | "draw" | "event" | "load" | "port" | "return";
                                readonly point: string;
                                readonly says: string;
                                readonly when: string;
                            }[];
                            readonly name: string;
                            readonly notCarried?: readonly {
                                readonly id?: string;
                                readonly key: string;
                                readonly point: string;
                            }[];
                            readonly reason: string | null;
                            readonly refused?: readonly {
                                readonly at: string;
                                readonly rejection: {
                                    readonly allows: string;
                                    readonly at: readonly (string | number)[];
                                    readonly given: string;
                                };
                                readonly target: string;
                            }[];
                            readonly state: "failed" | "held" | "loaded";
                            readonly version: string;
                            readonly waiting?: readonly string[];
                        }[];
                        readonly points: readonly {
                            readonly contract?: {
                                readonly arity: "keyed-list" | "keyed-one" | "list" | "one";
                                readonly binding: "build" | "run";
                                readonly example: string | null;
                                readonly gives: string;
                                readonly item: {
                                    readonly fields: readonly {
                                        readonly kind: "array" | "boolean" | "function" | "number" | "object" | "string";
                                        readonly name: string;
                                    }[];
                                    readonly kind: "data" | "effect" | "pure";
                                    readonly shape?: string;
                                };
                                readonly key: string;
                                readonly keyFrom: string | null;
                                readonly keyShape?: string;
                                readonly onError: string;
                                readonly resolve: "conflict" | "most-specific";
                                readonly revision: number;
                                readonly scopes?: {
                                    readonly note: string;
                                    readonly only: "deployment";
                                    readonly why: string;
                                };
                                readonly title?: string;
                                readonly trial?: string;
                                readonly version: number;
                            };
                            readonly dataKeys?: readonly {
                                readonly name: string;
                                readonly now: string | null;
                            }[];
                            readonly form?: {
                                readonly example: string;
                                readonly gives: string;
                            };
                            readonly name: string;
                            readonly summary: string;
                        }[];
                        readonly ports?: readonly {
                            readonly example?: string;
                            readonly key: string;
                            readonly methods: readonly {
                                readonly answers: string;
                                readonly name: string;
                                readonly says?: string;
                                readonly takes: string;
                            }[];
                        }[];
                        readonly runtime?: string;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'describe-data': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly bytes: number;
                    readonly entries: number;
                    readonly updated: number | null;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 5;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'clear-data': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly deleted: number;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly effect: "commit";
            readonly since: 5;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'describe-operator-rows': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly here: "consent" | "operator";
                    readonly rows: readonly {
                        readonly bytes: number;
                        readonly detail: string | null;
                        readonly files: number;
                        readonly id: string;
                        readonly pin: string;
                        readonly requires: readonly string[];
                        readonly running: "no" | "yes" | null;
                        readonly state: "absent" | "added" | "other";
                        readonly title: string;
                    }[];
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 12;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'add-operator-row': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly row: {
                        readonly bytes: number;
                        readonly detail: string | null;
                        readonly files: number;
                        readonly id: string;
                        readonly pin: string;
                        readonly requires: readonly string[];
                        readonly running: "no" | "yes" | null;
                        readonly state: "absent" | "added" | "other";
                        readonly title: string;
                    };
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{
                    readonly detail: string;
                    readonly reason: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly effect: "commit";
            readonly since: 12;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly row: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'remove-operator-row': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly row: {
                        readonly bytes: number;
                        readonly detail: string | null;
                        readonly files: number;
                        readonly id: string;
                        readonly pin: string;
                        readonly requires: readonly string[];
                        readonly running: "no" | "yes" | null;
                        readonly state: "absent" | "added" | "other";
                        readonly title: string;
                    };
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{
                    readonly detail: string;
                    readonly reason: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly effect: "commit";
            readonly since: 12;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly row: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-stock': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly plugins: readonly {
                        readonly hosts: readonly string[];
                        readonly name: string;
                        readonly needs: readonly string[];
                        readonly places: readonly {
                            readonly code: boolean;
                            readonly id?: string;
                            readonly key: string;
                            readonly point: string;
                            readonly side: "client" | "server";
                            readonly title?: string;
                        }[];
                        readonly standing: "absent" | "disabled" | "held" | "other";
                        readonly summary: string;
                        readonly version: string;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly delegable: true;
            readonly since: 13;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly key?: string;
                readonly point?: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'install-stock': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly changed: boolean;
                    readonly now: "disabled" | "enabled" | "removed" | "replaced" | "unread";
                    readonly version: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly held: string | null;
                    readonly reason: "changed" | "held-other" | "operation" | "stock-other";
                    readonly stocked: string | null;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{
                    readonly detail: string;
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly delegable: true;
            readonly effect: "commit";
            readonly since: 13;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly operation: string;
                readonly replace?: boolean;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly version: string;
            }>;
        };
        readonly 'ask-points': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly text: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly text: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly delegable: true;
            readonly since: 14;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly command: "changes" | "find" | "help" | "show" | "tree";
                readonly params: import("@omne-harness/json-text").JsonValue;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "plugin";
    readonly major: 1;
    readonly observations: {
        readonly 'observe-wanted': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly client: string;
                readonly side: "client" | "server";
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly kind: "changed";
            }>;
            readonly ends: readonly [
            ];
        };
    };
};
export type PluginProtocol = typeof pluginProtocol;
export type ReportedPoint = RuleValue<typeof point>;
export type ReportedPointContract = NonNullable<ReportedPoint['contract']>;
export type ReportedPort = RuleValue<typeof reportedPort>;
export type PluginRefusal = RuleValue<typeof refusal>;
export type PluginFailureLine = RuleValue<typeof failure>;
export type HandedEntry = RuleValue<typeof handedEntry>;
export type PluginSpot = RuleValue<typeof spot>;
export type OperatorRowView = RuleValue<typeof operatorRow>;
export type StockedPluginView = RuleValue<typeof stocked>;
export {};
```

## 声明文件 `ports.d.ts`

```ts
import { type PortGuard } from './failure.ts';
export type PortData = null | boolean | number | string | readonly PortData[] | Readonly<{
    [key: string]: PortData;
}>;
export type PortAnswer = Readonly<{
    outcome: 'done';
    value: PortData;
}> | Readonly<{
    outcome: 'refused';
    reason: string;
}> | Readonly<{
    outcome: 'unavailable';
    reason: string;
}> | Readonly<{
    outcome: 'unknown';
}> | Readonly<{
    outcome: 'closed';
}>;
export type Port = Readonly<Record<string, (input: PortData) => Promise<PortAnswer>>>;
export type PortFactory<Caller> = (caller: Caller, ended?: AbortSignal) => Port;
export type Bound = Readonly<{
    ports: Readonly<Record<string, Port>>;
    close(): void;
}>;
export declare const isBoundPorts: (value: unknown) => value is Bound['ports'];
export type PortStanding = 'allowed' | 'not-allowed' | 'unreadable';
export type PortCallGuard = Readonly<{
    guard(port: string, method: string): PortGuard | undefined;
    onMisfit(port: string, method: string, says: string): void;
    standing?(port: string): Promise<PortStanding> | undefined;
}>;
export declare function bindPorts<Caller>(factories: Readonly<Record<string, () => PortFactory<Caller> | undefined>>, caller: Caller, callGuard?: PortCallGuard): Bound;
```

## 声明文件 `says.d.ts`

```ts
export declare const conflictSays: (rival: string) => string;
export declare const rivalIn: (says: string) => string | undefined;
export declare const BACK_IN_EFFECT = "conflict \u2192 in effect";
export declare const PLUGIN_WAITS = "\u2192 waits: its point leaves with this plugin, so all of that plugin waits; it is all put again once the point is back";
export declare const ITEM_WAITS = "\u2192 waits: its point leaves with this plugin; only this one waits, the rest of that plugin stays in effect, and this one is put again once the point is back";
```

## 声明文件 `side-state.d.ts`

```ts
export type Absent = Readonly<{
    kind: 'port' | 'point' | 'reference' | 'file';
    name: string;
}>;
export declare const lacksText: (lacks: readonly Absent[]) => string;
export type Aside = Readonly<{
    point: string;
    key: string;
    id: string;
    reason: string;
}>;
export type SideState = Readonly<{
    kind: 'unwanted';
}> | Readonly<{
    kind: 'loading';
    version: string;
    next: 'keep' | 'unload' | Readonly<{
        load: string;
        present?: readonly string[];
    }>;
    present?: readonly string[];
    over?: string;
    overPresent?: readonly string[];
    overAside?: readonly Aside[];
}> | Readonly<{
    kind: 'loaded';
    version: string;
    present?: readonly string[];
    aside?: readonly Aside[];
}> | Readonly<{
    kind: 'failed';
    version: string;
    reason: string;
    present?: readonly string[];
}> | Readonly<{
    kind: 'waiting';
    version: string;
    lacks: readonly Absent[];
    present?: readonly string[];
}> | Readonly<{
    kind: 'held';
    version: string;
    reason?: string;
}>;
export type SideEvent = Readonly<{
    kind: 'listed';
    version: string;
    present?: readonly string[];
}> | Readonly<{
    kind: 'unlisted';
}> | Readonly<{
    kind: 'restarted';
}> | Readonly<{
    kind: 'renewed';
}> | Readonly<{
    kind: 'done';
    aside?: readonly Aside[];
}> | Readonly<{
    kind: 'broke';
    reason: string;
}> | Readonly<{
    kind: 'lacking';
    lacks: readonly Absent[];
}> | Readonly<{
    kind: 'appeared';
}> | Readonly<{
    kind: 'lost';
    lacks: readonly Absent[];
}> | Readonly<{
    kind: 'held';
}> | Readonly<{
    kind: 'stopped';
    version: string;
    reason: string;
}>;
export type SideEffect = Readonly<{
    kind: 'load';
    version: string;
    present?: readonly string[];
}> | Readonly<{
    kind: 'unload';
    version: string;
    present?: readonly string[];
}>;
export type SideStep = Readonly<{
    state: SideState;
    effects: readonly SideEffect[];
}>;
type Present = readonly string[] | undefined;
export declare const UNWANTED: SideState;
export declare const pointThere: (point: string, rules?: string) => string;
export declare const pointsThere: (present: Present) => readonly string[];
export declare function samePresent(one: Present, other: Present): boolean;
export declare function stepSide(state: SideState, event: SideEvent): SideStep;
export {};
```

## 声明文件 `strikes.d.ts`

```ts
export type Strikes = Readonly<{
    kind: 'counting';
    n: number;
}> | Readonly<{
    kind: 'stopped';
}>;
export type StrikeEvent = 'answered' | 'failed' | 'terminated';
export type StrikeStep = Readonly<{
    state: Strikes;
    stop: boolean;
}> | 'unreachable';
export declare const STRIKES_START: Strikes;
export declare function stepStrikes(state: Strikes, event: StrikeEvent, limit: number): StrikeStep;
```

## 声明文件 `wanted.d.ts`

```ts
import type { Member, Outbound, PluginKind, PluginManifest, SideName } from './manifest.ts';
import type { PackageFile } from './package.ts';
export type Offered = Readonly<{
    version: string;
    manifest: PluginManifest;
    files: readonly PackageFile[];
}>;
export type Wanted = Readonly<{
    name: string;
    version: string;
    kind?: PluginKind;
    members: readonly Member[];
    needs: readonly string[];
    outbound?: Outbound;
    files: readonly PackageFile[];
}>;
export declare function wantedOf(offered: readonly Offered[], side: SideName): readonly Wanted[];
```
