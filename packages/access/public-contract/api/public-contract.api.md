# @omne-harness/public-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `AccessProtocol` · `access-protocol.d.ts`
- `AccountId` · 包 `@omne-harness/legal-identity`
- `AvailabilityFrame` · `access-protocol.d.ts`
- `Codec` · `rule-codec.d.ts`
- `CodecResult` · `rule-codec.d.ts`
- `DefinedProtocol` · `protocol.d.ts`
- `FieldRule` · `rule.d.ts`
- `FixedOutcome` · `outcome.d.ts`
- `GuestContractData` · `guest-contract.d.ts`
- `GuestContractRead` · `guest-contract.d.ts`
- `GuestOperationData` · `guest-contract.d.ts`
- `LEAF_ALLOWS` · `leaf-codec.d.ts`
- `LeafKind` · `rule.d.ts`
- `LoginStateId` · 包 `@omne-harness/legal-identity`
- `OUTCOMES` · `outcome.d.ts`
- `ObservationContract` · `protocol.d.ts`
- `OperationContract` · `protocol.d.ts`
- `OrganizationId` · 包 `@omne-harness/legal-identity`
- `Outcome` · `outcome.d.ts`
- `OutcomeBodies` · `protocol.d.ts`
- `ProtocolContract` · `protocol.d.ts`
- `REJECTION_BODY` · `rule-codec.d.ts`
- `REJECTION_RULE` · `rule-codec.d.ts`
- `Rejection` · `rule-codec.d.ts`
- `Rule` · `rule.d.ts`
- `RuleValue` · `rule-codec.d.ts`
- `TenantId` · 包 `@omne-harness/legal-identity`
- `accessProtocol` · `access-protocol.d.ts`
- `allowsOf` · `leaf-codec.d.ts`
- `defineProtocol` · `protocol.d.ts`
- `encodeAccountIdText` · `identity-text.d.ts`
- `encodeLoginStateIdText` · `identity-text.d.ts`
- `encodeOrganizationIdText` · `identity-text.d.ts`
- `encodeTenantText` · `identity-text.d.ts`
- `guestContract` · `guest-contract.d.ts`
- `guestContractData` · `guest-contract.d.ts`
- `guestContractOfTree` · `guest-contract.d.ts`
- `isAddressName` · `protocol.d.ts`
- `livesAt` · `revision.d.ts`
- `pathText` · `rule-codec.d.ts`
- `projectRule` · `revision.d.ts`
- `readAccountIdText` · `identity-text.d.ts`
- `readLoginStateIdText` · `identity-text.d.ts`
- `readOrganizationIdText` · `identity-text.d.ts`
- `readTenantText` · `identity-text.d.ts`
- `rejectionText` · `rule-codec.d.ts`
- `revisionOf` · `revision.d.ts`
- `ruleCodec` · `rule-codec.d.ts`
- `shapeOfRule` · `rule-shape.d.ts`
- `withheld` · `rule-codec.d.ts`

## 入口 `./snapshot` · `snapshot.d.ts`

- `ContractRules` · `snapshot.d.ts`
- `ContractSnapshot` · `snapshot.d.ts`
- `NextSnapshot` · `snapshot.d.ts`
- `SnapshotStore` · `snapshot.d.ts`
- `checkRecorded` · `snapshot.d.ts`
- `contractDigest` · `snapshot.d.ts`
- `contractRules` · `snapshot.d.ts`
- `nextSnapshot` · `snapshot.d.ts`
- `snapshotProblems` · `snapshot.d.ts`

## 声明文件 `access-protocol.d.ts`

