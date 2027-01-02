# @omne-harness/im-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ImAccountView` · `im-protocol.d.ts`
- `ImBriefView` · `im-protocol.d.ts`
- `ImExchangeView` · `im-protocol.d.ts`
- `ImFoundView` · `im-protocol.d.ts`
- `ImLookView` · `im-protocol.d.ts`
- `ImMessageView` · `im-protocol.d.ts`
- `ImPlatformView` · `im-protocol.d.ts`
- `ImServiceView` · `im-protocol.d.ts`
- `imProtocol` · `im-protocol.d.ts`

## 声明文件 `im-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const account: {
    readonly kind: 'object';
    readonly fields: {
        readonly account: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly platform: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly state: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "linking",
                            "linked",
                            "away",
                            "fault",
                            "collides"
                        ];
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly faults: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly kind: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "key-missing",
                                    "key-refused",
                                    "permission-missing",
                                    "unreachable",
                                    "taken-away"
                                ];
                            };
                        };
                        readonly what: {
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
        };
        readonly name: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'string';
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly since: {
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
        readonly boundAs: {
            readonly rule: {
                readonly kind: 'text';
            };
            readonly optional: true;
            readonly since: 2;
        };
    };
};
declare const platform: {
    readonly kind: 'object';
    readonly fields: {
        readonly platform: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly title: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly keys: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly item: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly title: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly hint: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                    };
                };
            };
        };
        readonly steps: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly says: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly link: {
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
        };
        readonly deaf: {
            readonly rule: {
                readonly kind: 'boolean';
            };
            readonly optional: true;
            readonly since: 3;
        };
    };
};
declare const exchange: {
    readonly kind: 'object';
    readonly fields: {
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly with: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly place: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "group",
                    "private"
                ];
            };
        };
        readonly state: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "talking",
                    "taken",
                    "stopped",
                    "over"
                ];
            };
        };
        readonly why: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "no-brief",
                            "removed",
                            "too-many",
                            "archived",
                            "asked"
                        ];
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly answers: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "conversation",
                    "assistant"
                ];
            };
        };
        readonly session: {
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
        readonly unopened: {
            readonly rule: {
                readonly kind: 'boolean';
            };
            readonly optional: true;
            readonly since: 3;
        };
        readonly late: {
            readonly rule: {
                readonly kind: 'boolean';
            };
            readonly optional: true;
            readonly since: 3;
        };
        readonly waiting: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly lastAt: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
declare const message: {
    readonly kind: 'object';
    readonly fields: {
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly from: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly ours: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly text: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly at: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
declare const look: {
    readonly kind: 'object';
    readonly fields: {
        readonly name: {
            readonly rule: {
                readonly kind: 'string';
            };
        };
        readonly tool: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly action: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly seen: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly fixed: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly field: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly value: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                    };
                };
            };
        };
        readonly asks: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'text';
                };
            };
        };
        readonly target: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
