# @omne-harness/session-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ObserveSessionFrame` · `session-protocol.d.ts`
- `ObserveSessionOpen` · `session-protocol.d.ts`
- `REASONING_EFFORTS` · `session-protocol.d.ts`
- `RUN_OUTCOMES` · `session-protocol.d.ts`
- `RunOutcome` · `session-protocol.d.ts`
- `SessionProtocol` · `session-protocol.d.ts`
- `UserAttachment` · `user-message.d.ts`
- `UserMessage` · `user-message.d.ts`
- `sessionProtocol` · `session-protocol.d.ts`
- `userMessage` · `user-message.d.ts`
- `userMessageId` · `user-message.d.ts`
- `userTextMessage` · `user-message.d.ts`

## 声明文件 `history-rules.d.ts`

```ts
export declare const readHistory: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly tenant: {
                    readonly rule: {
                        readonly kind: 'tenant';
                    };
                };
                readonly session: {
                    readonly rule: {
                        readonly kind: 'session';
                    };
                };
                readonly cursor: {
                    rule: {
                        readonly kind: 'null';
                    };
                };
                readonly direction: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "forward",
                            "backward"
                        ];
                    };
                };
                readonly pageBytes: {
                    readonly rule: {
                        readonly kind: "page-bytes";
                    };
                };
                readonly inherited: {
                    readonly rule: {
                        readonly kind: 'boolean';
                    };
                    readonly optional: true;
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly tenant: {
                    readonly rule: {
                        readonly kind: 'tenant';
                    };
                };
                readonly session: {
                    readonly rule: {
                        readonly kind: 'session';
                    };
                };
                readonly cursor: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        }
    ];
};
export declare const historyPage: {
    readonly kind: 'object';
    readonly fields: {
        readonly upper: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly entries: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly entryId: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly revision: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly kind: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly payload: {
                            rule: {
                                readonly kind: 'json';
                            };
                        };
                        readonly withheld: {
                            readonly rule: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly bytes: {
                                        rule: {
                                            readonly kind: 'count';
                                        };
                                    };
                                };
                            };
                            readonly optional: true;
                            readonly since: 18;
                        };
                        readonly at: {
                            readonly rule: {
                                readonly kind: 'instant';
                            };
                            readonly optional: true;
                            readonly since: 21;
                        };
                    };
                };
            };
        };
        readonly next: {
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
        readonly exhausted: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly scannedThrough: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly from: {
            readonly rule: {
                readonly kind: 'text';
            };
            readonly optional: true;
        };
        readonly segment: {
            readonly rule: {
                readonly kind: 'count';
            };
            readonly optional: true;
        };
    };
};
export declare const readHistoryEntry: {
    readonly kind: 'object';
    readonly fields: {
        readonly tenant: {
            readonly rule: {
                readonly kind: 'tenant';
            };
        };
        readonly session: {
            readonly rule: {
                readonly kind: 'session';
            };
        };
        readonly entryId: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly offset: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly partBytes: {
            readonly rule: {
                readonly kind: "page-bytes";
            };
        };
    };
};
export declare const historyEntryPart: {
    readonly kind: 'object';
    readonly fields: {
        readonly text: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly next: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'count';
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
    };
};
```

## 声明文件 `index.d.ts`

```ts
export { REASONING_EFFORTS, RUN_OUTCOMES, sessionProtocol, type ObserveSessionFrame, type ObserveSessionOpen, type RunOutcome, type SessionProtocol, } from './session-protocol.ts';
export { userMessage, userMessageId, userTextMessage, type UserAttachment, type UserMessage, } from './user-message.ts';
```

## 声明文件 `mention-rules.d.ts`

```ts
export declare const mentions: {
    readonly rule: {
        readonly kind: 'array';
        readonly item: {
            readonly kind: 'object';
            readonly fields: {
                readonly source: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly identity: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly version: {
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
                readonly shown: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly by: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "person",
                            "interface"
                        ];
                    };
                };
                readonly at: {
                    rule: {
                        readonly kind: 'one-of';
                        readonly rules: readonly [
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly from: {
                                        readonly rule: {
                                            readonly kind: "count";
                                        };
                                    };
                                    readonly to: {
                                        readonly rule: {
                                            readonly kind: "count";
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
                readonly drafted: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly lines: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly from: {
                                readonly rule: {
                                    readonly kind: "count";
                                };
                            };
                            readonly to: {
                                readonly rule: {
                                    readonly kind: "count";
                                };
                            };
                        };
                    };
                    readonly optional: true;
                };
                readonly place: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                    readonly optional: true;
                };
                readonly quote: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly text: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly drafted: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                };
            };
        };
        readonly max: 64;
    };
    readonly optional: true;
    readonly since: 28;
};
export declare const inputRefusal: import("@omne-harness/public-contract").Codec<{
    readonly field?: string;
    readonly reason?: string;
    readonly refused?: {
        readonly code: "mention-refused";
        readonly mention: number;
        readonly movedTo?: string;
        readonly why: "gone" | "no-source" | "unavailable";
    };
}>;
```

## 声明文件 `mention-search-rules.d.ts`