```ts
import { type RuleValue } from './rule-codec.ts';
declare const availabilityFrame: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    readonly rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            'snapshot'
                        ];
                    };
                };
                readonly revision: {
                    readonly rule: {
                        readonly kind: 'positive-integer';
                    };
                };
                readonly protocols: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly name: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly major: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                                readonly revision: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                    readonly optional: true;
                                    readonly since: 2;
                                };
                                readonly digest: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                    readonly optional: true;
                                    readonly since: 2;
                                };
                            };
                        };
                    };
                };
                readonly conflicts: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly name: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly major: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                            };
                        };
                    };
                    readonly optional: true;
                    readonly since: 2;
                };
                readonly points: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly name: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly major: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                                readonly revision: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                                readonly digest: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly keys: {
                                    readonly rule: {
                                        readonly kind: 'array';
                                        readonly item: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly optional: true;
                                };
                            };
                        };
                    };
                    readonly optional: true;
                    readonly since: 2;
                };
                readonly scoped: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                    readonly optional: true;
                    readonly since: 3;
                };
                readonly server: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly product: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly version: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly commit: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly build: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                    readonly since: 5;
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    readonly rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            'change'
                        ];
                    };
                };
                readonly revision: {
                    readonly rule: {
                        readonly kind: 'positive-integer';
                    };
                };
                readonly added: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly name: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly major: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                                readonly revision: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                    readonly optional: true;
                                    readonly since: 2;
                                };
                                readonly digest: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                    readonly optional: true;
                                    readonly since: 2;
                                };
                            };
                        };
                    };
                };
                readonly removed: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly name: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly major: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                            };
                        };
                    };
                };
                readonly conflicts: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly name: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly major: {
                                    readonly rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                            };
                        };
                    };
                    readonly optional: true;
                    readonly since: 2;
                };
                readonly scoped: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                    readonly optional: true;
                    readonly since: 3;
                };
            };
        }
    ];
};
export type AvailabilityFrame = RuleValue<typeof availabilityFrame>;
export declare const accessProtocol: {
    readonly operations: {
        readonly scoped: {
            readonly outcomes: {
                readonly succeeded: import("./rule-codec.ts").Codec<{
                    readonly points?: readonly {
                        readonly keys: readonly string[];
                        readonly name: string;
                    }[];
                    readonly protocols: readonly {
                        readonly contract: import("@omne-harness/json-text").JsonValue;
                        readonly major: number;
                        readonly name: string;
                    }[];
                }>;
                readonly 'basis-unavailable': true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "acting-tenant";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("./rule-codec.ts").Codec<{}>;
            readonly since: 3;
        };
    };
    readonly name: "access";
    readonly major: 1;
    readonly observations: {
        readonly availability: {
            readonly identity: "none";
            readonly open: import("./rule-codec.ts").Codec<{}>;
            readonly frame: import("./rule-codec.ts").Codec<{
                readonly conflicts?: readonly {
                    readonly major: number;
                    readonly name: string;
                }[];
                readonly kind: "snapshot";
                readonly points?: readonly {
                    readonly digest: string;
                    readonly keys?: readonly string[];
                    readonly major: number;
                    readonly name: string;
                    readonly revision: number;
                }[];
                readonly protocols: readonly {
                    readonly digest?: string;
                    readonly major: number;
                    readonly name: string;
                    readonly revision?: number;
                }[];
                readonly revision: number;
                readonly scoped?: number;
                readonly server?: {
                    readonly build: string;
                    readonly commit: string;
                    readonly product: string;
                    readonly version: string;
                };
            } | {
                readonly added: readonly {
                    readonly digest?: string;
                    readonly major: number;
                    readonly name: string;
                    readonly revision?: number;
                }[];
                readonly conflicts?: readonly {
                    readonly major: number;
                    readonly name: string;
                }[];
                readonly kind: "change";
                readonly removed: readonly {
                    readonly major: number;
                    readonly name: string;
                }[];
                readonly revision: number;
                readonly scoped?: number;
            }>;
            readonly ends: readonly [
            ];
        };
    };
};
export type AccessProtocol = typeof accessProtocol;
export {};
```

## 声明文件 `guest-contract.d.ts`

