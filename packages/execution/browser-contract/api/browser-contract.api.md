# @omne-harness/browser-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ActReport` · `facility.d.ts`
- `BROWSER_BLOCK_KEY` · `blocks.d.ts`
- `BROWSER_BLOCK_SCHEMA_JSON` · `blocks.d.ts`
- `BROWSER_BLOCK_TITLE_CHARS` · `blocks.d.ts`
- `BROWSER_BLOCK_URL_CHARS` · `blocks.d.ts`
- `BrowserBlockTab` · `blocks.d.ts`
- `BrowserBlockValue` · `blocks.d.ts`
- `BrowserDestination` · `facility.d.ts`
- `BrowserFacility` · `facility.d.ts`
- `BrowserIdentity` · `facility.d.ts`
- `BrowserStep` · `facility.d.ts`
- `BrowserTabId` · `facility.d.ts`
- `BrowserTarget` · `facility.d.ts`
- `ElementRef` · `facility.d.ts`
- `FillValue` · 包 `@omne-harness/tool-contract`
- `Matches` · `facility.d.ts`
- `OutlineItem` · `facility.d.ts`
- `PASSWORD_MASK` · `facility.d.ts`
- `PageBrief` · `facility.d.ts`
- `PageChallenge` · `facility.d.ts`
- `PageEvent` · `facility.d.ts`
- `PageFrame` · `facility.d.ts`
- `PageViewport` · `facility.d.ts`
- `ReadNode` · `facility.d.ts`
- `ReadPage` · `facility.d.ts`
- `ScrollDirection` · `facility.d.ts`
- `SignInFacts` · `facility.d.ts`
- `SignInFieldName` · `facility.d.ts`
- `StepOutcome` · `facility.d.ts`
- `StepRefusal` · `facility.d.ts`
- `TabHold` · `hold.d.ts`
- `TabInfo` · `facility.d.ts`
- `barredHold` · `hold.d.ts`
- `browserBlockSchema` · `blocks.d.ts`
- `browserBlockValueOf` · `blocks.d.ts`
- `browserFacility` · `facility.d.ts`
- `executionBrowserBindings` · `blocks.d.ts`
- `executionBrowserBlock` · `blocks.d.ts`
- `isSignInSubmit` · `facility.d.ts`
- `signInFieldOf` · `facility.d.ts`

## 入口 `./hold` · `hold.d.ts`

- `TabHold` · `hold.d.ts`
- `barredHold` · `hold.d.ts`

## 入口 `./testing` · `testing/index.d.ts`

- `BROWSER_TEST_SITE` · `testing/browser-site.d.ts`
- `BrowserConformanceOptions` · `testing/browser-conformance.d.ts`
- `BrowserConformanceSubject` · `testing/browser-conformance.d.ts`
- `CaseVerdict` · `testing/case.d.ts`
- `ConformanceCase` · `testing/case.d.ts`
- `NotApplicable` · `testing/case.d.ts`
- `SCRIPTED_SITE_ORIGIN` · `testing/scripted-browser.d.ts`
- `ScriptedBrowserFacility` · `testing/scripted-browser.d.ts`
- `ScriptedSecrets` · `testing/scripted-browser.d.ts`
- `SiteElement` · `testing/browser-site.d.ts`
- `SitePage` · `testing/browser-site.d.ts`
- `browserFacilityConformance` · `testing/browser-conformance.d.ts`
- `browserTestPage` · `testing/browser-site.d.ts`
- `createScriptedBrowserFacility` · `testing/scripted-browser.d.ts`
- `runConformanceCase` · `testing/case.d.ts`

## 声明文件 `blocks.d.ts`

