# @omne-harness/drb-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `DrbActorBody` · `drb-protocol.d.ts`
- `DrbAttachedBody` · `drb-protocol.d.ts`
- `DrbAvailabilityBody` · `drb-protocol.d.ts`
- `DrbBody` · `drb-protocol.d.ts`
- `DrbEntryBody` · `drb-protocol.d.ts`
- `DrbFateBody` · `drb-protocol.d.ts`
- `DrbImpactBody` · `drb-protocol.d.ts`
- `DrbMemberViewBody` · `drb-protocol.d.ts`
- `DrbOperationBody` · `drb-protocol.d.ts`
- `DrbPlaceBody` · `drb-protocol.d.ts`
- `DrbProtocol` · `drb-protocol.d.ts`
- `DrbRefusalBody` · `drb-protocol.d.ts`
- `DrbRemarkBody` · `drb-protocol.d.ts`
- `DrbSeenBody` · `drb-protocol.d.ts`
- `DrbViewBody` · `drb-protocol.d.ts`
- `DrbWakingBody` · `drb-protocol.d.ts`
- `drbProtocol` · `drb-protocol.d.ts`

## 声明文件 `drb-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const actor: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "person"
                        ];
                    };
                };
                readonly principal: {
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
                            "agent"
                        ];
                    };
                };
                readonly principal: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly consumer: {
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
                            "system"
                        ];
                    };
                };
                readonly component: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        }
    ];
};
declare const drb: {
    readonly kind: 'object';
    readonly fields: {
        readonly id: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly definition: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly revision: {
                        rule: {
                            readonly kind: 'positive-integer';
                        };
                    };
                    readonly title: {
                        rule: {
                            readonly kind: 'string';
                        };
                    };
                    readonly onlyFor: {
                        readonly rule: {
                            readonly kind: 'text';
                        };
                        readonly optional: true;
                        readonly since: 6;
                    };
                    readonly purpose: {
                        rule: {
                            readonly kind: 'string';
                        };
                    };
                    readonly scope: {
                        rule: {
                            readonly kind: 'string';
                        };
                    };
                    readonly members: {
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
                                    readonly ref: {
                                        rule: {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly identity: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly scope: {
                                                    readonly rule: {
                                                        readonly kind: 'json';
                                                    };
                                                    readonly optional: true;
                                                };
                                            };
                                        };
                                    };
                                    readonly role: {
                                        rule: {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly name: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly purpose: {
                                                    rule: {
                                                        readonly kind: 'string';
                                                    };
                                                };
                                            };
                                        };
                                    };
                                };
                            };
                            readonly max: number;
                        };
                    };
                    readonly kept: {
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
                                    readonly ref: {
                                        rule: {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly kind: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly identity: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly scope: {
                                                    readonly rule: {
                                                        readonly kind: 'json';
                                                    };
                                                    readonly optional: true;
                                                };
                                            };
                                        };
                                    };
                                    readonly role: {
                                        rule: {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly name: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly purpose: {
                                                    rule: {
                                                        readonly kind: 'string';
                                                    };
                                                };
                                            };
                                        };
                                    };
                                };
                            };
                            readonly max: number;
                        };
                        readonly optional: true;
                        readonly since: 6;
                    };
                    readonly sleep: {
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
                                                    "never"
                                                ];
                                            };
                                        };
                                        readonly reason: {
                                            rule: {
                                                readonly kind: 'string';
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
                                        readonly afterMinutes: {
                                            rule: {
                                                readonly kind: 'positive-integer';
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
        readonly minted: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly createdBy: {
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
                                        "person"
                                    ];
                                };
                            };
                            readonly principal: {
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
                                        "agent"
                                    ];
                                };
                            };
                            readonly principal: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly consumer: {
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
                                        "system"
                                    ];
                                };
                            };
                            readonly component: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly derivedFrom: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly drb: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly revision: {
                                rule: {
                                    readonly kind: 'positive-integer';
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
        readonly life: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "open"
                                    ];
                                };
                            };
                            readonly sleep: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "awake",
                                        "sleeping"
                                    ];
                                };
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
                                        "released",
                                        "deleted"
                                    ];
                                };
                            };
                            readonly at: {
                                rule: {
                                    readonly kind: 'instant';
                                };
                            };
                            readonly by: {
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
                                                            "person"
                                                        ];
                                                    };
                                                };
                                                readonly principal: {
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
                                                            "agent"
                                                        ];
                                                    };
                                                };
                                                readonly principal: {
                                                    rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly consumer: {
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
                                                            "system"
                                                        ];
                                                    };
                                                };
                                                readonly component: {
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
        };
        readonly createdAt: {
            rule: {
                readonly kind: 'instant';
            };
        };
        readonly updatedAt: {
            rule: {
                readonly kind: 'instant';
            };
        };
    };
};
declare const availability: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly state: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "ready"
                        ];
                    };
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
                            "missing"
                        ];
                    };
                };
                readonly condition: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly next: {
                    rule: {
                        readonly kind: 'string';
                    };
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
                            "unavailable",
                            "basis-unavailable"
                        ];
                    };
                };
                readonly reason: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly lastKnown: {
                    readonly rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "ready",
                                        "missing",
                                        "unavailable"
                                    ];
                                };
                            };
                            readonly at: {
                                rule: {
                                    readonly kind: 'instant';
                                };
                            };
                        };
                    };
                    readonly optional: true;
                    readonly since: 3;
                };
            };
        }
    ];
};
declare const operation: {
    readonly kind: 'object';
    readonly fields: {
        readonly name: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly summary: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly parameters: {
            rule: {
                readonly kind: 'json';
            };
        };
        readonly effect: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "internal",
                    "external"
                ];
            };
        };
        readonly conditions: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'string';
                };
            };
        };
    };
};
declare const memberView: {
    readonly kind: 'object';
    readonly fields: {
        readonly member: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly id: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly ref: {
                        rule: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly kind: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly identity: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly scope: {
                                    readonly rule: {
                                        readonly kind: 'json';
                                    };
                                    readonly optional: true;
                                };
                            };
                        };
                    };
                    readonly role: {
                        rule: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly name: {
                                    rule: {
                                        readonly kind: 'text';
                                    };
                                };
                                readonly purpose: {
                                    rule: {
                                        readonly kind: 'string';
                                    };
                                };
                            };
                        };
                    };
                };
            };
        };
        readonly resolved: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "found"
                                    ];
                                };
                            };
                            readonly title: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly describe: {
                                rule: {
                                    readonly kind: 'string';
                                };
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
                                        "not-found"
                                    ];
                                };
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
                                        "basis-unavailable"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly availability: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "ready"
                                    ];
                                };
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
                                        "missing"
                                    ];
                                };
                            };
                            readonly condition: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly next: {
                                rule: {
                                    readonly kind: 'string';
                                };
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
                                        "unavailable",
                                        "basis-unavailable"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly lastKnown: {
                                readonly rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly state: {
                                            rule: {
                                                readonly kind: 'literal';
                                                readonly values: readonly [
                                                    "ready",
                                                    "missing",
                                                    "unavailable"
                                                ];
                                            };
                                        };
                                        readonly at: {
                                            rule: {
                                                readonly kind: 'instant';
                                            };
                                        };
                                    };
                                };
                                readonly optional: true;
                                readonly since: 3;
                            };
                        };
                    }
                ];
            };
        };
        readonly operations: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "supported"
                                    ];
                                };
                            };
                            readonly list: {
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
                                            readonly summary: {
                                                rule: {
                                                    readonly kind: 'string';
                                                };
                                            };
                                            readonly parameters: {
                                                rule: {
                                                    readonly kind: 'json';
                                                };
                                            };
                                            readonly effect: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "internal",
                                                        "external"
                                                    ];
                                                };
                                            };
                                            readonly conditions: {
                                                rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'string';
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
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "unsupported"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly changes: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "observable"
                                    ];
                                };
                            };
                            readonly source: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly filter: {
                                rule: {
                                    readonly kind: 'json';
                                };
                            };
                            readonly subscriptions: {
                                readonly rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly type: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly scope: {
                                                readonly rule: {
                                                    readonly kind: 'one-of';
                                                    readonly rules: readonly [
                                                        {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "all"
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
                                                                            "subject"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly equals: {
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
                                                                            "subject-prefix"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly prefix: {
                                                                    rule: {
                                                                        readonly kind: 'text';
                                                                    };
                                                                };
                                                            };
                                                        }
                                                    ];
                                                };
                                                readonly optional: true;
                                            };
                                            readonly filter: {
                                                readonly rule: {
                                                    readonly kind: 'json';
                                                };
                                                readonly optional: true;
                                            };
                                        };
                                    };
                                };
                                readonly optional: true;
                                readonly since: 3;
                            };
                            readonly standing: {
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
                                                            "watching"
                                                        ];
                                                    };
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
                                                            "interrupted"
                                                        ];
                                                    };
                                                };
                                                readonly since: {
                                                    rule: {
                                                        readonly kind: 'instant';
                                                    };
                                                };
                                                readonly reason: {
                                                    rule: {
                                                        readonly kind: 'string';
                                                    };
                                                };
                                            };
                                        }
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
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "query-only"
                                    ];
                                };
                            };
                            readonly how: {
                                rule: {
                                    readonly kind: 'string';
                                };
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
                                        "unsupported"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                    }
                ];
            };
        };
    };
};
declare const fate: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly session: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                    readonly optional: true;
                    readonly since: 5;
                };
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "waiting"
                        ];
                    };
                };
                readonly returnedFrom: {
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
            readonly kind: 'object';
            readonly fields: {
                readonly session: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                    readonly optional: true;
                    readonly since: 5;
                };
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "working"
                        ];
                    };
                };
                readonly run: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly session: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                    readonly optional: true;
                    readonly since: 5;
                };
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "ended"
                        ];
                    };
                };
                readonly outcome: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "completed",
                            "failed",
                            "cancelled"
                        ];
                    };
                };
                readonly run: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly session: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                    readonly optional: true;
                    readonly since: 5;
                };
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "settled"
                        ];
                    };
                };
                readonly by: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "cancelled",
                            "archived",
                            "frozen"
                        ];
                    };
                };
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly session: {
                    readonly rule: {
                        readonly kind: 'text';
                    };
                    readonly optional: true;
                    readonly since: 5;
                };
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "not-taken"
                        ];
                    };
                };
                readonly reason: {
                    rule: {
                        readonly kind: 'string';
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
                            "absent"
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
                            "unavailable"
                        ];
                    };
                };
                readonly reason: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
            };
        }
    ];
};
declare const entry: {
    readonly kind: 'object';
    readonly fields: {
        readonly seq: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly at: {
            rule: {
                readonly kind: 'instant';
            };
        };
        readonly by: {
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
                                        "person"
                                    ];
                                };
                            };
                            readonly principal: {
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
                                        "agent"
                                    ];
                                };
                            };
                            readonly principal: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly consumer: {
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
                                        "system"
                                    ];
                                };
                            };
                            readonly component: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly what: {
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
                                        "created",
                                        "adjusted",
                                        "derived",
                                        "slept",
                                        "woke",
                                        "released",
                                        "deleted"
                                    ];
                                };
                            };
                            readonly revision: {
                                rule: {
                                    readonly kind: 'positive-integer';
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
                                        "operation"
                                    ];
                                };
                            };
                            readonly member: {
                                rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'text';
                                    };
                                };
                            };
                            readonly operation: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly request: {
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
                            readonly intent: {
                                rule: {
                                    readonly kind: 'string';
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
                                        "call"
                                    ];
                                };
                            };
                            readonly of: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly call: {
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
                                        "no-call"
                                    ];
                                };
                            };
                            readonly of: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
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
                                        "handoff"
                                    ];
                                };
                            };
                            readonly to: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly input: {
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
                                        "used",
                                        "left"
                                    ];
                                };
                            };
                            readonly consumer: {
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
                                        "unsettled-at-release"
                                    ];
                                };
                            };
                            readonly call: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly fate: {
            readonly rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly session: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                                readonly optional: true;
                                readonly since: 5;
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "waiting"
                                    ];
                                };
                            };
                            readonly returnedFrom: {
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
                        readonly kind: 'object';
                        readonly fields: {
                            readonly session: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                                readonly optional: true;
                                readonly since: 5;
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "working"
                                    ];
                                };
                            };
                            readonly run: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    },
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly session: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                                readonly optional: true;
                                readonly since: 5;
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "ended"
                                    ];
                                };
                            };
                            readonly outcome: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "completed",
                                        "failed",
                                        "cancelled"
                                    ];
                                };
                            };
                            readonly run: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    },
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly session: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                                readonly optional: true;
                                readonly since: 5;
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "settled"
                                    ];
                                };
                            };
                            readonly by: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "cancelled",
                                        "archived",
                                        "frozen"
                                    ];
                                };
                            };
                        };
                    },
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly session: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                                readonly optional: true;
                                readonly since: 5;
                            };
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "not-taken"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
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
                                        "absent"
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
                                        "unavailable"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                    }
                ];
            };
            readonly optional: true;
            readonly since: 2;
        };
    };
};
declare const remark: {
    readonly kind: 'object';
    readonly fields: {
        readonly seq: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly at: {
            rule: {
                readonly kind: 'instant';
            };
        };
        readonly by: {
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
                                        "person"
                                    ];
                                };
                            };
                            readonly principal: {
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
                                        "agent"
                                    ];
                                };
                            };
                            readonly principal: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly consumer: {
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
                                        "system"
                                    ];
                                };
                            };
                            readonly component: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly member: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'text';
                        };
                    },
                    {
                        readonly kind: 'null';
                    }
                ];
            };
        };
        readonly words: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly request: {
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
declare const waking: {
    readonly kind: 'object';
    readonly fields: {
        readonly seq: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly at: {
            rule: {
                readonly kind: 'instant';
            };
        };
        readonly by: {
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
                                        "person"
                                    ];
                                };
                            };
                            readonly principal: {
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
                                        "agent"
                                    ];
                                };
                            };
                            readonly principal: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly consumer: {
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
                                        "system"
                                    ];
                                };
                            };
                            readonly component: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly members: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly member: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly role: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly verified: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                        readonly note: {
                            readonly rule: {
                                readonly kind: 'string';
                            };
                            readonly optional: true;
                        };
                    };
                };
            };
        };
    };
};
declare const view: {
    readonly kind: 'object';
    readonly fields: {
        readonly drb: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly id: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly definition: {
                        rule: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly revision: {
                                    rule: {
                                        readonly kind: 'positive-integer';
                                    };
                                };
                                readonly title: {
                                    rule: {
                                        readonly kind: 'string';
                                    };
                                };
                                readonly onlyFor: {
                                    readonly rule: {
                                        readonly kind: 'text';
                                    };
                                    readonly optional: true;
                                    readonly since: 6;
                                };
                                readonly purpose: {
                                    rule: {
                                        readonly kind: 'string';
                                    };
                                };
                                readonly scope: {
                                    rule: {
                                        readonly kind: 'string';
                                    };
                                };
                                readonly members: {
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
                                                readonly ref: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly kind: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly identity: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly scope: {
                                                                readonly rule: {
                                                                    readonly kind: 'json';
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly role: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly name: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly purpose: {
                                                                rule: {
                                                                    readonly kind: 'string';
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly max: number;
                                    };
                                };
                                readonly kept: {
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
                                                readonly ref: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly kind: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly identity: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly scope: {
                                                                readonly rule: {
                                                                    readonly kind: 'json';
                                                                };
                                                                readonly optional: true;
                                                            };
                                                        };
                                                    };
                                                };
                                                readonly role: {
                                                    rule: {
                                                        readonly kind: 'object';
                                                        readonly fields: {
                                                            readonly name: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly purpose: {
                                                                rule: {
                                                                    readonly kind: 'string';
                                                                };
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                        readonly max: number;
                                    };
                                    readonly optional: true;
                                    readonly since: 6;
                                };
                                readonly sleep: {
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
                                                                "never"
                                                            ];
                                                        };
                                                    };
                                                    readonly reason: {
                                                        rule: {
                                                            readonly kind: 'string';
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
                                                    readonly afterMinutes: {
                                                        rule: {
                                                            readonly kind: 'positive-integer';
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
                    readonly minted: {
                        rule: {
                            readonly kind: 'count';
                        };
                    };
                    readonly createdBy: {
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
                                                    "person"
                                                ];
                                            };
                                        };
                                        readonly principal: {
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
                                                    "agent"
                                                ];
                                            };
                                        };
                                        readonly principal: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly consumer: {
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
                                                    "system"
                                                ];
                                            };
                                        };
                                        readonly component: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                    };
                                }
                            ];
                        };
                    };
                    readonly derivedFrom: {
                        rule: {
                            readonly kind: 'one-of';
                            readonly rules: readonly [
                                {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly drb: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly revision: {
                                            rule: {
                                                readonly kind: 'positive-integer';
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
                    readonly life: {
                        rule: {
                            readonly kind: 'one-of';
                            readonly rules: readonly [
                                {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly state: {
                                            rule: {
                                                readonly kind: 'literal';
                                                readonly values: readonly [
                                                    "open"
                                                ];
                                            };
                                        };
                                        readonly sleep: {
                                            rule: {
                                                readonly kind: 'literal';
                                                readonly values: readonly [
                                                    "awake",
                                                    "sleeping"
                                                ];
                                            };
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
                                                    "released",
                                                    "deleted"
                                                ];
                                            };
                                        };
                                        readonly at: {
                                            rule: {
                                                readonly kind: 'instant';
                                            };
                                        };
                                        readonly by: {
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
                                                                        "person"
                                                                    ];
                                                                };
                                                            };
                                                            readonly principal: {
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
                                                                        "agent"
                                                                    ];
                                                                };
                                                            };
                                                            readonly principal: {
                                                                rule: {
                                                                    readonly kind: 'text';
                                                                };
                                                            };
                                                            readonly consumer: {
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
                                                                        "system"
                                                                    ];
                                                                };
                                                            };
                                                            readonly component: {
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
                    };
                    readonly createdAt: {
                        rule: {
                            readonly kind: 'instant';
                        };
                    };
                    readonly updatedAt: {
                        rule: {
                            readonly kind: 'instant';
                        };
                    };
                };
            };
        };
        readonly standing: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "awake",
                    "sleeping",
                    "released"
                ];
            };
        };
        readonly members: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly member: {
                                    rule: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly id: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly ref: {
                                                rule: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly kind: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly identity: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly scope: {
                                                            readonly rule: {
                                                                readonly kind: 'json';
                                                            };
                                                            readonly optional: true;
                                                        };
                                                    };
                                                };
                                            };
                                            readonly role: {
                                                rule: {
                                                    readonly kind: 'object';
                                                    readonly fields: {
                                                        readonly name: {
                                                            rule: {
                                                                readonly kind: 'text';
                                                            };
                                                        };
                                                        readonly purpose: {
                                                            rule: {
                                                                readonly kind: 'string';
                                                            };
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                    };
                                };
                                readonly resolved: {
                                    rule: {
                                        readonly kind: 'one-of';
                                        readonly rules: readonly [
                                            {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly state: {
                                                        rule: {
                                                            readonly kind: 'literal';
                                                            readonly values: readonly [
                                                                "found"
                                                            ];
                                                        };
                                                    };
                                                    readonly title: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                    readonly describe: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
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
                                                                "not-found"
                                                            ];
                                                        };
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
                                                                "basis-unavailable"
                                                            ];
                                                        };
                                                    };
                                                    readonly reason: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                };
                                            }
                                        ];
                                    };
                                };
                                readonly availability: {
                                    rule: {
                                        readonly kind: 'one-of';
                                        readonly rules: readonly [
                                            {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly state: {
                                                        rule: {
                                                            readonly kind: 'literal';
                                                            readonly values: readonly [
                                                                "ready"
                                                            ];
                                                        };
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
                                                                "missing"
                                                            ];
                                                        };
                                                    };
                                                    readonly condition: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                    readonly next: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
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
                                                                "unavailable",
                                                                "basis-unavailable"
                                                            ];
                                                        };
                                                    };
                                                    readonly reason: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                    readonly lastKnown: {
                                                        readonly rule: {
                                                            readonly kind: 'object';
                                                            readonly fields: {
                                                                readonly state: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "ready",
                                                                            "missing",
                                                                            "unavailable"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly at: {
                                                                    rule: {
                                                                        readonly kind: 'instant';
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly optional: true;
                                                        readonly since: 3;
                                                    };
                                                };
                                            }
                                        ];
                                    };
                                };
                                readonly operations: {
                                    rule: {
                                        readonly kind: 'one-of';
                                        readonly rules: readonly [
                                            {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly state: {
                                                        rule: {
                                                            readonly kind: 'literal';
                                                            readonly values: readonly [
                                                                "supported"
                                                            ];
                                                        };
                                                    };
                                                    readonly list: {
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
                                                                    readonly summary: {
                                                                        rule: {
                                                                            readonly kind: 'string';
                                                                        };
                                                                    };
                                                                    readonly parameters: {
                                                                        rule: {
                                                                            readonly kind: 'json';
                                                                        };
                                                                    };
                                                                    readonly effect: {
                                                                        rule: {
                                                                            readonly kind: 'literal';
                                                                            readonly values: readonly [
                                                                                "internal",
                                                                                "external"
                                                                            ];
                                                                        };
                                                                    };
                                                                    readonly conditions: {
                                                                        rule: {
                                                                            readonly kind: 'array';
                                                                            readonly item: {
                                                                                readonly kind: 'string';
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
                                                    readonly state: {
                                                        rule: {
                                                            readonly kind: 'literal';
                                                            readonly values: readonly [
                                                                "unsupported"
                                                            ];
                                                        };
                                                    };
                                                    readonly reason: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                };
                                            }
                                        ];
                                    };
                                };
                                readonly changes: {
                                    rule: {
                                        readonly kind: 'one-of';
                                        readonly rules: readonly [
                                            {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly state: {
                                                        rule: {
                                                            readonly kind: 'literal';
                                                            readonly values: readonly [
                                                                "observable"
                                                            ];
                                                        };
                                                    };
                                                    readonly source: {
                                                        rule: {
                                                            readonly kind: 'text';
                                                        };
                                                    };
                                                    readonly filter: {
                                                        rule: {
                                                            readonly kind: 'json';
                                                        };
                                                    };
                                                    readonly subscriptions: {
                                                        readonly rule: {
                                                            readonly kind: 'array';
                                                            readonly item: {
                                                                readonly kind: 'object';
                                                                readonly fields: {
                                                                    readonly type: {
                                                                        rule: {
                                                                            readonly kind: 'text';
                                                                        };
                                                                    };
                                                                    readonly scope: {
                                                                        readonly rule: {
                                                                            readonly kind: 'one-of';
                                                                            readonly rules: readonly [
                                                                                {
                                                                                    readonly kind: 'object';
                                                                                    readonly fields: {
                                                                                        readonly kind: {
                                                                                            rule: {
                                                                                                readonly kind: 'literal';
                                                                                                readonly values: readonly [
                                                                                                    "all"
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
                                                                                                    "subject"
                                                                                                ];
                                                                                            };
                                                                                        };
                                                                                        readonly equals: {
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
                                                                                                    "subject-prefix"
                                                                                                ];
                                                                                            };
                                                                                        };
                                                                                        readonly prefix: {
                                                                                            rule: {
                                                                                                readonly kind: 'text';
                                                                                            };
                                                                                        };
                                                                                    };
                                                                                }
                                                                            ];
                                                                        };
                                                                        readonly optional: true;
                                                                    };
                                                                    readonly filter: {
                                                                        readonly rule: {
                                                                            readonly kind: 'json';
                                                                        };
                                                                        readonly optional: true;
                                                                    };
                                                                };
                                                            };
                                                        };
                                                        readonly optional: true;
                                                        readonly since: 3;
                                                    };
                                                    readonly standing: {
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
                                                                                    "watching"
                                                                                ];
                                                                            };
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
                                                                                    "interrupted"
                                                                                ];
                                                                            };
                                                                        };
                                                                        readonly since: {
                                                                            rule: {
                                                                                readonly kind: 'instant';
                                                                            };
                                                                        };
                                                                        readonly reason: {
                                                                            rule: {
                                                                                readonly kind: 'string';
                                                                            };
                                                                        };
                                                                    };
                                                                }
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
                                                    readonly state: {
                                                        rule: {
                                                            readonly kind: 'literal';
                                                            readonly values: readonly [
                                                                "query-only"
                                                            ];
                                                        };
                                                    };
                                                    readonly how: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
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
                                                                "unsupported"
                                                            ];
                                                        };
                                                    };
                                                    readonly reason: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                };
                                            }
                                        ];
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
        readonly aggregate: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly ready: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly notReady: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly unknown: {
                                rule: {
                                    readonly kind: 'count';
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
        readonly users: {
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
                                        "read"
                                    ];
                                };
                            };
                            readonly value: {
                                readonly rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly ref: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly idleSince: {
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
                                        "unavailable"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly subscribers: {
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
                                        "read"
                                    ];
                                };
                            };
                            readonly value: {
                                readonly rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'text';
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
                                        "unavailable"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly follows: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly recipient: {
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
                                                        "person"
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
                                                        "session"
                                                    ];
                                                };
                                            };
                                            readonly consumer: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly member: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'array';
                                        readonly item: {
                                            readonly kind: 'text';
                                        };
                                    },
                                    {
                                        readonly kind: 'null';
                                    }
                                ];
                            };
                        };
                        readonly level: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "weak",
                                    "strong"
                                ];
                            };
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 4;
        };
        readonly recorded: {
            readonly rule: {
                readonly kind: 'count';
            };
            readonly optional: true;
            readonly since: 3;
        };
        readonly recent: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly seq: {
                            rule: {
                                readonly kind: 'count';
                            };
                        };
                        readonly at: {
                            rule: {
                                readonly kind: 'instant';
                            };
                        };
                        readonly by: {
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
                                                        "person"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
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
                                                        "agent"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly consumer: {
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
                                                        "system"
                                                    ];
                                                };
                                            };
                                            readonly component: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly what: {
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
                                                        "created",
                                                        "adjusted",
                                                        "derived",
                                                        "slept",
                                                        "woke",
                                                        "released",
                                                        "deleted"
                                                    ];
                                                };
                                            };
                                            readonly revision: {
                                                rule: {
                                                    readonly kind: 'positive-integer';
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
                                                        "operation"
                                                    ];
                                                };
                                            };
                                            readonly member: {
                                                rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                            };
                                            readonly operation: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly request: {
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
                                            readonly intent: {
                                                rule: {
                                                    readonly kind: 'string';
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
                                                        "call"
                                                    ];
                                                };
                                            };
                                            readonly of: {
                                                rule: {
                                                    readonly kind: 'count';
                                                };
                                            };
                                            readonly call: {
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
                                                        "no-call"
                                                    ];
                                                };
                                            };
                                            readonly of: {
                                                rule: {
                                                    readonly kind: 'count';
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'string';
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
                                                        "handoff"
                                                    ];
                                                };
                                            };
                                            readonly to: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly input: {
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
                                                        "used",
                                                        "left"
                                                    ];
                                                };
                                            };
                                            readonly consumer: {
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
                                                        "unsettled-at-release"
                                                    ];
                                                };
                                            };
                                            readonly call: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly fate: {
                            readonly rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "waiting"
                                                    ];
                                                };
                                            };
                                            readonly returnedFrom: {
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
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "working"
                                                    ];
                                                };
                                            };
                                            readonly run: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "ended"
                                                    ];
                                                };
                                            };
                                            readonly outcome: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "completed",
                                                        "failed",
                                                        "cancelled"
                                                    ];
                                                };
                                            };
                                            readonly run: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "settled"
                                                    ];
                                                };
                                            };
                                            readonly by: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "cancelled",
                                                        "archived",
                                                        "frozen"
                                                    ];
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "not-taken"
                                                    ];
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'string';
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
                                                        "absent"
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
                                                        "unavailable"
                                                    ];
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'string';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                            readonly optional: true;
                            readonly since: 2;
                        };
                    };
                };
            };
        };
        readonly handoffs: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly seq: {
                            rule: {
                                readonly kind: 'count';
                            };
                        };
                        readonly at: {
                            rule: {
                                readonly kind: 'instant';
                            };
                        };
                        readonly by: {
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
                                                        "person"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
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
                                                        "agent"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly consumer: {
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
                                                        "system"
                                                    ];
                                                };
                                            };
                                            readonly component: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly what: {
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
                                                        "created",
                                                        "adjusted",
                                                        "derived",
                                                        "slept",
                                                        "woke",
                                                        "released",
                                                        "deleted"
                                                    ];
                                                };
                                            };
                                            readonly revision: {
                                                rule: {
                                                    readonly kind: 'positive-integer';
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
                                                        "operation"
                                                    ];
                                                };
                                            };
                                            readonly member: {
                                                rule: {
                                                    readonly kind: 'array';
                                                    readonly item: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                            };
                                            readonly operation: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly request: {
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
                                            readonly intent: {
                                                rule: {
                                                    readonly kind: 'string';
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
                                                        "call"
                                                    ];
                                                };
                                            };
                                            readonly of: {
                                                rule: {
                                                    readonly kind: 'count';
                                                };
                                            };
                                            readonly call: {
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
                                                        "no-call"
                                                    ];
                                                };
                                            };
                                            readonly of: {
                                                rule: {
                                                    readonly kind: 'count';
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'string';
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
                                                        "handoff"
                                                    ];
                                                };
                                            };
                                            readonly to: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly input: {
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
                                                        "used",
                                                        "left"
                                                    ];
                                                };
                                            };
                                            readonly consumer: {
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
                                                        "unsettled-at-release"
                                                    ];
                                                };
                                            };
                                            readonly call: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly fate: {
                            readonly rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "waiting"
                                                    ];
                                                };
                                            };
                                            readonly returnedFrom: {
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
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "working"
                                                    ];
                                                };
                                            };
                                            readonly run: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "ended"
                                                    ];
                                                };
                                            };
                                            readonly outcome: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "completed",
                                                        "failed",
                                                        "cancelled"
                                                    ];
                                                };
                                            };
                                            readonly run: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "settled"
                                                    ];
                                                };
                                            };
                                            readonly by: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "cancelled",
                                                        "archived",
                                                        "frozen"
                                                    ];
                                                };
                                            };
                                        };
                                    },
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly session: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                                readonly optional: true;
                                                readonly since: 5;
                                            };
                                            readonly kind: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "not-taken"
                                                    ];
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'string';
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
                                                        "absent"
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
                                                        "unavailable"
                                                    ];
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'string';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                            readonly optional: true;
                            readonly since: 2;
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 2;
        };
        readonly notes: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly seq: {
                            rule: {
                                readonly kind: 'count';
                            };
                        };
                        readonly at: {
                            rule: {
                                readonly kind: 'instant';
                            };
                        };
                        readonly by: {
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
                                                        "person"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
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
                                                        "agent"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly consumer: {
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
                                                        "system"
                                                    ];
                                                };
                                            };
                                            readonly component: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly member: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'array';
                                        readonly item: {
                                            readonly kind: 'text';
                                        };
                                    },
                                    {
                                        readonly kind: 'null';
                                    }
                                ];
                            };
                        };
                        readonly words: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly request: {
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
            readonly since: 2;
        };
        readonly wakes: {
            readonly rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly seq: {
                            rule: {
                                readonly kind: 'count';
                            };
                        };
                        readonly at: {
                            rule: {
                                readonly kind: 'instant';
                            };
                        };
                        readonly by: {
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
                                                        "person"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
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
                                                        "agent"
                                                    ];
                                                };
                                            };
                                            readonly principal: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly consumer: {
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
                                                        "system"
                                                    ];
                                                };
                                            };
                                            readonly component: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                        };
                                    }
                                ];
                            };
                        };
                        readonly members: {
                            rule: {
                                readonly kind: 'array';
                                readonly item: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly member: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly role: {
                                            rule: {
                                                readonly kind: 'string';
                                            };
                                        };
                                        readonly verified: {
                                            rule: {
                                                readonly kind: 'boolean';
                                            };
                                        };
                                        readonly note: {
                                            readonly rule: {
                                                readonly kind: 'string';
                                            };
                                            readonly optional: true;
                                        };
                                    };
                                };
                            };
                        };
                    };
                };
            };
            readonly optional: true;
            readonly since: 3;
        };
        readonly pending: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly member: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly event: {
                            rule: {
                                readonly kind: 'literal';
                                readonly values: readonly [
                                    "sleep",
                                    "wake",
                                    "release",
                                    "delete"
                                ];
                            };
                        };
                        readonly since: {
                            rule: {
                                readonly kind: 'instant';
                            };
                        };
                        readonly reason: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                    };
                };
            };
        };
    };
};
declare const impact: {
    readonly kind: 'object';
    readonly fields: {
        readonly action: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "release",
                    "delete"
                ];
            };
        };
        readonly impact: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly users: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'text';
                            };
                        };
                    };
                    readonly subscribers: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'text';
                            };
                        };
                    };
                    readonly schedules: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'text';
                            };
                        };
                    };
                    readonly unsettled: {
                        rule: {
                            readonly kind: 'array';
                            readonly item: {
                                readonly kind: 'text';
                            };
                        };
                    };
                };
            };
        };
        readonly basis: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly stays: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'string';
                };
            };
        };
        readonly seenSeq: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly calls: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'text';
                };
            };
        };
    };
};
declare const seen: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "none"
                        ];
                    };
                };
                readonly emptied: {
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
                            "resource"
                        ];
                    };
                };
                readonly ref: {
                    rule: {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly kind: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly identity: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly scope: {
                                readonly rule: {
                                    readonly kind: 'json';
                                };
                                readonly optional: true;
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
                            "drb"
                        ];
                    };
                };
                readonly drb: {
                    rule: {
                        readonly kind: 'text';
                    };
                };
                readonly revision: {
                    rule: {
                        readonly kind: 'count';
                    };
                };
            };
        }
    ];
};
declare const place: {
    readonly kind: 'object';
    readonly fields: {
        readonly ref: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly kind: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly identity: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly scope: {
                        readonly rule: {
                            readonly kind: 'json';
                        };
                        readonly optional: true;
                    };
                };
            };
        };
        readonly name: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly role: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly name: {
                        rule: {
                            readonly kind: 'text';
                        };
                    };
                    readonly purpose: {
                        rule: {
                            readonly kind: 'string';
                        };
                    };
                };
            };
        };
        readonly main: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly readonly: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly writable: {
            rule: {
                readonly kind: 'boolean';
            };
        };
        readonly brought: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly drb: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly title: {
                                readonly rule: {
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
        readonly standing: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly state: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "usable"
                                    ];
                                };
                            };
                            readonly directory: {
                                rule: {
                                    readonly kind: 'string';
                                };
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
                                        "missing",
                                        "unavailable",
                                        "unread"
                                    ];
                                };
                            };
                            readonly reason: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                    }
                ];
            };
        };
    };
};
declare const attached: {
    readonly kind: 'object';
    readonly fields: {
        readonly seen: {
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
                                        "none"
                                    ];
                                };
                            };
                            readonly emptied: {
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
                                        "resource"
                                    ];
                                };
                            };
                            readonly ref: {
                                rule: {
                                    readonly kind: 'object';
                                    readonly fields: {
                                        readonly kind: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly identity: {
                                            rule: {
                                                readonly kind: 'text';
                                            };
                                        };
                                        readonly scope: {
                                            readonly rule: {
                                                readonly kind: 'json';
                                            };
                                            readonly optional: true;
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
                                        "drb"
                                    ];
                                };
                            };
                            readonly drb: {
                                rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly revision: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly drb: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly drb: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly title: {
                                readonly rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly named: {
                                rule: {
                                    readonly kind: 'boolean';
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
        readonly places: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly ref: {
                            rule: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly kind: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly identity: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly scope: {
                                        readonly rule: {
                                            readonly kind: 'json';
                                        };
                                        readonly optional: true;
                                    };
                                };
                            };
                        };
                        readonly name: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly role: {
                            rule: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly name: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly purpose: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                };
                            };
                        };
                        readonly main: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                        readonly readonly: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                        readonly writable: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                        readonly brought: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly drb: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly title: {
                                                readonly rule: {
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
                        readonly standing: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly state: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "usable"
                                                    ];
                                                };
                                            };
                                            readonly directory: {
                                                rule: {
                                                    readonly kind: 'string';
                                                };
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
                                                        "missing",
                                                        "unavailable",
                                                        "unread"
                                                    ];
                                                };
                                            };
                                            readonly reason: {
                                                rule: {
                                                    readonly kind: 'string';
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
        readonly held: {
            rule: {
                readonly kind: 'array';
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
                                readonly kind: 'string';
                            };
                        };
                        readonly directories: {
                            rule: {
                                readonly kind: 'array';
                                readonly item: {
                                    readonly kind: 'string';
                                };
                            };
                        };
                        readonly attached: {
                            rule: {
                                readonly kind: 'boolean';
                            };
                        };
                        readonly ref: {
                            readonly rule: {
                                readonly kind: 'object';
                                readonly fields: {
                                    readonly kind: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly identity: {
                                        rule: {
                                            readonly kind: 'text';
                                        };
                                    };
                                    readonly scope: {
                                        readonly rule: {
                                            readonly kind: 'json';
                                        };
                                        readonly optional: true;
                                    };
                                };
                            };
                            readonly optional: true;
                        };
                        readonly why: {
                            readonly rule: {
                                readonly kind: 'string';
                            };
                            readonly optional: true;
                        };
                        readonly instead: {
                            readonly rule: {
                                readonly kind: 'string';
                            };
                            readonly optional: true;
                        };
                    };
                };
            };
        };
    };
};
declare const refusalRule: {
    readonly kind: 'object';
    readonly fields: {
        readonly code: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly reason: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly next: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly detail: {
            readonly rule: {
                readonly kind: 'parameters';
            };
            readonly optional: true;
        };
    };
};
export declare const drbProtocol: {
    readonly operations: {
        readonly list: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly drbs: readonly {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    }[];
                    readonly more?: boolean;
                    readonly unnamed?: number;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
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
                readonly limit: number;
                readonly state: "open" | "released";
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly text: string;
                readonly unnamed?: boolean;
            }>;
        };
        readonly show: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly aggregate: {
                        readonly notReady: number;
                        readonly ready: number;
                        readonly unknown: number;
                    } | null;
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
                    readonly follows?: readonly {
                        readonly level: "strong" | "weak";
                        readonly member: readonly string[] | null;
                        readonly recipient: {
                            readonly kind: "person";
                        } | {
                            readonly consumer: string;
                            readonly kind: "session";
                        };
                    }[];
                    readonly handoffs?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly fate?: {
                            readonly kind: "waiting";
                            readonly returnedFrom: string | null;
                            readonly session?: string;
                        } | {
                            readonly kind: "working";
                            readonly run: string;
                            readonly session?: string;
                        } | {
                            readonly kind: "ended";
                            readonly outcome: "cancelled" | "completed" | "failed";
                            readonly run: string;
                            readonly session?: string;
                        } | {
                            readonly by: "archived" | "cancelled" | "frozen";
                            readonly kind: "settled";
                            readonly session?: string;
                        } | {
                            readonly kind: "not-taken";
                            readonly reason: string;
                            readonly session?: string;
                        } | {
                            readonly kind: "absent";
                        } | {
                            readonly kind: "unavailable";
                            readonly reason: string;
                        };
                        readonly seq: number;
                        readonly what: {
                            readonly kind: "adjusted" | "created" | "deleted" | "derived" | "released" | "slept" | "woke";
                            readonly revision: number;
                        } | {
                            readonly intent: string;
                            readonly kind: "operation";
                            readonly member: readonly string[];
                            readonly operation: string;
                            readonly request: string | null;
                        } | {
                            readonly call: string;
                            readonly kind: "call";
                            readonly of: number;
                        } | {
                            readonly kind: "no-call";
                            readonly of: number;
                            readonly reason: string;
                        } | {
                            readonly input: string;
                            readonly kind: "handoff";
                            readonly to: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "left" | "used";
                        } | {
                            readonly call: string;
                            readonly kind: "unsettled-at-release";
                        };
                    }[];
                    readonly members: readonly {
                        readonly availability: {
                            readonly state: "ready";
                        } | {
                            readonly condition: string;
                            readonly next: string;
                            readonly state: "missing";
                        } | {
                            readonly lastKnown?: {
                                readonly at: import("@omne-harness/utc-instant").Instant;
                                readonly state: "missing" | "ready" | "unavailable";
                            };
                            readonly reason: string;
                            readonly state: "basis-unavailable" | "unavailable";
                        };
                        readonly changes: {
                            readonly filter: import("@omne-harness/json-text").JsonValue;
                            readonly source: string;
                            readonly standing?: {
                                readonly state: "watching";
                            } | {
                                readonly reason: string;
                                readonly since: import("@omne-harness/utc-instant").Instant;
                                readonly state: "interrupted";
                            };
                            readonly state: "observable";
                            readonly subscriptions?: readonly {
                                readonly filter?: import("@omne-harness/json-text").JsonValue;
                                readonly scope?: {
                                    readonly kind: "all";
                                } | {
                                    readonly equals: string;
                                    readonly kind: "subject";
                                } | {
                                    readonly kind: "subject-prefix";
                                    readonly prefix: string;
                                };
                                readonly type: string;
                            }[];
                        } | {
                            readonly how: string;
                            readonly state: "query-only";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly member: {
                            readonly id: string;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                        };
                        readonly operations: {
                            readonly list: readonly {
                                readonly conditions: readonly string[];
                                readonly effect: "external" | "internal";
                                readonly name: string;
                                readonly parameters: import("@omne-harness/json-text").JsonValue;
                                readonly summary: string;
                            }[];
                            readonly state: "supported";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly resolved: {
                            readonly describe: string;
                            readonly state: "found";
                            readonly title: string;
                        } | {
                            readonly state: "not-found";
                        } | {
                            readonly reason: string;
                            readonly state: "basis-unavailable";
                        };
                    }[] | null;
                    readonly notes?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly member: readonly string[] | null;
                        readonly request: string | null;
                        readonly seq: number;
                        readonly words: string;
                    }[];
                    readonly pending: readonly {
                        readonly event: "delete" | "release" | "sleep" | "wake";
                        readonly member: string;
                        readonly reason: string;
                        readonly since: import("@omne-harness/utc-instant").Instant;
                    }[];
                    readonly recent: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly fate?: {
                            readonly kind: "waiting";
                            readonly returnedFrom: string | null;
                            readonly session?: string;
                        } | {
                            readonly kind: "working";
                            readonly run: string;
                            readonly session?: string;
                        } | {
                            readonly kind: "ended";
                            readonly outcome: "cancelled" | "completed" | "failed";
                            readonly run: string;
                            readonly session?: string;
                        } | {
                            readonly by: "archived" | "cancelled" | "frozen";
                            readonly kind: "settled";
                            readonly session?: string;
                        } | {
                            readonly kind: "not-taken";
                            readonly reason: string;
                            readonly session?: string;
                        } | {
                            readonly kind: "absent";
                        } | {
                            readonly kind: "unavailable";
                            readonly reason: string;
                        };
                        readonly seq: number;
                        readonly what: {
                            readonly kind: "adjusted" | "created" | "deleted" | "derived" | "released" | "slept" | "woke";
                            readonly revision: number;
                        } | {
                            readonly intent: string;
                            readonly kind: "operation";
                            readonly member: readonly string[];
                            readonly operation: string;
                            readonly request: string | null;
                        } | {
                            readonly call: string;
                            readonly kind: "call";
                            readonly of: number;
                        } | {
                            readonly kind: "no-call";
                            readonly of: number;
                            readonly reason: string;
                        } | {
                            readonly input: string;
                            readonly kind: "handoff";
                            readonly to: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "left" | "used";
                        } | {
                            readonly call: string;
                            readonly kind: "unsettled-at-release";
                        };
                    }[];
                    readonly recorded?: number;
                    readonly standing: "awake" | "released" | "sleeping";
                    readonly subscribers: {
                        readonly kind: "read";
                        readonly value: readonly string[];
                    } | {
                        readonly kind: "unavailable";
                        readonly reason: string;
                    };
                    readonly users: {
                        readonly kind: "read";
                        readonly value: readonly {
                            readonly idleSince: import("@omne-harness/utc-instant").Instant | null;
                            readonly ref: string;
                        }[];
                    } | {
                        readonly kind: "unavailable";
                        readonly reason: string;
                    };
                    readonly wakes?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly members: readonly {
                            readonly member: string;
                            readonly note?: string;
                            readonly role: string;
                            readonly verified: boolean;
                        }[];
                        readonly seq: number;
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
                readonly drb: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly history: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly entries: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly fate?: {
                            readonly kind: "waiting";
                            readonly returnedFrom: string | null;
                            readonly session?: string;
                        } | {
                            readonly kind: "working";
                            readonly run: string;
                            readonly session?: string;
                        } | {
                            readonly kind: "ended";
                            readonly outcome: "cancelled" | "completed" | "failed";
                            readonly run: string;
                            readonly session?: string;
                        } | {
                            readonly by: "archived" | "cancelled" | "frozen";
                            readonly kind: "settled";
                            readonly session?: string;
                        } | {
                            readonly kind: "not-taken";
                            readonly reason: string;
                            readonly session?: string;
                        } | {
                            readonly kind: "absent";
                        } | {
                            readonly kind: "unavailable";
                            readonly reason: string;
                        };
                        readonly seq: number;
                        readonly what: {
                            readonly kind: "adjusted" | "created" | "deleted" | "derived" | "released" | "slept" | "woke";
                            readonly revision: number;
                        } | {
                            readonly intent: string;
                            readonly kind: "operation";
                            readonly member: readonly string[];
                            readonly operation: string;
                            readonly request: string | null;
                        } | {
                            readonly call: string;
                            readonly kind: "call";
                            readonly of: number;
                        } | {
                            readonly kind: "no-call";
                            readonly of: number;
                            readonly reason: string;
                        } | {
                            readonly input: string;
                            readonly kind: "handoff";
                            readonly to: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "left" | "used";
                        } | {
                            readonly call: string;
                            readonly kind: "unsettled-at-release";
                        };
                    }[];
                    readonly more?: boolean;
                    readonly notes?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly member: readonly string[] | null;
                        readonly request: string | null;
                        readonly seq: number;
                        readonly words: string;
                    }[];
                    readonly wakes?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly members: readonly {
                            readonly member: string;
                            readonly note?: string;
                            readonly role: string;
                            readonly verified: boolean;
                        }[];
                        readonly seq: number;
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
                readonly after: number;
                readonly drb: string;
                readonly kinds?: readonly ("adjusted" | "call" | "created" | "deleted" | "derived" | "handoff" | "left" | "no-call" | "note" | "operation" | "released" | "slept" | "unsettled-at-release" | "used" | "woke")[];
                readonly limit: number;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly create: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
                    readonly members: readonly {
                        readonly availability: {
                            readonly state: "ready";
                        } | {
                            readonly condition: string;
                            readonly next: string;
                            readonly state: "missing";
                        } | {
                            readonly lastKnown?: {
                                readonly at: import("@omne-harness/utc-instant").Instant;
                                readonly state: "missing" | "ready" | "unavailable";
                            };
                            readonly reason: string;
                            readonly state: "basis-unavailable" | "unavailable";
                        };
                        readonly changes: {
                            readonly filter: import("@omne-harness/json-text").JsonValue;
                            readonly source: string;
                            readonly standing?: {
                                readonly state: "watching";
                            } | {
                                readonly reason: string;
                                readonly since: import("@omne-harness/utc-instant").Instant;
                                readonly state: "interrupted";
                            };
                            readonly state: "observable";
                            readonly subscriptions?: readonly {
                                readonly filter?: import("@omne-harness/json-text").JsonValue;
                                readonly scope?: {
                                    readonly kind: "all";
                                } | {
                                    readonly equals: string;
                                    readonly kind: "subject";
                                } | {
                                    readonly kind: "subject-prefix";
                                    readonly prefix: string;
                                };
                                readonly type: string;
                            }[];
                        } | {
                            readonly how: string;
                            readonly state: "query-only";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly member: {
                            readonly id: string;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                        };
                        readonly operations: {
                            readonly list: readonly {
                                readonly conditions: readonly string[];
                                readonly effect: "external" | "internal";
                                readonly name: string;
                                readonly parameters: import("@omne-harness/json-text").JsonValue;
                                readonly summary: string;
                            }[];
                            readonly state: "supported";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly resolved: {
                            readonly describe: string;
                            readonly state: "found";
                            readonly title: string;
                        } | {
                            readonly state: "not-found";
                        } | {
                            readonly reason: string;
                            readonly state: "basis-unavailable";
                        };
                    }[];
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
                    readonly members: readonly {
                        readonly availability: {
                            readonly state: "ready";
                        } | {
                            readonly condition: string;
                            readonly next: string;
                            readonly state: "missing";
                        } | {
                            readonly lastKnown?: {
                                readonly at: import("@omne-harness/utc-instant").Instant;
                                readonly state: "missing" | "ready" | "unavailable";
                            };
                            readonly reason: string;
                            readonly state: "basis-unavailable" | "unavailable";
                        };
                        readonly changes: {
                            readonly filter: import("@omne-harness/json-text").JsonValue;
                            readonly source: string;
                            readonly standing?: {
                                readonly state: "watching";
                            } | {
                                readonly reason: string;
                                readonly since: import("@omne-harness/utc-instant").Instant;
                                readonly state: "interrupted";
                            };
                            readonly state: "observable";
                            readonly subscriptions?: readonly {
                                readonly filter?: import("@omne-harness/json-text").JsonValue;
                                readonly scope?: {
                                    readonly kind: "all";
                                } | {
                                    readonly equals: string;
                                    readonly kind: "subject";
                                } | {
                                    readonly kind: "subject-prefix";
                                    readonly prefix: string;
                                };
                                readonly type: string;
                            }[];
                        } | {
                            readonly how: string;
                            readonly state: "query-only";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly member: {
                            readonly id: string;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                        };
                        readonly operations: {
                            readonly list: readonly {
                                readonly conditions: readonly string[];
                                readonly effect: "external" | "internal";
                                readonly name: string;
                                readonly parameters: import("@omne-harness/json-text").JsonValue;
                                readonly summary: string;
                            }[];
                            readonly state: "supported";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly resolved: {
                            readonly describe: string;
                            readonly state: "found";
                            readonly title: string;
                        } | {
                            readonly state: "not-found";
                        } | {
                            readonly reason: string;
                            readonly state: "basis-unavailable";
                        };
                    }[];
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
                readonly members: readonly {
                    readonly ref: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                    readonly role: {
                        readonly name: string;
                        readonly purpose: string;
                    };
                }[];
                readonly purpose: string;
                readonly request: string;
                readonly scope: string;
                readonly sleep?: {
                    readonly kind: "never";
                    readonly reason: string;
                } | {
                    readonly afterMinutes: number;
                    readonly kind: "idle";
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly title: string;
            }>;
        };
        readonly derive: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
                    readonly members: readonly {
                        readonly availability: {
                            readonly state: "ready";
                        } | {
                            readonly condition: string;
                            readonly next: string;
                            readonly state: "missing";
                        } | {
                            readonly lastKnown?: {
                                readonly at: import("@omne-harness/utc-instant").Instant;
                                readonly state: "missing" | "ready" | "unavailable";
                            };
                            readonly reason: string;
                            readonly state: "basis-unavailable" | "unavailable";
                        };
                        readonly changes: {
                            readonly filter: import("@omne-harness/json-text").JsonValue;
                            readonly source: string;
                            readonly standing?: {
                                readonly state: "watching";
                            } | {
                                readonly reason: string;
                                readonly since: import("@omne-harness/utc-instant").Instant;
                                readonly state: "interrupted";
                            };
                            readonly state: "observable";
                            readonly subscriptions?: readonly {
                                readonly filter?: import("@omne-harness/json-text").JsonValue;
                                readonly scope?: {
                                    readonly kind: "all";
                                } | {
                                    readonly equals: string;
                                    readonly kind: "subject";
                                } | {
                                    readonly kind: "subject-prefix";
                                    readonly prefix: string;
                                };
                                readonly type: string;
                            }[];
                        } | {
                            readonly how: string;
                            readonly state: "query-only";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly member: {
                            readonly id: string;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                        };
                        readonly operations: {
                            readonly list: readonly {
                                readonly conditions: readonly string[];
                                readonly effect: "external" | "internal";
                                readonly name: string;
                                readonly parameters: import("@omne-harness/json-text").JsonValue;
                                readonly summary: string;
                            }[];
                            readonly state: "supported";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly resolved: {
                            readonly describe: string;
                            readonly state: "found";
                            readonly title: string;
                        } | {
                            readonly state: "not-found";
                        } | {
                            readonly reason: string;
                            readonly state: "basis-unavailable";
                        };
                    }[];
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
                    readonly members: readonly {
                        readonly availability: {
                            readonly state: "ready";
                        } | {
                            readonly condition: string;
                            readonly next: string;
                            readonly state: "missing";
                        } | {
                            readonly lastKnown?: {
                                readonly at: import("@omne-harness/utc-instant").Instant;
                                readonly state: "missing" | "ready" | "unavailable";
                            };
                            readonly reason: string;
                            readonly state: "basis-unavailable" | "unavailable";
                        };
                        readonly changes: {
                            readonly filter: import("@omne-harness/json-text").JsonValue;
                            readonly source: string;
                            readonly standing?: {
                                readonly state: "watching";
                            } | {
                                readonly reason: string;
                                readonly since: import("@omne-harness/utc-instant").Instant;
                                readonly state: "interrupted";
                            };
                            readonly state: "observable";
                            readonly subscriptions?: readonly {
                                readonly filter?: import("@omne-harness/json-text").JsonValue;
                                readonly scope?: {
                                    readonly kind: "all";
                                } | {
                                    readonly equals: string;
                                    readonly kind: "subject";
                                } | {
                                    readonly kind: "subject-prefix";
                                    readonly prefix: string;
                                };
                                readonly type: string;
                            }[];
                        } | {
                            readonly how: string;
                            readonly state: "query-only";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly member: {
                            readonly id: string;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                        };
                        readonly operations: {
                            readonly list: readonly {
                                readonly conditions: readonly string[];
                                readonly effect: "external" | "internal";
                                readonly name: string;
                                readonly parameters: import("@omne-harness/json-text").JsonValue;
                                readonly summary: string;
                            }[];
                            readonly state: "supported";
                        } | {
                            readonly reason: string;
                            readonly state: "unsupported";
                        };
                        readonly resolved: {
                            readonly describe: string;
                            readonly state: "found";
                            readonly title: string;
                        } | {
                            readonly state: "not-found";
                        } | {
                            readonly reason: string;
                            readonly state: "basis-unavailable";
                        };
                    }[];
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
                readonly add: readonly {
                    readonly ref: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                    readonly role: {
                        readonly name: string;
                        readonly purpose: string;
                    };
                }[];
                readonly from: string;
                readonly keep: readonly {
                    readonly member: string;
                    readonly ref?: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                    readonly role?: {
                        readonly name: string;
                        readonly purpose: string;
                    };
                }[];
                readonly purpose: string;
                readonly reference: boolean;
                readonly request: string;
                readonly scope: string;
                readonly sleep?: {
                    readonly kind: "never";
                    readonly reason: string;
                } | {
                    readonly afterMinutes: number;
                    readonly kind: "idle";
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly title: string;
            }>;
        };
        readonly adjust: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly added: readonly string[];
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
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
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly change: {
                    readonly add?: readonly {
                        readonly at?: number;
                        readonly ref: {
                            readonly identity: string;
                            readonly kind: string;
                            readonly scope?: import("@omne-harness/json-text").JsonValue;
                        };
                        readonly role: {
                            readonly name: string;
                            readonly purpose: string;
                        };
                    }[];
                    readonly move?: readonly {
                        readonly id: string;
                        readonly to: number;
                    }[];
                    readonly purpose?: string;
                    readonly readonly?: readonly {
                        readonly id: string;
                        readonly readonly: boolean;
                    }[];
                    readonly remove?: readonly string[];
                    readonly roles?: readonly {
                        readonly id: string;
                        readonly role: {
                            readonly name: string;
                            readonly purpose: string;
                        };
                    }[];
                    readonly scope?: string;
                    readonly sleep?: {
                        readonly kind: "never";
                        readonly reason: string;
                    } | {
                        readonly afterMinutes: number;
                        readonly kind: "idle";
                    };
                    readonly title?: string;
                };
                readonly drb: string;
                readonly expected: number;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly use: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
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
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly drb: string;
                readonly frees?: readonly string[];
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly leave: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly left: string | null;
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
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly frees?: readonly string[];
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly subscribe: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly following?: number;
                    readonly waiting?: readonly string[];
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
                readonly consumer: string;
                readonly drb: string;
                readonly filter: import("@omne-harness/json-text").JsonValue | null;
                readonly member?: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly unsubscribe: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly following?: number;
                    readonly waiting?: readonly string[];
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
                readonly consumer: string;
                readonly drb: string;
                readonly member?: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly follow: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly following?: number;
                    readonly waiting?: readonly string[];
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
            readonly since: 4;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly drb: string;
                readonly member?: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly unfollow: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly following?: number;
                    readonly waiting?: readonly string[];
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
            readonly since: 4;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly drb: string;
                readonly member?: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly handoff: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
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
                readonly drb: string;
                readonly request: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly to: string;
                readonly words: string;
            }>;
        };
        readonly note: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly seq: number;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly seq: number;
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
            readonly since: 2;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly drb: string;
                readonly member: string | null;
                readonly request: string | null;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly words: string;
            }>;
        };
        readonly do: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly call: string | null;
                    readonly result: import("@omne-harness/json-text").JsonValue;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly call: string | null;
                    readonly result: import("@omne-harness/json-text").JsonValue;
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
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly drb: string;
                readonly input: import("@omne-harness/json-text").JsonValue;
                readonly operation: string;
                readonly request: string | null;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly attached: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly along: readonly string[];
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly changed: boolean;
                    readonly freed: readonly string[];
                    readonly still: readonly {
                        readonly instead?: string;
                        readonly mark: string;
                        readonly marked: string;
                        readonly place: string;
                        readonly why?: string;
                    }[];
                    readonly unfinished: readonly string[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 6;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly attach: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly along: readonly string[];
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly changed: boolean;
                    readonly freed: readonly string[];
                    readonly still: readonly {
                        readonly instead?: string;
                        readonly mark: string;
                        readonly marked: string;
                        readonly place: string;
                        readonly why?: string;
                    }[];
                    readonly unfinished: readonly string[];
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "changed";
                } | {
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "shared";
                    readonly sessions: readonly string[];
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
            readonly since: 6;
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly frees?: readonly string[];
                readonly readonly: boolean;
                readonly seen: {
                    readonly emptied: boolean;
                    readonly kind: "none";
                } | {
                    readonly kind: "resource";
                    readonly ref: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                } | {
                    readonly drb: string;
                    readonly kind: "drb";
                    readonly revision: number;
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly way?: "copy" | "together";
                readonly what: {
                    readonly identity: string;
                    readonly kind: string;
                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                };
            }>;
        };
        readonly detach: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly along: readonly string[];
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly changed: boolean;
                    readonly freed: readonly string[];
                    readonly still: readonly {
                        readonly instead?: string;
                        readonly mark: string;
                        readonly marked: string;
                        readonly place: string;
                        readonly why?: string;
                    }[];
                    readonly unfinished: readonly string[];
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "changed";
                } | {
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "shared";
                    readonly sessions: readonly string[];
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
            readonly since: 6;
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly frees?: readonly string[];
                readonly seen: {
                    readonly emptied: boolean;
                    readonly kind: "none";
                } | {
                    readonly kind: "resource";
                    readonly ref: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                } | {
                    readonly drb: string;
                    readonly kind: "drb";
                    readonly revision: number;
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly way?: "copy" | "together";
                readonly what: {
                    readonly identity: string;
                    readonly kind: string;
                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                };
            }>;
        };
        readonly 'make-main': {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly along: readonly string[];
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly changed: boolean;
                    readonly freed: readonly string[];
                    readonly still: readonly {
                        readonly instead?: string;
                        readonly mark: string;
                        readonly marked: string;
                        readonly place: string;
                        readonly why?: string;
                    }[];
                    readonly unfinished: readonly string[];
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "changed";
                } | {
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "shared";
                    readonly sessions: readonly string[];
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
            readonly since: 6;
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly frees?: readonly string[];
                readonly seen: {
                    readonly emptied: boolean;
                    readonly kind: "none";
                } | {
                    readonly kind: "resource";
                    readonly ref: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                } | {
                    readonly drb: string;
                    readonly kind: "drb";
                    readonly revision: number;
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly way?: "copy" | "together";
                readonly what: {
                    readonly identity: string;
                    readonly kind: string;
                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                };
            }>;
        };
        readonly replace: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly along: readonly string[];
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly changed: boolean;
                    readonly freed: readonly string[];
                    readonly still: readonly {
                        readonly instead?: string;
                        readonly mark: string;
                        readonly marked: string;
                        readonly place: string;
                        readonly why?: string;
                    }[];
                    readonly unfinished: readonly string[];
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "changed";
                } | {
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "shared";
                    readonly sessions: readonly string[];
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
            readonly since: 6;
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly frees?: readonly string[];
                readonly readonly: boolean;
                readonly seen: {
                    readonly emptied: boolean;
                    readonly kind: "none";
                } | {
                    readonly kind: "resource";
                    readonly ref: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                } | {
                    readonly drb: string;
                    readonly kind: "drb";
                    readonly revision: number;
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly way?: "copy" | "together";
                readonly what: {
                    readonly identity: string;
                    readonly kind: string;
                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                };
            }>;
        };
        readonly 'set-read-only': {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly along: readonly string[];
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly changed: boolean;
                    readonly freed: readonly string[];
                    readonly still: readonly {
                        readonly instead?: string;
                        readonly mark: string;
                        readonly marked: string;
                        readonly place: string;
                        readonly why?: string;
                    }[];
                    readonly unfinished: readonly string[];
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "changed";
                } | {
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "shared";
                    readonly sessions: readonly string[];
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
            readonly since: 6;
            readonly byPerson: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly frees?: readonly string[];
                readonly readonly: boolean;
                readonly seen: {
                    readonly emptied: boolean;
                    readonly kind: "none";
                } | {
                    readonly kind: "resource";
                    readonly ref: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                } | {
                    readonly drb: string;
                    readonly kind: "drb";
                    readonly revision: number;
                };
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly way?: "copy" | "together";
                readonly what: {
                    readonly identity: string;
                    readonly kind: string;
                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                };
            }>;
        };
        readonly 'for-new-session': {
            readonly outcomes: {
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly drb: string;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly drb: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly places?: readonly {
                        readonly at: number;
                        readonly code: string;
                        readonly next: string;
                        readonly reason: string;
                    }[];
                    readonly reason: string;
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
            readonly since: 6;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly createCallId: string;
                readonly places: readonly {
                    readonly readonly: boolean;
                    readonly what: {
                        readonly identity: string;
                        readonly kind: string;
                        readonly scope?: import("@omne-harness/json-text").JsonValue;
                    };
                }[];
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly name: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly along: readonly string[];
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly changed: boolean;
                    readonly freed: readonly string[];
                    readonly still: readonly {
                        readonly instead?: string;
                        readonly mark: string;
                        readonly marked: string;
                        readonly place: string;
                        readonly why?: string;
                    }[];
                    readonly unfinished: readonly string[];
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "changed";
                } | {
                    readonly attached: {
                        readonly drb: {
                            readonly drb: string;
                            readonly named: boolean;
                            readonly title: string;
                        } | null;
                        readonly held: readonly {
                            readonly attached: boolean;
                            readonly directories: readonly string[];
                            readonly instead?: string;
                            readonly mark: string;
                            readonly name: string;
                            readonly ref?: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly why?: string;
                        }[];
                        readonly places: readonly {
                            readonly brought: {
                                readonly drb: string;
                                readonly title: string;
                            } | null;
                            readonly main: boolean;
                            readonly name: string;
                            readonly readonly: boolean;
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                            readonly role: {
                                readonly name: string;
                                readonly purpose: string;
                            };
                            readonly standing: {
                                readonly directory: string;
                                readonly state: "usable";
                            } | {
                                readonly reason: string;
                                readonly state: "missing" | "unavailable" | "unread";
                            };
                            readonly writable: boolean;
                        }[];
                        readonly seen: {
                            readonly emptied: boolean;
                            readonly kind: "none";
                        } | {
                            readonly kind: "resource";
                            readonly ref: {
                                readonly identity: string;
                                readonly kind: string;
                                readonly scope?: import("@omne-harness/json-text").JsonValue;
                            };
                        } | {
                            readonly drb: string;
                            readonly kind: "drb";
                            readonly revision: number;
                        };
                    } | null;
                    readonly kind: "shared";
                    readonly sessions: readonly string[];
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
            readonly since: 6;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly controlId: string;
                readonly revision: number;
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly title: string;
            }>;
        };
        readonly impact: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly action: "delete" | "release";
                    readonly basis: string;
                    readonly calls: readonly string[];
                    readonly impact: {
                        readonly schedules: readonly string[];
                        readonly subscribers: readonly string[];
                        readonly unsettled: readonly string[];
                        readonly users: readonly string[];
                    };
                    readonly seenSeq: number;
                    readonly stays: readonly string[];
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
                readonly action: "delete" | "release";
                readonly drb: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly release: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
                    readonly pending: readonly string[];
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
                readonly basis: string;
                readonly drb: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly delete: {
            readonly outcomes: {
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly detail?: {
                        readonly kind: 'object';
                        readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                    };
                    readonly next: string;
                    readonly reason: string;
                }>;
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly drb: {
                        readonly createdAt: import("@omne-harness/utc-instant").Instant;
                        readonly createdBy: {
                            readonly kind: "person";
                            readonly principal: string;
                        } | {
                            readonly consumer: string;
                            readonly kind: "agent";
                            readonly principal: string;
                        } | {
                            readonly component: string;
                            readonly kind: "system";
                        };
                        readonly definition: {
                            readonly kept?: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly members: readonly {
                                readonly id: string;
                                readonly ref: {
                                    readonly identity: string;
                                    readonly kind: string;
                                    readonly scope?: import("@omne-harness/json-text").JsonValue;
                                };
                                readonly role: {
                                    readonly name: string;
                                    readonly purpose: string;
                                };
                            }[];
                            readonly onlyFor?: string;
                            readonly purpose: string;
                            readonly revision: number;
                            readonly scope: string;
                            readonly sleep: {
                                readonly kind: "never";
                                readonly reason: string;
                            } | {
                                readonly afterMinutes: number;
                                readonly kind: "idle";
                            };
                            readonly title: string;
                        };
                        readonly derivedFrom: {
                            readonly drb: string;
                            readonly revision: number;
                        } | null;
                        readonly id: string;
                        readonly life: {
                            readonly sleep: "awake" | "sleeping";
                            readonly state: "open";
                        } | {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly by: {
                                readonly kind: "person";
                                readonly principal: string;
                            } | {
                                readonly consumer: string;
                                readonly kind: "agent";
                                readonly principal: string;
                            } | {
                                readonly component: string;
                                readonly kind: "system";
                            };
                            readonly state: "deleted" | "released";
                        };
                        readonly minted: number;
                        readonly updatedAt: import("@omne-harness/utc-instant").Instant;
                    };
                    readonly pending: readonly string[];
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
                readonly basis: string;
                readonly drb: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "drbs";
    readonly major: 2;
    readonly observations: {
        readonly changed: {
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
export type DrbProtocol = typeof drbProtocol;
export type DrbBody = RuleValue<typeof drb>;
export type DrbViewBody = RuleValue<typeof view>;
export type DrbMemberViewBody = RuleValue<typeof memberView>;
export type DrbOperationBody = RuleValue<typeof operation>;
export type DrbAvailabilityBody = RuleValue<typeof availability>;
export type DrbActorBody = RuleValue<typeof actor>;
export type DrbEntryBody = RuleValue<typeof entry>;
export type DrbRemarkBody = RuleValue<typeof remark>;
export type DrbWakingBody = RuleValue<typeof waking>;
export type DrbFateBody = RuleValue<typeof fate>;
export type DrbImpactBody = RuleValue<typeof impact>;
export type DrbSeenBody = RuleValue<typeof seen>;
export type DrbPlaceBody = RuleValue<typeof place>;
export type DrbAttachedBody = RuleValue<typeof attached>;
export type DrbRefusalBody = RuleValue<typeof refusalRule>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { drbProtocol, type DrbActorBody, type DrbAttachedBody, type DrbAvailabilityBody, type DrbBody, type DrbEntryBody, type DrbFateBody, type DrbRemarkBody, type DrbWakingBody, type DrbImpactBody, type DrbMemberViewBody, type DrbOperationBody, type DrbPlaceBody, type DrbProtocol, type DrbRefusalBody, type DrbSeenBody, type DrbViewBody, } from './drb-protocol.ts';
```