```ts
export declare const mentionReads: {
    readonly 'search-mentions': {
        readonly identity: 'login';
        readonly effect: 'read';
        readonly limit: 'small';
        readonly countsAsAccess: true;
        readonly since: 30;
        readonly body: import("@omne-harness/public-contract").Codec<{
            readonly from?: readonly {
                readonly after: string | null;
                readonly source: string;
            }[];
            readonly opening: string;
            readonly recent: readonly {
                readonly identity: string;
                readonly source: string;
                readonly why: "changed" | "open" | "pointed";
            }[];
            readonly session: string;
            readonly tenant: import("@omne-harness/legal-identity").TenantId;
            readonly used: readonly {
                readonly instance: string;
                readonly workspace: string;
            }[];
            readonly within?: {
                readonly identity: string;
                readonly source: string;
            };
            readonly words: string;
        }>;
        readonly outcomes: {
            readonly succeeded: import("@omne-harness/public-contract").Codec<{
                readonly sources: readonly {
                    readonly answer: {
                        readonly end: {
                            readonly kind: "all";
                        } | {
                            readonly after: string;
                            readonly kind: "more";
                            readonly stopped: "page" | "time";
                        };
                        readonly kind: "found";
                        readonly missing: readonly {
                            readonly name: string;
                            readonly reason: string;
                        }[];
                        readonly things: readonly {
                            readonly atMs?: number;
                            readonly directory: string;
                            readonly icon: string;
                            readonly identity: string;
                            readonly ignored: boolean;
                            readonly kind: string;
                            readonly link: boolean;
                            readonly match: "name" | "name-start" | "path" | null;
                            readonly name: string;
                            readonly opens: boolean;
                            readonly shown: string;
                            readonly source: string;
                            readonly version: string | null;
                            readonly why: "changed" | "open" | "pointed" | null;
                            readonly workspace: string | null;
                        }[];
                        readonly unattached: readonly {
                            readonly attach: {
                                readonly instance: string;
                                readonly workspace: string;
                            };
                            readonly holds: string | null;
                            readonly thing: {
                                readonly atMs?: number;
                                readonly directory: string;
                                readonly icon: string;
                                readonly identity: string;
                                readonly ignored: boolean;
                                readonly kind: string;
                                readonly link: boolean;
                                readonly match: "name" | "name-start" | "path" | null;
                                readonly name: string;
                                readonly opens: boolean;
                                readonly shown: string;
                                readonly source: string;
                                readonly version: string | null;
                                readonly why: "changed" | "open" | "pointed" | null;
                                readonly workspace: string | null;
                            };
                        }[];
                    } | {
                        readonly kind: "unavailable";
                        readonly why: "conflict" | "failed" | "late";
                    };
                    readonly icon: string;
                    readonly source: string;
                    readonly title: string;
                }[];
            }>;
            readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
        };
    };
    readonly 'locate-mention': {
        readonly identity: 'login';
        readonly effect: 'read';
        readonly limit: 'small';
        readonly countsAsAccess: true;
        readonly since: 30;
        readonly body: import("@omne-harness/public-contract").Codec<{
            readonly at: {
                readonly identity: string;
                readonly source: string;
            } | {
                readonly path: string;
            };
            readonly session: string;
            readonly tenant: import("@omne-harness/legal-identity").TenantId;
        }>;
        readonly outcomes: {
            readonly succeeded: import("@omne-harness/public-contract").Codec<{
                readonly thing: {
                    readonly atMs?: number;
                    readonly directory: string;
                    readonly icon: string;
                    readonly identity: string;
                    readonly ignored: boolean;
                    readonly kind: string;
                    readonly link: boolean;
                    readonly match: "name" | "name-start" | "path" | null;
                    readonly name: string;
                    readonly opens: boolean;
                    readonly shown: string;
                    readonly source: string;
                    readonly version: string | null;
                    readonly why: "changed" | "open" | "pointed" | null;
                    readonly workspace: string | null;
                } | null;
            }>;
            readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
        };
    };
};
```

## 声明文件 `resource-rules.d.ts`

```ts
export declare const resource: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "workspace"
                        ];
                    };
                };
                readonly workspace: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly instance: {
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
                            "drb"
                        ];
                    };
                };
                readonly drb: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        }
    ];
};
export declare const seenSelection: {
    readonly kind: 'object';
    readonly fields: {
        readonly resource: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'one-of';
                        readonly rules: readonly [
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly kind: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "workspace"
                                            ];
                                        };
                                    };
                                    readonly workspace: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly instance: {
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
                                                "drb"
                                            ];
                                        };
                                    };
                                    readonly drb: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                };
                            }
                        ];
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly emptied: {
            rule: {
                readonly kind: 'boolean';
            };
        };
    };
};
export declare const refusedResource: {
    readonly kind: 'literal';
    readonly values: readonly [
        "not-permitted",
        "instance-unavailable",
        "not-in-use"
    ];
};
export declare const resourceSelection: {
    readonly kind: 'object';
    readonly fields: {
        readonly resource: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'one-of';
                        readonly rules: readonly [
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly kind: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "workspace"
                                            ];
                                        };
                                    };
                                    readonly workspace: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly instance: {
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
                                                "drb"
                                            ];
                                        };
                                    };
                                    readonly drb: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                };
                            }
                        ];
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly state: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "default",
                    "attached",
                    "drb",
                    "unusable"
                ];
            };
        };
        readonly directory: {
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
        readonly roots: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly member: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly directory: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                    };
                };
            };
        };
        readonly reason: {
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
        readonly revision: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly emptied: {
            readonly rule: {
                readonly kind: 'boolean';
            };
            readonly optional: true;
            readonly since: 24;
        };
        readonly attached: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly workspace: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly instance: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly subdirectory: {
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
                        readonly name: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly writable: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                        readonly state: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "usable",
                                    "unusable",
                                    "unread"
                                ];
                            };
                        };
                        readonly directory: {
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
                        readonly reason: {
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
            readonly since: 24;
        };
        readonly silent: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly member: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly name: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 24;
        };
        readonly held: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly mark: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly name: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly directories: {
                            readonly rule: {
                                readonly kind: "array";
                                readonly item: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                        readonly attached: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 27;
        };
        readonly unwritable: {
            readonly rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly why: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "untold"
                                    ];
                                };
                            };
                            readonly name: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    },
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly why: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "too-many"
                                    ];
                                };
                            };
                            readonly kept: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly most: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    }
                ];
            };
            readonly optional: true;
            readonly since: 27;
        };
    };
};
export declare const listedWorkspaces: {
    readonly kind: 'array';
    readonly item: {
        readonly kind: 'object';
        readonly fields: {
            readonly workspace: {
                rule: {
                    readonly kind: 'text';
                };
            };
            readonly name: {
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
```

## 声明文件 `rules.d.ts`

```ts
import type { Rule } from '@omne-harness/public-contract';
export type Fields = Readonly<Record<string, {
    readonly rule: Rule;
    readonly optional?: true;
}>>;
export declare const text: {
    readonly kind: 'text';
};
export declare const anyText: {
    readonly kind: 'string';
};
export declare const tenant: {
    readonly kind: 'tenant';
};
export declare const session: {
    readonly kind: 'session';
};
export declare const boolean: {
    readonly kind: 'boolean';
};
export declare const json: {
    readonly kind: 'json';
};
export declare const nothing: {
    readonly kind: 'null';
};
export declare const instant: {
    readonly kind: 'instant';
};
export declare const count: {
    readonly kind: 'count';
};
export declare const object: <const F extends Fields>(fields: F) => {
    readonly kind: 'object';
    readonly fields: F;
};
export declare const literal: <const V extends readonly string[]>(...values: V) => {
    readonly kind: 'literal';
    readonly values: V;
};
export declare const nullable: <const R extends Rule>(rule: R) => {
    readonly kind: 'one-of';
    readonly rules: readonly [
        R,
        {
            readonly kind: 'null';
        }
    ];
};
export declare const target: {
    readonly tenant: {
        readonly rule: {
            readonly kind: 'tenant';
        };
    };
    readonly session: {
        readonly rule: {
            readonly kind: 'session';
        };
    };
};
```