```ts
import { type JsonValue } from '@omne-harness/json-text';
import { type ProtocolContract } from './protocol.ts';
import type { Rule } from './rule.ts';
export type GuestOperationData = Readonly<{
    effect: 'read' | 'commit';
    limit: 'small' | 'input';
    body: Rule;
    result: Rule;
}>;
export type GuestContractData = Readonly<{
    name: string;
    major: number;
    operations: Readonly<Record<string, GuestOperationData>>;
}>;
export type GuestContractRead = Readonly<{
    ok: Readonly<{
        contract: ProtocolContract;
        data: GuestContractData;
    }>;
}> | Readonly<{
    reason: string;
}>;
export declare function guestContract(given: unknown): GuestContractRead;
export declare function guestContractData(contract: ProtocolContract): GuestContractData;
export declare const guestContractOfTree: (tree: JsonValue) => GuestContractRead;
```

## 声明文件 `identity-text.d.ts`

```ts
import { type AccountId, type LoginStateId, type OrganizationId, type TenantId } from '@omne-harness/legal-identity';
export type { AccountId, LoginStateId, OrganizationId, TenantId };
export declare function readTenantText(text: string): TenantId | undefined;
export declare function encodeTenantText(value: TenantId): string;
export declare function readOrganizationIdText(text: string): OrganizationId | undefined;
export declare function encodeOrganizationIdText(value: OrganizationId): string;
export declare function readAccountIdText(text: string): AccountId | undefined;
export declare function encodeAccountIdText(value: AccountId): string;
export declare function readLoginStateIdText(text: string): LoginStateId | undefined;
export declare function encodeLoginStateIdText(value: LoginStateId): string;
```

## 声明文件 `index.d.ts`

```ts
export { readTenantText, encodeTenantText, readOrganizationIdText, encodeOrganizationIdText, readAccountIdText, encodeAccountIdText, readLoginStateIdText, encodeLoginStateIdText, } from './identity-text.ts';
export type { AccountId, LoginStateId, OrganizationId, TenantId } from './identity-text.ts';
export { OUTCOMES } from './outcome.ts';
export type { FixedOutcome, Outcome } from './outcome.ts';
export { pathText, REJECTION_BODY, REJECTION_RULE, rejectionText, ruleCodec, withheld, } from './rule-codec.ts';
export type { Codec, CodecResult, Rejection, RuleValue } from './rule-codec.ts';
export { allowsOf, LEAF_ALLOWS } from './leaf-codec.ts';
export type { FieldRule, LeafKind, Rule } from './rule.ts';
export { livesAt, projectRule, revisionOf } from './revision.ts';
export { defineProtocol, isAddressName } from './protocol.ts';
export { accessProtocol } from './access-protocol.ts';
export { shapeOfRule } from './rule-shape.ts';
export { guestContract, guestContractData, guestContractOfTree } from './guest-contract.ts';
export type { GuestContractData, GuestContractRead, GuestOperationData } from './guest-contract.ts';
export type { AccessProtocol, AvailabilityFrame } from './access-protocol.ts';
export type { DefinedProtocol, ObservationContract, OperationContract, OutcomeBodies, ProtocolContract, } from './protocol.ts';
```

## 声明文件 `leaf-codec.d.ts`

```ts
import { type JsonLimits, type JsonValue } from '@omne-harness/json-text';
import type { LeafKind, Rule } from './rule.ts';
export type Fields = Readonly<Record<string, unknown>>;
export type Converted = {
    readonly local: unknown;
    readonly wire: JsonValue;
};
export type Refused = {
    readonly refused: true;
    readonly at: readonly (string | number)[];
    readonly given: unknown;
    readonly allows: string;
};
export type Conversion = Converted | Refused;
export declare const isRefused: (outcome: Conversion) => outcome is Refused;
export type Direction = 'encode' | 'decode';
export declare function fields(value: unknown): Fields | undefined;
export declare function exact(value: Fields, required: readonly string[], optional?: readonly string[]): boolean;
export declare function objectWire(value: JsonValue | undefined): Readonly<Record<string, JsonValue>> | undefined;
export declare function textWire(value: JsonValue | undefined): string | undefined;
export declare function stringWire(value: string): JsonValue;
export declare function wireObject(value: Readonly<Record<string, JsonValue>>): JsonValue;
export declare function nodeOf(input: unknown): JsonValue | undefined;
export declare const LEAF_ALLOWS: {
    readonly [K in LeafKind]: string;
};
export declare function allowsOf(rule: Rule): string;
export declare function convert(rule: Rule, input: unknown, direction: Direction, limits: JsonLimits, revision?: number): Conversion;
```

