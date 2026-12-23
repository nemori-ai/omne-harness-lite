# @omne-harness/browser-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `BrowserAnswer` · `browser-protocol.d.ts`
- `BrowserHoldView` · `browser-protocol.d.ts`
- `BrowserInput` · `browser-protocol.d.ts`
- `BrowserProtocol` · `browser-protocol.d.ts`
- `BrowserQuestion` · `browser-protocol.d.ts`
- `BrowserRememberedView` · `browser-protocol.d.ts`
- `BrowserSight` · `browser-protocol.d.ts`
- `BrowserSiteView` · `browser-protocol.d.ts`
- `BrowserTabView` · `browser-protocol.d.ts`
- `BrowserTold` · `browser-protocol.d.ts`
- `browserProtocol` · `browser-protocol.d.ts`

## 声明文件 `browser-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract';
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
                readonly why: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "card",
                            "person"
                        ];
                    };
                };
            };
        }
    ];
};
declare const tabView: {
    readonly kind: 'object';
    readonly fields: {
        readonly tab: {
            rule: {
                readonly kind: 'text';
            };
        };
        readonly url: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly title: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly session: {
            rule: {
                readonly kind: 'session';
            };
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
                            readonly why: {
                                rule: {
                                    readonly kind: 'literal';
                                    readonly values: readonly [
                                        "card",
                                        "person"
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
declare const input: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "move"
                        ];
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
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "down",
                            "up"
                        ];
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
            };
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "wheel"
                        ];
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
                            "compose",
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
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly act: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "visit"
                        ];
                    };
                };
                readonly url: {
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
                            "back",
                            "forward",
                            "reload",
                            "stop"
                        ];
                    };
                };
            };
        }
    ];
};
declare const question: {
    readonly kind: 'one-of';
    readonly rules: readonly [
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "alert",
                            "confirm",
                            "prompt"
                        ];
                    };
                };
                readonly message: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly given: {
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
                            "leave"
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
                            "option"
                        ];
                    };
                };
                readonly place: {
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
                            readonly width: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly height: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                };
                readonly options: {
                    rule: {
                        readonly kind: 'array';
                        readonly item: {
                            readonly kind: 'object';
                            readonly fields: {
                                readonly label: {
                                    rule: {
                                        readonly kind: 'string';
                                    };
                                };
                                readonly disabled: {
                                    rule: {
                                        readonly kind: 'boolean';
                                    };
                                };
                            };
                        };
                    };
                };
                readonly chosen: {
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
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "value"
                        ];
                    };
                };
                readonly place: {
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
                            readonly width: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly height: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                };
                readonly type: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly value: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly min: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly max: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly step: {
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
                            "menu"
                        ];
                    };
                };
                readonly place: {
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
                            readonly width: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly height: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                        };
                    };
                };
                readonly text: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly edits: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly link: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                    readonly optional: true;
                };
                readonly image: {
                    readonly rule: {
                        readonly kind: 'string';
                    };
                    readonly optional: true;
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
                            "files"
                        ];
                    };
                };
                readonly several: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly directories: {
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
                            "download"
                        ];
                    };
                };
                readonly name: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly bytes: {
                    rule: {
                        readonly kind: 'count';
                    };
                };
                readonly url: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
            };
        }
    ];
};
declare const answer: {
    readonly kind: 'object';
    readonly fields: {
        readonly text: {
            readonly rule: {
                readonly kind: 'string';
            };
            readonly optional: true;
        };
        readonly option: {
            readonly rule: {
                readonly kind: 'count';
            };
            readonly optional: true;
        };
        readonly value: {
            readonly rule: {
                readonly kind: 'string';
            };
            readonly optional: true;
        };
        readonly files: {
            readonly rule: {
                readonly kind: 'positive-integer';
            };
            readonly optional: true;
        };
        readonly save: {
            readonly rule: {
                readonly kind: 'boolean';
            };
            readonly optional: true;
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
                                    readonly why: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "card",
                                                "person"
                                            ];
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
                            "face"
                        ];
                    };
                };
                readonly url: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly title: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly loading: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly back: {
                    rule: {
                        readonly kind: 'boolean';
                    };
                };
                readonly forward: {
                    rule: {
                        readonly kind: 'boolean';
                    };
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
                readonly pressed: {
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
                            "cursor"
                        ];
                    };
                };
                readonly cursor: {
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
                            "caret"
                        ];
                    };
                };
                readonly place: {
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
                            readonly width: {
                                rule: {
                                    readonly kind: 'count';
                                };
                            };
                            readonly height: {
                                rule: {
                                    readonly kind: 'count';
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
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "asked"
                        ];
                    };
                };
                readonly ask: {
                    rule: {
                        readonly kind: 'positive-integer';
                    };
                };
                readonly question: {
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
                                                "alert",
                                                "confirm",
                                                "prompt"
                                            ];
                                        };
                                    };
                                    readonly message: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly given: {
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
                                                "leave"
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
                                                "option"
                                            ];
                                        };
                                    };
                                    readonly place: {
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
                                                readonly width: {
                                                    rule: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                                readonly height: {
                                                    rule: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                            };
                                        };
                                    };
                                    readonly options: {
                                        rule: {
                                            readonly kind: 'array';
                                            readonly item: {
                                                readonly kind: 'object';
                                                readonly fields: {
                                                    readonly label: {
                                                        rule: {
                                                            readonly kind: 'string';
                                                        };
                                                    };
                                                    readonly disabled: {
                                                        rule: {
                                                            readonly kind: 'boolean';
                                                        };
                                                    };
                                                };
                                            };
                                        };
                                    };
                                    readonly chosen: {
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
                                    readonly kind: {
                                        rule: {
                                            readonly kind: 'literal';
                                            readonly values: readonly [
                                                "value"
                                            ];
                                        };
                                    };
                                    readonly place: {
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
                                                readonly width: {
                                                    rule: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                                readonly height: {
                                                    rule: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                            };
                                        };
                                    };
                                    readonly type: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly value: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly min: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly max: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly step: {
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
                                                "menu"
                                            ];
                                        };
                                    };
                                    readonly place: {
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
                                                readonly width: {
                                                    rule: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                                readonly height: {
                                                    rule: {
                                                        readonly kind: 'count';
                                                    };
                                                };
                                            };
                                        };
                                    };
                                    readonly text: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly edits: {
                                        rule: {
                                            readonly kind: 'boolean';
                                        };
                                    };
                                    readonly link: {
                                        readonly rule: {
                                            readonly kind: 'string';
                                        };
                                        readonly optional: true;
                                    };
                                    readonly image: {
                                        readonly rule: {
                                            readonly kind: 'string';
                                        };
                                        readonly optional: true;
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
                                                "files"
                                            ];
                                        };
                                    };
                                    readonly several: {
                                        rule: {
                                            readonly kind: 'boolean';
                                        };
                                    };
                                    readonly directories: {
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
                                                "download"
                                            ];
                                        };
                                    };
                                    readonly name: {
                                        rule: {
                                            readonly kind: 'string';
                                        };
                                    };
                                    readonly bytes: {
                                        rule: {
                                            readonly kind: 'count';
                                        };
                                    };
                                    readonly url: {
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
        },
        {
            readonly kind: 'object';
            readonly fields: {
                readonly kind: {
                    rule: {
                        readonly kind: 'literal';
                        readonly values: readonly [
                            "settled"
                        ];
                    };
                };
                readonly ask: {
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
                            "copied"
                        ];
                    };
                };
                readonly text: {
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
                            "saved"
                        ];
                    };
                };
                readonly name: {
                    rule: {
                        readonly kind: 'string';
                    };
                };
                readonly whole: {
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
                            "failed"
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
                readonly bytes: {
                    rule: {
                        readonly kind: 'bytes';
                    };
                };
            };
        }
    ];
};
declare const remembered: {
    readonly kind: 'object';
    readonly fields: {
        readonly site: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly name: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly rememberedAt: {
            readonly rule: {
                readonly kind: 'instant';
            };
            readonly optional: true;
        };
    };
};
declare const keptSite: {
    readonly kind: 'object';
    readonly fields: {
        readonly site: {
            rule: {
                readonly kind: 'string';
            };
        };
        readonly how: {
            rule: {
                readonly kind: 'literal';
                readonly values: readonly [
                    "used",
                    "opened",
                    "other"
                ];
            };
        };
        readonly usedAt: {
            readonly rule: {
                readonly kind: 'instant';
            };
            readonly optional: true;
        };
    };
};
export declare const browserProtocol: {
    readonly operations: {
        readonly 'list-tabs': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly tabs: readonly {
                        readonly busy: boolean;
                        readonly hold: {
                            readonly holder: "agent";
                            readonly locked: boolean;
                        } | {
                            readonly holder: "person";
                            readonly locked: boolean;
                            readonly operating: boolean;
                            readonly why: "card" | "person";
                        };
                        readonly session: string;
                        readonly tab: string;
                        readonly title: string;
                        readonly url: string;
                    }[];
                    readonly unplaced: number;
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
        };
        readonly 'read-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly busy: boolean;
                    readonly hold: {
                        readonly holder: "agent";
                        readonly locked: boolean;
                    } | {
                        readonly holder: "person";
                        readonly locked: boolean;
                        readonly operating: boolean;
                        readonly why: "card" | "person";
                    };
                    readonly session: string;
                    readonly tab: string;
                    readonly title: string;
                    readonly url: string;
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
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'open-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly tab: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "no-room" | "session-ended";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly url?: string;
            }>;
        };
        readonly 'close-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly agent: "not-needed" | "not-told" | "told";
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
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'take-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly agent: "not-needed" | "not-told" | "told";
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
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'lock-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly agent: "not-needed" | "not-told" | "told";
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
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'unlock-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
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
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'return-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly agent: "not-needed" | "not-told" | "told";
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "card-waits";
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
                readonly did: "cannot" | "done";
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'use-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "not-operating";
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly countsAsAccess: true;
            readonly effect: 'commit';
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
                } | {
                    readonly act: "down" | "up";
                    readonly at: {
                        readonly x: number;
                        readonly y: number;
                    };
                    readonly button: "left" | "right";
                    readonly clicks: number;
                    readonly held?: readonly ("Alt" | "Control" | "Meta" | "Shift")[];
                } | {
                    readonly act: "wheel";
                    readonly at: {
                        readonly x: number;
                        readonly y: number;
                    };
                    readonly down?: number;
                    readonly held?: readonly ("Alt" | "Control" | "Meta" | "Shift")[];
                    readonly left?: number;
                    readonly right?: number;
                    readonly up?: number;
                } | {
                    readonly act: "key";
                    readonly key: string;
                } | {
                    readonly act: "compose" | "paste" | "text";
                    readonly text: string;
                } | {
                    readonly act: "visit";
                    readonly url: string;
                } | {
                    readonly act: "back" | "forward" | "reload" | "stop";
                })[];
                readonly number: number;
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'hand-file': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "not-in-order" | "not-operating" | "too-large";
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
            readonly carriesCredential: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly ask: number;
                readonly bytes: Uint8Array<ArrayBufferLike>;
                readonly file: number;
                readonly name: string;
                readonly part: number;
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'answer-tab': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly reason: "not-operating";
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
            readonly carriesCredential: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly answer?: {
                    readonly files?: number;
                    readonly option?: number;
                    readonly save?: boolean;
                    readonly text?: string;
                    readonly value?: string;
                };
                readonly ask: number;
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-remembered': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly entries: readonly {
                        readonly name: string;
                        readonly rememberedAt?: import("@omne-harness/utc-instant").Instant;
                        readonly site: string;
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
        readonly 'list-sites': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly sites: readonly {
                        readonly how: "opened" | "other" | "used";
                        readonly site: string;
                        readonly usedAt?: import("@omne-harness/utc-instant").Instant;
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
        readonly 'replace-remembered': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly effect: 'commit';
            readonly carriesCredential: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly name: string;
                readonly site: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly value: string;
            }>;
        };
        readonly 'delete-remembered': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{}>;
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
                readonly name: string;
                readonly site: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'clear-identity': {
            readonly outcomes: {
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
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "browser";
    readonly major: 2;
    readonly observations: {
        readonly 'observe-browser': {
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
        readonly 'observe-tab': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly height: number;
                readonly pixels: number;
                readonly tab: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly width: number;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly hold: {
                    readonly holder: "agent";
                    readonly locked: boolean;
                } | {
                    readonly holder: "person";
                    readonly locked: boolean;
                    readonly operating: boolean;
                    readonly why: "card" | "person";
                };
                readonly kind: "held";
            } | {
                readonly back: boolean;
                readonly forward: boolean;
                readonly height: number;
                readonly kind: "face";
                readonly loading: boolean;
                readonly title: string;
                readonly url: string;
                readonly width: number;
            } | {
                readonly at: {
                    readonly x: number;
                    readonly y: number;
                };
                readonly kind: "agent";
                readonly pressed: boolean;
            } | {
                readonly cursor: string;
                readonly kind: "cursor";
            } | {
                readonly kind: "caret";
                readonly place?: {
                    readonly height: number;
                    readonly width: number;
                    readonly x: number;
                    readonly y: number;
                };
            } | {
                readonly ask: number;
                readonly kind: "asked";
                readonly question: {
                    readonly given: string;
                    readonly kind: "alert" | "confirm" | "prompt";
                    readonly message: string;
                } | {
                    readonly kind: "leave";
                } | {
                    readonly chosen?: number;
                    readonly kind: "option";
                    readonly options: readonly {
                        readonly disabled: boolean;
                        readonly label: string;
                    }[];
                    readonly place: {
                        readonly height: number;
                        readonly width: number;
                        readonly x: number;
                        readonly y: number;
                    };
                } | {
                    readonly kind: "value";
                    readonly max: string;
                    readonly min: string;
                    readonly place: {
                        readonly height: number;
                        readonly width: number;
                        readonly x: number;
                        readonly y: number;
                    };
                    readonly step: string;
                    readonly type: string;
                    readonly value: string;
                } | {
                    readonly edits: boolean;
                    readonly image?: string;
                    readonly kind: "menu";
                    readonly link?: string;
                    readonly place: {
                        readonly height: number;
                        readonly width: number;
                        readonly x: number;
                        readonly y: number;
                    };
                    readonly text: string;
                } | {
                    readonly directories: boolean;
                    readonly kind: "files";
                    readonly several: boolean;
                } | {
                    readonly bytes: number;
                    readonly kind: "download";
                    readonly name: string;
                    readonly url: string;
                };
            } | {
                readonly ask: number;
                readonly kind: "settled";
            } | {
                readonly kind: "copied";
                readonly text: string;
            } | {
                readonly kind: "saved";
                readonly name: string;
                readonly whole: boolean;
            } | {
                readonly kind: "failed";
                readonly why: string;
            } | {
                readonly bytes: Uint8Array<ArrayBufferLike>;
                readonly codec?: string;
                readonly height: number;
                readonly kind: "picture";
                readonly number: number;
                readonly width: number;
            }>;
            readonly ends: readonly [
                "closed"
            ];
        };
    };
};
export type BrowserProtocol = typeof browserProtocol;
export type BrowserHoldView = RuleValue<typeof hold>;
export type BrowserTabView = RuleValue<typeof tabView>;
export type BrowserInput = RuleValue<typeof input>;
export type BrowserQuestion = RuleValue<typeof question>;
export type BrowserAnswer = RuleValue<typeof answer>;
export type BrowserSight = RuleValue<typeof sight>;
export type BrowserTold = 'told' | 'not-needed' | 'not-told';
export type BrowserRememberedView = RuleValue<typeof remembered>;
export type BrowserSiteView = RuleValue<typeof keptSite>;
export {};
```

## 声明文件 `index.d.ts`

```ts
export { browserProtocol, type BrowserAnswer, type BrowserHoldView, type BrowserInput, type BrowserProtocol, type BrowserQuestion, type BrowserRememberedView, type BrowserSight, type BrowserSiteView, type BrowserTabView, type BrowserTold, } from './browser-protocol.ts';
```