declare const service: {
    readonly kind: 'object';
    readonly fields: {
        readonly tool: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly name: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly reach: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "ready",
                    "away"
                ];
            };
        };
        readonly actions: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly action: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly says: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly takes: {
                            rule: {
                                readonly kind: 'array';
                                readonly item: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly field: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly says: {
                                            rule: {
                                                readonly kind: 'string';
                                            };
                                        };
                                        readonly type: {
                                            rule: {
                                                readonly kind: 'literal';
                                                readonly values: readonly [
                                                    "text",
                                                    "number",
                                                    "flag",
                                                    "other"
                                                ];
                                            };
                                        };
                                        readonly needed: {
                                            rule: {
                                                readonly kind: 'boolean';
                                            };
                                        };
                                    };
                                };
                            };
                        };
                        readonly gives: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'array';
                                        readonly item: {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly field: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly says: {
                                                    rule: {
                                                        readonly kind: 'string';
                                                    };
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'null';
                                    }
                                ];
                            };
                        };
                        readonly seen: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                    };
                };
            };
        };
    };
};
declare const brief: {
    readonly kind: 'object';
    readonly fields: {
        readonly account: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly kind: {
            readonly rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "group",
                    "private"
                ];
            };
        };
        readonly whom: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly name: {
            readonly rule: {
                readonly kind: 'string';
            };
        };
        readonly says: {
            readonly rule: {
                readonly kind: 'string';
            };
        };
        readonly workspace: {
            readonly rule: {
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
        readonly instance: {
            readonly rule: {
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
        readonly madeThere: {
            readonly rule: {
                readonly kind: 'boolean';
            };
            readonly optional: true;
            readonly since: 5;
        };
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly target: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly version: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly looks: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly name: {
                            readonly rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly tool: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly action: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly seen: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly fixed: {
                            readonly rule: {
                                readonly kind: 'array';
                                readonly item: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly field: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly value: {
                                            rule: {
                                                readonly kind: 'string';
                                            };
                                        };
                                    };
                                };
                            };
                        };
                        readonly asks: {
                            readonly rule: {
                                readonly kind: 'array';
                                readonly item: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                        readonly target: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 4;
        };
    };
};
declare const found: {
    readonly kind: 'object';
    readonly fields: {
        readonly kind: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "group",
                    "private"
                ];
            };
        };
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly name: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly title: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'string';
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly outside: {
            rule: {
                readonly kind: 'boolean';
            };
        };
    };
};
export declare const imProtocol: {
    readonly operations: {
        readonly 'read-accounts': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly accounts: readonly {
                        readonly account: string;
                        readonly boundAs?: string;
                        readonly faults: readonly {
                            readonly kind: "key-missing" | "key-refused" | "permission-missing" | "taken-away" | "unreachable";
                            readonly what: string | null;
                        }[];
                        readonly name: string | null;
                        readonly platform: string;
                        readonly since: string | null;
                        readonly state: "away" | "collides" | "fault" | "linked" | "linking" | null;
                    }[];
                    readonly platforms: readonly {
                        readonly deaf?: boolean;
                        readonly keys: readonly {
                            readonly hint: string;
                            readonly item: string;
                            readonly title: string;
                        }[];
                        readonly platform: string;
                        readonly steps: readonly {
                            readonly link: string | null;
                            readonly says: string;
                        }[];
                        readonly title: string;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'connect-platform': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly account: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly platform: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-exchanges': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly before: string | null;
                    readonly exchanges: readonly {
                        readonly answers: "assistant" | "conversation";
                        readonly id: string;
                        readonly lastAt: string;
                        readonly late?: boolean;
                        readonly place: "group" | "private";
                        readonly session: string | null;
                        readonly state: "over" | "stopped" | "taken" | "talking";
                        readonly unopened?: boolean;
                        readonly waiting: boolean;
                        readonly why: "archived" | "asked" | "no-brief" | "removed" | "too-many" | null;
                        readonly with: string;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly before: string | null;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-exchange': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly before: string | null;
                    readonly messages: readonly {
                        readonly at: string;
                        readonly from: string;
                        readonly id: string;
                        readonly ours: boolean;
                        readonly text: string;
                    }[];
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly before: string | null;
                readonly exchange: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'take-over': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly exchange: {
                        readonly answers: "assistant" | "conversation";
                        readonly id: string;
                        readonly lastAt: string;
                        readonly late?: boolean;
                        readonly place: "group" | "private";
                        readonly session: string | null;
                        readonly state: "over" | "stopped" | "taken" | "talking";
                        readonly unopened?: boolean;
                        readonly waiting: boolean;
                        readonly why: "archived" | "asked" | "no-brief" | "removed" | "too-many" | null;
                        readonly with: string;
                    };
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "cause-stands" | "no-brief";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly exchange: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'hand-back': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly exchange: {
                        readonly answers: "assistant" | "conversation";
                        readonly id: string;
                        readonly lastAt: string;
                        readonly late?: boolean;
                        readonly place: "group" | "private";
                        readonly session: string | null;
                        readonly state: "over" | "stopped" | "taken" | "talking";
                        readonly unopened?: boolean;
                        readonly waiting: boolean;
                        readonly why: "archived" | "asked" | "no-brief" | "removed" | "too-many" | null;
                        readonly with: string;
                    };
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "cause-stands" | "no-brief";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly exchange: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-briefs': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly briefs: readonly {
                        readonly account: string;
                        readonly id: string;
                        readonly instance: string | null;
                        readonly kind: "group" | "private";
                        readonly looks?: readonly {
                            readonly action: string;
                            readonly asks: readonly string[];
                            readonly fixed: readonly {
                                readonly field: string;
                                readonly value: string;
                            }[];
                            readonly name: string;
                            readonly seen: string;
                            readonly target: string;
                            readonly tool: string;
                        }[];
                        readonly madeThere?: boolean;
                        readonly name: string;
                        readonly says: string;
                        readonly target: string;
                        readonly version: string;
                        readonly whom: string;
                        readonly workspace: string | null;
                    }[];
                    readonly model: string | null;
                    readonly most: number;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly since: 3;
        };
        readonly 'write-brief': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly brief: {
                        readonly account: string;
                        readonly id: string;
                        readonly instance: string | null;
                        readonly kind: "group" | "private";
                        readonly looks?: readonly {
                            readonly action: string;
                            readonly asks: readonly string[];
                            readonly fixed: readonly {
                                readonly field: string;
                                readonly value: string;
                            }[];
                            readonly name: string;
                            readonly seen: string;
                            readonly target: string;
                            readonly tool: string;
                        }[];
                        readonly madeThere?: boolean;
                        readonly name: string;
                        readonly says: string;
                        readonly target: string;
                        readonly version: string;
                        readonly whom: string;
                        readonly workspace: string | null;
                    };
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly look?: {
                        readonly name: string;
                        readonly why: "changed" | "no-name" | "no-service" | "not-whole" | "too-many";
                    };
                    readonly reason: "changed" | "empty" | "no-account" | "no-workspace" | "too-long";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly account: string;
                readonly instance: string | null;
                readonly kind: "group" | "private";
                readonly looks?: readonly {
                    readonly action: string;
                    readonly asks: readonly string[];
                    readonly fixed: readonly {
                        readonly field: string;
                        readonly value: string;
                    }[];
                    readonly name: string;
                    readonly seen: string;
                    readonly tool: string;
                }[];
                readonly madeThere?: boolean;
                readonly name: string;
                readonly says: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly version: string | null;
                readonly whom: string;
                readonly workspace: string | null;
            }>;
            readonly byPerson: true;
            readonly since: 3;
        };
        readonly 'remove-brief': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "changed";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly id: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly version: string;
            }>;
            readonly byPerson: true;
            readonly since: 3;
        };
        readonly 'find-whom': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly found: readonly {
                        readonly id: string;
                        readonly kind: "group" | "private";
                        readonly name: string;
                        readonly outside: boolean;
                        readonly title: string | null;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly since: 3;
        };
        readonly 'read-services': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly services: readonly {
                        readonly actions: readonly {
                            readonly action: string;
                            readonly gives: readonly {
                                readonly field: string;
                                readonly says: string;
                            }[] | null;
                            readonly says: string;
                            readonly seen: string;
                            readonly takes: readonly {
                                readonly field: string;
                                readonly needed: boolean;
                                readonly says: string;
                                readonly type: "flag" | "number" | "other" | "text";
                            }[];
                        }[];
                        readonly name: string;
                        readonly reach: "away" | "ready";
                        readonly tool: string;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly since: 4;
        };
    };
    readonly name: "im";
    readonly major: 1;
    readonly observations: {
        readonly 'observe-im': {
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
export type ImAccountView = RuleValue<typeof account>;
export type ImPlatformView = RuleValue<typeof platform>;
export type ImExchangeView = RuleValue<typeof exchange>;
export type ImMessageView = RuleValue<typeof message>;
export type ImBriefView = RuleValue<typeof brief>;
export type ImLookView = RuleValue<typeof look>;
export type ImServiceView = RuleValue<typeof service>;
export type ImFoundView = RuleValue<typeof found>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { imProtocol, type ImAccountView, type ImBriefView, type ImExchangeView, type ImFoundView, type ImLookView, type ImMessageView, type ImPlatformView, type ImServiceView, } from './im-protocol.ts';
```
