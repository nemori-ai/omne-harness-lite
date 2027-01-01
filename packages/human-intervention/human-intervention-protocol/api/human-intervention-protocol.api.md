# @omne-harness/human-intervention-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `HumanInterventionCardItem` · `human-intervention-protocol.d.ts`
- `HumanInterventionCardPage` · `human-intervention-protocol.d.ts`
- `HumanInterventionProtocol` · `human-intervention-protocol.d.ts`
- `HumanInterventionReplyResult` · `human-intervention-protocol.d.ts`
- `humanInterventionProtocol` · `human-intervention-protocol.d.ts`

## 声明文件 `human-intervention-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const item: {
    readonly kind: 'object';
    readonly fields: {
        readonly card: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly ref: {
                                readonly rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly request: {
                                            rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly tenantRef: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly requestId: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly cardId: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                    };
                                };
                            };
                            readonly revision: {
                                readonly rule: {
                                    readonly kind: 'revision';
                                };
                            };
                            readonly question: {
                                readonly rule: {
                                    readonly kind: 'one-of';
                                    readonly rules: readonly [
                                        {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly answerableOutside: {
                                                    readonly rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            true
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 4;
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "question"
                                                        ];
                                                    };
                                                };
                                                readonly detail: {
                                                    readonly rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly state: {
                                                                rule: {
                                                                    readonly kind: 'literal';
                                                                    readonly values: readonly [
                                                                        "given"
                                                                    ];
                                                                };
                                                            };
                                                            readonly rows: {
                                                                readonly rule: {
                                                                    readonly kind: "array";
                                                                    readonly item: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly label: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly value: {
                                                                                readonly rule: {
                                                                                    readonly kind: "one-of";
                                                                                    readonly rules: readonly [
                                                                                        {
                                                                                            readonly kind: 'text';
                                                                                        },
                                                                                        {
                                                                                            readonly kind: "array";
                                                                                            readonly item: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                            readonly nonempty: true;
                                                                                        }
                                                                                    ];
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly nonempty: true;
                                                                };
                                                            };
                                                            readonly typed: {
                                                                readonly rule: {
                                                                    readonly kind: 'object';
                                                                    readonly fields: {
                                                                        readonly kind: {
                                                                            rule: {
                                                                                readonly kind: 'text';
                                                                            };
                                                                        };
                                                                        readonly value: {
                                                                            rule: {
                                                                                readonly kind: 'text';
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "extension"
                                                        ];
                                                    };
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly answerableOutside: {
                                                    readonly rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            true
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 4;
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "release"
                                                        ];
                                                    };
                                                };
                                                readonly target: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly tool: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly command: {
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
                                                            readonly preview: {
                                                                readonly rule: {
                                                                    readonly kind: "string";
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly arguments: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly text: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly truncated: {
                                                                readonly rule: {
                                                                    readonly kind: "boolean";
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
                                                readonly origin: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly session: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly agent: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly program: {
                                                                readonly rule: {
                                                                    readonly kind: "literal";
                                                                    readonly values: readonly [
                                                                        true
                                                                    ];
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly gateTitle: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly because: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 3;
                                                };
                                                readonly gate: {
                                                    readonly rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly capabilityId: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly enforcementKey: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly basis: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                        };
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly boundTarget: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly detail: {
                                                    readonly rule: {
                                                        readonly kind: 'one-of';
                                                        readonly rules: readonly [
                                                            {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly state: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "given"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly rows: {
                                                                        readonly rule: {
                                                                            readonly kind: "array";
                                                                            readonly item: {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly label: {
                                                                                        rule: {
                                                                                            readonly kind: 'text';
                                                                                        };
                                                                                    };
                                                                                    readonly value: {
                                                                                        readonly rule: {
                                                                                            readonly kind: "one-of";
                                                                                            readonly rules: readonly [
                                                                                                {
                                                                                                    readonly kind: 'text';
                                                                                                },
                                                                                                {
                                                                                                    readonly kind: "array";
                                                                                                    readonly item: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                    readonly nonempty: true;
                                                                                                }
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                };
                                                                            };
                                                                            readonly nonempty: true;
                                                                        };
                                                                    };
                                                                    readonly typed: {
                                                                        readonly rule: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly kind: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly value: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly optional: true;
                                                                    };
                                                                };
                                                            },
                                                            {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly state: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "unavailable"
                                                                            ];
                                                                        };
                                                                    };
                                                                };
                                                            }
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly offered: {
                                                                    readonly rule: {
                                                                        readonly kind: "boolean";
                                                                    };
                                                                };
                                                                readonly lasting: {
                                                                    readonly rule: {
                                                                        readonly kind: "boolean";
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "form"
                                                        ];
                                                    };
                                                };
                                                readonly fields: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly name: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: "string";
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "text",
                                                                            "number",
                                                                            "boolean",
                                                                            "choice",
                                                                            "choices"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly values: {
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
                                                                                readonly label: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly max: number;
                                                                    };
                                                                };
                                                                readonly required: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly secret: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly nonempty: true;
                                                        readonly max: 32;
                                                    };
                                                };
                                                readonly destination: {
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
                                                                                "browser-origin"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly origin: {
                                                                        rule: {
                                                                            readonly kind: 'text';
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
                                                readonly remember: {
                                                    rule: {
                                                        readonly kind: 'boolean';
                                                    };
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        }
                                    ];
                                };
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "pending"
                                    ];
                                };
                            };
                        };
                    },
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly ref: {
                                readonly rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly request: {
                                            rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly tenantRef: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly requestId: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly cardId: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                    };
                                };
                            };
                            readonly revision: {
                                readonly rule: {
                                    readonly kind: 'revision';
                                };
                            };
                            readonly question: {
                                readonly rule: {
                                    readonly kind: 'one-of';
                                    readonly rules: readonly [
                                        {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly answerableOutside: {
                                                    readonly rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            true
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 4;
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "question"
                                                        ];
                                                    };
                                                };
                                                readonly detail: {
                                                    readonly rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly state: {
                                                                rule: {
                                                                    readonly kind: 'literal';
                                                                    readonly values: readonly [
                                                                        "given"
                                                                    ];
                                                                };
                                                            };
                                                            readonly rows: {
                                                                readonly rule: {
                                                                    readonly kind: "array";
                                                                    readonly item: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly label: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly value: {
                                                                                readonly rule: {
                                                                                    readonly kind: "one-of";
                                                                                    readonly rules: readonly [
                                                                                        {
                                                                                            readonly kind: 'text';
                                                                                        },
                                                                                        {
                                                                                            readonly kind: "array";
                                                                                            readonly item: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                            readonly nonempty: true;
                                                                                        }
                                                                                    ];
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly nonempty: true;
                                                                };
                                                            };
                                                            readonly typed: {
                                                                readonly rule: {
                                                                    readonly kind: 'object';
                                                                    readonly fields: {
                                                                        readonly kind: {
                                                                            rule: {
                                                                                readonly kind: 'text';
                                                                            };
                                                                        };
                                                                        readonly value: {
                                                                            rule: {
                                                                                readonly kind: 'text';
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "extension"
                                                        ];
                                                    };
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly answerableOutside: {
                                                    readonly rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            true
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 4;
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "release"
                                                        ];
                                                    };
                                                };
                                                readonly target: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly tool: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly command: {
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
                                                            readonly preview: {
                                                                readonly rule: {
                                                                    readonly kind: "string";
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly arguments: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly text: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly truncated: {
                                                                readonly rule: {
                                                                    readonly kind: "boolean";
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
                                                readonly origin: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly session: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly agent: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly program: {
                                                                readonly rule: {
                                                                    readonly kind: "literal";
                                                                    readonly values: readonly [
                                                                        true
                                                                    ];
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly gateTitle: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly because: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 3;
                                                };
                                                readonly gate: {
                                                    readonly rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly capabilityId: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly enforcementKey: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly basis: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                        };
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly boundTarget: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly detail: {
                                                    readonly rule: {
                                                        readonly kind: 'one-of';
                                                        readonly rules: readonly [
                                                            {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly state: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "given"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly rows: {
                                                                        readonly rule: {
                                                                            readonly kind: "array";
                                                                            readonly item: {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly label: {
                                                                                        rule: {
                                                                                            readonly kind: 'text';
                                                                                        };
                                                                                    };
                                                                                    readonly value: {
                                                                                        readonly rule: {
                                                                                            readonly kind: "one-of";
                                                                                            readonly rules: readonly [
                                                                                                {
                                                                                                    readonly kind: 'text';
                                                                                                },
                                                                                                {
                                                                                                    readonly kind: "array";
                                                                                                    readonly item: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                    readonly nonempty: true;
                                                                                                }
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                };
                                                                            };
                                                                            readonly nonempty: true;
                                                                        };
                                                                    };
                                                                    readonly typed: {
                                                                        readonly rule: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly kind: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly value: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly optional: true;
                                                                    };
                                                                };
                                                            },
                                                            {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly state: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "unavailable"
                                                                            ];
                                                                        };
                                                                    };
                                                                };
                                                            }
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly offered: {
                                                                    readonly rule: {
                                                                        readonly kind: "boolean";
                                                                    };
                                                                };
                                                                readonly lasting: {
                                                                    readonly rule: {
                                                                        readonly kind: "boolean";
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "form"
                                                        ];
                                                    };
                                                };
                                                readonly fields: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly name: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: "string";
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "text",
                                                                            "number",
                                                                            "boolean",
                                                                            "choice",
                                                                            "choices"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly values: {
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
                                                                                readonly label: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly max: number;
                                                                    };
                                                                };
                                                                readonly required: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly secret: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly nonempty: true;
                                                        readonly max: 32;
                                                    };
                                                };
                                                readonly destination: {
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
                                                                                "browser-origin"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly origin: {
                                                                        rule: {
                                                                            readonly kind: 'text';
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
                                                readonly remember: {
                                                    rule: {
                                                        readonly kind: 'boolean';
                                                    };
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        }
                                    ];
                                };
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "decided"
                                    ];
                                };
                            };
                            readonly decision: {
                                rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly ref: {
                                            rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly card: {
                                                        rule: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly request: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly tenantRef: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly requestId: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly cardId: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                            };
                                                        };
                                                    };
                                                    readonly decisionId: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly submission: {
                                                        rule: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly tenantRef: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly actorRef: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly operationId: {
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
                                        readonly reply: {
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
                                                                        "selection"
                                                                    ];
                                                                };
                                                            };
                                                            readonly optionId: {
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
                                                                        "text"
                                                                    ];
                                                                };
                                                            };
                                                            readonly text: {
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
                                                                        "decline"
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
                                                                        "form"
                                                                    ];
                                                                };
                                                            };
                                                            readonly fields: {
                                                                rule: {
                                                                    readonly kind: 'array';
                                                                    readonly item: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly name: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly value: {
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
                                                                                                            "text"
                                                                                                        ];
                                                                                                    };
                                                                                                };
                                                                                                readonly text: {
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
                                                                                                            "number"
                                                                                                        ];
                                                                                                    };
                                                                                                };
                                                                                                readonly decimal: {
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
                                                                                                            "boolean"
                                                                                                        ];
                                                                                                    };
                                                                                                };
                                                                                                readonly value: {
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
                                                                                                            "choice"
                                                                                                        ];
                                                                                                    };
                                                                                                };
                                                                                                readonly id: {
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
                                                                                                            "choices"
                                                                                                        ];
                                                                                                    };
                                                                                                };
                                                                                                readonly ids: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'array';
                                                                                                        readonly item: {
                                                                                                            readonly kind: 'text';
                                                                                                        };
                                                                                                        readonly max: number;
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
                                                                                                            "empty"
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
                                                                                                            "secret"
                                                                                                        ];
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                        }
                                                                                    ];
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly max: number;
                                                                };
                                                            };
                                                            readonly secretFields: {
                                                                rule: {
                                                                    readonly kind: 'array';
                                                                    readonly item: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                    readonly max: number;
                                                                };
                                                            };
                                                            readonly remember: {
                                                                rule: {
                                                                    readonly kind: 'boolean';
                                                                };
                                                            };
                                                        };
                                                    }
                                                ];
                                            };
                                        };
                                        readonly basisRef: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly commitReceipt: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly from: {
                                            readonly rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly kind: {
                                                        rule: {
                                                            readonly kind: 'literal';
                                                            readonly values: readonly [
                                                                "outside"
                                                            ];
                                                        };
                                                    };
                                                    readonly platform: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                };
                                            };
                                            readonly optional: true;
                                            readonly since: 4;
                                        };
                                    };
                                };
                            };
                            readonly delivery: {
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
                                                            "pending"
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
                                                            "accepted",
                                                            "superseded"
                                                        ];
                                                    };
                                                };
                                                readonly receiptRef: {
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
                    },
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly ref: {
                                readonly rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly request: {
                                            rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly tenantRef: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly requestId: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly cardId: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                    };
                                };
                            };
                            readonly revision: {
                                readonly rule: {
                                    readonly kind: 'revision';
                                };
                            };
                            readonly question: {
                                readonly rule: {
                                    readonly kind: 'one-of';
                                    readonly rules: readonly [
                                        {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly answerableOutside: {
                                                    readonly rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            true
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 4;
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "question"
                                                        ];
                                                    };
                                                };
                                                readonly detail: {
                                                    readonly rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly state: {
                                                                rule: {
                                                                    readonly kind: 'literal';
                                                                    readonly values: readonly [
                                                                        "given"
                                                                    ];
                                                                };
                                                            };
                                                            readonly rows: {
                                                                readonly rule: {
                                                                    readonly kind: "array";
                                                                    readonly item: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly label: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly value: {
                                                                                readonly rule: {
                                                                                    readonly kind: "one-of";
                                                                                    readonly rules: readonly [
                                                                                        {
                                                                                            readonly kind: 'text';
                                                                                        },
                                                                                        {
                                                                                            readonly kind: "array";
                                                                                            readonly item: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                            readonly nonempty: true;
                                                                                        }
                                                                                    ];
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly nonempty: true;
                                                                };
                                                            };
                                                            readonly typed: {
                                                                readonly rule: {
                                                                    readonly kind: 'object';
                                                                    readonly fields: {
                                                                        readonly kind: {
                                                                            rule: {
                                                                                readonly kind: 'text';
                                                                            };
                                                                        };
                                                                        readonly value: {
                                                                            rule: {
                                                                                readonly kind: 'text';
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "extension"
                                                        ];
                                                    };
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly answerableOutside: {
                                                    readonly rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            true
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 4;
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "release"
                                                        ];
                                                    };
                                                };
                                                readonly target: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly tool: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly command: {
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
                                                            readonly preview: {
                                                                readonly rule: {
                                                                    readonly kind: "string";
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly arguments: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly text: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly truncated: {
                                                                readonly rule: {
                                                                    readonly kind: "boolean";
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
                                                readonly origin: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly session: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly agent: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly program: {
                                                                readonly rule: {
                                                                    readonly kind: "literal";
                                                                    readonly values: readonly [
                                                                        true
                                                                    ];
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly gateTitle: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly because: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                    readonly optional: true;
                                                    readonly since: 3;
                                                };
                                                readonly gate: {
                                                    readonly rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly capabilityId: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly enforcementKey: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly basis: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                        };
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly boundTarget: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly detail: {
                                                    readonly rule: {
                                                        readonly kind: 'one-of';
                                                        readonly rules: readonly [
                                                            {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly state: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "given"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly rows: {
                                                                        readonly rule: {
                                                                            readonly kind: "array";
                                                                            readonly item: {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly label: {
                                                                                        rule: {
                                                                                            readonly kind: 'text';
                                                                                        };
                                                                                    };
                                                                                    readonly value: {
                                                                                        readonly rule: {
                                                                                            readonly kind: "one-of";
                                                                                            readonly rules: readonly [
                                                                                                {
                                                                                                    readonly kind: 'text';
                                                                                                },
                                                                                                {
                                                                                                    readonly kind: "array";
                                                                                                    readonly item: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                    readonly nonempty: true;
                                                                                                }
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                };
                                                                            };
                                                                            readonly nonempty: true;
                                                                        };
                                                                    };
                                                                    readonly typed: {
                                                                        readonly rule: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly kind: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly value: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly optional: true;
                                                                    };
                                                                };
                                                            },
                                                            {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly state: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "unavailable"
                                                                            ];
                                                                        };
                                                                    };
                                                                };
                                                            }
                                                        ];
                                                    };
                                                    readonly optional: true;
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly offered: {
                                                                    readonly rule: {
                                                                        readonly kind: "boolean";
                                                                    };
                                                                };
                                                                readonly lasting: {
                                                                    readonly rule: {
                                                                        readonly kind: "boolean";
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
                                                readonly cardId: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly description: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly declineConsequence: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "form"
                                                        ];
                                                    };
                                                };
                                                readonly fields: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly name: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: "string";
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "text",
                                                                            "number",
                                                                            "boolean",
                                                                            "choice",
                                                                            "choices"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly values: {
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
                                                                                readonly label: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly max: number;
                                                                    };
                                                                };
                                                                readonly required: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly secret: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly nonempty: true;
                                                        readonly max: 32;
                                                    };
                                                };
                                                readonly destination: {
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
                                                                                "browser-origin"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly origin: {
                                                                        rule: {
                                                                            readonly kind: 'text';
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
                                                readonly remember: {
                                                    rule: {
                                                        readonly kind: 'boolean';
                                                    };
                                                };
                                                readonly options: {
                                                    readonly rule: {
                                                        readonly kind: "array";
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly id: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly label: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly role: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "approve",
                                                                            "reject"
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        }
                                    ];
                                };
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "invalidated"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "cancelled",
                                        "archived",
                                        "origin-terminal",
                                        "continuity-lost"
                                    ];
                                };
                            };
                            readonly terminalEvidenceRef: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly origin: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly kind: {
                        rule: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "tool",
                                "agent-extension",
                                "admission"
                            ];
                        };
                    };
                    readonly sessionRef: {
                        readonly rule: {
                            readonly kind: 'text';
                        };
                        readonly optional: true;
                    };
                    readonly runRef: {
                        readonly rule: {
                            readonly kind: 'text';
                        };
                        readonly optional: true;
                    };
                    readonly toolCallRef: {
                        readonly rule: {
                            readonly kind: 'text';
                        };
                        readonly optional: true;
                    };
                };
            };
        };
        readonly displayContext: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly askedAt: {
            readonly rule: {
                readonly kind: 'text';
            };
            readonly optional: true;
        };
    };
};
declare const cardPage: {
    readonly kind: 'object';
    readonly fields: {
        readonly items: {
            readonly rule: {
                readonly kind: "array";
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly card: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly ref: {
                                                readonly rule: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly request: {
                                                            rule: {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly tenantRef: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                    readonly requestId: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly cardId: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                            readonly revision: {
                                                readonly rule: {
                                                    readonly kind: 'revision';
                                                };
                                            };
                                            readonly question: {
                                                readonly rule: {
                                                    readonly kind: 'one-of';
                                                    readonly rules: readonly [
                                                        {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly answerableOutside: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            true
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 4;
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "question"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly detail: {
                                                                    readonly rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly state: {
                                                                                rule: {
                                                                                    readonly kind: 'literal';
                                                                                    readonly values: readonly [
                                                                                        "given"
                                                                                    ];
                                                                                };
                                                                            };
                                                                            readonly rows: {
                                                                                readonly rule: {
                                                                                    readonly kind: "array";
                                                                                    readonly item: {
                                                                                        readonly kind: 'object';
                                                                                        readonly fields: {
                                                                                            readonly label: {
                                                                                                rule: {
                                                                                                    readonly kind: 'text';
                                                                                                };
                                                                                            };
                                                                                            readonly value: {
                                                                                                readonly rule: {
                                                                                                    readonly kind: "one-of";
                                                                                                    readonly rules: readonly [
                                                                                                        {
                                                                                                            readonly kind: 'text';
                                                                                                        },
                                                                                                        {
                                                                                                            readonly kind: "array";
                                                                                                            readonly item: {
                                                                                                                readonly kind: 'text';
                                                                                                            };
                                                                                                            readonly nonempty: true;
                                                                                                        }
                                                                                                    ];
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                    readonly nonempty: true;
                                                                                };
                                                                            };
                                                                            readonly typed: {
                                                                                readonly rule: {
                                                                                    readonly kind: 'object';
                                                                                    readonly fields: {
                                                                                        readonly kind: {
                                                                                            rule: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                        };
                                                                                        readonly value: {
                                                                                            rule: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                };
                                                                                readonly optional: true;
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "extension"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly answerableOutside: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            true
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 4;
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "release"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly target: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly tool: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly command: {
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
                                                                            readonly preview: {
                                                                                readonly rule: {
                                                                                    readonly kind: "string";
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly arguments: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly text: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly truncated: {
                                                                                readonly rule: {
                                                                                    readonly kind: "boolean";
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
                                                                readonly origin: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly session: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly agent: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly program: {
                                                                                readonly rule: {
                                                                                    readonly kind: "literal";
                                                                                    readonly values: readonly [
                                                                                        true
                                                                                    ];
                                                                                };
                                                                                readonly optional: true;
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly gateTitle: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly because: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 3;
                                                                };
                                                                readonly gate: {
                                                                    readonly rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly capabilityId: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly enforcementKey: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly basis: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly boundTarget: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly detail: {
                                                                    readonly rule: {
                                                                        readonly kind: 'one-of';
                                                                        readonly rules: readonly [
                                                                            {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly state: {
                                                                                        rule: {
                                                                                            readonly kind: 'literal';
                                                                                            readonly values: readonly [
                                                                                                "given"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly rows: {
                                                                                        readonly rule: {
                                                                                            readonly kind: "array";
                                                                                            readonly item: {
                                                                                                readonly kind: 'object';
                                                                                                readonly fields: {
                                                                                                    readonly label: {
                                                                                                        rule: {
                                                                                                            readonly kind: 'text';
                                                                                                        };
                                                                                                    };
                                                                                                    readonly value: {
                                                                                                        readonly rule: {
                                                                                                            readonly kind: "one-of";
                                                                                                            readonly rules: readonly [
                                                                                                                {
                                                                                                                    readonly kind: 'text';
                                                                                                                },
                                                                                                                {
                                                                                                                    readonly kind: "array";
                                                                                                                    readonly item: {
                                                                                                                        readonly kind: 'text';
                                                                                                                    };
                                                                                                                    readonly nonempty: true;
                                                                                                                }
                                                                                                            ];
                                                                                                        };
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                            readonly nonempty: true;
                                                                                        };
                                                                                    };
                                                                                    readonly typed: {
                                                                                        readonly rule: {
                                                                                            readonly kind: 'object';
                                                                                            readonly fields: {
                                                                                                readonly kind: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                                readonly value: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                        readonly optional: true;
                                                                                    };
                                                                                };
                                                                            },
                                                                            {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly state: {
                                                                                        rule: {
                                                                                            readonly kind: 'literal';
                                                                                            readonly values: readonly [
                                                                                                "unavailable"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                };
                                                                            }
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
                                                                                };
                                                                                readonly offered: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "boolean";
                                                                                    };
                                                                                };
                                                                                readonly lasting: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "boolean";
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "form"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly fields: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly name: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "string";
                                                                                    };
                                                                                };
                                                                                readonly kind: {
                                                                                    rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "text",
                                                                                            "number",
                                                                                            "boolean",
                                                                                            "choice",
                                                                                            "choices"
                                                                                        ];
                                                                                    };
                                                                                };
                                                                                readonly values: {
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
                                                                                                readonly label: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                        readonly max: number;
                                                                                    };
                                                                                };
                                                                                readonly required: {
                                                                                    rule: {
                                                                                        readonly kind: 'boolean';
                                                                                    };
                                                                                };
                                                                                readonly secret: {
                                                                                    rule: {
                                                                                        readonly kind: 'boolean';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly nonempty: true;
                                                                        readonly max: 32;
                                                                    };
                                                                };
                                                                readonly destination: {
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
                                                                                                "browser-origin"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly origin: {
                                                                                        rule: {
                                                                                            readonly kind: 'text';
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
                                                                readonly remember: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                            };
                                                        }
                                                    ];
                                                };
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "pending"
                                                    ];
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly ref: {
                                                readonly rule: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly request: {
                                                            rule: {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly tenantRef: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                    readonly requestId: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly cardId: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                            readonly revision: {
                                                readonly rule: {
                                                    readonly kind: 'revision';
                                                };
                                            };
                                            readonly question: {
                                                readonly rule: {
                                                    readonly kind: 'one-of';
                                                    readonly rules: readonly [
                                                        {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly answerableOutside: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            true
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 4;
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "question"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly detail: {
                                                                    readonly rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly state: {
                                                                                rule: {
                                                                                    readonly kind: 'literal';
                                                                                    readonly values: readonly [
                                                                                        "given"
                                                                                    ];
                                                                                };
                                                                            };
                                                                            readonly rows: {
                                                                                readonly rule: {
                                                                                    readonly kind: "array";
                                                                                    readonly item: {
                                                                                        readonly kind: 'object';
                                                                                        readonly fields: {
                                                                                            readonly label: {
                                                                                                rule: {
                                                                                                    readonly kind: 'text';
                                                                                                };
                                                                                            };
                                                                                            readonly value: {
                                                                                                readonly rule: {
                                                                                                    readonly kind: "one-of";
                                                                                                    readonly rules: readonly [
                                                                                                        {
                                                                                                            readonly kind: 'text';
                                                                                                        },
                                                                                                        {
                                                                                                            readonly kind: "array";
                                                                                                            readonly item: {
                                                                                                                readonly kind: 'text';
                                                                                                            };
                                                                                                            readonly nonempty: true;
                                                                                                        }
                                                                                                    ];
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                    readonly nonempty: true;
                                                                                };
                                                                            };
                                                                            readonly typed: {
                                                                                readonly rule: {
                                                                                    readonly kind: 'object';
                                                                                    readonly fields: {
                                                                                        readonly kind: {
                                                                                            rule: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                        };
                                                                                        readonly value: {
                                                                                            rule: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                };
                                                                                readonly optional: true;
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "extension"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly answerableOutside: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            true
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 4;
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "release"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly target: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly tool: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly command: {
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
                                                                            readonly preview: {
                                                                                readonly rule: {
                                                                                    readonly kind: "string";
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly arguments: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly text: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly truncated: {
                                                                                readonly rule: {
                                                                                    readonly kind: "boolean";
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
                                                                readonly origin: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly session: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly agent: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly program: {
                                                                                readonly rule: {
                                                                                    readonly kind: "literal";
                                                                                    readonly values: readonly [
                                                                                        true
                                                                                    ];
                                                                                };
                                                                                readonly optional: true;
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly gateTitle: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly because: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 3;
                                                                };
                                                                readonly gate: {
                                                                    readonly rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly capabilityId: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly enforcementKey: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly basis: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly boundTarget: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly detail: {
                                                                    readonly rule: {
                                                                        readonly kind: 'one-of';
                                                                        readonly rules: readonly [
                                                                            {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly state: {
                                                                                        rule: {
                                                                                            readonly kind: 'literal';
                                                                                            readonly values: readonly [
                                                                                                "given"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly rows: {
                                                                                        readonly rule: {
                                                                                            readonly kind: "array";
                                                                                            readonly item: {
                                                                                                readonly kind: 'object';
                                                                                                readonly fields: {
                                                                                                    readonly label: {
                                                                                                        rule: {
                                                                                                            readonly kind: 'text';
                                                                                                        };
                                                                                                    };
                                                                                                    readonly value: {
                                                                                                        readonly rule: {
                                                                                                            readonly kind: "one-of";
                                                                                                            readonly rules: readonly [
                                                                                                                {
                                                                                                                    readonly kind: 'text';
                                                                                                                },
                                                                                                                {
                                                                                                                    readonly kind: "array";
                                                                                                                    readonly item: {
                                                                                                                        readonly kind: 'text';
                                                                                                                    };
                                                                                                                    readonly nonempty: true;
                                                                                                                }
                                                                                                            ];
                                                                                                        };
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                            readonly nonempty: true;
                                                                                        };
                                                                                    };
                                                                                    readonly typed: {
                                                                                        readonly rule: {
                                                                                            readonly kind: 'object';
                                                                                            readonly fields: {
                                                                                                readonly kind: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                                readonly value: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                        readonly optional: true;
                                                                                    };
                                                                                };
                                                                            },
                                                                            {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly state: {
                                                                                        rule: {
                                                                                            readonly kind: 'literal';
                                                                                            readonly values: readonly [
                                                                                                "unavailable"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                };
                                                                            }
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
                                                                                };
                                                                                readonly offered: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "boolean";
                                                                                    };
                                                                                };
                                                                                readonly lasting: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "boolean";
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "form"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly fields: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly name: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "string";
                                                                                    };
                                                                                };
                                                                                readonly kind: {
                                                                                    rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "text",
                                                                                            "number",
                                                                                            "boolean",
                                                                                            "choice",
                                                                                            "choices"
                                                                                        ];
                                                                                    };
                                                                                };
                                                                                readonly values: {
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
                                                                                                readonly label: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                        readonly max: number;
                                                                                    };
                                                                                };
                                                                                readonly required: {
                                                                                    rule: {
                                                                                        readonly kind: 'boolean';
                                                                                    };
                                                                                };
                                                                                readonly secret: {
                                                                                    rule: {
                                                                                        readonly kind: 'boolean';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly nonempty: true;
                                                                        readonly max: 32;
                                                                    };
                                                                };
                                                                readonly destination: {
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
                                                                                                "browser-origin"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly origin: {
                                                                                        rule: {
                                                                                            readonly kind: 'text';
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
                                                                readonly remember: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                            };
                                                        }
                                                    ];
                                                };
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "decided"
                                                    ];
                                                };
                                            };
                                            readonly decision: {
                                                rule: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly ref: {
                                                            rule: {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly card: {
                                                                        rule: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly request: {
                                                                                    rule: {
                                                                                        readonly kind: 'object';
                                                                                        readonly fields: {
                                                                                            readonly tenantRef: {
                                                                                                rule: {
                                                                                                    readonly kind: 'text';
                                                                                                };
                                                                                            };
                                                                                            readonly requestId: {
                                                                                                rule: {
                                                                                                    readonly kind: 'text';
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                };
                                                                                readonly cardId: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly decisionId: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                    readonly submission: {
                                                                        rule: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly tenantRef: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly actorRef: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly operationId: {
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
                                                        readonly reply: {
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
                                                                                        "selection"
                                                                                    ];
                                                                                };
                                                                            };
                                                                            readonly optionId: {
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
                                                                                        "text"
                                                                                    ];
                                                                                };
                                                                            };
                                                                            readonly text: {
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
                                                                                        "decline"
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
                                                                                        "form"
                                                                                    ];
                                                                                };
                                                                            };
                                                                            readonly fields: {
                                                                                rule: {
                                                                                    readonly kind: 'array';
                                                                                    readonly item: {
                                                                                        readonly kind: 'object';
                                                                                        readonly fields: {
                                                                                            readonly name: {
                                                                                                rule: {
                                                                                                    readonly kind: 'text';
                                                                                                };
                                                                                            };
                                                                                            readonly value: {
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
                                                                                                                            "text"
                                                                                                                        ];
                                                                                                                    };
                                                                                                                };
                                                                                                                readonly text: {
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
                                                                                                                            "number"
                                                                                                                        ];
                                                                                                                    };
                                                                                                                };
                                                                                                                readonly decimal: {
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
                                                                                                                            "boolean"
                                                                                                                        ];
                                                                                                                    };
                                                                                                                };
                                                                                                                readonly value: {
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
                                                                                                                            "choice"
                                                                                                                        ];
                                                                                                                    };
                                                                                                                };
                                                                                                                readonly id: {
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
                                                                                                                            "choices"
                                                                                                                        ];
                                                                                                                    };
                                                                                                                };
                                                                                                                readonly ids: {
                                                                                                                    rule: {
                                                                                                                        readonly kind: 'array';
                                                                                                                        readonly item: {
                                                                                                                            readonly kind: 'text';
                                                                                                                        };
                                                                                                                        readonly max: number;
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
                                                                                                                            "empty"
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
                                                                                                                            "secret"
                                                                                                                        ];
                                                                                                                    };
                                                                                                                };
                                                                                                            };
                                                                                                        }
                                                                                                    ];
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                    readonly max: number;
                                                                                };
                                                                            };
                                                                            readonly secretFields: {
                                                                                rule: {
                                                                                    readonly kind: 'array';
                                                                                    readonly item: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                    readonly max: number;
                                                                                };
                                                                            };
                                                                            readonly remember: {
                                                                                rule: {
                                                                                    readonly kind: 'boolean';
                                                                                };
                                                                            };
                                                                        };
                                                                    }
                                                                ];
                                                            };
                                                        };
                                                        readonly basisRef: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly commitReceipt: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly from: {
                                                            readonly rule: {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly kind: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "outside"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly platform: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                };
                                                            };
                                                            readonly optional: true;
                                                            readonly since: 4;
                                                        };
                                                    };
                                                };
                                            };
                                            readonly delivery: {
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
                                                                            "pending"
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
                                                                            "accepted",
                                                                            "superseded"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly receiptRef: {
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
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly ref: {
                                                readonly rule: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly request: {
                                                            rule: {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly tenantRef: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                    readonly requestId: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly cardId: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                            readonly revision: {
                                                readonly rule: {
                                                    readonly kind: 'revision';
                                                };
                                            };
                                            readonly question: {
                                                readonly rule: {
                                                    readonly kind: 'one-of';
                                                    readonly rules: readonly [
                                                        {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly answerableOutside: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            true
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 4;
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "question"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly detail: {
                                                                    readonly rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly state: {
                                                                                rule: {
                                                                                    readonly kind: 'literal';
                                                                                    readonly values: readonly [
                                                                                        "given"
                                                                                    ];
                                                                                };
                                                                            };
                                                                            readonly rows: {
                                                                                readonly rule: {
                                                                                    readonly kind: "array";
                                                                                    readonly item: {
                                                                                        readonly kind: 'object';
                                                                                        readonly fields: {
                                                                                            readonly label: {
                                                                                                rule: {
                                                                                                    readonly kind: 'text';
                                                                                                };
                                                                                            };
                                                                                            readonly value: {
                                                                                                readonly rule: {
                                                                                                    readonly kind: "one-of";
                                                                                                    readonly rules: readonly [
                                                                                                        {
                                                                                                            readonly kind: 'text';
                                                                                                        },
                                                                                                        {
                                                                                                            readonly kind: "array";
                                                                                                            readonly item: {
                                                                                                                readonly kind: 'text';
                                                                                                            };
                                                                                                            readonly nonempty: true;
                                                                                                        }
                                                                                                    ];
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                    readonly nonempty: true;
                                                                                };
                                                                            };
                                                                            readonly typed: {
                                                                                readonly rule: {
                                                                                    readonly kind: 'object';
                                                                                    readonly fields: {
                                                                                        readonly kind: {
                                                                                            rule: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                        };
                                                                                        readonly value: {
                                                                                            rule: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                };
                                                                                readonly optional: true;
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "extension"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly answerableOutside: {
                                                                    readonly rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            true
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 4;
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "release"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly target: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly tool: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly command: {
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
                                                                            readonly preview: {
                                                                                readonly rule: {
                                                                                    readonly kind: "string";
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly arguments: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly text: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly truncated: {
                                                                                readonly rule: {
                                                                                    readonly kind: "boolean";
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
                                                                readonly origin: {
                                                                    rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly session: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly agent: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly program: {
                                                                                readonly rule: {
                                                                                    readonly kind: "literal";
                                                                                    readonly values: readonly [
                                                                                        true
                                                                                    ];
                                                                                };
                                                                                readonly optional: true;
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                                readonly gateTitle: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly because: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                    readonly optional: true;
                                                                    readonly since: 3;
                                                                };
                                                                readonly gate: {
                                                                    readonly rule: {
                                                                        readonly kind: 'object';
                                                                        readonly fields: {
                                                                            readonly capabilityId: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly enforcementKey: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                            readonly basis: {
                                                                                rule: {
                                                                                    readonly kind: 'text';
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly boundTarget: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly detail: {
                                                                    readonly rule: {
                                                                        readonly kind: 'one-of';
                                                                        readonly rules: readonly [
                                                                            {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly state: {
                                                                                        rule: {
                                                                                            readonly kind: 'literal';
                                                                                            readonly values: readonly [
                                                                                                "given"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly rows: {
                                                                                        readonly rule: {
                                                                                            readonly kind: "array";
                                                                                            readonly item: {
                                                                                                readonly kind: 'object';
                                                                                                readonly fields: {
                                                                                                    readonly label: {
                                                                                                        rule: {
                                                                                                            readonly kind: 'text';
                                                                                                        };
                                                                                                    };
                                                                                                    readonly value: {
                                                                                                        readonly rule: {
                                                                                                            readonly kind: "one-of";
                                                                                                            readonly rules: readonly [
                                                                                                                {
                                                                                                                    readonly kind: 'text';
                                                                                                                },
                                                                                                                {
                                                                                                                    readonly kind: "array";
                                                                                                                    readonly item: {
                                                                                                                        readonly kind: 'text';
                                                                                                                    };
                                                                                                                    readonly nonempty: true;
                                                                                                                }
                                                                                                            ];
                                                                                                        };
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                            readonly nonempty: true;
                                                                                        };
                                                                                    };
                                                                                    readonly typed: {
                                                                                        readonly rule: {
                                                                                            readonly kind: 'object';
                                                                                            readonly fields: {
                                                                                                readonly kind: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                                readonly value: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                        readonly optional: true;
                                                                                    };
                                                                                };
                                                                            },
                                                                            {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly state: {
                                                                                        rule: {
                                                                                            readonly kind: 'literal';
                                                                                            readonly values: readonly [
                                                                                                "unavailable"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                };
                                                                            }
                                                                        ];
                                                                    };
                                                                    readonly optional: true;
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
                                                                                };
                                                                                readonly offered: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "boolean";
                                                                                    };
                                                                                };
                                                                                readonly lasting: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "boolean";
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
                                                                readonly cardId: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly title: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly description: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly declineConsequence: {
                                                                    readonly rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "form"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly fields: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly name: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: "string";
                                                                                    };
                                                                                };
                                                                                readonly kind: {
                                                                                    rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "text",
                                                                                            "number",
                                                                                            "boolean",
                                                                                            "choice",
                                                                                            "choices"
                                                                                        ];
                                                                                    };
                                                                                };
                                                                                readonly values: {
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
                                                                                                readonly label: {
                                                                                                    rule: {
                                                                                                        readonly kind: 'text';
                                                                                                    };
                                                                                                };
                                                                                            };
                                                                                        };
                                                                                        readonly max: number;
                                                                                    };
                                                                                };
                                                                                readonly required: {
                                                                                    rule: {
                                                                                        readonly kind: 'boolean';
                                                                                    };
                                                                                };
                                                                                readonly secret: {
                                                                                    rule: {
                                                                                        readonly kind: 'boolean';
                                                                                    };
                                                                                };
                                                                            };
                                                                        };
                                                                        readonly nonempty: true;
                                                                        readonly max: 32;
                                                                    };
                                                                };
                                                                readonly destination: {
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
                                                                                                "browser-origin"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly origin: {
                                                                                        rule: {
                                                                                            readonly kind: 'text';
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
                                                                readonly remember: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly options: {
                                                                    readonly rule: {
                                                                        readonly kind: "array";
                                                                        readonly item: {
                                                                            readonly kind: 'object';
                                                                            readonly fields: {
                                                                                readonly id: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly label: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly description: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'text';
                                                                                    };
                                                                                };
                                                                                readonly role: {
                                                                                    readonly rule: {
                                                                                        readonly kind: 'literal';
                                                                                        readonly values: readonly [
                                                                                            "approve",
                                                                                            "reject"
                                                                                        ];
                                                                                    };
                                                                                    readonly optional: true;
                                                                                };
                                                                            };
                                                                        };
                                                                    };
                                                                };
                                                            };
                                                        }
                                                    ];
                                                };
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "invalidated"
                                                    ];
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "cancelled",
                                                        "archived",
                                                        "origin-terminal",
                                                        "continuity-lost"
                                                    ];
                                                };
                                            };
                                            readonly terminalEvidenceRef: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly origin: {
                            rule: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly kind: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "tool",
                                                "agent-extension",
                                                "admission"
                                            ];
                                        };
                                    };
                                    readonly sessionRef: {
                                        readonly rule: {
                                            readonly kind: 'text';
                                        };
                                        readonly optional: true;
                                    };
                                    readonly runRef: {
                                        readonly rule: {
                                            readonly kind: 'text';
                                        };
                                        readonly optional: true;
                                    };
                                    readonly toolCallRef: {
                                        readonly rule: {
                                            readonly kind: 'text';
                                        };
                                        readonly optional: true;
                                    };
                                };
                            };
                        };
                        readonly displayContext: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly askedAt: {
                            readonly rule: {
                                readonly kind: 'text';
                            };
                            readonly optional: true;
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
        readonly snapshotRef: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly completeness: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "complete",
                    "partial"
                ];
            };
        };
    };
};
declare const replyResult: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "decided"
                        ];
                    };
                };
                readonly decisionRef: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly card: {
                                rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly request: {
                                            rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly tenantRef: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly requestId: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly cardId: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                    };
                                };
                            };
                            readonly decisionId: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly submission: {
                                rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly tenantRef: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly actorRef: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly operationId: {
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
                readonly revision: {
                    rule: {
                        readonly kind: 'revision';
                    };
                };
                readonly delivery: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "pending",
                            "accepted"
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
                            "already-decided"
                        ];
                    };
                };
                readonly decision: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly ref: {
                                rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly card: {
                                            rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly request: {
                                                        rule: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly tenantRef: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly requestId: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                            };
                                                        };
                                                    };
                                                    readonly cardId: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly decisionId: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly submission: {
                                            rule: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly tenantRef: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly actorRef: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly operationId: {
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
                            readonly reply: {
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
                                                            "selection"
                                                        ];
                                                    };
                                                };
                                                readonly optionId: {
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
                                                            "text"
                                                        ];
                                                    };
                                                };
                                                readonly text: {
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
                                                            "decline"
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
                                                            "form"
                                                        ];
                                                    };
                                                };
                                                readonly fields: {
                                                    rule: {
                                                        readonly kind: 'array';
                                                        readonly item: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly name: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                                readonly value: {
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
                                                                                                "text"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly text: {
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
                                                                                                "number"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly decimal: {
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
                                                                                                "boolean"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly value: {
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
                                                                                                "choice"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly id: {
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
                                                                                                "choices"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                    readonly ids: {
                                                                                        rule: {
                                                                                            readonly kind: 'array';
                                                                                            readonly item: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                            readonly max: number;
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
                                                                                                "empty"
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
                                                                                                "secret"
                                                                                            ];
                                                                                        };
                                                                                    };
                                                                                };
                                                                            }
                                                                        ];
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly max: number;
                                                    };
                                                };
                                                readonly secretFields: {
                                                    rule: {
                                                        readonly kind: 'array';
                                                        readonly item: {
                                                            readonly kind: 'text';
                                                        };
                                                        readonly max: number;
                                                    };
                                                };
                                                readonly remember: {
                                                    rule: {
                                                        readonly kind: 'boolean';
                                                    };
                                                };
                                            };
                                        }
                                    ];
                                };
                            };
                            readonly basisRef: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly commitReceipt: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly from: {
                                readonly rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly kind: {
                                            rule: {
                                                readonly kind: 'literal';
                                                readonly values: readonly [
                                                    "outside"
                                                ];
                                            };
                                        };
                                        readonly platform: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                    };
                                };
                                readonly optional: true;
                                readonly since: 4;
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
                            "invalidated"
                        ];
                    };
                };
                readonly reason: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        }
    ];
};
export declare const humanInterventionProtocol: {
    readonly operations: {
        readonly 'list-cards': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly completeness: "complete" | "partial";
                    readonly items: readonly {
                        readonly askedAt?: string;
                        readonly card: {
                            readonly kind: "pending";
                            readonly question: {
                                readonly answerableOutside?: true;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                };
                                readonly kind: "question";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly kind: "extension";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly answerableOutside?: true;
                                readonly arguments: {
                                    readonly digest: string;
                                    readonly text: string;
                                    readonly truncated: boolean;
                                };
                                readonly because?: string;
                                readonly boundTarget?: string;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                } | {
                                    readonly state: "unavailable";
                                };
                                readonly gate?: {
                                    readonly basis: string;
                                    readonly capabilityId: string;
                                    readonly enforcementKey: string;
                                };
                                readonly gateTitle: string;
                                readonly kind: "release";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly lasting: boolean;
                                    readonly offered: boolean;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly origin: {
                                    readonly agent: string;
                                    readonly program?: true;
                                    readonly session: string;
                                };
                                readonly target: {
                                    readonly command: string | null;
                                    readonly preview: string;
                                    readonly tool: string;
                                };
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly destination: {
                                    readonly kind: "browser-origin";
                                    readonly origin: string;
                                } | null;
                                readonly fields: readonly {
                                    readonly description: string;
                                    readonly kind: "boolean" | "choice" | "choices" | "number" | "text";
                                    readonly label: string;
                                    readonly name: string;
                                    readonly required: boolean;
                                    readonly secret: boolean;
                                    readonly values: readonly {
                                        readonly id: string;
                                        readonly label: string;
                                    }[];
                                }[];
                                readonly kind: "form";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly remember: boolean;
                                readonly title: string;
                            };
                            readonly ref: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly revision: string;
                        } | {
                            readonly decision: {
                                readonly basisRef: string;
                                readonly commitReceipt: string;
                                readonly from?: {
                                    readonly kind: "outside";
                                    readonly platform: string;
                                };
                                readonly ref: {
                                    readonly card: {
                                        readonly cardId: string;
                                        readonly request: {
                                            readonly requestId: string;
                                            readonly tenantRef: string;
                                        };
                                    };
                                    readonly decisionId: string;
                                    readonly submission: {
                                        readonly actorRef: string;
                                        readonly operationId: string;
                                        readonly tenantRef: string;
                                    };
                                };
                                readonly reply: {
                                    readonly kind: "selection";
                                    readonly optionId: string;
                                } | {
                                    readonly kind: "text";
                                    readonly text: string;
                                } | {
                                    readonly kind: "decline";
                                } | {
                                    readonly fields: readonly {
                                        readonly name: string;
                                        readonly value: {
                                            readonly kind: "text";
                                            readonly text: string;
                                        } | {
                                            readonly decimal: string;
                                            readonly kind: "number";
                                        } | {
                                            readonly kind: "boolean";
                                            readonly value: boolean;
                                        } | {
                                            readonly id: string;
                                            readonly kind: "choice";
                                        } | {
                                            readonly ids: readonly string[];
                                            readonly kind: "choices";
                                        } | {
                                            readonly kind: "empty";
                                        } | {
                                            readonly kind: "secret";
                                        };
                                    }[];
                                    readonly kind: "form";
                                    readonly remember: boolean;
                                    readonly secretFields: readonly string[];
                                };
                            };
                            readonly delivery: {
                                readonly kind: "pending";
                            } | {
                                readonly kind: "accepted" | "superseded";
                                readonly receiptRef: string;
                            };
                            readonly kind: "decided";
                            readonly question: {
                                readonly answerableOutside?: true;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                };
                                readonly kind: "question";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly kind: "extension";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly answerableOutside?: true;
                                readonly arguments: {
                                    readonly digest: string;
                                    readonly text: string;
                                    readonly truncated: boolean;
                                };
                                readonly because?: string;
                                readonly boundTarget?: string;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                } | {
                                    readonly state: "unavailable";
                                };
                                readonly gate?: {
                                    readonly basis: string;
                                    readonly capabilityId: string;
                                    readonly enforcementKey: string;
                                };
                                readonly gateTitle: string;
                                readonly kind: "release";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly lasting: boolean;
                                    readonly offered: boolean;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly origin: {
                                    readonly agent: string;
                                    readonly program?: true;
                                    readonly session: string;
                                };
                                readonly target: {
                                    readonly command: string | null;
                                    readonly preview: string;
                                    readonly tool: string;
                                };
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly destination: {
                                    readonly kind: "browser-origin";
                                    readonly origin: string;
                                } | null;
                                readonly fields: readonly {
                                    readonly description: string;
                                    readonly kind: "boolean" | "choice" | "choices" | "number" | "text";
                                    readonly label: string;
                                    readonly name: string;
                                    readonly required: boolean;
                                    readonly secret: boolean;
                                    readonly values: readonly {
                                        readonly id: string;
                                        readonly label: string;
                                    }[];
                                }[];
                                readonly kind: "form";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly remember: boolean;
                                readonly title: string;
                            };
                            readonly ref: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly revision: string;
                        } | {
                            readonly kind: "invalidated";
                            readonly question: {
                                readonly answerableOutside?: true;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                };
                                readonly kind: "question";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly kind: "extension";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly answerableOutside?: true;
                                readonly arguments: {
                                    readonly digest: string;
                                    readonly text: string;
                                    readonly truncated: boolean;
                                };
                                readonly because?: string;
                                readonly boundTarget?: string;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                } | {
                                    readonly state: "unavailable";
                                };
                                readonly gate?: {
                                    readonly basis: string;
                                    readonly capabilityId: string;
                                    readonly enforcementKey: string;
                                };
                                readonly gateTitle: string;
                                readonly kind: "release";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly lasting: boolean;
                                    readonly offered: boolean;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly origin: {
                                    readonly agent: string;
                                    readonly program?: true;
                                    readonly session: string;
                                };
                                readonly target: {
                                    readonly command: string | null;
                                    readonly preview: string;
                                    readonly tool: string;
                                };
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly destination: {
                                    readonly kind: "browser-origin";
                                    readonly origin: string;
                                } | null;
                                readonly fields: readonly {
                                    readonly description: string;
                                    readonly kind: "boolean" | "choice" | "choices" | "number" | "text";
                                    readonly label: string;
                                    readonly name: string;
                                    readonly required: boolean;
                                    readonly secret: boolean;
                                    readonly values: readonly {
                                        readonly id: string;
                                        readonly label: string;
                                    }[];
                                }[];
                                readonly kind: "form";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly remember: boolean;
                                readonly title: string;
                            };
                            readonly reason: "archived" | "cancelled" | "continuity-lost" | "origin-terminal";
                            readonly ref: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly revision: string;
                            readonly terminalEvidenceRef: string;
                        };
                        readonly displayContext: string;
                        readonly origin: {
                            readonly kind: "admission" | "agent-extension" | "tool";
                            readonly runRef?: string;
                            readonly sessionRef?: string;
                            readonly toolCallRef?: string;
                        };
                    }[];
                    readonly next: string | null;
                    readonly snapshotRef: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly resource: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly cursor: string | null;
                readonly filter: {
                    readonly delivery?: "accepted" | "pending" | "superseded";
                    readonly originKind?: "admission" | "agent-extension" | "tool";
                    readonly sessionRef?: string;
                    readonly states: readonly ("decided" | "invalidated" | "pending")[];
                };
                readonly limit: number;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-card': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly item: {
                        readonly askedAt?: string;
                        readonly card: {
                            readonly kind: "pending";
                            readonly question: {
                                readonly answerableOutside?: true;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                };
                                readonly kind: "question";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly kind: "extension";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly answerableOutside?: true;
                                readonly arguments: {
                                    readonly digest: string;
                                    readonly text: string;
                                    readonly truncated: boolean;
                                };
                                readonly because?: string;
                                readonly boundTarget?: string;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                } | {
                                    readonly state: "unavailable";
                                };
                                readonly gate?: {
                                    readonly basis: string;
                                    readonly capabilityId: string;
                                    readonly enforcementKey: string;
                                };
                                readonly gateTitle: string;
                                readonly kind: "release";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly lasting: boolean;
                                    readonly offered: boolean;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly origin: {
                                    readonly agent: string;
                                    readonly program?: true;
                                    readonly session: string;
                                };
                                readonly target: {
                                    readonly command: string | null;
                                    readonly preview: string;
                                    readonly tool: string;
                                };
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly destination: {
                                    readonly kind: "browser-origin";
                                    readonly origin: string;
                                } | null;
                                readonly fields: readonly {
                                    readonly description: string;
                                    readonly kind: "boolean" | "choice" | "choices" | "number" | "text";
                                    readonly label: string;
                                    readonly name: string;
                                    readonly required: boolean;
                                    readonly secret: boolean;
                                    readonly values: readonly {
                                        readonly id: string;
                                        readonly label: string;
                                    }[];
                                }[];
                                readonly kind: "form";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly remember: boolean;
                                readonly title: string;
                            };
                            readonly ref: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly revision: string;
                        } | {
                            readonly decision: {
                                readonly basisRef: string;
                                readonly commitReceipt: string;
                                readonly from?: {
                                    readonly kind: "outside";
                                    readonly platform: string;
                                };
                                readonly ref: {
                                    readonly card: {
                                        readonly cardId: string;
                                        readonly request: {
                                            readonly requestId: string;
                                            readonly tenantRef: string;
                                        };
                                    };
                                    readonly decisionId: string;
                                    readonly submission: {
                                        readonly actorRef: string;
                                        readonly operationId: string;
                                        readonly tenantRef: string;
                                    };
                                };
                                readonly reply: {
                                    readonly kind: "selection";
                                    readonly optionId: string;
                                } | {
                                    readonly kind: "text";
                                    readonly text: string;
                                } | {
                                    readonly kind: "decline";
                                } | {
                                    readonly fields: readonly {
                                        readonly name: string;
                                        readonly value: {
                                            readonly kind: "text";
                                            readonly text: string;
                                        } | {
                                            readonly decimal: string;
                                            readonly kind: "number";
                                        } | {
                                            readonly kind: "boolean";
                                            readonly value: boolean;
                                        } | {
                                            readonly id: string;
                                            readonly kind: "choice";
                                        } | {
                                            readonly ids: readonly string[];
                                            readonly kind: "choices";
                                        } | {
                                            readonly kind: "empty";
                                        } | {
                                            readonly kind: "secret";
                                        };
                                    }[];
                                    readonly kind: "form";
                                    readonly remember: boolean;
                                    readonly secretFields: readonly string[];
                                };
                            };
                            readonly delivery: {
                                readonly kind: "pending";
                            } | {
                                readonly kind: "accepted" | "superseded";
                                readonly receiptRef: string;
                            };
                            readonly kind: "decided";
                            readonly question: {
                                readonly answerableOutside?: true;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                };
                                readonly kind: "question";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly kind: "extension";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly answerableOutside?: true;
                                readonly arguments: {
                                    readonly digest: string;
                                    readonly text: string;
                                    readonly truncated: boolean;
                                };
                                readonly because?: string;
                                readonly boundTarget?: string;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                } | {
                                    readonly state: "unavailable";
                                };
                                readonly gate?: {
                                    readonly basis: string;
                                    readonly capabilityId: string;
                                    readonly enforcementKey: string;
                                };
                                readonly gateTitle: string;
                                readonly kind: "release";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly lasting: boolean;
                                    readonly offered: boolean;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly origin: {
                                    readonly agent: string;
                                    readonly program?: true;
                                    readonly session: string;
                                };
                                readonly target: {
                                    readonly command: string | null;
                                    readonly preview: string;
                                    readonly tool: string;
                                };
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly destination: {
                                    readonly kind: "browser-origin";
                                    readonly origin: string;
                                } | null;
                                readonly fields: readonly {
                                    readonly description: string;
                                    readonly kind: "boolean" | "choice" | "choices" | "number" | "text";
                                    readonly label: string;
                                    readonly name: string;
                                    readonly required: boolean;
                                    readonly secret: boolean;
                                    readonly values: readonly {
                                        readonly id: string;
                                        readonly label: string;
                                    }[];
                                }[];
                                readonly kind: "form";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly remember: boolean;
                                readonly title: string;
                            };
                            readonly ref: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly revision: string;
                        } | {
                            readonly kind: "invalidated";
                            readonly question: {
                                readonly answerableOutside?: true;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                };
                                readonly kind: "question";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly kind: "extension";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly title: string;
                            } | {
                                readonly answerableOutside?: true;
                                readonly arguments: {
                                    readonly digest: string;
                                    readonly text: string;
                                    readonly truncated: boolean;
                                };
                                readonly because?: string;
                                readonly boundTarget?: string;
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly detail?: {
                                    readonly rows: readonly {
                                        readonly label: string;
                                        readonly value: string | readonly string[];
                                    }[];
                                    readonly state: "given";
                                    readonly typed?: {
                                        readonly kind: string;
                                        readonly value: string;
                                    };
                                } | {
                                    readonly state: "unavailable";
                                };
                                readonly gate?: {
                                    readonly basis: string;
                                    readonly capabilityId: string;
                                    readonly enforcementKey: string;
                                };
                                readonly gateTitle: string;
                                readonly kind: "release";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly lasting: boolean;
                                    readonly offered: boolean;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly origin: {
                                    readonly agent: string;
                                    readonly program?: true;
                                    readonly session: string;
                                };
                                readonly target: {
                                    readonly command: string | null;
                                    readonly preview: string;
                                    readonly tool: string;
                                };
                                readonly title: string;
                            } | {
                                readonly cardId: string;
                                readonly declineConsequence: string;
                                readonly description: string;
                                readonly destination: {
                                    readonly kind: "browser-origin";
                                    readonly origin: string;
                                } | null;
                                readonly fields: readonly {
                                    readonly description: string;
                                    readonly kind: "boolean" | "choice" | "choices" | "number" | "text";
                                    readonly label: string;
                                    readonly name: string;
                                    readonly required: boolean;
                                    readonly secret: boolean;
                                    readonly values: readonly {
                                        readonly id: string;
                                        readonly label: string;
                                    }[];
                                }[];
                                readonly kind: "form";
                                readonly options: readonly {
                                    readonly description: string;
                                    readonly id: string;
                                    readonly label: string;
                                    readonly role?: "approve" | "reject";
                                }[];
                                readonly remember: boolean;
                                readonly title: string;
                            };
                            readonly reason: "archived" | "cancelled" | "continuity-lost" | "origin-terminal";
                            readonly ref: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly revision: string;
                            readonly terminalEvidenceRef: string;
                        };
                        readonly displayContext: string;
                        readonly origin: {
                            readonly kind: "admission" | "agent-extension" | "tool";
                            readonly runRef?: string;
                            readonly sessionRef?: string;
                            readonly toolCallRef?: string;
                        };
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly resource: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly card: {
                    readonly cardId: string;
                    readonly request: {
                        readonly requestId: string;
                        readonly tenantRef: string;
                    };
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'submit-reply': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly decisionRef: {
                        readonly card: {
                            readonly cardId: string;
                            readonly request: {
                                readonly requestId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly decisionId: string;
                        readonly submission: {
                            readonly actorRef: string;
                            readonly operationId: string;
                            readonly tenantRef: string;
                        };
                    };
                    readonly delivery: "accepted" | "pending";
                    readonly kind: "decided";
                    readonly revision: string;
                } | {
                    readonly decision: {
                        readonly basisRef: string;
                        readonly commitReceipt: string;
                        readonly from?: {
                            readonly kind: "outside";
                            readonly platform: string;
                        };
                        readonly ref: {
                            readonly card: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly decisionId: string;
                            readonly submission: {
                                readonly actorRef: string;
                                readonly operationId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly reply: {
                            readonly kind: "selection";
                            readonly optionId: string;
                        } | {
                            readonly kind: "text";
                            readonly text: string;
                        } | {
                            readonly kind: "decline";
                        } | {
                            readonly fields: readonly {
                                readonly name: string;
                                readonly value: {
                                    readonly kind: "text";
                                    readonly text: string;
                                } | {
                                    readonly decimal: string;
                                    readonly kind: "number";
                                } | {
                                    readonly kind: "boolean";
                                    readonly value: boolean;
                                } | {
                                    readonly id: string;
                                    readonly kind: "choice";
                                } | {
                                    readonly ids: readonly string[];
                                    readonly kind: "choices";
                                } | {
                                    readonly kind: "empty";
                                } | {
                                    readonly kind: "secret";
                                };
                            }[];
                            readonly kind: "form";
                            readonly remember: boolean;
                            readonly secretFields: readonly string[];
                        };
                    };
                    readonly kind: "already-decided";
                } | {
                    readonly kind: "invalidated";
                    readonly reason: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason?: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly resource: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly byPerson: true;
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly card: {
                    readonly cardId: string;
                    readonly request: {
                        readonly requestId: string;
                        readonly tenantRef: string;
                    };
                };
                readonly expectedRevision: string;
                readonly reply: {
                    readonly kind: "selection";
                    readonly optionId: string;
                } | {
                    readonly kind: "text";
                    readonly text: string;
                } | {
                    readonly kind: "decline";
                };
                readonly replyId: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'query-submit-reply': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly decisionRef: {
                        readonly card: {
                            readonly cardId: string;
                            readonly request: {
                                readonly requestId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly decisionId: string;
                        readonly submission: {
                            readonly actorRef: string;
                            readonly operationId: string;
                            readonly tenantRef: string;
                        };
                    };
                    readonly delivery: "accepted" | "pending";
                    readonly kind: "decided";
                    readonly revision: string;
                } | {
                    readonly decision: {
                        readonly basisRef: string;
                        readonly commitReceipt: string;
                        readonly from?: {
                            readonly kind: "outside";
                            readonly platform: string;
                        };
                        readonly ref: {
                            readonly card: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly decisionId: string;
                            readonly submission: {
                                readonly actorRef: string;
                                readonly operationId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly reply: {
                            readonly kind: "selection";
                            readonly optionId: string;
                        } | {
                            readonly kind: "text";
                            readonly text: string;
                        } | {
                            readonly kind: "decline";
                        } | {
                            readonly fields: readonly {
                                readonly name: string;
                                readonly value: {
                                    readonly kind: "text";
                                    readonly text: string;
                                } | {
                                    readonly decimal: string;
                                    readonly kind: "number";
                                } | {
                                    readonly kind: "boolean";
                                    readonly value: boolean;
                                } | {
                                    readonly id: string;
                                    readonly kind: "choice";
                                } | {
                                    readonly ids: readonly string[];
                                    readonly kind: "choices";
                                } | {
                                    readonly kind: "empty";
                                } | {
                                    readonly kind: "secret";
                                };
                            }[];
                            readonly kind: "form";
                            readonly remember: boolean;
                            readonly secretFields: readonly string[];
                        };
                    };
                    readonly kind: "already-decided";
                } | {
                    readonly kind: "invalidated";
                    readonly reason: string;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly resource: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly unknown: true;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "small";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly card: {
                    readonly cardId: string;
                    readonly request: {
                        readonly requestId: string;
                        readonly tenantRef: string;
                    };
                };
                readonly expectedRevision: string;
                readonly reply: {
                    readonly kind: "selection";
                    readonly optionId: string;
                } | {
                    readonly kind: "text";
                    readonly text: string;
                } | {
                    readonly kind: "decline";
                };
                readonly replyId: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'submit-form': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly decisionRef: {
                        readonly card: {
                            readonly cardId: string;
                            readonly request: {
                                readonly requestId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly decisionId: string;
                        readonly submission: {
                            readonly actorRef: string;
                            readonly operationId: string;
                            readonly tenantRef: string;
                        };
                    };
                    readonly delivery: "accepted" | "pending";
                    readonly kind: "decided";
                    readonly revision: string;
                } | {
                    readonly decision: {
                        readonly basisRef: string;
                        readonly commitReceipt: string;
                        readonly from?: {
                            readonly kind: "outside";
                            readonly platform: string;
                        };
                        readonly ref: {
                            readonly card: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly decisionId: string;
                            readonly submission: {
                                readonly actorRef: string;
                                readonly operationId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly reply: {
                            readonly kind: "selection";
                            readonly optionId: string;
                        } | {
                            readonly kind: "text";
                            readonly text: string;
                        } | {
                            readonly kind: "decline";
                        } | {
                            readonly fields: readonly {
                                readonly name: string;
                                readonly value: {
                                    readonly kind: "text";
                                    readonly text: string;
                                } | {
                                    readonly decimal: string;
                                    readonly kind: "number";
                                } | {
                                    readonly kind: "boolean";
                                    readonly value: boolean;
                                } | {
                                    readonly id: string;
                                    readonly kind: "choice";
                                } | {
                                    readonly ids: readonly string[];
                                    readonly kind: "choices";
                                } | {
                                    readonly kind: "empty";
                                } | {
                                    readonly kind: "secret";
                                };
                            }[];
                            readonly kind: "form";
                            readonly remember: boolean;
                            readonly secretFields: readonly string[];
                        };
                    };
                    readonly kind: "already-decided";
                } | {
                    readonly kind: "invalidated";
                    readonly reason: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly resource: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: "login";
            readonly effect: "commit";
            readonly byPerson: true;
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly card: {
                    readonly cardId: string;
                    readonly request: {
                        readonly requestId: string;
                        readonly tenantRef: string;
                    };
                };
                readonly expectedRevision: string;
                readonly fields: readonly {
                    readonly name: string;
                    readonly value: {
                        readonly kind: "text";
                        readonly text: string;
                    } | {
                        readonly decimal: string;
                        readonly kind: "number";
                    } | {
                        readonly kind: "boolean";
                        readonly value: boolean;
                    } | {
                        readonly id: string;
                        readonly kind: "choice";
                    } | {
                        readonly ids: readonly string[];
                        readonly kind: "choices";
                    } | {
                        readonly kind: "empty";
                    };
                }[];
                readonly remember: boolean;
                readonly replyId: string;
                readonly secretFields: readonly string[];
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'query-submit-form': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly decisionRef: {
                        readonly card: {
                            readonly cardId: string;
                            readonly request: {
                                readonly requestId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly decisionId: string;
                        readonly submission: {
                            readonly actorRef: string;
                            readonly operationId: string;
                            readonly tenantRef: string;
                        };
                    };
                    readonly delivery: "accepted" | "pending";
                    readonly kind: "decided";
                    readonly revision: string;
                } | {
                    readonly decision: {
                        readonly basisRef: string;
                        readonly commitReceipt: string;
                        readonly from?: {
                            readonly kind: "outside";
                            readonly platform: string;
                        };
                        readonly ref: {
                            readonly card: {
                                readonly cardId: string;
                                readonly request: {
                                    readonly requestId: string;
                                    readonly tenantRef: string;
                                };
                            };
                            readonly decisionId: string;
                            readonly submission: {
                                readonly actorRef: string;
                                readonly operationId: string;
                                readonly tenantRef: string;
                            };
                        };
                        readonly reply: {
                            readonly kind: "selection";
                            readonly optionId: string;
                        } | {
                            readonly kind: "text";
                            readonly text: string;
                        } | {
                            readonly kind: "decline";
                        } | {
                            readonly fields: readonly {
                                readonly name: string;
                                readonly value: {
                                    readonly kind: "text";
                                    readonly text: string;
                                } | {
                                    readonly decimal: string;
                                    readonly kind: "number";
                                } | {
                                    readonly kind: "boolean";
                                    readonly value: boolean;
                                } | {
                                    readonly id: string;
                                    readonly kind: "choice";
                                } | {
                                    readonly ids: readonly string[];
                                    readonly kind: "choices";
                                } | {
                                    readonly kind: "empty";
                                } | {
                                    readonly kind: "secret";
                                };
                            }[];
                            readonly kind: "form";
                            readonly remember: boolean;
                            readonly secretFields: readonly string[];
                        };
                    };
                    readonly kind: "already-decided";
                } | {
                    readonly kind: "invalidated";
                    readonly reason: string;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly limit: number;
                    readonly resource: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly unknown: true;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: "login";
            readonly effect: "read";
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly card: {
                    readonly cardId: string;
                    readonly request: {
                        readonly requestId: string;
                        readonly tenantRef: string;
                    };
                };
                readonly expectedRevision: string;
                readonly fields: readonly {
                    readonly name: string;
                    readonly value: {
                        readonly kind: "text";
                        readonly text: string;
                    } | {
                        readonly decimal: string;
                        readonly kind: "number";
                    } | {
                        readonly kind: "boolean";
                        readonly value: boolean;
                    } | {
                        readonly id: string;
                        readonly kind: "choice";
                    } | {
                        readonly ids: readonly string[];
                        readonly kind: "choices";
                    } | {
                        readonly kind: "empty";
                    } | {
                        readonly kind: "secret";
                    };
                }[];
                readonly remember: boolean;
                readonly replyId: string;
                readonly secretFields: readonly string[];
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "human-intervention";
    readonly major: 3;
    readonly observations: {
        readonly 'observe-cards': {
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
export type HumanInterventionProtocol = typeof humanInterventionProtocol;
export type HumanInterventionCardPage = RuleValue<typeof cardPage>;
export type HumanInterventionCardItem = RuleValue<typeof item>;
export type HumanInterventionReplyResult = RuleValue<typeof replyResult>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { humanInterventionProtocol, type HumanInterventionCardItem, type HumanInterventionCardPage, type HumanInterventionProtocol, type HumanInterventionReplyResult, } from './human-intervention-protocol.ts';
```