```ts
import type { BrowserTabId } from './facility.ts';
import type { TabHold } from './hold.ts';
export declare const BROWSER_BLOCK_KEY = "execution.browser";
export declare const BROWSER_BLOCK_TITLE_CHARS = 80;
export declare const BROWSER_BLOCK_URL_CHARS = 2048;
export type BrowserBlockTab = {
    readonly tab: BrowserTabId;
    readonly url: string;
    readonly title: string;
    readonly holder: 'agent' | 'person';
    readonly locked?: true;
};
export type BrowserBlockValue = {
    readonly tabs: readonly BrowserBlockTab[];
    readonly used: number;
    readonly limit: number;
};
declare module '@omne-harness/runtime-context-contract' {
    interface ContextBlocks {
        'execution.browser': BrowserBlockValue;
    }
}
export declare function browserBlockValueOf(tabs: readonly {
    readonly tab: BrowserTabId;
    readonly url: string;
    readonly title: string;
    readonly hold: TabHold;
}[], limit: number): BrowserBlockValue;
export declare const browserBlockSchema: Readonly<{
    '~standard': {
        version: 1;
        vendor: string;
        validate: (value: unknown) => {
            value?: never;
            issues: {
                message: string;
            }[];
        } | {
            issues?: never;
            value: BrowserBlockValue;
        };
    };
}>;
export declare const executionBrowserBlock: Readonly<{
    kind: "supplied";
    key: "execution.browser";
    schema: Readonly<{
        '~standard': {
            version: 1;
            vendor: string;
            validate: (value: unknown) => {
                value?: never;
                issues: {
                    message: string;
                }[];
            } | {
                issues?: never;
                value: BrowserBlockValue;
            };
        };
    }>;
    consumers: readonly [
        "model"
    ];
    required: false;
    disclosure: "plain";
    carriesPrevious: false;
    volatility: "stable";
    recovery: "persisted";
}>;
export declare const executionBrowserBindings: readonly Readonly<{
    key: "execution.browser";
    need: Readonly<{
        name: "execution.browser-for-model";
        shape: Readonly<{
            '~standard': {
                version: 1;
                vendor: string;
                validate: (value: unknown) => {
                    value?: never;
                    issues: {
                        message: string;
                    }[];
                } | {
                    issues?: never;
                    value: BrowserBlockValue;
                };
            };
        }>;
        consumer: "model";
        purpose: "The model is told which pages this session has open in the browser, who holds each and how many more may open";
        necessity: "optional";
    }>;
}>[];
export declare const BROWSER_BLOCK_SCHEMA_JSON: Readonly<{
    type: "object";
    required: string[];
    properties: {
        tabs: {
            type: string;
            items: {
                type: string;
                required: string[];
                properties: {
                    tab: {
                        type: string;
                    };
                    url: {
                        type: string;
                    };
                    title: {
                        type: string;
                    };
                    holder: {
                        enum: string[];
                    };
                    locked: {
                        const: boolean;
                    };
                };
            };
        };
        used: {
            type: string;
            minimum: number;
        };
        limit: {
            type: string;
            minimum: number;
        };
    };
}>;
```

## 声明文件 `facility.d.ts`

