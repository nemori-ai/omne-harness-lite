# @omne-harness/computer-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ComputerProtocol` · `computer-protocol.d.ts`
- `KEEP_OUT_SETTING` · `computer-protocol.d.ts`
- `KeepOutAnswer` · `computer-protocol.d.ts`
- `computerProtocol` · `computer-protocol.d.ts`

## 声明文件 `computer-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const keepOut: {
    readonly kind: 'object';
    readonly fields: {
        readonly apps: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly key: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly name: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly running: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                    };
                };
            };
        };
        readonly given: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly key: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly kind: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "app",
                                    "web-addresses"
                                ];
                            };
                        };
                        readonly name: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                            readonly optional: true;
                        };
                    };
                };
            };
        };
        readonly denied: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly key: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly name: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly site: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                            readonly optional: true;
                        };
                    };
                };
            };
        };
        readonly lookOnly: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly key: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly name: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 2;
        };
    };
};
export declare const computerProtocol: {
    readonly operations: {
        readonly 'read-keep-out': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly apps: readonly {
                        readonly key: string;
                        readonly name: string;
                        readonly running: boolean;
                    }[];
                    readonly denied: readonly {
                        readonly key: string;
                        readonly name: string;
                        readonly site?: string;
                    }[];
                    readonly given: readonly {
                        readonly key: string;
                        readonly kind: "app" | "web-addresses";
                        readonly name?: string;
                    }[];
                    readonly lookOnly?: readonly {
                        readonly key: string;
                        readonly name: string;
                    }[];
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-server" | "another-tenant" | "another-user" | "helper" | "list-unread" | "locked" | "unsupported";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "computer";
    readonly major: 1;
    readonly observations: {};
};
export type ComputerProtocol = typeof computerProtocol;
export type KeepOutAnswer = RuleValue<typeof keepOut>;
export declare const KEEP_OUT_SETTING: {
    readonly title: 'computer.list-changes';
    readonly limit: 256;
};
export {};
```

## 声明文件 `index.d.ts`

```ts
export { computerProtocol, KEEP_OUT_SETTING, type ComputerProtocol, type KeepOutAnswer, } from './computer-protocol.ts';
```
