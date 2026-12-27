# @omne-harness/workspace-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `WorkspaceConventionHereBody` · `workspace-protocol.d.ts`
- `WorkspaceConventionProposalBody` · `workspace-protocol.d.ts`
- `WorkspaceConventionsBody` · `workspace-protocol.d.ts`
- `WorkspaceFileChangeBody` · `workspace-protocol.d.ts`
- `WorkspaceFileEntryBody` · `workspace-protocol.d.ts`
- `WorkspaceFileHitBody` · `workspace-protocol.d.ts`
- `WorkspaceFileLookBody` · `workspace-protocol.d.ts`
- `WorkspaceInstanceBody` · `workspace-protocol.d.ts`
- `WorkspaceProtocol` · `workspace-protocol.d.ts`
- `WorkspaceRecordedChangeBody` · `workspace-protocol.d.ts`
- `WorkspaceSummaryBody` · `workspace-protocol.d.ts`
- `WorkspaceViewBody` · `workspace-protocol.d.ts`
- `workspaceProtocol` · `workspace-protocol.d.ts`

## 声明文件 `index.d.ts`

```ts
export { workspaceProtocol, type WorkspaceConventionHereBody, type WorkspaceConventionProposalBody, type WorkspaceConventionsBody, type WorkspaceFileChangeBody, type WorkspaceFileEntryBody, type WorkspaceFileHitBody, type WorkspaceFileLookBody, type WorkspaceInstanceBody, type WorkspaceProtocol, type WorkspaceRecordedChangeBody, type WorkspaceSummaryBody, type WorkspaceViewBody, } from './workspace-protocol.ts';
```

