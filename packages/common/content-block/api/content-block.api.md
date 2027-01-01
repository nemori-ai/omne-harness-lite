# @omne-harness/content-block 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `BlockId` · `index.d.ts`
- `BlockIdentityJudgment` · `index.d.ts`
- `BlockIdentityRejection` · `index.d.ts`
- `CONTENT_BLOCK_HEAD_KEYS` · `index.d.ts`
- `CONTENT_BLOCK_KINDS` · `index.d.ts`
- `ContentBlock` · `index.d.ts`
- `ContentBlockJudgment` · `index.d.ts`
- `ContentBlockKind` · `index.d.ts`
- `ContentBlockRejection` · `index.d.ts`
- `ContentReference` · `index.d.ts`
- `FileContentBlock` · `index.d.ts`
- `INCONVERTIBLE_REASONS` · `index.d.ts`
- `InconvertibleReason` · `index.d.ts`
- `MediaContentBlock` · `index.d.ts`
- `MediaFacts` · `index.d.ts`
- `Provenance` · `index.d.ts`
- `ReferenceContentBlock` · `index.d.ts`
- `RepresentationSnapshot` · `index.d.ts`
- `SliceOrigin` · `index.d.ts`
- `TextContentBlock` · `index.d.ts`
- `TextOrigin` · `index.d.ts`
- `ThinkingContentBlock` · `index.d.ts`
- `Visibility` · `index.d.ts`
- `isInconvertibleReason` · `index.d.ts`
- `judgeBlockIdentity` · `index.d.ts`
- `judgeContentBlock` · `index.d.ts`

## 声明文件 `index.d.ts`

```ts
export declare const CONTENT_BLOCK_KINDS: readonly [
    'text',
    'thinking',
    'voice',
    'image',
    'file'
];
export type ContentBlockKind = (typeof CONTENT_BLOCK_KINDS)[number];
declare const blockIdBrand: unique symbol;
export type BlockId = string & {
    readonly [blockIdBrand]: true;
};
export interface Visibility {
    readonly toHuman: boolean;
    readonly toModel: boolean;
}
export type TextOrigin = Readonly<{
    name: string;
    layer: string;
    version: string;
    digest: string;
}>;
export interface TextContentBlock {
    readonly kind: 'text';
    readonly id: BlockId;
    readonly visibility: Visibility;
    readonly text: string;
    readonly origin?: TextOrigin;
}
export interface ThinkingContentBlock {
    readonly kind: 'thinking';
    readonly id: BlockId;
    readonly visibility: Visibility;
    readonly text: string;
}
export interface MediaContentBlock {
    readonly kind: 'voice' | 'image';
    readonly id: BlockId;
    readonly visibility: Visibility;
    readonly mediaType: string;
    readonly inline: string;
}
export interface FileContentBlock {
    readonly name?: string;
    readonly presentation?: 'preview';
    readonly kind: 'file';
    readonly id: BlockId;
    readonly visibility: Visibility;
    readonly storage: string;
    readonly key: string;
    readonly mediaType: string;
}
export type ContentReference = Readonly<{
    storage: string;
    key: string;
    mediaType: string;
    bytes: string;
    digest: string;
}>;
export type SliceOrigin = Readonly<{
    of: ContentReference;
    at: Readonly<{
        start: number;
        end: number;
    }>;
}>;
export type MediaFacts = Readonly<{
    kind: 'image';
    widthPixels: number;
    heightPixels: number;
}> | Readonly<{
    kind: 'voice';
    durationMs: number;
    sampleRate: number;
    channels: number;
}> | Readonly<{
    kind: 'file';
}>;
export type Provenance = Readonly<{
    name: string;
    revision: string;
}>;
export declare const INCONVERTIBLE_REASONS: readonly [
    'encrypted',
    'damaged',
    'no-text',
    'too-large'
];
export type InconvertibleReason = (typeof INCONVERTIBLE_REASONS)[number];
export declare const isInconvertibleReason: (value: unknown) => value is InconvertibleReason;
export type RepresentationSnapshot = Readonly<{
    definition: Provenance;
    engine: Provenance;
}> & (Readonly<{
    outcome: 'converted';
    text: ContentReference | null;
    others: readonly ContentReference[];
}> | Readonly<{
    outcome: 'inconvertible';
    reason?: InconvertibleReason;
}>);
export type ReferenceContentBlock = Readonly<{
    kind: 'voice' | 'image' | 'file';
    id: BlockId;
    visibility: Visibility;
    ref: ContentReference;
    transcript: string | null;
    facts?: MediaFacts;
    snapshot?: RepresentationSnapshot;
    slice?: SliceOrigin;
}> & (Readonly<{
    name?: never;
    presentation?: never;
}> | Readonly<{
    kind: 'file';
    name: string;
    presentation?: 'preview';
}>);
export type ContentBlock = TextContentBlock | ThinkingContentBlock | MediaContentBlock | FileContentBlock | ReferenceContentBlock;
export type ContentBlockRejection = 'kind' | 'extra' | 'id' | 'visibility' | 'text' | 'media' | 'file' | 'ref' | 'storage' | 'key' | 'mediaType' | 'bytes' | 'digest' | 'transcript' | 'facts' | 'snapshot' | 'slice' | 'origin' | 'name' | 'presentation';
export type ContentBlockJudgment = {
    readonly ok: ContentBlock;
} | {
    readonly rejected: ContentBlockRejection;
};
export declare const CONTENT_BLOCK_HEAD_KEYS: Readonly<Record<ContentBlockKind, readonly string[]>>;
export type BlockIdentityRejection = 'extra' | 'id' | 'visibility';
export type BlockIdentityJudgment = {
    readonly ok: {
        readonly id: BlockId;
        readonly visibility: Visibility;
    };
} | {
    readonly rejected: BlockIdentityRejection;
};
export declare function judgeBlockIdentity(value: unknown): BlockIdentityJudgment;
export declare function judgeContentBlock(value: unknown): ContentBlockJudgment;
export {};
```
