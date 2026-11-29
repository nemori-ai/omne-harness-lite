# @omne-harness/page-bundle-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `PageBundlesProtocol` · `page-bundle-protocol.d.ts`
- `pageBundlesProtocol` · `page-bundle-protocol.d.ts`

## 声明文件 `index.d.ts`

```ts
export { pageBundlesProtocol, type PageBundlesProtocol } from './page-bundle-protocol.ts';
```

## 声明文件 `page-bundle-protocol.d.ts`

```ts
export declare const pageBundlesProtocol: {
    readonly operations: {
        readonly list: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly versions: readonly {
                        readonly commit: string;
                        readonly digest: string;
                        readonly note: string;
                        readonly publisher: string;
                        readonly time: import("@omne-harness/utc-instant").Instant;
                        readonly version: string;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly body: import("@omne-harness/public-contract").Codec<{}>;
        };
        readonly 'read-file': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly bytes: number;
                    readonly digest: string;
                    readonly next: number | null;
                    readonly part: Uint8Array<ArrayBufferLike>;
                }>;
                readonly 'not-found': import("@omne-harness/public-contract").Codec<{
                    readonly reason: "file" | "version";
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly limit: number;
                readonly offset: number;
                readonly path: string;
                readonly version: string;
            }>;
        };
    };
    readonly name: "page-bundles";
    readonly major: 1;
    readonly observations: {};
};
export type PageBundlesProtocol = typeof pageBundlesProtocol;
```