## 声明文件 `search-rules.d.ts`

```ts
export declare const searchHistory: {
    readonly kind: 'object';
    readonly fields: {
        readonly tenant: {
            rule: {
                readonly kind: 'tenant';
            };
        };
        readonly sessions: {
            readonly rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: "array";
                        readonly item: {
                            readonly kind: 'session';
                        };
                        readonly max: 64;
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
            readonly optional: true;
        };
        readonly segment: {
            readonly rule: {
                readonly kind: "positive-integer";
            };
            readonly optional: true;
            readonly since: 32;
        };
        readonly archived: {
            readonly rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "unarchived",
                    "archived",
                    "all"
                ];
            };
            readonly optional: true;
        };
        readonly from: {
            readonly rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'instant';
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
            readonly optional: true;
        };
        readonly to: {
            readonly rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'instant';
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
            readonly optional: true;
        };
        readonly kinds: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'literal';
                    readonly values: readonly [
                        "message.user",
                        "message.assistant",
                        "message.tool",
                        "message.system_reminder",
                        "message.tool_internal",
                        "message.compaction"
                    ];
                };
                readonly max: 6;
            };
            readonly optional: true;
        };
        readonly modelReadable: {
            readonly rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "only",
                    "any"
                ];
            };
            readonly optional: true;
        };
        readonly parts: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'literal';
                    readonly values: readonly [
                        "words",
                        "thinking",
                        "call"
                    ];
                };
                readonly max: 3;
            };
            readonly optional: true;
            readonly since: 34;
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
            readonly optional: true;
            readonly since: 34;
        };
        readonly content: {
            readonly rule: {
                readonly kind: "one-of";
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "literals"
                                    ];
                                };
                            };
                            readonly all: {
                                readonly rule: {
                                    readonly kind: "array";
                                    readonly item: {
                                        readonly kind: 'string';
                                    };
                                    readonly nonempty: true;
                                    readonly max: 8;
                                };
                            };
                            readonly caseSensitive: {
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
                                        "regex"
                                    ];
                                };
                            };
                            readonly pattern: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly caseSensitive: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly closest: {
            readonly rule: {
                readonly kind: 'boolean';
            };
            readonly optional: true;
            readonly since: 35;
        };
        readonly elsewhere: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'string';
                };
                readonly max: 64;
            };
            readonly optional: true;
            readonly since: 36;
        };
        readonly cursor: {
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
        readonly limit: {
            readonly rule: {
                readonly kind: "positive-integer";
            };
            readonly optional: true;
        };
    };
};
export declare const searchPage: {
    readonly kind: 'object';
    readonly fields: {
        readonly hits: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly session: {
                            rule: {
                                readonly kind: 'session';
                            };
                        };
                        readonly segment: {
                            readonly rule: {
                                readonly kind: "positive-integer";
                            };
                            readonly optional: true;
                            readonly since: 32;
                        };
                        readonly position: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly kind: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "message.user",
                                    "message.assistant",
                                    "message.tool",
                                    "message.system_reminder",
                                    "message.tool_internal",
                                    "message.compaction"
                                ];
                            };
                        };
                        readonly part: {
                            readonly rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "words",
                                    "thinking",
                                    "call"
                                ];
                            };
                            readonly optional: true;
                            readonly since: 34;
                        };
                        readonly at: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'instant';
                                    },
                                    {
                                        readonly kind: 'null';
                                    }
                                ];
                            };
                        };
                        readonly snippet: {
                            rule: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly before: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly match: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly after: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly rest: {
                                        readonly rule: {
                                            readonly kind: "array";
                                            readonly item: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly match: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                    readonly after: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly optional: true;
                                        readonly since: 35;
                                    };
                                };
                            };
                        };
                        readonly title: {
                            readonly rule: {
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
                            readonly optional: true;
                            readonly since: 35;
                        };
                        readonly archived: {
                            readonly rule: {
                                readonly kind: 'boolean';
                            };
                            readonly optional: true;
                            readonly since: 35;
                        };
                    };
                };
            };
        };
        readonly next: {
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
        readonly complete: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly nowhere: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'string';
                };
            };
            readonly optional: true;
            readonly since: 35;
        };
        readonly unplaced: {
            readonly rule: {
                readonly kind: "count";
            };
            readonly optional: true;
            readonly since: 34;
        };
        readonly incomplete: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly reason: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "budget",
                                        "tail-budget",
                                        "rebuilding"
                                    ];
                                };
                            };
                            readonly behind: {
                                readonly rule: {
                                    readonly kind: "count";
                                };
                            };
                            readonly progress: {
                                rule: {
                                    readonly kind: 'one-of';
                                    readonly rules: readonly [
                                        {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly indexed: {
                                                    readonly rule: {
                                                        readonly kind: "count";
                                                    };
                                                };
                                                readonly total: {
                                                    readonly rule: {
                                                        readonly kind: "count";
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
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
    };
};
export declare const rewordSearch: {
    readonly kind: 'object';
    readonly fields: {
        readonly tenant: {
            rule: {
                readonly kind: 'tenant';
            };
        };
        readonly text: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
export declare const searchWords: {
    readonly kind: 'object';
    readonly fields: {
        readonly words: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'string';
                };
            };
        };
    };
};
export declare const searchInvalid: {
    readonly kind: 'object';
    readonly fields: {
        readonly field: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "query",
                    "cursor",
                    "limit"
                ];
            };
        };
        readonly reason: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
```

