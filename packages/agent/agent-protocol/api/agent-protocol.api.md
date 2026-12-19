# @omne-harness/agent-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `AgentDefinitionBody` · `agent-protocol.d.ts`
- `AgentDefinitionListingBody` · `agent-protocol.d.ts`
- `AgentProtocol` · `agent-protocol.d.ts`
- `SessionLoopBody` · `agent-protocol.d.ts`
- `SessionLoopFrame` · `agent-protocol.d.ts`
- `agentProtocol` · `agent-protocol.d.ts`

## 声明文件 `agent-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const definitionRead: {
    readonly kind: 'object';
    readonly fields: {
        readonly source: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "official",
                    "held"
                ];
            };
        };
        readonly adoption: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly owner: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly name: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly revision: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly digest: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                };
            };
        };
        readonly definition: {
            rule: {
                readonly kind: 'json';
            };
        };
        readonly runtime: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly execution: {
                        rule: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly owner: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly name: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly revision: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly digest: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                            };
                        };
                    };
                    readonly entryContract: {
                        rule: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly owner: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly name: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly revision: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly digest: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                            };
                        };
                    };
                    readonly requiredIdentities: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly capability: {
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
                    };
                    readonly modes: {
                        rule: {
                            readonly kind: 'json';
                        };
                    };
                    readonly extensions: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'json';
                            };
                        };
                    };
                    readonly initialModelSelection: {
                        readonly rule: {
                            readonly kind: 'json';
                        };
                        readonly optional: true;
                    };
                };
            };
        };
        readonly digest: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