## 声明文件 `outcome.d.ts`

```ts
export declare const OUTCOMES: readonly [
    "succeeded",
    "no-change",
    "not-committed",
    "need-decision",
    "protocol-rejected",
    "invalid",
    "uniform-auth-failure",
    "denied",
    "not-loginable",
    "not-visible",
    "not-found",
    "conflict",
    "archived",
    "frozen",
    "limited",
    "unsupported",
    "not-writable",
    "stage-not-provided",
    "basis-unavailable",
    "unknown"
];
export type Outcome = (typeof OUTCOMES)[number];
export type FixedOutcome = 'denied' | 'protocol-rejected' | 'basis-unavailable' | 'unknown' | 'uniform-auth-failure' | 'stage-not-provided';
```

## 声明文件 `protocol.d.ts`

```ts
import type { FixedOutcome, Outcome } from './outcome.ts';
import type { Codec } from './rule-codec.ts';
type Identity = 'none' | 'login' | 'acting-tenant';
export type OutcomeBodies = {
    readonly succeeded: Codec<any>;
} & {
    readonly [K in Exclude<Outcome, 'succeeded'>]?: K extends FixedOutcome ? true : Codec<any>;
};
export type OperationContract<Body = any, Results extends OutcomeBodies = OutcomeBodies> = {
    readonly identity: Identity;
    readonly effect: 'read' | 'commit';
    readonly limit: 'small' | 'input';
    readonly body: Codec<Body>;
    readonly outcomes: Results;
    readonly carriesCredential?: true;
    readonly countsAsAccess?: true;
    readonly byPerson?: true;
    readonly issuesLogin?: true;
    readonly delegable?: true;
    readonly since?: number;
};
export type ObservationContract<Open = any, Frame = any, End extends string = string> = {
    readonly identity: Identity;
    readonly limit?: 'small' | 'input';
    readonly open: Codec<Open>;
    readonly frame: Codec<Frame>;
    readonly ends: readonly End[];
    readonly countsAsAccess?: true;
    readonly since?: number;
};
export type ProtocolContract = {
    readonly name: string;
    readonly major: number;
    readonly operations: Readonly<Record<string, OperationContract>>;
    readonly observations: Readonly<Record<string, ObservationContract>>;
};
type PipelineOutcome<O extends OperationContract> = 'protocol-rejected' | 'basis-unavailable' | ([
    Exclude<O['identity'], 'none'>
] extends [
    never
] ? never : 'denied') | ('commit' extends O['effect'] ? 'unknown' : never);
type Flatten<T> = {
    [K in keyof T]: T[K];
} & {};
type WithPipeline<O extends OperationContract> = Flatten<Omit<O, 'outcomes'> & {
    readonly outcomes: Flatten<O['outcomes'] & {
        readonly [K in PipelineOutcome<O>]: true;
    }>;
}>;
export type DefinedProtocol<P extends ProtocolContract> = Flatten<Omit<P, 'operations'> & {
    readonly operations: {
        readonly [N in keyof P['operations']]: WithPipeline<P['operations'][N]>;
    };
}>;
type Only<T, Allowed extends PropertyKey> = {
    readonly [K in keyof T]: K extends Allowed ? T[K] : never;
};
type ClosedOperation<O> = O extends {
    readonly outcomes: infer R;
} ? Only<O, keyof OperationContract> & {
    readonly outcomes: Only<R, Outcome>;
} : O;
declare const RESERVED_OPERATION_NAME = "observe";
export declare function isAddressName(value: string): boolean;
type Closed<P extends ProtocolContract> = Only<P, keyof ProtocolContract> & {
    readonly operations: {
        readonly [N in keyof P['operations']]: N extends typeof RESERVED_OPERATION_NAME ? never : ClosedOperation<P['operations'][N]>;
    };
    readonly observations: {
        readonly [N in keyof P['observations']]: Only<P['observations'][N], keyof ObservationContract>;
    };
};
export declare function defineProtocol<const P extends ProtocolContract>(protocol: P & Closed<P>): DefinedProtocol<P>;
export {};
```

