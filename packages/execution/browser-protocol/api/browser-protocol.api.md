# @omne-harness/browser-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `BrowserPicture` · `browser-protocol.d.ts`
- `BrowserProtocol` · `browser-protocol.d.ts`
- `BrowserRememberedView` · `browser-protocol.d.ts`
- `BrowserSiteView` · `browser-protocol.d.ts`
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
declare const remembered: {
    readonly kind: 'object';
    readonly fields: {
        readonly site: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly name: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly rememberedAt: {
            readonly rule: {
                readonly kind: 'instant';
            };
            readonly optional: true;
        };
    };
};
declare const keptSite: {
    readonly kind: 'object';
    readonly fields: {
        readonly site: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly how: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "used",
                    "opened",
                    "other"
                ];
            };
        };
        readonly usedAt: {
            readonly rule: {
                readonly kind: 'instant';
            };
            readonly optional: true;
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
        readonly 'list-remembered': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly entries: readonly {
                        readonly name: string;
                        readonly rememberedAt?: import("@omne-harness/utc-instant").Instant;
                        readonly site: string;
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
        readonly 'list-sites': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly sites: readonly {
                        readonly how: "opened" | "other" | "used";
                        readonly site: string;
                        readonly usedAt?: import("@omne-harness/utc-instant").Instant;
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
            readonly since: 2;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'replace-remembered': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
                readonly name: string;
                readonly site: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly value: string;
            }>;
        };
        readonly 'delete-remembered': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
                readonly name: string;
                readonly site: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'clear-identity': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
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
export type BrowserRememberedView = RuleValue<typeof remembered>;
export type BrowserSiteView = RuleValue<typeof keptSite>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { browserProtocol, type BrowserPicture, type BrowserProtocol, type BrowserRememberedView, type BrowserSiteView, type BrowserTabView, } from './browser-protocol.ts';
```