declare const definitionListing: {
    readonly kind: 'object';
    readonly fields: {
        readonly name: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly type: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "master",
                    "non-master"
                ];
            };
        };
        readonly summary: {
            rule: {
                readonly kind: 'text';
            };
        };
    };
};
declare const sessionLoop: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "driven"
                        ];
                    };
                };
                readonly execution: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly loop: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly pin: {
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
                                                            "named"
                                                        ];
                                                    };
                                                };
                                                readonly name: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly version: {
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
                                                            "graph"
                                                        ];
                                                    };
                                                };
                                                readonly digest: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                            };
                                        }
                                    ];
                                };
                            };
                            readonly attendance: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "attended",
                                        "unattended"
                                    ];
                                };
                            };
                            readonly graph: {
                                rule: {
                                    readonly kind: 'json';
                                };
                            };
                        };
                    };
                };
                readonly revision: {
                    rule: {
                        readonly kind: 'revision';
                    };
                };
                readonly standing: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly regions: {
                                readonly rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly path: {
                                                rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                            };
                                            readonly node: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly call: {
                                                readonly rule: {
                                                    readonly kind: 'positive-integer';
                                                };
                                                readonly optional: true;
                                            };
                                            readonly walked: {
                                                rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly node: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly exit: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly route: {
                                                                rule: {
                                                                    readonly kind: 'count';
                                                                };
                                                            };
                                                            readonly times: {
                                                                rule: {
                                                                    readonly kind: 'count';
                                                                };
                                                            };
                                                            readonly max: {
                                                                readonly rule: {
                                                                    readonly kind: 'positive-integer';
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                            readonly shares: {
                                                readonly rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "unopened",
                                                            "open",
                                                            "withdrawing",
                                                            "returned",
                                                            "raised",
                                                            "withdrawn"
                                                        ];
                                                    };
                                                };
                                                readonly optional: true;
                                            };
                                        };
                                    };
                                    readonly nonempty: true;
                                };
                            };
                            readonly detached: {
                                rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly node: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly call: {
                                                rule: {
                                                    readonly kind: 'positive-integer';
                                                };
                                            };
                                            readonly reference: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'session';
                                                };
                                                readonly optional: true;
                                            };
                                        };
                                    };
                                };
                            };
                            readonly exits: {
                                rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly node: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly exit: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly to: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly times: {
                                                rule: {
                                                    readonly kind: 'count';
                                                };
                                            };
                                        };
                                    };
                                };
                            };
                        };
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
                            "undriven"
                        ];
                    };
                };
                readonly execution: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly loop: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly pin: {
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
                                                            "named"
                                                        ];
                                                    };
                                                };
                                                readonly name: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly version: {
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
                                                            "graph"
                                                        ];
                                                    };
                                                };
                                                readonly digest: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                            };
                                        }
                                    ];
                                };
                            };
                            readonly attendance: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "attended",
                                        "unattended"
                                    ];
                                };
                            };
                            readonly graph: {
                                rule: {
                                    readonly kind: 'json';
                                };
                            };
                        };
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
                            "idle"
                        ];
                    };
                };
                readonly next: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly pin: {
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
                                                            "named"
                                                        ];
                                                    };
                                                };
                                                readonly name: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly version: {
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
                                                            "graph"
                                                        ];
                                                    };
                                                };
                                                readonly digest: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                            };
                                        }
                                    ];
                                };
                            };
                            readonly graph: {
                                rule: {
                                    readonly kind: 'json';
                                };
                            };
                        };
                    };
                };
                readonly last: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly execution: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly standing: {
                                rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly exits: {
                                            rule: {
                                                readonly kind: 'array';
                                                readonly item: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly node: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly exit: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly to: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly times: {
                                                            rule: {
                                                                readonly kind: 'count';
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly shares: {
                                            rule: {
                                                readonly kind: 'array';
                                                readonly item: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly node: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly returned: {
                                                            rule: {
                                                                readonly kind: 'count';
                                                            };
                                                        };
                                                        readonly raised: {
                                                            rule: {
                                                                readonly kind: 'count';
                                                            };
                                                        };
                                                        readonly withdrawn: {
                                                            rule: {
                                                                readonly kind: 'count';
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly stopped: {
                                            rule: {
                                                readonly kind: 'array';
                                                readonly item: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly node: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly times: {
                                                            rule: {
                                                                readonly kind: 'count';
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                    };
                                };
                            };
                        };
                    };
                    readonly optional: true;
                };
            };
        }
    ];
};
declare const loopFrame: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "standing"
                        ];
                    };
                };
                readonly execution: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly revision: {
                    rule: {
                        readonly kind: 'revision';
                    };
                };
                readonly standing: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly regions: {
                                readonly rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly path: {
                                                rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                            };
                                            readonly node: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly call: {
                                                readonly rule: {
                                                    readonly kind: 'positive-integer';
                                                };
                                                readonly optional: true;
                                            };
                                            readonly walked: {
                                                rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly node: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly exit: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly route: {
                                                                rule: {
                                                                    readonly kind: 'count';
                                                                };
                                                            };
                                                            readonly times: {
                                                                rule: {
                                                                    readonly kind: 'count';
                                                                };
                                                            };
                                                            readonly max: {
                                                                readonly rule: {
                                                                    readonly kind: 'positive-integer';
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                            readonly shares: {
                                                readonly rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "unopened",
                                                            "open",
                                                            "withdrawing",
                                                            "returned",
                                                            "raised",
                                                            "withdrawn"
                                                        ];
                                                    };
                                                };
                                                readonly optional: true;
                                            };
                                        };
                                    };
                                    readonly nonempty: true;
                                };
                            };
                            readonly detached: {
                                rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly node: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly call: {
                                                rule: {
                                                    readonly kind: 'positive-integer';
                                                };
                                            };
                                            readonly reference: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'session';
                                                };
                                                readonly optional: true;
                                            };
                                        };
                                    };
                                };
                            };
                            readonly exits: {
                                rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly node: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly exit: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly to: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly times: {
                                                rule: {
                                                    readonly kind: 'count';
                                                };
                                            };
                                        };
                                    };
                                };
                            };
                        };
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
                            "changed"
                        ];
                    };
                };
            };
        }
    ];
};
export declare const agentProtocol: {
    readonly operations: {
        readonly 'read-agent-definition': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly adoption: {
                        readonly digest: string;
                        readonly name: string;
                        readonly owner: string;
                        readonly revision: string;
                    };
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly digest: string;
                    readonly runtime: {
                        readonly entryContract: {
                            readonly digest: string;
                            readonly name: string;
                            readonly owner: string;
                            readonly revision: string;
                        };
                        readonly execution: {
                            readonly digest: string;
                            readonly name: string;
                            readonly owner: string;
                            readonly revision: string;
                        };
                        readonly extensions: readonly import("@omne-harness/json-text").JsonValue[];
                        readonly initialModelSelection?: import("@omne-harness/json-text").JsonValue;
                        readonly modes: import("@omne-harness/json-text").JsonValue;
                        readonly requiredIdentities: readonly {
                            readonly capability: string;
                            readonly name: string;
                        }[];
                    };
                    readonly source: "held" | "official";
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
                readonly name: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-session-loop': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly execution: string;
                    readonly kind: "driven";
                    readonly loop: {
                        readonly attendance: "attended" | "unattended";
                        readonly graph: import("@omne-harness/json-text").JsonValue;
                        readonly pin: {
                            readonly kind: "named";
                            readonly name: string;
                            readonly version: string;
                        } | {
                            readonly digest: string;
                            readonly kind: "graph";
                        };
                    };
                    readonly revision: string;
                    readonly standing: {
                        readonly detached: readonly {
                            readonly call: number;
                            readonly node: string;
                            readonly reference: string;
                            readonly session?: string;
                        }[];
                        readonly exits: readonly {
                            readonly exit: string;
                            readonly node: string;
                            readonly times: number;
                            readonly to: string;
                        }[];
                        readonly regions: readonly {
                            readonly call?: number;
                            readonly node: string;
                            readonly path: readonly number[];
                            readonly shares?: readonly ("open" | "raised" | "returned" | "unopened" | "withdrawing" | "withdrawn")[];
                            readonly walked: readonly {
                                readonly exit: string;
                                readonly max?: number;
                                readonly node: string;
                                readonly route: number;
                                readonly times: number;
                            }[];
                        }[];
                    };
                } | {
                    readonly execution: string;
                    readonly kind: "undriven";
                    readonly loop: {
                        readonly attendance: "attended" | "unattended";
                        readonly graph: import("@omne-harness/json-text").JsonValue;
                        readonly pin: {
                            readonly kind: "named";
                            readonly name: string;
                            readonly version: string;
                        } | {
                            readonly digest: string;
                            readonly kind: "graph";
                        };
                    };
                } | {
                    readonly kind: "idle";
                    readonly last?: {
                        readonly execution: string;
                        readonly standing: {
                            readonly exits: readonly {
                                readonly exit: string;
                                readonly node: string;
                                readonly times: number;
                                readonly to: string;
                            }[];
                            readonly shares: readonly {
                                readonly node: string;
                                readonly raised: number;
                                readonly returned: number;
                                readonly withdrawn: number;
                            }[];
                            readonly stopped: readonly {
                                readonly node: string;
                                readonly times: number;
                            }[];
                        };
                    };
                    readonly next: {
                        readonly graph: import("@omne-harness/json-text").JsonValue;
                        readonly pin: {
                            readonly kind: "named";
                            readonly name: string;
                            readonly version: string;
                        } | {
                            readonly digest: string;
                            readonly kind: "graph";
                        };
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
            readonly since: 2;
        };
        readonly 'list-agent-definitions': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly definitions: readonly {
                        readonly name: string;
                        readonly summary: string;
                        readonly type: "master" | "non-master";
                    }[];
                    readonly unusable?: readonly {
                        readonly name: string;
                        readonly reason: string;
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
            readonly since: 3;
        };
    };
    readonly name: "agent";
    readonly major: 1;
    readonly observations: {
        readonly 'observe-session-loop': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly execution: string;
                readonly kind: "standing";
                readonly revision: string;
                readonly standing: {
                    readonly detached: readonly {
                        readonly call: number;
                        readonly node: string;
                        readonly reference: string;
                        readonly session?: string;
                    }[];
                    readonly exits: readonly {
                        readonly exit: string;
                        readonly node: string;
                        readonly times: number;
                        readonly to: string;
                    }[];
                    readonly regions: readonly {
                        readonly call?: number;
                        readonly node: string;
                        readonly path: readonly number[];
                        readonly shares?: readonly ("open" | "raised" | "returned" | "unopened" | "withdrawing" | "withdrawn")[];
                        readonly walked: readonly {
                            readonly exit: string;
                            readonly max?: number;
                            readonly node: string;
                            readonly route: number;
                            readonly times: number;
                        }[];
                    }[];
                };
            } | {
                readonly kind: "changed";
            }>;
            readonly ends: readonly [
            ];
            readonly since: 2;
        };
    };
};
export type AgentProtocol = typeof agentProtocol;
export type AgentDefinitionBody = RuleValue<typeof definitionRead>;
export type AgentDefinitionListingBody = RuleValue<typeof definitionListing>;
export type SessionLoopBody = RuleValue<typeof sessionLoop>;
export type SessionLoopFrame = RuleValue<typeof loopFrame>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { agentProtocol, type AgentDefinitionBody, type AgentDefinitionListingBody, type AgentProtocol, type SessionLoopBody, type SessionLoopFrame, } from './agent-protocol.ts';
```