## 声明文件 `session-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
export declare const REASONING_EFFORTS: readonly [
    'low',
    'medium',
    'high',
    'xhigh',
    'max'
];
export declare const RUN_OUTCOMES: readonly [
    'completed',
    'failed',
    'cancelled',
    'handed-off'
];
export type RunOutcome = (typeof RUN_OUTCOMES)[number];
declare const observeSessionOpen: {
    readonly kind: 'object';
    readonly fields: {
        readonly tenant: {
            readonly rule: {
                readonly kind: 'tenant';
            };
        };
        readonly session: {
            readonly rule: {
                readonly kind: 'session';
            };
        };
    };
};
declare const observeSessionFrame: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "state"
                        ];
                    };
                };
                readonly run: {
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
                readonly revision: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly phase: {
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
                readonly attempts: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly allowed: {
                                readonly rule: {
                                    readonly kind: "count";
                                };
                            };
                            readonly made: {
                                readonly rule: {
                                    readonly kind: "count";
                                };
                            };
                            readonly last: {
                                rule: {
                                    readonly kind: 'one-of';
                                    readonly rules: readonly [
                                        {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly cause: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly upstreamStatus: {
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
                                        },
                                        {
                                            readonly kind: 'null';
                                        }
                                    ];
                                };
                            };
                            readonly notBefore: {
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
                    readonly optional: true;
                };
                readonly target: {
                    rule: {
                        readonly kind: 'one-of';
                        readonly rules: readonly [
                            {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly projection: {
                                        readonly rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "model-output-v1"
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
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "snapshot"
                        ];
                    };
                };
                readonly projection: {
                    readonly rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "model-output-v1"
                        ];
                    };
                };
                readonly value: {
                    rule: {
                        readonly kind: 'json';
                    };
                };
                readonly anchor: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                    readonly optional: true;
                    readonly since: 14;
                };
                readonly part: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly text: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly last: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                    readonly since: 18;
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
                            "delta"
                        ];
                    };
                };
                readonly projection: {
                    readonly rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "model-output-v1"
                        ];
                    };
                };
                readonly value: {
                    rule: {
                        readonly kind: 'json';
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
                            "gap"
                        ];
                    };
                };
                readonly reason: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "buffer",
                            "source-history"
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
                            "refreshing"
                        ];
                    };
                };
            };
        }
    ];
};
export type ObserveSessionOpen = RuleValue<typeof observeSessionOpen>;
export type ObserveSessionFrame = RuleValue<typeof observeSessionFrame>;
export declare const sessionProtocol: {
    readonly operations: {
        readonly 'search-mentions': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly sources: readonly {
                        readonly answer: {
                            readonly end: {
                                readonly kind: "all";
                            } | {
                                readonly after: string;
                                readonly kind: "more";
                                readonly stopped: "page" | "time";
                            };
                            readonly kind: "found";
                            readonly missing: readonly {
                                readonly name: string;
                                readonly reason: string;
                            }[];
                            readonly things: readonly {
                                readonly atMs?: number;
                                readonly directory: string;
                                readonly icon: string;
                                readonly identity: string;
                                readonly ignored: boolean;
                                readonly kind: string;
                                readonly link: boolean;
                                readonly match: "name" | "name-start" | "path" | null;
                                readonly name: string;
                                readonly opens: boolean;
                                readonly shown: string;
                                readonly source: string;
                                readonly version: string | null;
                                readonly why: "changed" | "open" | "pointed" | null;
                                readonly workspace: string | null;
                            }[];
                            readonly unattached: readonly {
                                readonly attach: {
                                    readonly instance: string;
                                    readonly workspace: string;
                                };
                                readonly holds: string | null;
                                readonly thing: {
                                    readonly atMs?: number;
                                    readonly directory: string;
                                    readonly icon: string;
                                    readonly identity: string;
                                    readonly ignored: boolean;
                                    readonly kind: string;
                                    readonly link: boolean;
                                    readonly match: "name" | "name-start" | "path" | null;
                                    readonly name: string;
                                    readonly opens: boolean;
                                    readonly shown: string;
                                    readonly source: string;
                                    readonly version: string | null;
                                    readonly why: "changed" | "open" | "pointed" | null;
                                    readonly workspace: string | null;
                                };
                            }[];
                        } | {
                            readonly kind: "unavailable";
                            readonly why: "conflict" | "failed" | "late";
                        };
                        readonly icon: string;
                        readonly source: string;
                        readonly title: string;
                    }[];
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 30;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly from?: readonly {
                    readonly after: string | null;
                    readonly source: string;
                }[];
                readonly opening: string;
                readonly recent: readonly {
                    readonly identity: string;
                    readonly source: string;
                    readonly why: "changed" | "open" | "pointed";
                }[];
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly used: readonly {
                    readonly instance: string;
                    readonly workspace: string;
                }[];
                readonly within?: {
                    readonly identity: string;
                    readonly source: string;
                };
                readonly words: string;
            }>;
        };
        readonly 'locate-mention': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly thing: {
                        readonly atMs?: number;
                        readonly directory: string;
                        readonly icon: string;
                        readonly identity: string;
                        readonly ignored: boolean;
                        readonly kind: string;
                        readonly link: boolean;
                        readonly match: "name" | "name-start" | "path" | null;
                        readonly name: string;
                        readonly opens: boolean;
                        readonly shown: string;
                        readonly source: string;
                        readonly version: string | null;
                        readonly why: "changed" | "open" | "pointed" | null;
                        readonly workspace: string | null;
                    } | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 30;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly at: {
                    readonly identity: string;
                    readonly source: string;
                } | {
                    readonly path: string;
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-session-settings': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly settings: readonly {
                        readonly appliesAt: string;
                        readonly consequence: string | null;
                        readonly effective: {
                            readonly source: "default" | "session" | "tenant" | null;
                            readonly value: {
                                readonly kind: "unset";
                            } | {
                                readonly kind: "set";
                                readonly value: import("@omne-harness/json-text").JsonValue;
                            };
                        };
                        readonly locked: boolean;
                        readonly outer: {
                            readonly kind: "unset";
                        } | {
                            readonly kind: "set";
                            readonly value: import("@omne-harness/json-text").JsonValue;
                        };
                        readonly own: {
                            readonly kind: "unset";
                        } | {
                            readonly kind: "set";
                            readonly value: import("@omne-harness/json-text").JsonValue;
                        };
                        readonly purpose: string;
                        readonly setting: {
                            readonly definitionId: string;
                            readonly item: string;
                            readonly providerId: string;
                        };
                        readonly title: string;
                        readonly valueSchema: import("@omne-harness/json-text").JsonValue;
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
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly since: 33;
        };
        readonly 'set-session-setting': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-writable': import("@omne-harness/public-contract").Codec<{
                    readonly reason: "locked";
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly session: string;
                readonly setting: {
                    readonly definitionId: string;
                    readonly item: string;
                    readonly providerId: string;
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly value: {
                    readonly kind: "unset";
                } | {
                    readonly kind: "set";
                    readonly value: import("@omne-harness/json-text").JsonValue;
                };
            }>;
            readonly since: 33;
        };
        readonly 'create-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly recovered: boolean;
                    readonly session: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly mention?: number;
                    readonly resource: "input-bytes" | "pending-inputs";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly definition?: {
                        readonly reason: "not-master";
                    };
                    readonly field?: string;
                    readonly loop?: {
                        readonly detail: string | null;
                        readonly reason: "disabled" | "not-allowed" | "unfit" | "unknown-name";
                    };
                    readonly model?: {
                        readonly reason: "effort-without-model" | "unsupported-effort";
                    };
                    readonly reason?: string;
                    readonly resource?: {
                        readonly reason: "instance-unavailable" | "not-in-use" | "not-permitted";
                    };
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "acting-tenant";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly createCallId: string;
                readonly definition?: string;
                readonly loop?: string;
                readonly model?: string;
                readonly purpose: string;
                readonly reasoningEffort?: "high" | "low" | "max" | "medium" | "xhigh";
                readonly resource?: {
                    readonly instance: string;
                    readonly kind: "workspace";
                    readonly workspace: string;
                } | {
                    readonly drb: string;
                    readonly kind: "drb";
                };
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'query-create-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly session: string;
                }>;
                readonly unknown: true;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly createCallId: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'send-input': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly operation?: {
                        readonly detail: string | null;
                        readonly name: string;
                        readonly outcome: string;
                    };
                    readonly recovered: boolean;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly mention?: number;
                    readonly resource: "input-bytes" | "pending-inputs";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly field?: string;
                    readonly reason?: string;
                    readonly refused?: {
                        readonly code: "mention-refused";
                        readonly mention: number;
                        readonly movedTo?: string;
                        readonly why: "gone" | "no-source" | "unavailable";
                    };
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly acceptId: string;
                readonly afterRun?: "yes";
                readonly inputId: string;
                readonly mentions?: readonly {
                    readonly at: {
                        readonly from: number;
                        readonly to: number;
                    } | null;
                    readonly by: "interface" | "person";
                    readonly drafted: boolean;
                    readonly identity: string;
                    readonly lines?: {
                        readonly from: number;
                        readonly to: number;
                    };
                    readonly place?: string;
                    readonly quote?: {
                        readonly drafted: boolean;
                        readonly text: string;
                    };
                    readonly shown: string;
                    readonly source: string;
                    readonly version: string | null;
                }[];
                readonly message: {
                    readonly kind: 'object';
                    readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                };
                readonly seen?: {
                    readonly command: string | null;
                    readonly references: readonly string[];
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'interrupt-input': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly as: "interrupt" | "ordinary";
                    readonly operation?: {
                        readonly detail: string | null;
                        readonly name: string;
                        readonly outcome: string;
                    };
                    readonly recovered: boolean;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly mention?: number;
                    readonly resource: "input-bytes" | "pending-inputs";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly field?: string;
                    readonly reason?: string;
                    readonly refused?: {
                        readonly code: "mention-refused";
                        readonly mention: number;
                        readonly movedTo?: string;
                        readonly why: "gone" | "no-source" | "unavailable";
                    };
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly acceptId: string;
                readonly inputId: string;
                readonly mentions?: readonly {
                    readonly at: {
                        readonly from: number;
                        readonly to: number;
                    } | null;
                    readonly by: "interface" | "person";
                    readonly drafted: boolean;
                    readonly identity: string;
                    readonly lines?: {
                        readonly from: number;
                        readonly to: number;
                    };
                    readonly place?: string;
                    readonly quote?: {
                        readonly drafted: boolean;
                        readonly text: string;
                    };
                    readonly shown: string;
                    readonly source: string;
                    readonly version: string | null;
                }[];
                readonly message: {
                    readonly kind: 'object';
                    readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                };
                readonly seen?: {
                    readonly command: string | null;
                    readonly references: readonly string[];
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'query-send-input': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly command?: boolean;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly unknown: true;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly acceptId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'withdraw-input': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly kind: "already-accepted" | "withdrawn";
                    readonly recovered: boolean;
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
                readonly acceptId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 7;
        };
        readonly 'read-history': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly entries: readonly {
                        readonly at?: import("@omne-harness/utc-instant").Instant;
                        readonly entryId: string;
                        readonly kind: string;
                        readonly payload: import("@omne-harness/json-text").JsonValue;
                        readonly revision: string;
                        readonly withheld?: {
                            readonly bytes: number;
                        };
                    }[];
                    readonly exhausted: boolean;
                    readonly from?: string;
                    readonly next: string | null;
                    readonly scannedThrough: string;
                    readonly segment?: number;
                    readonly upper: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly cursor: null;
                readonly direction: "backward" | "forward";
                readonly inherited?: boolean;
                readonly pageBytes: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            } | {
                readonly cursor: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'read-waiting': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly waiting: {
                        readonly cause: {
                            readonly detail: string | null;
                            readonly fault?: {
                                readonly cause: string;
                                readonly throttled: boolean;
                                readonly upstreamStatus: string | null;
                            } | null;
                            readonly interruptions?: number;
                            readonly kind: string;
                        } | null;
                        readonly pending: number;
                        readonly run: string;
                    } | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
        readonly 'read-pending': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly inputs: readonly {
                        readonly input: string;
                        readonly position: string;
                        readonly preview: string;
                        readonly role: "system_reminder" | "user";
                        readonly source: {
                            readonly label: string;
                            readonly name: string;
                        };
                        readonly wakes: boolean;
                    }[];
                    readonly next: string | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly after: string | null;
                readonly limit: number;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-delivered-files': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly files: readonly {
                        readonly block: string;
                        readonly content: import("@omne-harness/json-text").JsonValue;
                        readonly message: string;
                        readonly revision: string;
                    }[];
                    readonly upper: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
            readonly countsAsAccess: true;
            readonly since: 12;
        };
        readonly 'read-touched-file': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly touched: boolean;
                    readonly working: boolean;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly path: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
            readonly since: 29;
        };
        readonly 'read-waiting-calls': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly calls: readonly {
                        readonly action: string | null;
                        readonly card: {
                            readonly digest: string;
                            readonly owner: string;
                            readonly record: string;
                            readonly revision: string;
                        };
                        readonly passage: string;
                        readonly position: string;
                        readonly run: string | null;
                    }[];
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
        readonly 'read-input-fate': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly fate: {
                        readonly kind: "pending";
                        readonly returnedFrom: string | null;
                    } | {
                        readonly kind: "taken";
                        readonly run: string;
                    } | {
                        readonly kind: "answered";
                        readonly run: string;
                        readonly terminal: "active" | "cancelled" | "completed" | "failed";
                    } | {
                        readonly by: "archived" | "cancelled" | "frozen";
                        readonly kind: "settled";
                        readonly run: string | null;
                    } | {
                        readonly kind: "refused";
                        readonly reason: string;
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly inputId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'search-history': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly complete: boolean;
                    readonly hits: readonly {
                        readonly archived?: boolean;
                        readonly at: import("@omne-harness/utc-instant").Instant | null;
                        readonly kind: "message.assistant" | "message.compaction" | "message.system_reminder" | "message.tool" | "message.tool_internal" | "message.user";
                        readonly part?: "call" | "thinking" | "words";
                        readonly position: string;
                        readonly segment?: number;
                        readonly session: string;
                        readonly snippet: {
                            readonly after: string;
                            readonly before: string;
                            readonly match: string;
                            readonly rest?: readonly {
                                readonly after: string;
                                readonly match: string;
                            }[];
                        };
                        readonly title?: string | null;
                    }[];
                    readonly incomplete: {
                        readonly behind: number;
                        readonly progress: {
                            readonly indexed: number;
                            readonly total: number;
                        } | null;
                        readonly reason: "budget" | "rebuilding" | "tail-budget";
                    } | null;
                    readonly next: string | null;
                    readonly nowhere?: readonly string[];
                    readonly unplaced?: number;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly field: "cursor" | "limit" | "query";
                    readonly reason: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly archived?: "all" | "archived" | "unarchived";
                readonly closest?: boolean;
                readonly content: {
                    readonly all: readonly string[];
                    readonly caseSensitive: boolean;
                    readonly kind: "literals";
                } | {
                    readonly caseSensitive: boolean;
                    readonly kind: "regex";
                    readonly pattern: string;
                };
                readonly cursor: string | null;
                readonly elsewhere?: readonly string[];
                readonly from?: import("@omne-harness/utc-instant").Instant | null;
                readonly kinds?: readonly ("message.assistant" | "message.compaction" | "message.system_reminder" | "message.tool" | "message.tool_internal" | "message.user")[];
                readonly limit?: number;
                readonly modelReadable?: "any" | "only";
                readonly parts?: readonly ("call" | "thinking" | "words")[];
                readonly segment?: number;
                readonly sessions?: readonly string[] | null;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly to?: import("@omne-harness/utc-instant").Instant | null;
                readonly workspace?: string | null;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'reword-search': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly words: readonly string[];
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
                readonly text: string;
            }>;
            readonly countsAsAccess: true;
            readonly since: 36;
        };
        readonly 'list-sessions': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly completeness: "complete" | "partial";
                    readonly moreWorkspaces?: boolean;
                    readonly next: string | null;
                    readonly sessions: readonly {
                        readonly attendance?: "attended" | "unattended";
                        readonly backgroundCalls?: number;
                        readonly createdAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly definition?: string;
                        readonly depth?: number;
                        readonly lastActivityAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly lifecycle: "active" | "archived" | "dormant" | "frozen" | "initializing";
                        readonly origin?: string | null;
                        readonly parent?: string | null;
                        readonly pinned?: boolean;
                        readonly relation?: "child" | "handoff" | "main";
                        readonly root?: string;
                        readonly session: string;
                        readonly title: string | null;
                        readonly workspaces?: readonly {
                            readonly name: string | null;
                            readonly workspace: string;
                        }[];
                    }[];
                    readonly workspaces?: readonly {
                        readonly name: string | null;
                        readonly workspace: string;
                    }[];
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly attendance?: "attended" | "unattended" | null;
                readonly conversations?: boolean;
                readonly cursor: string | null;
                readonly definition?: string | null;
                readonly limit?: number;
                readonly parent?: string | null;
                readonly pinnedFirst?: boolean;
                readonly relation?: "child" | "handoff" | "main" | null;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly titleContains?: string | null;
                readonly withWorkspaces?: boolean;
                readonly workspace?: string | null;
            }>;
        };
        readonly 'list-archived-sessions': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly completeness: "complete" | "partial";
                    readonly next: string | null;
                    readonly sessions: readonly {
                        readonly archivedAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly archivedBy: "auto" | "parent" | "person" | null;
                        readonly attendance?: "attended" | "unattended";
                        readonly backgroundCalls?: number;
                        readonly createdAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly definition?: string;
                        readonly depth?: number;
                        readonly lastActivityAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly lifecycle: "active" | "archived" | "dormant" | "frozen" | "initializing";
                        readonly origin?: string | null;
                        readonly parent?: string | null;
                        readonly pinned?: boolean;
                        readonly relation?: "child" | "handoff" | "main";
                        readonly root?: string;
                        readonly session: string;
                        readonly title: string | null;
                        readonly workspaces?: readonly {
                            readonly name: string | null;
                            readonly workspace: string;
                        }[];
                    }[];
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly attendance?: "attended" | "unattended" | null;
                readonly by?: "auto" | "parent" | "person" | null;
                readonly conversations?: boolean;
                readonly cursor: string | null;
                readonly definition?: string | null;
                readonly from?: import("@omne-harness/utc-instant").Instant | null;
                readonly limit?: number;
                readonly parent?: string | null;
                readonly relation?: "child" | "handoff" | "main" | null;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly titleContains?: string | null;
                readonly to?: import("@omne-harness/utc-instant").Instant | null;
                readonly workspace?: string | null;
            }>;
        };
        readonly 'archive-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly backgroundCalls: number;
                    readonly controlId: string;
                    readonly kind: "archived";
                    readonly runs: number;
                } | {
                    readonly controlId: string;
                    readonly kind: "already-archived";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'unarchive-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly kind: "not-archived" | "unarchived";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'read-permission-mode': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly mode: "auto_permission" | "bypass-permissions" | "never";
                    readonly revision: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
            readonly countsAsAccess: true;
        };
        readonly 'change-permission-mode': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly mode: "auto_permission" | "bypass-permissions" | "never";
                    readonly revision: string;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly mode: "auto_permission" | "bypass-permissions" | "never";
                    readonly revision: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly expectedRevision: string;
                readonly mode: "auto_permission" | "bypass-permissions" | "never";
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'cancel-run': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly kind: "requested";
                    readonly run: string;
                } | {
                    readonly controlId: string;
                    readonly kind: "ended";
                    readonly run: string;
                    readonly terminal: {
                        readonly outcome: "cancelled" | "completed" | "failed" | "handed-off";
                        readonly source: {
                            readonly digest: string;
                            readonly owner: string;
                            readonly record: string;
                            readonly revision: string;
                        };
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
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
                readonly controlId: string;
                readonly run: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly urgency: "force" | "graceful";
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'stop-call': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly kind: "requested";
                    readonly producer: {
                        readonly call: string;
                        readonly kind: "model" | "tool";
                    };
                } | {
                    readonly controlId: string;
                    readonly kind: "ended";
                    readonly producer: {
                        readonly call: string;
                        readonly kind: "model" | "tool";
                    };
                    readonly terminal: {
                        readonly outcome: "completed" | "failed" | "interrupted" | "no-response" | "unavailable";
                        readonly source: {
                            readonly digest: string;
                            readonly owner: string;
                            readonly record: string;
                            readonly revision: string;
                        };
                        readonly version: string;
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly producer: {
                    readonly call: string;
                    readonly kind: "model" | "tool";
                };
                readonly reason?: string | null;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'background-call': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly kind: "background" | "requested";
                    readonly producer: {
                        readonly call: string;
                        readonly kind: "tool";
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly producer: {
                    readonly call: string;
                    readonly kind: "tool";
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'list-background-calls': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly calls: readonly {
                        readonly id: string;
                        readonly label: {
                            readonly command: string | null;
                            readonly intent: string | null;
                            readonly preview: string;
                            readonly tool: string;
                        };
                        readonly lastLine: string | null;
                        readonly openedIn?: {
                            readonly instance: string;
                            readonly workspace: string;
                        } | null;
                        readonly producer: {
                            readonly call: string;
                            readonly kind: "tool";
                        };
                        readonly source: "control" | "foreground-limit" | "launched" | "threshold";
                        readonly status: "ended-pending" | "queued" | "running" | "stopping" | "unknown";
                        readonly stop: {
                            readonly initiator: "agent" | "system" | "user";
                            readonly progress: "accepted" | "proven" | "requested";
                            readonly reason: string | null;
                        } | null;
                    }[];
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
            readonly countsAsAccess: true;
        };
        readonly 'retry-run': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly recovered: boolean;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly run: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'select-model': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly credential: "available" | "missing" | "unknown";
                    readonly model: string;
                    readonly reasoningEffort?: "high" | "low" | "max" | "medium" | "xhigh";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly blocks?: readonly {
                        readonly block: string;
                        readonly message: string;
                    }[];
                    readonly detail?: "unsupported-effort";
                    readonly reason: "excluded" | "locked" | "modality" | "scope" | "unknown-name" | "withdrawn";
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly model: string;
                readonly reasoningEffort?: "high" | "low" | "max" | "medium" | "xhigh";
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'select-resource': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly directory: string | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "instance-unavailable" | "not-in-use" | "not-permitted";
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly emptied?: boolean;
                readonly frees?: readonly string[];
                readonly resource: {
                    readonly instance: string;
                    readonly kind: "workspace";
                    readonly workspace: string;
                } | {
                    readonly drb: string;
                    readonly kind: "drb";
                } | null;
                readonly seen?: {
                    readonly emptied: boolean;
                    readonly resource: {
                        readonly instance: string;
                        readonly kind: "workspace";
                        readonly workspace: string;
                    } | {
                        readonly drb: string;
                        readonly kind: "drb";
                    } | null;
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'read-resource-selection': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly attached?: readonly {
                        readonly directory: string | null;
                        readonly instance: string;
                        readonly name: string;
                        readonly reason: string | null;
                        readonly state: "unread" | "unusable" | "usable";
                        readonly subdirectory: string | null;
                        readonly workspace: string;
                        readonly writable: boolean;
                    }[];
                    readonly directory: string | null;
                    readonly emptied?: boolean;
                    readonly held?: readonly {
                        readonly attached: boolean;
                        readonly directories: readonly string[];
                        readonly mark: string;
                        readonly name: string;
                    }[];
                    readonly reason: string | null;
                    readonly resource: {
                        readonly instance: string;
                        readonly kind: "workspace";
                        readonly workspace: string;
                    } | {
                        readonly drb: string;
                        readonly kind: "drb";
                    } | null;
                    readonly revision: string;
                    readonly roots: readonly {
                        readonly directory: string;
                        readonly member: string;
                    }[];
                    readonly silent?: readonly {
                        readonly member: string;
                        readonly name: string;
                    }[];
                    readonly state: "attached" | "default" | "drb" | "unusable";
                    readonly unwritable?: {
                        readonly name: string;
                        readonly why: "untold";
                    } | {
                        readonly kept: number;
                        readonly most: number;
                        readonly why: "too-many";
                    };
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
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
        };
        readonly 'reload-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly kind: "adopted" | "handed-over" | "no-change";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{
                    readonly capability: string | null;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "cancelled" | "changed" | "not-current";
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
                readonly controlId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 4;
        };
        readonly 'compact-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly kind: "accepted" | "already" | "recalled";
                    readonly starts: "after-this-run" | "before-next-request" | "compact-only-run" | null;
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{
                    readonly capability: string | null;
                }>;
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
                readonly controlId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 13;
        };
        readonly 'read-model-selection': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly model: string;
                    readonly reasoningEffort?: "high" | "low" | "max" | "medium" | "xhigh";
                    readonly revision: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
            readonly countsAsAccess: true;
        };
        readonly 'select-loop': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly loop: string | null;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly loop: string | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly detail: string | null;
                    readonly reason: "disabled" | "unknown-name";
                    readonly refusal?: "disabled" | "not-allowed" | "unfit" | "unknown-name";
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly frozen: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly loop: string | null;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 6;
        };
        readonly 'read-loop-selection': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly loop: string | null;
                    readonly revision: string;
                    readonly selected?: "graph" | "named" | "none";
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
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 6;
        };
        readonly 'read-call-record': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly answer: import("@omne-harness/json-text").JsonValue;
                    readonly request: import("@omne-harness/json-text").JsonValue;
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
                readonly entry: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 11;
        };
        readonly 'read-history-entry': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly next: number | null;
                    readonly text: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly entryId: string;
                readonly offset: number;
                readonly partBytes: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly since: 18;
        };
        readonly 'read-session-defaults': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly definition: string | null;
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
            readonly since: 16;
        };
        readonly 'read-session-place': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly conversation: string;
                    readonly earlier: string | null;
                    readonly parent: string | null;
                    readonly title?: string | null;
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
            readonly since: 17;
        };
        readonly 'rename-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly title: string | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly title: string | null;
            }>;
            readonly countsAsAccess: true;
            readonly since: 20;
        };
        readonly 'pin-session': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly controlId: string;
                    readonly pinned: boolean;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly pinned: boolean;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 23;
        };
        readonly 'take-back-input': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly recovered: boolean;
                }>;
                readonly archived: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly unknown: true;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly input: string;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly countsAsAccess: true;
            readonly since: 23;
        };
    };
    readonly name: "session";
    readonly major: 2;
    readonly observations: {
        readonly 'observe-sessions': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly kind: "changed";
            }>;
            readonly ends: readonly [
            ];
            readonly since: 23;
        };
        readonly 'observe-session': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly kind: "delta";
                readonly projection: "model-output-v1";
                readonly value: import("@omne-harness/json-text").JsonValue;
            } | {
                readonly attempts?: {
                    readonly allowed: number;
                    readonly last: {
                        readonly cause: string;
                        readonly upstreamStatus: string | null;
                    } | null;
                    readonly made: number;
                    readonly notBefore: string | null;
                };
                readonly kind: "state";
                readonly phase: string | null;
                readonly revision: string;
                readonly run: string | null;
                readonly target: {
                    readonly projection: "model-output-v1";
                } | null;
            } | {
                readonly anchor?: string;
                readonly kind: "snapshot";
                readonly part?: {
                    readonly last: boolean;
                    readonly text: string;
                };
                readonly projection: "model-output-v1";
                readonly value: import("@omne-harness/json-text").JsonValue;
            } | {
                readonly kind: "gap";
                readonly reason: "buffer" | "source-history";
            } | {
                readonly kind: "refreshing";
            }>;
            readonly ends: readonly [
                "refresh-exhausted"
            ];
            readonly countsAsAccess: true;
        };
    };
};
export type SessionProtocol = typeof sessionProtocol;
export {};
```

## 声明文件 `setting-rules.d.ts`

```ts
export declare const sessionSettingOperations: {
    readonly 'list-session-settings': {
        readonly identity: 'login';
        readonly effect: 'read';
        readonly limit: 'small';
        readonly countsAsAccess: true;
        readonly body: import("@omne-harness/public-contract").Codec<{
            readonly session: string;
            readonly tenant: import("@omne-harness/legal-identity").TenantId;
        }>;
        readonly outcomes: {
            readonly succeeded: import("@omne-harness/public-contract").Codec<{
                readonly settings: readonly {
                    readonly appliesAt: string;
                    readonly consequence: string | null;
                    readonly effective: {
                        readonly source: "default" | "session" | "tenant" | null;
                        readonly value: {
                            readonly kind: "unset";
                        } | {
                            readonly kind: "set";
                            readonly value: import("@omne-harness/json-text").JsonValue;
                        };
                    };
                    readonly locked: boolean;
                    readonly outer: {
                        readonly kind: "unset";
                    } | {
                        readonly kind: "set";
                        readonly value: import("@omne-harness/json-text").JsonValue;
                    };
                    readonly own: {
                        readonly kind: "unset";
                    } | {
                        readonly kind: "set";
                        readonly value: import("@omne-harness/json-text").JsonValue;
                    };
                    readonly purpose: string;
                    readonly setting: {
                        readonly definitionId: string;
                        readonly item: string;
                        readonly providerId: string;
                    };
                    readonly title: string;
                    readonly valueSchema: import("@omne-harness/json-text").JsonValue;
                }[];
            }>;
            readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
        };
        readonly since: 33;
    };
    readonly 'set-session-setting': {
        readonly identity: 'login';
        readonly effect: 'commit';
        readonly limit: 'small';
        readonly countsAsAccess: true;
        readonly body: import("@omne-harness/public-contract").Codec<{
            readonly controlId: string;
            readonly session: string;
            readonly setting: {
                readonly definitionId: string;
                readonly item: string;
                readonly providerId: string;
            };
            readonly tenant: import("@omne-harness/legal-identity").TenantId;
            readonly value: {
                readonly kind: "unset";
            } | {
                readonly kind: "set";
                readonly value: import("@omne-harness/json-text").JsonValue;
            };
        }>;
        readonly outcomes: {
            readonly succeeded: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
            }>;
            readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
            readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
            readonly 'not-writable': import("@omne-harness/public-contract").Codec<{
                readonly reason: "locked";
            }>;
            readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
        };
        readonly since: 33;
    };
};
```

## 声明文件 `touched-rules.d.ts`

```ts
export declare const touchedFile: {
    readonly workspace: {
        readonly rule: {
            readonly kind: 'text';
        };
    };
    readonly instance: {
        readonly rule: {
            readonly kind: 'text';
        };
    };
    readonly path: {
        readonly rule: {
            readonly kind: 'text';
        };
    };
};
export declare const touchedAnswer: {
    readonly kind: 'object';
    readonly fields: {
        readonly touched: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly working: {
            rule: {
                readonly kind: 'boolean';
            };
        };
    };
};
```

## 声明文件 `user-message.d.ts`

```ts
import type { Codec } from '@omne-harness/public-contract';
import type { SessionProtocol } from './session-protocol.ts';
type SendInputBody = SessionProtocol['operations']['send-input']['body'] extends Codec<infer Body> ? Body : never;
export type UserMessage = SendInputBody['message'];
export declare function userMessageId(inputId: string): Promise<string>;
export type UserAttachment = Readonly<{
    kind: 'image' | 'voice' | 'file';
    ref: Readonly<Record<'storage' | 'key' | 'mediaType' | 'bytes' | 'digest', string>>;
}>;
export declare function userMessage(input: Readonly<{
    inputId: string;
    text: string;
    attachments: readonly UserAttachment[];
}>): Promise<UserMessage>;
export declare function userTextMessage(text: string, inputId: string): Promise<UserMessage>;
export {};
```
