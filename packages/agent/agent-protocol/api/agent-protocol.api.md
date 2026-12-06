# @omne-harness/agent-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `AgentDefinitionBody` · `agent-protocol.d.ts`
- `AgentProtocol` · `agent-protocol.d.ts`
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
    };
    readonly name: "agent";
    readonly major: 1;
    readonly observations: {};
};
export type AgentProtocol = typeof agentProtocol;
export type AgentDefinitionBody = RuleValue<typeof definitionRead>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { agentProtocol, type AgentDefinitionBody, type AgentProtocol } from './agent-protocol.ts';
```
