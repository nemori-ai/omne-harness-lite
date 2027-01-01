# @omne-harness/long-run-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `LongRunAskView` · `long-run-protocol.d.ts`
- `LongRunItemView` · `long-run-protocol.d.ts`
- `LongRunLineView` · `long-run-protocol.d.ts`
- `LongRunSaidView` · `long-run-protocol.d.ts`
- `longRunProtocol` · `long-run-protocol.d.ts`

## 声明文件 `index.d.ts`

```ts
export { longRunProtocol, type LongRunAskView, type LongRunItemView, type LongRunLineView, type LongRunSaidView, } from './long-run-protocol.ts';
```

## 声明文件 `long-run-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const ask: {
    readonly kind: 'object';
    readonly fields: {
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly says: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly was: {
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
        readonly next: {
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
        readonly with: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "agent",
                    "person",
                    "time",
                    "event",
                    "nobody"
                ];
            };
        };
        readonly waits: {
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
        readonly back: {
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
                                        "person",
                                        "answered",
                                        "closed",
                                        "others",
                                        "self",
                                        "time"
                                    ];
                                };
                            };
                            readonly why: {
                                rule: {
                                    readonly kind: 'string';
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
        readonly met: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly saw: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly again: {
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
                        };
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
    };
};
declare const item: {
    readonly kind: 'object';
    readonly fields: {
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly kind: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "word",
                    "change"
                ];
            };
        };
        readonly says: {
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
    };
};
declare const line: {
    readonly kind: 'object';
    readonly fields: {
        readonly openedBy: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "person",
                    "agent"
                ];
            };
        };
        readonly openedAt: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly asks: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly id: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly says: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly was: {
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
                        readonly next: {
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
                        readonly with: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "agent",
                                    "person",
                                    "time",
                                    "event",
                                    "nobody"
                                ];
                            };
                        };
                        readonly waits: {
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
                        readonly back: {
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
                                                        "person",
                                                        "answered",
                                                        "closed",
                                                        "others",
                                                        "self",
                                                        "time"
                                                    ];
                                                };
                                            };
                                            readonly why: {
                                                rule: {
                                                    readonly kind: 'string';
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
                        readonly met: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly saw: {
                                                rule: {
                                                    readonly kind: 'string';
                                                };
                                            };
                                            readonly again: {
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
                                        };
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
        readonly items: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly id: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly kind: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "word",
                                    "change"
                                ];
                            };
                        };
                        readonly says: {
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
                    };
                };
            };
        };
        readonly words: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly told: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly asks: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'string';
                            };
                        };
                    };
                    readonly open: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'string';
                            };
                        };
                    };
                    readonly more: {
                        rule: {
                            readonly kind: 'count';
                        };
                    };
                };
            };
        };
        readonly rules: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly id: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly says: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly was: {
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
                    };
                };
            };
            readonly optional: true;
            readonly since: 2;
        };
    };
};
declare const said: {
    readonly kind: 'object';
    readonly fields: {
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly says: {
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
        readonly opening: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly became: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly asks: {
                                rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'text';
                                    };
                                };
                            };
                            readonly note: {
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
                        };
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
    };
};
export declare const longRunProtocol: {
    readonly operations: {
        readonly 'read-line': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly line: {
                        readonly asks: readonly {
                            readonly back: {
                                readonly by: "answered" | "closed" | "others" | "person" | "self" | "time";
                                readonly why: string;
                            } | null;
                            readonly id: string;
                            readonly met: {
                                readonly again: string | null;
                                readonly saw: string;
                            } | null;
                            readonly next: string | null;
                            readonly says: string;
                            readonly waits: string | null;
                            readonly was: string | null;
                            readonly with: "agent" | "event" | "nobody" | "person" | "time";
                        }[];
                        readonly items: readonly {
                            readonly id: string;
                            readonly kind: "change" | "word";
                            readonly says: string | null;
                        }[];
                        readonly openedAt: string;
                        readonly openedBy: "agent" | "person";
                        readonly rules?: readonly {
                            readonly id: string;
                            readonly says: string;
                            readonly was: string | null;
                        }[];
                        readonly told: {
                            readonly asks: readonly string[];
                            readonly more: number;
                            readonly open: readonly string[];
                        };
                        readonly words: number;
                    } | null;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-said': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly before: number | null;
                    readonly said: readonly {
                        readonly became: {
                            readonly asks: readonly string[];
                            readonly note: string | null;
                        } | null;
                        readonly id: string;
                        readonly opening: boolean;
                        readonly says: string | null;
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
                readonly before: number | null;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'open-line': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly handoffs: "lifted" | "locked" | "refused" | "unknown";
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "archived" | "not-a-conversation";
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
                readonly operation: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "long-run";
    readonly major: 1;
    readonly observations: {
        readonly 'observe-line': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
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
export type LongRunLineView = RuleValue<typeof line>;
export type LongRunAskView = RuleValue<typeof ask>;
export type LongRunItemView = RuleValue<typeof item>;
export type LongRunSaidView = RuleValue<typeof said>;
export {};
```
