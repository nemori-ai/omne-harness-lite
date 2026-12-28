# @omne-harness/live-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `IntakeSourceBody` · `live-protocol.d.ts`
- `LegEndBody` · `live-protocol.d.ts`
- `LegViewBody` · `live-protocol.d.ts`
- `LiveProtocol` · `live-protocol.d.ts`
- `liveProtocol` · `live-protocol.d.ts`

## 声明文件 `index.d.ts`

```ts
export { liveProtocol, type IntakeSourceBody, type LegEndBody, type LegViewBody, type LiveProtocol, } from './live-protocol.ts';
```

## 声明文件 `live-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const reason: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "left",
                            "expired",
                            "runtime-lost"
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
                            "not-opened"
                        ];
                    };
                };
                readonly cause: {
                    rule: {
                        readonly kind: 'one-of';
                        readonly rules: readonly [
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly by: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "upstream"
                                            ];
                                        };
                                    };
                                    readonly cause: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "refused",
                                                "unreachable",
                                                "unknown"
                                            ];
                                        };
                                    };
                                    readonly why: {
                                        readonly rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "content",
                                                "credential",
                                                "quota",
                                                "throttled",
                                                "model",
                                                "upstream"
                                            ];
                                        };
                                        readonly optional: true;
                                        readonly since: 3;
                                    };
                                };
                            },
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly by: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "session"
                                            ];
                                        };
                                    };
                                    readonly reason: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "agent-unsupported",
                                                "no-model",
                                                "session-unusable",
                                                "denied"
                                            ];
                                        };
                                    };
                                    readonly why: {
                                        readonly rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "stopped-before-call"
                                            ];
                                        };
                                        readonly optional: true;
                                        readonly since: 3;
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
                            "call-closed"
                        ];
                    };
                };
                readonly outcome: {
                    rule: {
                        readonly kind: 'text';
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
                            "superseded"
                        ];
                    };
                };
                readonly by: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        }
    ];
};
declare const view: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly leg: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly state: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "ready",
                            "taken",
                            "connected"
                        ];
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly leg: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly state: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "ended"
                        ];
                    };
                };
                readonly reason: {
                    rule: {
                        readonly kind: 'one-of';
                        readonly rules: readonly [
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly kind: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "left",
                                                "expired",
                                                "runtime-lost"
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
                                                "not-opened"
                                            ];
                                        };
                                    };
                                    readonly cause: {
                                        rule: {
                                            readonly kind: 'one-of';
                                            readonly rules: readonly [
                                                {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly by: {
                                                            rule: {
                                                                readonly kind: 'literal';
                                                                readonly values: readonly [
                                                                    "upstream"
                                                                ];
                                                            };
                                                        };
                                                        readonly cause: {
                                                            rule: {
                                                                readonly kind: 'literal';
                                                                readonly values: readonly [
                                                                    "refused",
                                                                    "unreachable",
                                                                    "unknown"
                                                                ];
                                                            };
                                                        };
                                                        readonly why: {
                                                            readonly rule: {
                                                                readonly kind: 'literal';
                                                                readonly values: readonly [
                                                                    "content",
                                                                    "credential",
                                                                    "quota",
                                                                    "throttled",
                                                                    "model",
                                                                    "upstream"
                                                                ];
                                                            };
                                                            readonly optional: true;
                                                            readonly since: 3;
                                                        };
                                                    };
                                                },
                                                {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly by: {
                                                            rule: {
                                                                readonly kind: 'literal';
                                                                readonly values: readonly [
                                                                    "session"
                                                                ];
                                                            };
                                                        };
                                                        readonly reason: {
                                                            rule: {
                                                                readonly kind: 'literal';
                                                                readonly values: readonly [
                                                                    "agent-unsupported",
                                                                    "no-model",
                                                                    "session-unusable",
                                                                    "denied"
                                                                ];
                                                            };
                                                        };
                                                        readonly why: {
                                                            readonly rule: {
                                                                readonly kind: 'literal';
                                                                readonly values: readonly [
                                                                    "stopped-before-call"
                                                                ];
                                                            };
                                                            readonly optional: true;
                                                            readonly since: 3;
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
                                                "call-closed"
                                            ];
                                        };
                                    };
                                    readonly outcome: {
                                        rule: {
                                            readonly kind: 'text';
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
                                                "superseded"
                                            ];
                                        };
                                    };
                                    readonly by: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                };
                            }
                        ];
                    };
                };
            };
        }
    ];
};
declare const source: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly source: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly label: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly default: {
                    readonly rule: {
                        readonly kind: "boolean";
                    };
                };
                readonly on: {
                    readonly rule: {
                        readonly kind: "boolean";
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly source: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly conflict: {
                    readonly rule: {
                        readonly kind: "literal";
                        readonly values: readonly [
                            true
                        ];
                    };
                };
            };
        }
    ];
};
export declare const liveProtocol: {
    readonly operations: {
        readonly offer: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly leg: string;
                    readonly state: "connected" | "ready" | "taken";
                } | {
                    readonly leg: string;
                    readonly reason: {
                        readonly kind: "expired" | "left" | "runtime-lost";
                    } | {
                        readonly cause: {
                            readonly by: "upstream";
                            readonly cause: "refused" | "unknown" | "unreachable";
                            readonly why?: "content" | "credential" | "model" | "quota" | "throttled" | "upstream";
                        } | {
                            readonly by: "session";
                            readonly reason: "agent-unsupported" | "denied" | "no-model" | "session-unusable";
                            readonly why?: "stopped-before-call";
                        };
                        readonly kind: "not-opened";
                    } | {
                        readonly kind: "call-closed";
                        readonly outcome: string;
                    } | {
                        readonly by: string;
                        readonly kind: "superseded";
                    };
                    readonly state: "ended";
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "already-in-call" | "connecting" | "in-call";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly countsAsAccess: true;
            readonly effect: 'commit';
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly offer: string;
                readonly request: string;
                readonly session: string;
                readonly sources?: readonly string[];
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly recognize: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly leg: string;
                    readonly state: "connected" | "ready" | "taken";
                } | {
                    readonly leg: string;
                    readonly reason: {
                        readonly kind: "expired" | "left" | "runtime-lost";
                    } | {
                        readonly cause: {
                            readonly by: "upstream";
                            readonly cause: "refused" | "unknown" | "unreachable";
                            readonly why?: "content" | "credential" | "model" | "quota" | "throttled" | "upstream";
                        } | {
                            readonly by: "session";
                            readonly reason: "agent-unsupported" | "denied" | "no-model" | "session-unusable";
                            readonly why?: "stopped-before-call";
                        };
                        readonly kind: "not-opened";
                    } | {
                        readonly kind: "call-closed";
                        readonly outcome: string;
                    } | {
                        readonly by: string;
                        readonly kind: "superseded";
                    };
                    readonly state: "ended";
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
                readonly request: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly leave: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly leg: string;
                    readonly state: "connected" | "ready" | "taken";
                } | {
                    readonly leg: string;
                    readonly reason: {
                        readonly kind: "expired" | "left" | "runtime-lost";
                    } | {
                        readonly cause: {
                            readonly by: "upstream";
                            readonly cause: "refused" | "unknown" | "unreachable";
                            readonly why?: "content" | "credential" | "model" | "quota" | "throttled" | "upstream";
                        } | {
                            readonly by: "session";
                            readonly reason: "agent-unsupported" | "denied" | "no-model" | "session-unusable";
                            readonly why?: "stopped-before-call";
                        };
                        readonly kind: "not-opened";
                    } | {
                        readonly kind: "call-closed";
                        readonly outcome: string;
                    } | {
                        readonly by: string;
                        readonly kind: "superseded";
                    };
                    readonly state: "ended";
                }>;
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
                readonly leg: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly sources: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly sources: readonly ({
                        readonly default: boolean;
                        readonly label: string;
                        readonly on: boolean;
                        readonly source: string;
                    } | {
                        readonly conflict: true;
                        readonly source: string;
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
            readonly since: 2;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly switch: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly default: boolean;
                    readonly label: string;
                    readonly on: boolean;
                    readonly source: string;
                } | {
                    readonly conflict: true;
                    readonly source: string;
                }>;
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
            readonly since: 2;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly leg: string;
                readonly on: boolean;
                readonly session: string;
                readonly source: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "live";
    readonly major: 1;
    readonly observations: {
        readonly leg: {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly leg: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly kind: "changed";
                readonly view: {
                    readonly leg: string;
                    readonly state: "connected" | "ready" | "taken";
                } | {
                    readonly leg: string;
                    readonly reason: {
                        readonly kind: "expired" | "left" | "runtime-lost";
                    } | {
                        readonly cause: {
                            readonly by: "upstream";
                            readonly cause: "refused" | "unknown" | "unreachable";
                            readonly why?: "content" | "credential" | "model" | "quota" | "throttled" | "upstream";
                        } | {
                            readonly by: "session";
                            readonly reason: "agent-unsupported" | "denied" | "no-model" | "session-unusable";
                            readonly why?: "stopped-before-call";
                        };
                        readonly kind: "not-opened";
                    } | {
                        readonly kind: "call-closed";
                        readonly outcome: string;
                    } | {
                        readonly by: string;
                        readonly kind: "superseded";
                    };
                    readonly state: "ended";
                };
            } | {
                readonly answer: string;
                readonly kind: "answer";
            }>;
            readonly ends: readonly [
                "ended"
            ];
        };
    };
};
export type LiveProtocol = typeof liveProtocol;
export type LegViewBody = RuleValue<typeof view>;
export type LegEndBody = RuleValue<typeof reason>;
export type IntakeSourceBody = RuleValue<typeof source>;
export {};
```