## 声明文件 `workspace-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
declare const summary: {
    readonly kind: 'object';
    readonly fields: {
        readonly workspace: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly type: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly standing: {
            readonly rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "participant",
                    "admin",
                    "owner"
                ];
            };
        };
    };
};
declare const instance: {
    readonly kind: 'object';
    readonly fields: {
        readonly instance: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly address: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly availability: {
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
                                        "available"
                                    ];
                                };
                            };
                            readonly directory: {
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
                                        "unknown"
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
declare const view: {
    readonly kind: 'object';
    readonly fields: {
        readonly workspace: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly type: {
            readonly rule: {
                readonly kind: 'text';
            };
        };
        readonly standing: {
            readonly rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "participant",
                    "admin",
                    "owner"
                ];
            };
        };
        readonly instances: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly instance: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly address: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly availability: {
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
                                                        "available"
                                                    ];
                                                };
                                            };
                                            readonly directory: {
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
                                                        "unknown"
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
            };
        };
    };
};
declare const fileEntry: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "file"
                        ];
                    };
                };
                readonly bytes: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                };
                readonly modifiedMs: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                };
                readonly name: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                };
                readonly ignored: {
                    readonly rule: {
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
                            "directory"
                        ];
                    };
                };
                readonly modifiedMs: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                };
                readonly name: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                };
                readonly ignored: {
                    readonly rule: {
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
                            "link"
                        ];
                    };
                };
                readonly name: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                };
                readonly ignored: {
                    readonly rule: {
                        readonly kind: 'boolean';
                    };
                };
            };
        }
    ];
};
declare const hit: {
    readonly kind: 'object';
    readonly fields: {
        readonly path: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly kind: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "file",
                    "directory",
                    "link"
                ];
            };
        };
        readonly line: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly number: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly excerpt: {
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
    };
};
declare const looked: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "file"
                        ];
                    };
                };
                readonly bytes: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                };
                readonly modifiedMs: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                };
                readonly ignored: {
                    readonly rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly saving: {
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
                                                "offered"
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
                                                "absent"
                                            ];
                                        };
                                    };
                                    readonly why: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "platform",
                                                "file-system",
                                                "nowhere-to-keep",
                                                "no-access",
                                                "too-large",
                                                "shared"
                                            ];
                                        };
                                    };
                                };
                            }
                        ];
                    };
                    readonly optional: true;
                    readonly since: 3;
                };
                readonly mark: {
                    readonly optional: true;
                    readonly since: 5;
                    readonly rule: {
                        readonly kind: 'text';
                    };
                };
                readonly spelled: {
                    readonly optional: true;
                    readonly since: 5;
                    readonly rule: {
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
                            "directory"
                        ];
                    };
                };
                readonly modifiedMs: {
                    readonly rule: {
                        readonly kind: 'count';
                    };
                };
                readonly ignored: {
                    readonly rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly saving: {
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
                                                "offered"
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
                                                "absent"
                                            ];
                                        };
                                    };
                                    readonly why: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "platform",
                                                "file-system",
                                                "nowhere-to-keep",
                                                "no-access",
                                                "too-large",
                                                "shared"
                                            ];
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
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "link"
                        ];
                    };
                };
                readonly ignored: {
                    readonly rule: {
                        readonly kind: 'boolean';
                    };
                };
            };
        }
    ];
};
declare const change: {
    readonly kind: 'object';
    readonly fields: {
        readonly files: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'string';
                };
            };
        };
        readonly moved: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly from: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly to: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                    };
                };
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
                                        "named"
                                    ];
                                };
                            };
                            readonly name: {
                                rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly who: {
                                readonly rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "person",
                                        "agent"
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
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "another-participant"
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
                                        "unknown"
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
declare const recorded: {
    readonly kind: 'object';
    readonly fields: {
        readonly position: {
            rule: {
                readonly kind: 'count';
            };
        };
        readonly by: {
            rule: {
                readonly kind: 'object';
                readonly fields: {
                    readonly kind: {
                        rule: {
                            readonly kind: 'literal';
                            readonly values: readonly [
                                "person",
                                "agent",
                                "another-participant"
                            ];
                        };
                    };
                };
            };
        };
        readonly files: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'one-of';
                    readonly rules: readonly [
                        {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly kind: {
                                    rule: {
                                        readonly kind: 'literal';
                                        readonly values: readonly [
                                            "written"
                                        ];
                                    };
                                };
                                readonly path: {
                                    rule: {
                                        readonly kind: 'string';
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
                            };
                        },
                        {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly kind: {
                                    rule: {
                                        readonly kind: 'literal';
                                        readonly values: readonly [
                                            "removed"
                                        ];
                                    };
                                };
                                readonly path: {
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
                                            "moved"
                                        ];
                                    };
                                };
                                readonly from: {
                                    rule: {
                                        readonly kind: 'string';
                                    };
                                };
                                readonly path: {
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
declare const conventionHere: {
    readonly kind: 'object';
    readonly fields: {
        readonly path: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly convention: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly writtenIn: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "shared",
                    "local"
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
                            readonly kind: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "in-effect"
                                    ];
                                };
                            };
                            readonly isThere: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                            readonly title: {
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
                                        "not-installed"
                                    ];
                                };
                            };
                            readonly isThere: {
                                rule: {
                                    readonly kind: 'boolean';
                                };
                            };
                            readonly stocked: {
                                rule: {
                                    readonly kind: 'one-of';
                                    readonly rules: readonly [
                                        {
                                            readonly kind: 'object';
                                            readonly fields: {
                                                readonly plugin: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly version: {
                                                    readonly rule: {
                                                        readonly kind: 'text';
                                                    };
                                                };
                                                readonly title: {
                                                    rule: {
                                                        readonly kind: 'string';
                                                    };
                                                };
                                                readonly standing: {
                                                    rule: {
                                                        readonly kind: 'literal';
                                                        readonly values: readonly [
                                                            "absent",
                                                            "held",
                                                            "disabled",
                                                            "other"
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
                                        "conflict"
                                    ];
                                };
                            };
                            readonly by: {
                                rule: {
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
                                        "uninterpreted"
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
declare const proposal: {
    readonly kind: 'object';
    readonly fields: {
        readonly path: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly convention: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly title: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly offer: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly from: {
            rule: {
                readonly kind: 'one-of';
                readonly rules: readonly [
                    {
                        readonly kind: 'object';
                        readonly fields: {
                            readonly plugin: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                            readonly version: {
                                readonly rule: {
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
    };
};
declare const conventionsHere: {
    readonly kind: 'object';
    readonly fields: {
        readonly declared: {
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
                            readonly directories: {
                                rule: {
                                    readonly kind: 'array';
                                    readonly item: {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly path: {
                                                rule: {
                                                    readonly kind: 'string';
                                                };
                                            };
                                            readonly convention: {
                                                rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly writtenIn: {
                                                rule: {
                                                    readonly kind: 'literal';
                                                    readonly values: readonly [
                                                        "shared",
                                                        "local"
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
                                                                readonly kind: {
                                                                    rule: {
                                                                        readonly kind: 'literal';
                                                                        readonly values: readonly [
                                                                            "in-effect"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly isThere: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly title: {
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
                                                                            "not-installed"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly isThere: {
                                                                    rule: {
                                                                        readonly kind: 'boolean';
                                                                    };
                                                                };
                                                                readonly stocked: {
                                                                    rule: {
                                                                        readonly kind: 'one-of';
                                                                        readonly rules: readonly [
                                                                            {
                                                                                readonly kind: 'object';
                                                                                readonly fields: {
                                                                                    readonly plugin: {
                                                                                        readonly rule: {
                                                                                            readonly kind: 'text';
                                                                                        };
                                                                                    };
                                                                                    readonly version: {
                                                                                        readonly rule: {
                                                                                            readonly kind: 'text';
                                                                                        };
                                                                                    };
                                                                                    readonly title: {
                                                                                        rule: {
                                                                                            readonly kind: 'string';
                                                                                        };
                                                                                    };
                                                                                    readonly standing: {
                                                                                        rule: {
                                                                                            readonly kind: 'literal';
                                                                                            readonly values: readonly [
                                                                                                "absent",
                                                                                                "held",
                                                                                                "disabled",
                                                                                                "other"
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
                                                                            "conflict"
                                                                        ];
                                                                    };
                                                                };
                                                                readonly by: {
                                                                    rule: {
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
                                                                            "uninterpreted"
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
                            readonly total: {
                                rule: {
                                    readonly kind: 'count';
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
                                        "unreadable"
                                    ];
                                };
                            };
                            readonly file: {
                                readonly rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly reason: {
                                readonly rule: {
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
                                        "file-refused"
                                    ];
                                };
                            };
                            readonly file: {
                                readonly rule: {
                                    readonly kind: 'string';
                                };
                            };
                            readonly refused: {
                                readonly rule: {
                                    readonly kind: 'text';
                                };
                            };
                        };
                    }
                ];
            };
        };
        readonly proposed: {
            rule: {
                readonly kind: 'array';
                readonly item: {
                    readonly kind: 'object';
                    readonly fields: {
                        readonly path: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly convention: {
                            rule: {
                                readonly kind: 'text';
                            };
                        };
                        readonly title: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly offer: {
                            rule: {
                                readonly kind: 'string';
                            };
                        };
                        readonly from: {
                            rule: {
                                readonly kind: 'one-of';
                                readonly rules: readonly [
                                    {
                                        readonly kind: 'object';
                                        readonly fields: {
                                            readonly plugin: {
                                                readonly rule: {
                                                    readonly kind: 'text';
                                                };
                                            };
                                            readonly version: {
                                                readonly rule: {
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
                    };
                };
            };
        };
    };
};
export declare const workspaceProtocol: {
    readonly operations: {
        readonly register: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly instance: string;
                    readonly type: string;
                    readonly workspace: string;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly instance: string;
                    readonly type: string;
                    readonly workspace: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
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
                readonly address: string;
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly type?: string;
            }>;
        };
        readonly 'query-register': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly instance: string;
                    readonly type: string;
                    readonly workspace: string;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly address: string;
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly type?: string;
            }>;
        };
        readonly claim: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly by: "associated" | "known" | "registered";
                    readonly instance: string;
                    readonly workspace: string;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly by: "associated" | "known" | "registered";
                    readonly instance: string;
                    readonly workspace: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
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
                readonly address: string;
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly since: 3;
        };
        readonly list: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly workspaces: readonly {
                        readonly standing: "admin" | "owner" | "participant";
                        readonly type: string;
                        readonly workspace: string;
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
        readonly describe: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly instances: readonly {
                        readonly address: string;
                        readonly availability: {
                            readonly basis: string;
                            readonly directory: string;
                            readonly kind: "available";
                        } | {
                            readonly kind: "unavailable";
                            readonly reason: string;
                        } | {
                            readonly kind: "unknown";
                        };
                        readonly instance: string;
                    }[];
                    readonly standing: "admin" | "owner" | "participant";
                    readonly type: string;
                    readonly workspace: string;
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
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly associate: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly instance: string;
                }>;
                readonly 'no-change': import("@omne-harness/public-contract").Codec<{
                    readonly instance: string;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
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
                readonly address: string;
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-associate': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly instance: string;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly address: string;
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly dissociate: {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'no-change': import("@omne-harness/public-contract").Codec<{}>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            identity: 'login';
            effect: 'commit';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-dissociate': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'grant-participation': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'no-change': import("@omne-harness/public-contract").Codec<{}>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            identity: 'login';
            effect: 'commit';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-grant-participation': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'grant-admin': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'no-change': import("@omne-harness/public-contract").Codec<{}>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            identity: 'login';
            effect: 'commit';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-grant-admin': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'revoke-admin': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'no-change': import("@omne-harness/public-contract").Codec<{}>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            identity: 'login';
            effect: 'commit';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-revoke-admin': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly remove: {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'no-change': import("@omne-harness/public-contract").Codec<{}>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            identity: 'login';
            effect: 'commit';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-remove': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly target: import("@omne-harness/legal-identity").TenantId;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly leave: {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'no-change': import("@omne-harness/public-contract").Codec<{}>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            identity: 'login';
            effect: 'commit';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-leave': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly destroy: {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'no-change': import("@omne-harness/public-contract").Codec<{}>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                conflict: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            identity: 'login';
            effect: 'commit';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-destroy': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{}>;
                'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            body: import("@omne-harness/public-contract").Codec<{
                readonly operation: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'list-files': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly entries: readonly ({
                        readonly bytes: number;
                        readonly ignored: boolean;
                        readonly kind: "file";
                        readonly modifiedMs: number;
                        readonly name: string;
                    } | {
                        readonly ignored: boolean;
                        readonly kind: "directory";
                        readonly modifiedMs: number;
                        readonly name: string;
                    } | {
                        readonly ignored: boolean;
                        readonly kind: "link";
                        readonly name: string;
                    })[];
                    readonly next: string | null;
                    readonly skipped: readonly {
                        readonly count: number;
                        readonly first: readonly string[];
                        readonly why: string;
                    }[];
                }>;
                'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            since: number;
            body: import("@omne-harness/public-contract").Codec<{
                readonly after?: string;
                readonly instance: string;
                readonly limit?: number;
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'look-at-file': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly bytes: number;
                    readonly ignored: boolean;
                    readonly kind: "file";
                    readonly mark?: string;
                    readonly modifiedMs: number;
                    readonly saving?: {
                        readonly kind: "offered";
                    } | {
                        readonly kind: "absent";
                        readonly why: "file-system" | "no-access" | "nowhere-to-keep" | "platform" | "shared" | "too-large";
                    };
                    readonly spelled?: string;
                } | {
                    readonly ignored: boolean;
                    readonly kind: "directory";
                    readonly modifiedMs: number;
                    readonly saving?: {
                        readonly kind: "offered";
                    } | {
                        readonly kind: "absent";
                        readonly why: "file-system" | "no-access" | "nowhere-to-keep" | "platform" | "shared" | "too-large";
                    };
                } | {
                    readonly ignored: boolean;
                    readonly kind: "link";
                }>;
                'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            since: number;
            body: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'seek-file': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly isWhole: boolean;
                    readonly path: string | null;
                }>;
                'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                invalid: import("@omne-harness/public-contract").Codec<{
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
                readonly instance: string;
                readonly mark: string;
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
            readonly since: 5;
        };
        readonly 'read-file': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly bytes: number;
                    readonly from: number;
                    readonly part: Uint8Array<ArrayBufferLike>;
                    readonly version: string;
                }>;
                'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            since: number;
            body: import("@omne-harness/public-contract").Codec<{
                readonly from?: number;
                readonly instance: string;
                readonly limit?: number;
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'find-files': {
            readonly outcomes: {
                succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly end: {
                        readonly kind: "complete";
                    } | {
                        readonly after: {
                            readonly line?: number;
                            readonly path: string;
                        };
                        readonly kind: "more";
                        readonly stopped: "entries" | "hits" | "time";
                    };
                    readonly hits: readonly {
                        readonly kind: "directory" | "file" | "link";
                        readonly line: {
                            readonly excerpt: string;
                            readonly number: number;
                        } | null;
                        readonly path: string;
                    }[];
                    readonly skipped: readonly {
                        readonly count: number;
                        readonly first: readonly string[];
                        readonly why: string;
                    }[];
                }>;
                'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            identity: 'login';
            effect: 'read';
            limit: 'small';
            countsAsAccess: true;
            since: number;
            body: import("@omne-harness/public-contract").Codec<{
                readonly after?: {
                    readonly line?: number;
                    readonly path: string;
                };
                readonly everything?: boolean;
                readonly ignoreCase?: boolean;
                readonly instance: string;
                readonly limit?: number;
                readonly path: string;
                readonly pattern: {
                    readonly by: "name";
                    readonly name: string;
                } | {
                    readonly by: "text";
                    readonly text: string;
                } | {
                    readonly by: "regex";
                    readonly regex: string;
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'write-file': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly leftover: string | null;
                    readonly overwritten: string | null;
                    readonly version: string | null;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly overwritten: string | null;
                    readonly path: string;
                    readonly present: string | null;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{
                    readonly what: "disk";
                } | {
                    readonly freesAtMs: number;
                    readonly what: "overwritten";
                } | {
                    readonly mostBytes: number;
                    readonly what: "too-large-to-keep";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{
                    readonly missing: readonly number[];
                    readonly of: "base" | "content" | "left" | "right";
                    readonly why: "parts-missing";
                } | {
                    readonly of: "base" | "content" | "left" | "right";
                    readonly why: "parts-unseen";
                } | {
                    readonly why: "asked-before";
                } | {
                    readonly afterMs: number;
                    readonly why: "forgotten";
                } | {
                    readonly nowMs: number;
                    readonly why: "ahead";
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly countsAsAccess: true;
            readonly since: 3;
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly operation: {
                    readonly atMs: number;
                    readonly id: string;
                };
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
                readonly write: {
                    readonly content: {
                        readonly bytes: Uint8Array<ArrayBufferLike>;
                        readonly kind: "whole";
                    } | {
                        readonly count: number;
                        readonly kind: "parts";
                        readonly version: string;
                    };
                    readonly kind: "put";
                    readonly over: string | null;
                } | {
                    readonly kind: "make-directory";
                } | {
                    readonly kind: "move";
                    readonly seen: {
                        readonly kind: "file";
                        readonly version: string;
                    } | {
                        readonly kind: "directory";
                        readonly modifiedMs: number;
                    };
                    readonly to: string;
                } | {
                    readonly kind: "remove";
                    readonly seen: {
                        readonly kind: "file";
                        readonly version: string;
                    } | {
                        readonly kind: "directory";
                        readonly modifiedMs: number;
                    };
                };
            }>;
        };
        readonly 'query-write-file': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly end: {
                        readonly kind: "written";
                        readonly leftover: string | null;
                        readonly overwritten: string | null;
                        readonly version: string | null;
                    } | {
                        readonly kind: "conflict";
                        readonly overwritten: string | null;
                        readonly path: string;
                        readonly present: string | null;
                    } | {
                        readonly kind: "refused";
                        readonly reason: string;
                    } | {
                        readonly kind: "full";
                        readonly room: {
                            readonly what: "disk";
                        } | {
                            readonly freesAtMs: number;
                            readonly what: "overwritten";
                        } | {
                            readonly mostBytes: number;
                            readonly what: "too-large-to-keep";
                        };
                    } | {
                        readonly kind: "absent" | "unavailable";
                    } | {
                        readonly kind: "unknown";
                        readonly leftover: string | null;
                        readonly overwritten: string | null;
                    } | {
                        readonly kind: "instance-unavailable";
                        readonly reason: string;
                    };
                    readonly kind: "ended";
                } | {
                    readonly kind: "never-seen";
                } | {
                    readonly afterMs: number;
                    readonly kind: "forgotten";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly operation: {
                    readonly atMs: number;
                    readonly id: string;
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'send-file-part': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly why: "other-bytes" | "too-late";
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly countsAsAccess: true;
            readonly since: 3;
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly bytes: Uint8Array<ArrayBufferLike>;
                readonly index: number;
                readonly instance: string;
                readonly of: "base" | "content" | "left" | "right";
                readonly operation: {
                    readonly atMs: number;
                    readonly id: string;
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly version: string;
                readonly workspace: string;
            }>;
        };
        readonly 'merge-files': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly bytes: number;
                    readonly changes: readonly {
                        readonly base: {
                            readonly count: number;
                            readonly start: number;
                        };
                        readonly by: "both" | "left" | "right";
                        readonly left: {
                            readonly count: number;
                            readonly start: number;
                        };
                        readonly merged: {
                            readonly count: number;
                            readonly start: number;
                        };
                        readonly right: {
                            readonly count: number;
                            readonly start: number;
                        };
                    }[];
                    readonly kind: "merged";
                    readonly version: string;
                } | {
                    readonly changes: readonly {
                        readonly base: {
                            readonly count: number;
                            readonly start: number;
                        };
                        readonly by: "both" | "left" | "right";
                        readonly left: {
                            readonly count: number;
                            readonly start: number;
                        };
                        readonly right: {
                            readonly count: number;
                            readonly start: number;
                        };
                    }[];
                    readonly kind: "overlapping";
                    readonly overlaps: readonly {
                        readonly base: {
                            readonly count: number;
                            readonly start: number;
                        };
                        readonly left: {
                            readonly count: number;
                            readonly start: number;
                        };
                        readonly right: {
                            readonly count: number;
                            readonly start: number;
                        };
                    }[];
                } | {
                    readonly kind: "not-lines";
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{
                    readonly missing: readonly number[];
                    readonly of: "base" | "content" | "left" | "right";
                    readonly why: "parts-missing";
                } | {
                    readonly of: "base" | "content" | "left" | "right";
                    readonly why: "parts-unseen";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly countsAsAccess: true;
            readonly since: 3;
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly base: {
                    readonly bytes: Uint8Array<ArrayBufferLike>;
                    readonly kind: "whole";
                } | {
                    readonly count: number;
                    readonly kind: "parts";
                    readonly version: string;
                };
                readonly instance: string;
                readonly left: {
                    readonly bytes: Uint8Array<ArrayBufferLike>;
                    readonly kind: "whole";
                } | {
                    readonly count: number;
                    readonly kind: "parts";
                    readonly version: string;
                };
                readonly operation: {
                    readonly atMs: number;
                    readonly id: string;
                };
                readonly right: {
                    readonly bytes: Uint8Array<ArrayBufferLike>;
                    readonly kind: "whole";
                } | {
                    readonly count: number;
                    readonly kind: "parts";
                    readonly version: string;
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'read-overwritten': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly atMs: number;
                    readonly bytes: number;
                    readonly from: number;
                    readonly part: Uint8Array<ArrayBufferLike>;
                    readonly path: string;
                    readonly version: string;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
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
            readonly since: 3;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly from?: number;
                readonly instance: string;
                readonly limit?: number;
                readonly overwritten: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'read-changes': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly changes: readonly {
                        readonly by: {
                            readonly kind: "agent" | "another-participant" | "person";
                        };
                        readonly files: readonly ({
                            readonly kind: "written";
                            readonly path: string;
                            readonly version: string | null;
                        } | {
                            readonly kind: "removed";
                            readonly path: string;
                        } | {
                            readonly from: string;
                            readonly kind: "moved";
                            readonly path: string;
                        })[];
                        readonly position: number;
                    }[];
                    readonly isAll: boolean;
                    readonly isWhole: boolean;
                    readonly position: number;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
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
                readonly after: number;
                readonly instance: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'read-conventions': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly declared: {
                        readonly file: string;
                        readonly kind: "unreadable";
                        readonly reason: string;
                    } | {
                        readonly file: string;
                        readonly kind: "file-refused";
                        readonly refused: string;
                    } | {
                        readonly directories: readonly {
                            readonly convention: string;
                            readonly path: string;
                            readonly standing: {
                                readonly isThere: boolean;
                                readonly kind: "in-effect";
                                readonly title: string;
                            } | {
                                readonly isThere: boolean;
                                readonly kind: "not-installed";
                                readonly stocked: {
                                    readonly plugin: string;
                                    readonly standing: "absent" | "disabled" | "held" | "other";
                                    readonly title: string;
                                    readonly version: string;
                                } | null;
                            } | {
                                readonly by: readonly string[];
                                readonly kind: "conflict";
                            } | {
                                readonly kind: "uninterpreted";
                                readonly reason: string;
                            };
                            readonly writtenIn: "local" | "shared";
                        }[];
                        readonly kind: "read";
                        readonly total: number;
                    };
                    readonly proposed: readonly {
                        readonly convention: string;
                        readonly from: {
                            readonly plugin: string;
                            readonly version: string;
                        } | null;
                        readonly offer: string;
                        readonly path: string;
                        readonly title: string;
                    }[];
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly countsAsAccess: true;
            readonly since: 4;
            readonly limit: "input";
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly lookedAt: readonly string[];
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'declare-convention': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly aside: readonly {
                        readonly id: string;
                        readonly what: "leftover" | "overwritten";
                    }[];
                    readonly changed: boolean;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{
                    readonly detail: string | null;
                    readonly reason: "denied" | "disabled" | "held-other" | "not-stocked" | "other-version" | "refused" | "unavailable";
                    readonly why: "not-installed";
                } | {
                    readonly aside: readonly {
                        readonly id: string;
                        readonly what: "leftover" | "overwritten";
                    }[];
                    readonly because: {
                        readonly file: string;
                        readonly kind: "unreadable";
                        readonly reason: string;
                    } | {
                        readonly file: string;
                        readonly kind: "file-refused";
                        readonly refused: string;
                    } | {
                        readonly kind: "conflict" | "overridden" | "unavailable";
                    } | {
                        readonly file: string;
                        readonly kind: "not-editable";
                    } | {
                        readonly kind: "refused";
                        readonly reason: string;
                    } | {
                        readonly kind: "full";
                        readonly room: {
                            readonly what: "disk";
                        } | {
                            readonly freesAtMs: number;
                            readonly what: "overwritten";
                        } | {
                            readonly mostBytes: number;
                            readonly what: "too-large-to-keep";
                        };
                    };
                    readonly isInstalled: boolean;
                    readonly why: "not-declared";
                } | {
                    readonly afterMs: number;
                    readonly why: "forgotten";
                } | {
                    readonly nowMs: number;
                    readonly why: "ahead";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly reason: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 4;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly act: "follow" | "not-here" | "withdraw";
                readonly convention: string;
                readonly install: {
                    readonly plugin: string;
                    readonly version: string;
                } | null;
                readonly instance: string;
                readonly into: "local" | "shared";
                readonly operation: {
                    readonly atMs: number;
                    readonly id: string;
                };
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
        readonly 'query-declare-convention': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly aside: readonly {
                        readonly id: string;
                        readonly what: "leftover" | "overwritten";
                    }[];
                    readonly kind: "declared";
                } | {
                    readonly kind: "unknown";
                } | {
                    readonly aside: readonly {
                        readonly id: string;
                        readonly what: "leftover" | "overwritten";
                    }[];
                    readonly isInstalled: boolean | null;
                    readonly kind: "not-declared";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly what: "path";
                } | {
                    readonly reason: string;
                    readonly what: "instance";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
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
            readonly since: 4;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly act: "follow" | "not-here" | "withdraw";
                readonly convention: string;
                readonly install: {
                    readonly plugin: string;
                    readonly version: string;
                } | null;
                readonly instance: string;
                readonly into: "local" | "shared";
                readonly operation: {
                    readonly atMs: number;
                    readonly id: string;
                };
                readonly path: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
        };
    };
    readonly name: "workspace";
    readonly major: 1;
    readonly observations: {
        readonly 'observe-files': {
            readonly identity: "login";
            readonly since: 2;
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly instance: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly workspace: string;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly change?: {
                    readonly by: {
                        readonly kind: "named";
                        readonly name: string;
                        readonly who?: "agent" | "person";
                    } | {
                        readonly kind: "another-participant";
                    } | {
                        readonly kind: "unknown";
                    };
                    readonly files: readonly string[];
                    readonly moved: readonly {
                        readonly from: string;
                        readonly to: string;
                    }[];
                };
                readonly kind: "changed";
            }>;
            readonly ends: readonly [
            ];
        };
    };
};
export type WorkspaceProtocol = typeof workspaceProtocol;
export type WorkspaceSummaryBody = RuleValue<typeof summary>;
export type WorkspaceViewBody = RuleValue<typeof view>;
export type WorkspaceInstanceBody = RuleValue<typeof instance>;
export type WorkspaceFileLookBody = RuleValue<typeof looked>;
export type WorkspaceFileEntryBody = RuleValue<typeof fileEntry>;
export type WorkspaceFileHitBody = RuleValue<typeof hit>;
export type WorkspaceFileChangeBody = RuleValue<typeof change>;
export type WorkspaceRecordedChangeBody = RuleValue<typeof recorded>;
export type WorkspaceConventionHereBody = RuleValue<typeof conventionHere>;
export type WorkspaceConventionProposalBody = RuleValue<typeof proposal>;
export type WorkspaceConventionsBody = RuleValue<typeof conventionsHere>;
export {};
```