```ts
import type { TabHold } from './hold.ts';
import { type FacilityDescriptor, type FacilityRequest, type FacilityResult } from '@omne-harness/execution-environment-contract';
import type { FillValue } from '@omne-harness/tool-contract';
export type BrowserTabId = string;
export type ElementRef = string;
export type BrowserTarget = {
    readonly by: 'ref';
    readonly ref: ElementRef;
} | {
    readonly by: 'name';
    readonly role: string;
    readonly name: string;
} | {
    readonly by: 'point';
    readonly x: number;
    readonly y: number;
};
export type { FillValue };
export type SignInFieldName = 'username' | 'password';
export type SignInFacts = {
    readonly kind: 'none';
    readonly tab: BrowserTabId;
    readonly url: string;
} | {
    readonly kind: 'form';
    readonly tab: BrowserTabId;
    readonly origin: string;
    readonly fields: readonly {
        readonly name: SignInFieldName;
        readonly ref: ElementRef;
    }[];
    readonly submit: ElementRef | null;
    readonly rememberedFailed: boolean;
};
export declare function signInFieldOf(input: {
    readonly password: boolean;
    readonly name: string;
}): SignInFieldName | undefined;
export declare const isSignInSubmit: (name: string) => boolean;
export type ScrollDirection = 'up' | 'down' | 'top' | 'bottom';
export type BrowserStep = {
    readonly do: 'click';
    readonly on: BrowserTarget;
} | {
    readonly do: 'hover';
    readonly on: BrowserTarget;
} | {
    readonly do: 'fill';
    readonly on: BrowserTarget;
    readonly value: FillValue;
} | {
    readonly do: 'select';
    readonly on: BrowserTarget;
    readonly option: string;
} | {
    readonly do: 'press';
    readonly key: string;
} | {
    readonly do: 'wait';
    readonly text: string;
} | {
    readonly do: 'scroll';
    readonly direction?: ScrollDirection;
    readonly on?: BrowserTarget;
};
export type StepRefusal = 'not-found' | 'ambiguous' | 'stale' | 'obscured' | 'disabled' | 'unsuitable' | 'not-appeared' | 'moved' | 'wrong-destination' | 'no-secret' | 'no-shot' | 'off-shot' | 'stopped';
export type OutlineItem = {
    readonly ref: ElementRef;
    readonly role: string;
    readonly name: string;
    readonly states: readonly string[];
};
export type StepOutcome = {
    readonly kind: 'done';
} | {
    readonly kind: 'refused';
    readonly reason: StepRefusal;
    readonly candidates: readonly OutlineItem[];
} | {
    readonly kind: 'unknown';
};
export type PageEvent = {
    readonly kind: 'navigated';
    readonly url: string;
} | {
    readonly kind: 'window-refused';
    readonly url: string;
} | {
    readonly kind: 'download-refused';
    readonly url: string;
} | {
    readonly kind: 'dialog-closed';
    readonly message: string;
} | {
    readonly kind: 'permission-refused';
    readonly permission: string;
} | {
    readonly kind: 'copy-refused';
} | {
    readonly kind: 'chooser-refused';
} | {
    readonly kind: 'person-used';
};
export type PageChallenge = 'turnstile' | 'recaptcha' | 'hcaptcha';
export type PageViewport = {
    readonly y: number;
    readonly height: number;
    readonly totalHeight: number;
};
export type PageBrief = {
    readonly tab: BrowserTabId;
    readonly url: string;
    readonly title: string;
    readonly outline: readonly OutlineItem[];
    readonly more: number;
    readonly events: readonly PageEvent[];
    readonly challenge: PageChallenge | null;
    readonly stopped?: true;
    readonly viewport?: PageViewport;
};
export type Matches = {
    readonly tab: BrowserTabId;
    readonly items: readonly OutlineItem[];
    readonly more: number;
};
export type ReadNode = {
    readonly ref: ElementRef | null;
    readonly role: string;
    readonly name: string;
    readonly value: string | null;
    readonly states: readonly string[];
    readonly depth: number;
};
export type ReadPage = {
    readonly tab: BrowserTabId;
    readonly what: 'text' | 'structure';
    readonly content: string;
    readonly cursor: string | null;
    readonly nodes?: readonly ReadNode[];
};
export type ActReport = {
    readonly tab: BrowserTabId;
    readonly url: string;
    readonly title: string;
    readonly outcomes: readonly StepOutcome[];
    readonly appeared: readonly OutlineItem[];
    readonly gone: number;
    readonly events: readonly PageEvent[];
    readonly challenge: PageChallenge | null;
    readonly canvas: boolean;
    readonly unchanged: boolean;
    readonly stopped?: true;
    readonly viewport?: PageViewport;
    readonly textChanges?: readonly string[];
};
export type PageFrame = {
    readonly tab: BrowserTabId;
    readonly image: {
        readonly width: number;
        readonly height: number;
        readonly mediaType: 'image/png';
        readonly bytes: Uint8Array;
    };
    readonly takenAt: string;
};
export type TabInfo = {
    readonly tab: BrowserTabId;
    readonly url: string;
    readonly title: string;
    readonly hold: TabHold;
};
export type BrowserDestination = {
    readonly url: string;
} | {
    readonly go: 'back' | 'forward' | 'reload';
};
export type BrowserIdentity = 'session' | 'tenant';
export declare const PASSWORD_MASK = "[password]";
export interface BrowserFacility<P> {
    open(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId | null;
        readonly destination: BrowserDestination;
        readonly identity?: BrowserIdentity;
    }): Promise<FacilityResult<PageBrief>>;
    find(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId;
        readonly query: string;
        readonly role: string | null;
    }): Promise<FacilityResult<Matches>>;
    read(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId;
        readonly what: 'text' | 'structure';
        readonly scope: ElementRef | null;
        readonly cursor: string | null;
        readonly limit?: number;
    }): Promise<FacilityResult<ReadPage>>;
    act(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId;
        readonly steps: readonly BrowserStep[];
        readonly expect?: string;
    }): Promise<FacilityResult<ActReport>>;
    shot(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId;
        readonly scope: ElementRef | null;
        readonly longSide: number;
    }): Promise<FacilityResult<PageFrame>>;
    tabs(request: FacilityRequest<P> & {
        readonly close: BrowserTabId | null;
    }): Promise<FacilityResult<readonly TabInfo[]>>;
    give(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId;
        readonly token: string;
        readonly returnAfterMs: number | null;
    }): Promise<FacilityResult<PageBrief>>;
    takeBack(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId;
        readonly token: string;
        readonly answered: boolean;
    }): Promise<FacilityResult<PageBrief>>;
    signInFacts(request: FacilityRequest<P> & {
        readonly tab: BrowserTabId;
    }): Promise<FacilityResult<SignInFacts>>;
}
declare module '@omne-harness/execution-environment-contract' {
    interface EnvironmentFacilities {
        browser: BrowserFacility<unknown>;
    }
}
export declare const browserFacility: FacilityDescriptor<'browser'>;
```

