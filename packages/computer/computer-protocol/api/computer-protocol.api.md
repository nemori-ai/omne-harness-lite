# @omne-harness/computer-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ComputerHoldView` · `computer-protocol.d.ts`
- `ComputerInput` · `computer-protocol.d.ts`
- `ComputerProtocol` · `computer-protocol.d.ts`
- `ComputerSight` · `computer-protocol.d.ts`
- `ComputerWayOff` · `computer-protocol.d.ts`
- `ComputerWindowView` · `computer-protocol.d.ts`
- `ComputerWindows` · `computer-protocol.d.ts`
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
declare const waysOff: {
    readonly kind: 'object';
    readonly fields: {
        readonly ways: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly way: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly app: {
                            readonly rule: {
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
                            readonly optional: true;
                        };
                    };
                };
            };
        };
    };
};
declare const hold: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly holder: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "agent"
                        ];
                    };
                };
                readonly locked: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly holder: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "person"
                        ];
                    };
                };
                readonly locked: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly operating: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly asked: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
            };
        }
    ];
};
declare const windowView: {
    readonly kind: 'object';
    readonly fields: {
        readonly window: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly app: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly run: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly name: {
                        rule: {
                            readonly kind: 'string';
                        };
                    };
                    readonly locked: {
                        rule: {
                            readonly kind: 'boolean';
                        };
                    };
                };
            };
        };
        readonly title: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly session: {
            readonly rule: {
                readonly kind: 'session';
            };
        };
        readonly agent: {
            readonly rule: {
                readonly kind: 'text';
            };
            readonly optional: true;
            readonly since: 4;
        };
        readonly busy: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly hold: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly holder: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "agent"
                                    ];
                                };
                            };
                            readonly locked: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                        };
                    },
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly holder: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "person"
                                    ];
                                };
                            };
                            readonly locked: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                            readonly operating: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                            readonly asked: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                        };
                    }
                ];
            };
        };
    };
};
declare const windows: {
    readonly kind: 'object';
    readonly fields: {
        readonly locked: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly windows: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly window: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly app: {
                            rule: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly run: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly name: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly locked: {
                                        rule: {
                                            readonly kind: 'boolean';
                                        };
                                    };
                                };
                            };
                        };
                        readonly title: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly session: {
                            readonly rule: {
                                readonly kind: 'session';
                            };
                        };
                        readonly agent: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                            readonly optional: true;
                            readonly since: 4;
                        };
                        readonly busy: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                        readonly hold: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly holder: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "agent"
                                                    ];
                                                };
                                            };
                                            readonly locked: {
                                                rule: {
                                                    readonly kind: 'boolean';
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly holder: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "person"
                                                    ];
                                                };
                                            };
                                            readonly locked: {
                                                rule: {
                                                    readonly kind: 'boolean';
                                                };
                                            };
                                            readonly operating: {
                                                rule: {
                                                    readonly kind: 'boolean';
                                                };
                                            };
                                            readonly asked: {
                                                rule: {
                                                    readonly kind: 'boolean';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                    };
                };
            };
        };
        readonly unplaced: {
            rule: {
                readonly kind: 'count';
            };
        };
    };
};
declare const sight: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "held"
                        ];
                    };
                };
                readonly hold: {
                    rule: {
                        readonly kind: 'one-of';
                        readonly rules: readonly [
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly holder: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "agent"
                                            ];
                                        };
                                    };
                                    readonly locked: {
                                        rule: {
                                            readonly kind: 'boolean';
                                        };
                                    };
                                };
                            },
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly holder: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "person"
                                            ];
                                        };
                                    };
                                    readonly locked: {
                                        rule: {
                                            readonly kind: 'boolean';
                                        };
                                    };
                                    readonly operating: {
                                        rule: {
                                            readonly kind: 'boolean';
                                        };
                                    };
                                    readonly asked: {
                                        rule: {
                                            readonly kind: 'boolean';
                                        };
                                    };
                                };
                            }
                        ];
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "dark"
                        ];
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "agent"
                        ];
                    };
                };
                readonly step: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly at: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly x: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly y: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                };
                readonly end: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "going",
                            "done",
                            "sent",
                            "unknown"
                        ];
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "face"
                        ];
                    };
                };
                readonly title: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly onScreen: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "picture"
                        ];
                    };
                };
                readonly number: {
                    rule: {
                        readonly kind: 'positive-integer';
                    };
                };
                readonly codec: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                    readonly optional: true;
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
                readonly past: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly left: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly top: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly right: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly bottom: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                };
                readonly bytes: {
                    rule: {
                        readonly kind: 'bytes';
                    };
                };
            };
        }
    ];
};
declare const input: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly at: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly x: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly y: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                };
                readonly past: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly left: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly top: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly right: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly bottom: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                };
                readonly held: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "Shift",
                                "Control",
                                "Alt",
                                "Meta"
                            ];
                        };
                    };
                    readonly optional: true;
                };
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "move"
                        ];
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly at: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly x: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly y: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                };
                readonly past: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly left: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly top: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly right: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly bottom: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                };
                readonly held: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "Shift",
                                "Control",
                                "Alt",
                                "Meta"
                            ];
                        };
                    };
                    readonly optional: true;
                };
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "down",
                            "up"
                        ];
                    };
                };
                readonly button: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "left",
                            "right"
                        ];
                    };
                };
                readonly clicks: {
                    rule: {
                        readonly kind: 'positive-integer';
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly at: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly x: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly y: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                };
                readonly past: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly left: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly top: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly right: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly bottom: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                };
                readonly held: {
                    readonly rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "Shift",
                                "Control",
                                "Alt",
                                "Meta"
                            ];
                        };
                    };
                    readonly optional: true;
                };
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "wheel"
                        ];
                    };
                };
                readonly up: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                    readonly optional: true;
                };
                readonly down: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                    readonly optional: true;
                };
                readonly left: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                    readonly optional: true;
                };
                readonly right: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                    readonly optional: true;
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "key"
                        ];
                    };
                };
                readonly key: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "text",
                            "paste"
                        ];
                    };
                };
                readonly text: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
            };
        }
    ];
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
        readonly 'list-ways-off': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly ways: readonly {
                        readonly app?: {
                            readonly key: string;
                            readonly name: string;
                        };
                        readonly way: string;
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'reopen-way': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant";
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly app?: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly way: string;
            }>;
        };
        readonly 'list-windows': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly locked: boolean;
                    readonly unplaced: number;
                    readonly windows: readonly {
                        readonly agent?: string;
                        readonly app: {
                            readonly locked: boolean;
                            readonly name: string;
                            readonly run: string;
                        };
                        readonly busy: boolean;
                        readonly hold: {
                            readonly holder: "agent";
                            readonly locked: boolean;
                        } | {
                            readonly asked: boolean;
                            readonly holder: "person";
                            readonly locked: boolean;
                            readonly operating: boolean;
                        };
                        readonly session: string;
                        readonly title: string;
                        readonly window: string;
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-window': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly agent?: string;
                    readonly app: {
                        readonly locked: boolean;
                        readonly name: string;
                        readonly run: string;
                    };
                    readonly busy: boolean;
                    readonly hold: {
                        readonly holder: "agent";
                        readonly locked: boolean;
                    } | {
                        readonly asked: boolean;
                        readonly holder: "person";
                        readonly locked: boolean;
                        readonly operating: boolean;
                    };
                    readonly session: string;
                    readonly title: string;
                    readonly window: string;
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly window: string;
            }>;
        };
        readonly 'take-window': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant";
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly window: string;
            }>;
        };
        readonly 'use-window': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant" | "not-operating" | "not-taken";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly countsAsAccess: true;
            readonly effect: 'commit';
            readonly since: 3;
            readonly limit: "input";
            readonly carriesCredential: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly by: string;
                readonly inputs: readonly ({
                    readonly act: "move";
                    readonly at: {
                        readonly x: number;
                        readonly y: number;
                    };
                    readonly held?: readonly ("Alt" | "Control" | "Meta" | "Shift")[];
                    readonly past?: {
                        readonly bottom: number;
                        readonly left: number;
                        readonly right: number;
                        readonly top: number;
                    };
                } | {
                    readonly act: "down" | "up";
                    readonly at: {
                        readonly x: number;
                        readonly y: number;
                    };
                    readonly button: "left" | "right";
                    readonly clicks: number;
                    readonly held?: readonly ("Alt" | "Control" | "Meta" | "Shift")[];
                    readonly past?: {
                        readonly bottom: number;
                        readonly left: number;
                        readonly right: number;
                        readonly top: number;
                    };
                } | {
                    readonly act: "wheel";
                    readonly at: {
                        readonly x: number;
                        readonly y: number;
                    };
                    readonly down?: number;
                    readonly held?: readonly ("Alt" | "Control" | "Meta" | "Shift")[];
                    readonly left?: number;
                    readonly past?: {
                        readonly bottom: number;
                        readonly left: number;
                        readonly right: number;
                        readonly top: number;
                    };
                    readonly right?: number;
                    readonly up?: number;
                } | {
                    readonly act: "key";
                    readonly key: string;
                } | {
                    readonly act: "paste" | "text";
                    readonly text: string;
                })[];
                readonly number: number;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly window: string;
            }>;
        };
        readonly 'return-window': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant" | "card-waits";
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly did: "cannot" | "done";
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly window: string;
            }>;
        };
        readonly 'lock-window': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant";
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly window: string;
            }>;
        };
        readonly 'unlock-window': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant";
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly window: string;
            }>;
        };
        readonly 'lock-app': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant";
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly app: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'unlock-app': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "another-tenant";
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly app: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "computer";
    readonly major: 1;
    readonly observations: {
        readonly 'observe-desktop': {
            readonly since: 3;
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
        readonly 'observe-window': {
            readonly since: 3;
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly pixels: number;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly window: string;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly hold: {
                    readonly holder: "agent";
                    readonly locked: boolean;
                } | {
                    readonly asked: boolean;
                    readonly holder: "person";
                    readonly locked: boolean;
                    readonly operating: boolean;
                };
                readonly kind: "held";
            } | {
                readonly kind: "dark";
            } | {
                readonly at: {
                    readonly x: number;
                    readonly y: number;
                };
                readonly end: "done" | "going" | "sent" | "unknown";
                readonly kind: "agent";
                readonly step: string;
            } | {
                readonly kind: "face";
                readonly onScreen: boolean;
                readonly title: string;
            } | {
                readonly bytes: Uint8Array<ArrayBufferLike>;
                readonly codec?: string;
                readonly height: number;
                readonly kind: "picture";
                readonly number: number;
                readonly past?: {
                    readonly bottom: number;
                    readonly left: number;
                    readonly right: number;
                    readonly top: number;
                };
                readonly width: number;
            }>;
            readonly ends: readonly [
                "closed"
            ];
        };
    };
};
export type ComputerProtocol = typeof computerProtocol;
export type KeepOutAnswer = RuleValue<typeof keepOut>;
export type ComputerWayOff = RuleValue<typeof waysOff>['ways'][number];
export type ComputerWindowView = RuleValue<typeof windowView>;
export type ComputerHoldView = RuleValue<typeof hold>;
export type ComputerSight = RuleValue<typeof sight>;
export type ComputerInput = RuleValue<typeof input>;
export type ComputerWindows = RuleValue<typeof windows>;
export declare const KEEP_OUT_SETTING: {
    readonly title: 'computer.list-changes';
    readonly limit: 256;
};
export {};
```

## 声明文件 `index.d.ts`

```ts
export { computerProtocol, KEEP_OUT_SETTING, type ComputerHoldView, type ComputerInput, type ComputerProtocol, type ComputerSight, type ComputerWayOff, type ComputerWindows, type ComputerWindowView, type KeepOutAnswer, } from './computer-protocol.ts';
```