## 声明文件 `revision.d.ts`

```ts
import type { ProtocolContract } from './protocol.ts';
import type { Rule } from './rule.ts';
export declare const livesAt: (since: number | undefined, revision: number | undefined) => boolean;
export declare const MAX_REVISION = 999999999;
export declare const isRevision: (value: unknown) => value is number;
export declare const knownAt: (rule: Rule, value: unknown, revision: number | undefined) => boolean;
export declare function checkRule(rule: Rule): void;
export declare function projectRule(rule: Rule, revision: number): Rule;
export declare function revisionOf(protocol: ProtocolContract): number;
```

## 声明文件 `rule-codec.d.ts`

```ts
import { type JsonLimits, type JsonValue } from '@omne-harness/json-text';
import type { Instant } from '@omne-harness/utc-instant';
import type { AccountId, LoginStateId, OrganizationId, TenantId } from './identity-text.ts';
import type { LeafKind, Rule } from './rule.ts';
export type Rejection = {
    readonly at: readonly (string | number)[];
    readonly given: string;
    readonly allows: string;
};
export type CodecResult<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly rejection: Rejection;
};
export declare function pathText(at: readonly (string | number)[]): string;
export declare function withheld(rejection: Rejection): Rejection;
export declare function rejectionText(rejection: Rejection): string;
export type Codec<T> = {
    readonly read: (value: JsonValue, limits: JsonLimits, revision?: number) => CodecResult<T>;
    readonly write: (value: T, limits: JsonLimits, revision?: number) => CodecResult<JsonValue>;
    readonly rule?: Rule;
};
type JsonObject = Extract<JsonValue, {
    readonly kind: 'object';
}>;
type LeafValues = {
    readonly text: string;
    readonly string: string;
    readonly session: string;
    readonly 'page-bytes': string;
    readonly bytes: Uint8Array;
    readonly revision: string;
    readonly boolean: boolean;
    readonly null: null;
    readonly account: AccountId;
    readonly organization: OrganizationId;
    readonly login: LoginStateId;
    readonly tenant: TenantId;
    readonly instant: Instant;
    readonly 'plain-date': string;
    readonly 'positive-integer': number;
    readonly count: number;
    readonly 'page-limit': number;
    readonly parameters: JsonObject;
    readonly json: JsonValue;
    readonly 'user-message': JsonObject;
};
type Fields = Extract<Rule, {
    readonly kind: 'object';
}>['fields'];
type RequiredKeys<F extends Fields> = {
    [K in keyof F]: F[K] extends {
        readonly optional: true;
    } ? never : K;
}[keyof F];
type Flatten<T> = {
    [K in keyof T]: T[K];
} & {};
type ObjectValue<F extends Fields> = Flatten<{
    readonly [K in RequiredKeys<F>]: RuleValue<F[K]['rule']>;
} & {
    readonly [K in Exclude<keyof F, RequiredKeys<F>>]?: RuleValue<F[K]['rule']>;
}>;
export type RuleValue<R extends Rule> = R extends {
    readonly kind: infer K extends LeafKind;
} ? LeafValues[K] : R extends {
    readonly kind: 'literal';
    readonly values: readonly (infer V)[];
} ? V : R extends {
    readonly kind: 'object';
    readonly fields: infer F extends Fields;
} ? ObjectValue<F> : R extends {
    readonly kind: 'array';
    readonly item: infer I extends Rule;
} ? readonly RuleValue<I>[] : R extends {
    readonly kind: 'one-of';
    readonly rules: readonly (infer O extends Rule)[];
} ? RuleValue<O> : never;
export declare function ruleCodec<const R extends Rule>(rule: R): Codec<RuleValue<R>>;
export declare const REJECTION_RULE: {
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
export declare const REJECTION_BODY: Codec<{
    readonly rejection?: {
        readonly allows: string;
        readonly at: readonly (string | number)[];
        readonly given: string;
    };
}>;
export {};
```