## 声明文件 `hold.d.ts`

```ts
export type TabHold = {
    readonly holder: 'agent';
    readonly locked: boolean;
} | ({
    readonly holder: 'person';
    readonly locked: boolean;
    readonly operating: boolean;
} & ({
    readonly why: 'card';
    readonly token: string;
} | {
    readonly why: 'person';
    readonly token: string | null;
}));
export declare const barredHold: (hold: TabHold) => boolean;
```

## 声明文件 `index.d.ts`

```ts
export { browserFacility, isSignInSubmit, PASSWORD_MASK, signInFieldOf } from './facility.ts';
export { BROWSER_BLOCK_KEY, BROWSER_BLOCK_SCHEMA_JSON, BROWSER_BLOCK_TITLE_CHARS, BROWSER_BLOCK_URL_CHARS, browserBlockSchema, browserBlockValueOf, executionBrowserBindings, executionBrowserBlock, type BrowserBlockTab, type BrowserBlockValue, } from './blocks.ts';
export type { ActReport, BrowserDestination, BrowserIdentity, BrowserFacility, BrowserStep, BrowserTabId, BrowserTarget, ElementRef, FillValue, Matches, OutlineItem, PageBrief, PageChallenge, PageEvent, PageFrame, PageViewport, ReadNode, ReadPage, ScrollDirection, SignInFacts, SignInFieldName, StepOutcome, StepRefusal, TabInfo, } from './facility.ts';
export { barredHold, type TabHold } from './hold.ts';
```

## 声明文件 `testing/browser-conformance.d.ts`

