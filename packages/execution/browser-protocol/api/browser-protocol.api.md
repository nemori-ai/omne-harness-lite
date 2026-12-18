# @omne-harness/browser-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `BrowserPicture` · `browser-protocol.d.ts`
- `BrowserProtocol` · `browser-protocol.d.ts`
- `BrowserTabView` · `browser-protocol.d.ts`
- `browserProtocol` · `browser-protocol.d.ts`

## 声明文件 `browser-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const tabView: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly tab: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                };
                readonly url: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                };
                readonly title: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                };
                readonly holder: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "agent"
                        ];
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly tab: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                };
                readonly url: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                };
                readonly title: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                };
                readonly holder: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "person"
                        ];
                    };
                };
                readonly window: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "hidden",
                            "shown"
                        ];
                    };
                };
                readonly why: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "card",
                            "person"
                        ];
                    };
                };
            };
        }
    ];
};
declare const picture: {
    readonly kind: 'object';
    readonly fields: {
        readonly bytes: {
            rule: {
                readonly kind: 'bytes';
            };
        };
        readonly width: {
            rule: {
                readonly kind: 'positive-integer';
            };
        };
        readonly height: {
            rule: {
                readonly kind: 'positive-integer';
            };
        };
        readonly takenAt: {
            rule: {
                readonly kind: 'instant';
            };
        };
    };
};
export declare const browserProtocol: {
    readonly operations: {
        readonly 'list-tabs': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly tabs: readonly ({
                        readonly holder: "agent";
                        readonly tab: string;
                        readonly title: string;
                        readonly url: string;
                    } | {
                        readonly holder: "person";
                        readonly tab: string;
                        readonly title: string;
                        readonly url: string;
                        readonly why: "card" | "person";
                        readonly window: "hidden" | "shown";
                    })[];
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
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'show-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "failed" | "not-present";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly effect: 'commit';
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'hide-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly effect: 'commit';
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'return-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "card-waits";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly effect: 'commit';
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-tab-picture': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly picture: {
                        readonly bytes: Uint8Array<ArrayBufferLike>;
                        readonly height: number;
                        readonly takenAt: import("@omne-harness/utc-instant").Instant;
                        readonly width: number;
                    };
                    readonly tab: {
                        readonly holder: "agent";
                        readonly tab: string;
                        readonly title: string;
                        readonly url: string;
                    } | {
                        readonly holder: "person";
                        readonly tab: string;
                        readonly title: string;
                        readonly url: string;
                        readonly why: "card" | "person";
                        readonly window: "hidden" | "shown";
                    };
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
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "browser";
    readonly major: 1;
    readonly observations: {
        readonly 'observe-browser': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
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
export type BrowserProtocol = typeof browserProtocol;
export type BrowserTabView = RuleValue<typeof tabView>;
export type BrowserPicture = RuleValue<typeof picture>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { browserProtocol, type BrowserPicture, type BrowserProtocol, type BrowserTabView, } from './browser-protocol.ts';
```