## 声明文件 `rule-shape.d.ts`

```ts
import type { Shape } from '@omne-harness/shape';
import type { Rule } from './rule.ts';
export declare function shapeOfRule(rule: Rule): Shape;
```

## 声明文件 `rule.d.ts`

```ts
export type LeafKind = 'text' | 'string' | 'boolean' | 'null' | 'account' | 'organization' | 'login' | 'tenant' | 'instant' | 'plain-date' | 'session' | 'page-bytes' | 'bytes' | 'revision' | 'positive-integer' | 'count' | 'page-limit' | 'parameters' | 'json' | 'user-message';
export type Rule = {
    readonly kind: LeafKind;
} | {
    readonly kind: 'literal';
    readonly values: readonly (string | boolean)[];
    readonly later?: Readonly<Record<string, number>>;
} | {
    readonly kind: 'object';
    readonly fields: Readonly<Record<string, FieldRule>>;
} | {
    readonly kind: 'array';
    readonly item: Rule;
    readonly nonempty?: true;
    readonly max?: number;
} | {
    readonly kind: 'one-of';
    readonly rules: readonly Rule[];
};
export type FieldRule = {
    readonly rule: Rule;
    readonly optional?: true;
    readonly since?: 1;
} | {
    readonly rule: Rule;
    readonly optional: true;
    readonly since: number;
};
export type RequestRule = {
    readonly body: Rule;
    readonly proof: boolean;
    readonly tenant: boolean;
};
export type Family<V extends string, P extends string, S extends string> = {
    readonly version: V;
    readonly error: string;
    readonly stages: readonly S[];
    readonly declarable: boolean;
    readonly isProvided: (value: unknown) => value is P;
    readonly requestRule: (operation: P) => RequestRule;
    readonly responseRule: (operation: P, outcome: string) => Rule | undefined;
};
export declare const empty: Rule;
```

## 声明文件 `snapshot.d.ts`

```ts
import type { ProtocolContract } from './protocol.ts';
type Plain = string | number | boolean | null | readonly Plain[] | {
    readonly [key: string]: Plain;
};
export type ContractSnapshot = Readonly<{
    name: string;
    major: number;
    revision: number;
    rules: Plain;
    digests: Readonly<Record<string, string>>;
}>;
export type SnapshotStore = Readonly<{
    read: () => string | undefined;
    write: (text: string) => void;
    append: boolean;
}>;
export type ContractRules = Plain;
export declare const contractRules: (protocol: ProtocolContract) => ContractRules;
export declare function contractDigest(protocol: ProtocolContract, revision: number, sha256: (bytes: Uint8Array) => Uint8Array): string | undefined;
export declare function snapshotProblems(protocol: ProtocolContract, recorded: unknown): Promise<string[]>;
export type NextSnapshot = Readonly<{
    ok: true;
    snapshot: ContractSnapshot;
}> | Readonly<{
    ok: false;
    problems: string[];
}>;
export declare function nextSnapshot(protocol: ProtocolContract, recorded: unknown): Promise<NextSnapshot>;
export declare function checkRecorded(protocol: ProtocolContract, store: SnapshotStore): Promise<string[]>;
export {};
```