```ts
import type { FacilityRequest } from '@omne-harness/execution-environment-contract';
import { type ConformanceCase } from './case.ts';
import { type BrowserFacility } from '../index.ts';
export type BrowserConformanceSubject = Readonly<{
    facility: BrowserFacility<unknown>;
    request(): FacilityRequest<unknown>;
    site(path: string): string;
    secret: Readonly<{
        reference: string;
        text: string;
    }>;
    remembered: Readonly<{
        reference: string;
        text: string;
    }>;
    control?: {
        crash(): void | Promise<void>;
    };
    dispose?(): Promise<void>;
}>;
export type BrowserConformanceOptions = Readonly<{
    subject(): BrowserConformanceSubject | Promise<BrowserConformanceSubject>;
    waitMs?: number;
}>;
export declare function browserFacilityConformance(options: BrowserConformanceOptions): readonly ConformanceCase[];
```

## 声明文件 `testing/browser-site.d.ts`

```ts
import type { PageChallenge } from '../facility.ts';
export type SiteElement = {
    readonly kind: 'heading';
    readonly text: string;
} | {
    readonly kind: 'text';
    readonly text: string;
    readonly later?: true;
} | {
    readonly kind: 'textbox';
    readonly name: string;
    readonly frame?: string;
} | {
    readonly kind: 'password';
    readonly name: string;
    readonly frame?: string;
} | {
    readonly kind: 'select';
    readonly name: string;
    readonly options: readonly string[];
} | {
    readonly kind: 'button';
    readonly name: string;
    readonly action?: {
        readonly go: string;
    } | {
        readonly popup: string;
    };
    readonly disabled?: true;
    readonly covered?: true;
} | {
    readonly kind: 'link';
    readonly name: string;
    readonly href: string;
} | {
    readonly kind: 'canvas';
    readonly name: string;
} | {
    readonly kind: 'challenge';
    readonly vendor: PageChallenge;
};
export type SitePage = {
    readonly title: string;
    readonly elements: readonly SiteElement[];
    readonly cover?: {
        readonly name: string;
        readonly accept: string;
    };
};
export declare const BROWSER_TEST_SITE: Readonly<Record<string, SitePage>>;
export declare function browserTestPage(path: string): string;
```

## 声明文件 `testing/case.d.ts`

```ts
export type ConformanceCase = Readonly<{
    name: string;
    run(): Promise<void>;
}>;
export declare class NotApplicable extends Error {
}
export type CaseVerdict = Readonly<{
    name: string;
    status: 'pass' | 'not-applicable';
    reason?: string;
}>;
export declare function runConformanceCase(test: ConformanceCase): Promise<CaseVerdict>;
```

## 声明文件 `testing/index.d.ts`

```ts
export { createScriptedBrowserFacility, SCRIPTED_SITE_ORIGIN, type ScriptedBrowserFacility, type ScriptedSecrets, } from './scripted-browser.ts';
export { browserFacilityConformance, type BrowserConformanceSubject, type BrowserConformanceOptions, } from './browser-conformance.ts';
export { BROWSER_TEST_SITE, browserTestPage, type SiteElement, type SitePage, } from './browser-site.ts';
export { NotApplicable, runConformanceCase, type ConformanceCase, type CaseVerdict, } from './case.ts';
```

## 声明文件 `testing/png.d.ts`

```ts
export declare function scriptedPng(width: number, height: number): Uint8Array;
```

## 声明文件 `testing/scripted-browser.d.ts`

```ts
import { type BrowserFacility } from '../index.ts';
export declare const SCRIPTED_SITE_ORIGIN = "http://site.test";
export type ScriptedSecrets = Readonly<Record<string, Readonly<{
    text: string;
    destination: string;
    remembered?: true;
}>>>;
export type ScriptedBrowserFacility = Readonly<{
    facility: BrowserFacility<unknown>;
    crash(): void;
}>;
export declare function createScriptedBrowserFacility(secrets?: ScriptedSecrets): ScriptedBrowserFacility;
```
