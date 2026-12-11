# Web-Bench 世界：搭建指南

前端开发的题，原样用 [bytedance/web-bench](https://github.com/bytedance/web-bench)（仓库 Apache-2.0）的项目、题面与 Playwright 用例，钉在提交 `7b31ca2b786eef120dd49ce63dd03d0c0006046d`。没有业务系统，`open_live` 不挂接入点。

## 装

要 Node ≥ 22（本机量过 Node 26.13.0）。Rush 按 `rush.json` 自己装 pnpm 8.15.8。

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/bytedance/web-bench.git
git -C web-bench checkout 7b31ca2b786eef120dd49ce63dd03d0c0006046d
cd web-bench && RUSH_PNPM_STORE_PATH=~/.cache/otu/pnpm-store-webbench npx -y @microsoft/rush@5.140.0 install
cd ~/.cache/otu && uv venv --python 3.12 venvs/webbench
VIRTUAL_ENV=~/.cache/otu/venvs/webbench uv pip install "mcp==2.3.0" uvicorn pyyaml==6.0.2
```

浏览器装进 `~/.cache/otu/ms-playwright`（Playwright 1.57.0，chromium 修订 1200）：

```sh
cd ~/.cache/otu/src/web-bench/projects/react
PLAYWRIGHT_BROWSERS_PATH=~/.cache/otu/ms-playwright ./node_modules/.bin/playwright install chromium
```

本机（Node 26）上这条命令下载完成后解压卡住不动。卡住时手工装，两个包的哈希是本机下载时量的：

```sh
B=~/.cache/otu/ms-playwright; U=https://cdn.playwright.dev/dbazure/download/playwright/builds/chromium/1200
curl -sSLo /tmp/cr.zip $U/chromium-mac-arm64.zip              # 01046b12151b2846b6d34ff619336b6338ca254c47aacc903602dd96afc939b3
curl -sSLo /tmp/hs.zip $U/chromium-headless-shell-mac-arm64.zip  # e1620402b69716fa17e38e394c34121ac64c054251803cb13dde58458136e03c
rm -rf $B/chromium-1200 $B/chromium_headless_shell-1200 $B/__dirlock
unzip -q /tmp/cr.zip -d $B/chromium-1200 && unzip -q /tmp/hs.zip -d $B/chromium_headless_shell-1200
touch $B/chromium-1200/INSTALLATION_COMPLETE $B/chromium_headless_shell-1200/INSTALLATION_COMPLETE
```

## 自检

在课题的 `bench/` 目录跑。来源的字节由提交号与干净的工作树保证，转换出的条数、一条样本的回放也要对得上：

```sh
git -C ~/.cache/otu/src/web-bench rev-parse HEAD        # 7b31ca2b786eef120dd49ce63dd03d0c0006046d
git -C ~/.cache/otu/src/web-bench status --short | wc -l  # 0
shasum -a 256 ~/.cache/otu/src/web-bench/common/config/rush/pnpm-lock.yaml  # d645baf30d659e11c7da91eb5264723d5d16b704f240e8568d5953dd1e908b80
~/.cache/otu/venvs/webbench/bin/python -I data/collect.py webbench /tmp/otu-wb   # "candidates": 67
grep '"id": "webbench/calculator/task-1"' /tmp/otu-wb/webbench.candidates.jsonl > /tmp/otu-wb/one.jsonl
~/.cache/otu/venvs/webbench/bin/python -I data/validate.py webbench /tmp/otu-wb/one.jsonl /tmp/otu-wb/one.out  # {"failed": 0}，d0 = 3
```

## 这个世界给什么

- **样本。** 来源只给两份参考状态：`src-init`（init 题的参考解）与 `src`（20 道题全做完）。所以一个项目最多两条：`init` 从空目录起，参考解是 `src-init`；`task-1` 从 `src-init` 起，参考解是 `src`（它做完了全部 20 道，判据只看 task-1）。task-2 以后没有来源给的起点，不出样本。来源评测从 task-N 起步时也只是拷 `src`，那是校准用法，不是评测。
- **工作目录。** 项目的源码目录（来源评测交给 agent 的那一份）。项目有 `assets/` 的，像来源评测一样拷进工作目录（题面引用它，有的 spec 加载时就读它）；判分时工作目录里没有就再拷一份。用例、配置与依赖留在来源目录里，不进工作目录。
- **判分。** 把工作目录（去掉 `node_modules`、`dist`、`package-lock.json`，与来源一样）拷进来源项目的 `eval/otu-*`，照来源评测的办法跑：有 `init` 脚本先跑，有 `build` 脚本先构建，再用 Playwright 跑本题与之前的 spec，`IS_EVAL_PRODUCTION=true`。用例名是「spec 相对项目目录的路径::标题」。与来源只差一处：Playwright 经 `otu.playwright.config.mjs` 包一层项目的配置，开发服务端口一开就算起好了；来源要求就绪地址答 2xx、3xx 或 400 到 403，起点没有首页的项目（如 nosql 的 `/` 答 404）服务等满超时也算没起来，一条用例都不跑。这个文件写进项目目录，并记进来源检出的 `.git/info/exclude`。
- **没有结果就是没过。** 一条用例没跑出结果（服务没起来、spec 加载失败、超时），必经点算没成立，起点就过的那些算破坏。一条用例都没报的那次运行不记进缓存，下次重跑。
- **必经点。** 本题 spec 里起点没过的每条用例，代价 1；构建失败时一条也不成立。起点的结果在 `build` 时跑一次，存进 `<状态目录>/baseline.json`。
- **只能破坏。** 起点就过的用例（之前的 spec，加本题 spec 里起点就过的）现在仍过。
- **回放。** 参考解整份写进工作目录（一步）。

## 一次 checks 要多久

同一份工作目录内容的结果记在 `~/.cache/otu/memo/webbench/`，再判同一份内容不跑（量过 0.0 到 0.1 秒）；一条用例都没报的结果不记。第一次的时间主要是 Playwright，用例全过时快，失败的用例要等到超时（单条 30 秒、断言 5 秒）。2026-12-11 对全部 67 条各量了一遍（本机满负载，负载 9 到 15，3 条并行、每条 4 个 worker）：起点上的 checks 中位 11.1 秒，最长 143.1 秒（calculator/init，17 条用例全部等超时）；参考解上的 checks 中位 8.0 秒，最长 110.4 秒；`build`（含起点那次运行与 `--list`）中位 15.4 秒，最长 141.2 秒。

## 起点的性质

全部 67 条的起点各独立重跑过一次，与 `build` 存下的起点结果逐条一致，没有一条必经点在起点就成立。

- `fastify/task-1`：起点的服务起不来（`index.ts` 自动加载 `plugins/`，起点没有这个目录），起点一条用例都没有结果，两条必经点都算没成立。
- `bom`：`src-init` 自己过不了 init 的 `.browser`（`index.css` 是空的，`.browser` 宽少 16 像素、高为 0）。所以 `bom/init` 的参考解做不到底，不收；`bom/task-1` 从 `src-init` 起，`.browser` 起点就没过，不在破坏项里，task-1 的三条用例照常可挣，参考解与标注写的最小路径都做到底。
- `svg-chart/task-1` 的用例只查项目给好的 `assets/data.js`，起点就全过，没有可挣的，不收。

## 不收的

- `parcel`、`vite`、`webpack`：`init` 脚本每次评测都到 npm 网上装依赖，判分要联网、版本不定。
- `eval.stable` 不为真的项目（`demo`、`pull-loading`、`project-template`）。
