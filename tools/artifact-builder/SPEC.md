# @omne-harness/artifact-builder

## 总体架构

artifact-builder 是开发期的应用归档库，不发布，也不是产品的运行依赖。公共入口 `src/index.ts` 导出 `inventory`（文件清单）、`digest`（摘要）、`packageArtifact`、`runPackaging` 与 `signVersion`（给一个版本目录写摘要清单并签名）。应用的打包脚本静态适配它，由 `scripts/package-cli.sh` 这类入口调用。它自己只有一个命令 `sign-page-bundle`，给发行流程签页面包。

运行入口指向 `src`，固定的 Node 版本可以直接去类型执行。类型声明由 `build` 生成，`typecheck` 按 `source` 条件读源码，不先构建。首次打包不要求已经有 `dist/`。

## 领域边界

本包拥有：归档的文件闭包、构建标识与 `build-info.json` 的形状、归档的独占发布。

本包不拥有：每个应用归档里装什么、部署后检查什么。这些由应用的 `ArtifactDefinition` 给出。

## 心智模型

- 归档要么完整地出现在输出路径上，要么不出现。发布之后的报告失败不会撤回它。
- 打包期间锁文件或工作区清单变了，这次打包作废。

## 应然设计

- 输出路径必须以 `.tar.gz` 结尾，且不存在。
- 打包先构建成员及其上游，再用 `pnpm deploy --prod --offline` 把生产依赖部署进只属于本次的暂存目录。部署不再查依赖的发布时长（`minimum-release-age=0`）：它用的是工作区安装时已经过这道查验的锁文件，离线时取不到查验要的元数据。
- 定义可以列出随发行物带上、在成员之外构建的目录（`alongside`）：部署之后、部署后检查之前，在仓库根依次跑它的构建命令，再把它拷进 app 里定义给的位置，软链接原样保留；目标已经在时失败。
- 文件清单拒绝指向闭包之外的软链接。`BUILD_ID` 与 `build-info.json` 是保留路径，应用不能自带。
- 应用在 `ArtifactDefinition.verifyScript` 里声明部署后检查时，工具在独立的 app 目录里执行这段 Node ESM 脚本。检查通过才计算清单、摘要与发布归档，失败不发布。
- 打包前后比较 `pnpm-lock.yaml` 与 `pnpm-workspace.yaml` 的摘要，不同则报 `build-input-changed`，不发布。
- 归档经独占的硬链接发布到输出路径。发布之后的输出或清理失败时，有效的归档可能已经留在输出路径上。
- 工具只清理自己的暂存目录。
- `signVersion(目录, { entry, privateKey })` 把一个版本目录做成部署认得的发行方制品：写 `manifest.json`（格式号 1、入口、每个文件的 SHA-256）与 `manifest.sig`（对清单原字节的 Ed25519 签名，base64）。格式与核法归[装配的「装载与来源」](../../packages/assembly/SPEC.md#装载与来源)。目录里有软链接，或入口不是目录里的文件，就拒绝：部署不认这样的目录。再签一次会按现在的文件重写两个文件。私钥由调用方交入，本工具不从任何地方读它，也不写出它。
- `signPageBundle({ page, out, version, release, privateKey })` 做一版服务端供给的页面包：把构建好的桌面页面拷到 `out/<版本名>`，写 `release.json`（说明、谁发布的、时间、提交），再用 `signVersion` 以 `index.html` 为入口签，所以 `release.json` 在签名之下；版本名不合字母、数字与 `. _ + -`、时间不是 UTC 的时刻、那个版本目录已经在，都拒绝。命令 `sign-page-bundle` 只从环境变量 `PAGE_BUNDLE_PRIVATE_KEY` 取私钥，其余从参数取；工作流 `.github/workflows/page-bundle-sign.yml` 在要负责人确认的环境 `page-bundle-release` 里调它。

## 原则与约束

- 部署生产依赖时沿用根工作区 `onlyBuiltDependencies` 的白名单，让获准的原生依赖完成安装脚本。不用 `--ignore-scripts` 生成缺少原生模块的归档，也不放开全部依赖的脚本。
- 打包期间保持源码、锁文件与共享的 `dist/` 稳定，不并行运行构建。

## 不变式

- 部署后检查失败时，输出路径上不出现归档。
- 已有的输出路径不被覆盖。
- `signVersion` 签出来的目录，部署的 `verifyVersion` 用对应的公钥核得过；签完之后改一个文件就核不过。由 `tests/sign-version.spec.ts` 守，它用的是部署那一半的实现。
