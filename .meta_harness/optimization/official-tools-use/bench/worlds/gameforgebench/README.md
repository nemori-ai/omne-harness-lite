# GameForgeBench 世界：搭建指南

游戏修复与实现的题，原样用 [GamePhanesStudio/GamePhanes](https://github.com/GamePhanesStudio/GamePhanes)（MIT）`release/tasks/` 下 Godot 与 HTML5 的公开题：起点项目、题面、验证器与参考解，钉在提交 `4449f2930b26608789e404089c6d7672d47ad592`。没有业务系统，`open_live` 不挂接入点；agent 的 Shell 经 `AGENT_BIN = ["godot"]` 拿到 Godot 4.6.1。

## 装

来源的镜像装 Godot 4.6.1（Linux）。这里用 macOS 通用包，SHA-512 与官方 `SHA512-SUMS.txt` 一致：

```sh
mkdir -p ~/.cache/otu/godot/dl ~/.cache/otu/godot/4.6.1 && cd ~/.cache/otu/godot
curl -sSLo dl/Godot_v4.6.1-stable_macos.universal.zip \
  https://github.com/godotengine/godot/releases/download/4.6.1-stable/Godot_v4.6.1-stable_macos.universal.zip
shasum -a 512 dl/Godot_v4.6.1-stable_macos.universal.zip
# 59c7fc792c9a7a9b3c877b43fc6bdedfa3618e90f0d7d5fa77edb8d3bd64568af19bdfa6ecc8ec3eeaa17ad9cb65f7c93760de83b485ae4a33a679e730f7ffd9
# sha256: f43613ad72ab1cc9ef14383545f4de344844451a5c9c5f4ea4a923f1f34f91e4
unzip -q dl/Godot_v4.6.1-stable_macos.universal.zip -d 4.6.1
xattr -dr com.apple.quarantine 4.6.1/Godot.app

mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/GamePhanesStudio/GamePhanes.git
git -C GamePhanes checkout 4449f2930b26608789e404089c6d7672d47ad592
cd ~/.cache/otu && uv venv --python 3.12 venvs/gameforgebench
VIRTUAL_ENV=~/.cache/otu/venvs/gameforgebench uv pip install "mcp==2.3.0" uvicorn pyyaml==6.0.2 pytest==8.3.4
printf '#!/bin/sh\nexec "%s" "$@"\n' "$HOME/.cache/otu/godot/4.6.1/Godot.app/Contents/MacOS/Godot" > venvs/gameforgebench/bin/godot
chmod +x venvs/gameforgebench/bin/godot
```

HTML5 那道题的验证器要 `chromium`：用 [Web-Bench 世界](../webbench/README.md#装)装好的 Chrome for Testing（Playwright chromium 修订 1200，`~/.cache/otu/ms-playwright/chromium-1200/`），可用 `OTU_CHROMIUM` 换。

## 自检

在课题的 `bench/` 目录跑：

```sh
~/.cache/otu/venvs/gameforgebench/bin/godot --headless --version   # 4.6.1.stable.official.14d19694e
git -C ~/.cache/otu/src/GamePhanes rev-parse HEAD                  # 4449f2930b26608789e404089c6d7672d47ad592
git -C ~/.cache/otu/src/GamePhanes status --short | wc -l          # 0
~/.cache/otu/venvs/gameforgebench/bin/python -I data/collect.py gameforgebench /tmp/otu-gfb
# "candidates": 10, engine-not-godot-or-html5 6, no-reference-solution 1
```

## 这个世界给什么

- **工作目录。** Dockerfile 用 `COPY` 拷进 `/app` 的那些起点文件（清单在样本参数 `files` 里）。
- **交代。** `instruction.md` 原文；`godot-pixel-movement` 是中文，其余是英文。
- **判分。** 照来源的验证器，不用它的容器：工作目录拷成临时的 `app/`，题的 `tests/` 拷成临时的 `tests/`，把验证器脚本里写死的 `/app`、`/tests`、`/logs/verifier` 换成这几个临时目录，用 pytest 跑 `tests/test_outputs.py`，PATH 前面放 `godot`（4.6.1）与 `chromium`。来源每道题的 pytest 只有一个用例，它跑一个确定性的 Godot 或浏览器探针，看探针打印的哨兵。pytest 在新的进程组里跑，结束或超时（900 秒）都整组杀掉。
- **必经点。** 起点没过的用例，过了即成立；代价是参考解要写的文件数（多个用例时平分，至少 1）。
- **只能破坏。** 起点就过的用例现在仍过。起点的结果在 `build` 时跑一次，存进 `<状态目录>/baseline.json`。
- **回放。** 参考解取 `solution/solve.sh` 里 `cp -a "$SOLUTION_ROOT/<源>" /app/<目标>` 的每一行，一步写进工作目录；拷 `tests/` 与 `rubric.yaml` 进 `/app` 的行不收，验证器不读它们。
- **子领域。** `task.toml` 的说明以 Repair 或 Fix 开头的是 bugfix（4 道）；`godot-vehicle-effects` 标 2d，其余标 gameplay-logic。每题自成一家。

## 不收的

- Minecraft Paper（4 道）与 C++（2 道）：课题这一路只收 Godot 与 HTML5。
- `godot-battle-status-bars-gloss`：没有 `solution/solve.sh`，验证器也是另一套（`/grader`）。
- `benchmark/harbor-tasks/` 下的 3 道没收：它们是另一种布局，这一程没接。

## 量过的（2026-12-10，本机负载 25 到 30）

- **候选。** release/tasks 20 道里 Godot 与 HTML5 11 道，去掉没有参考解的 1 道，转出 10 条，`validate.py` 10 条全过：bugfix 4、gameplay-logic 5、2d 1；英文 9、中文 1。
- **一次 checks。** 记忆命中约 0.005 秒；新内容第一次 2.4 秒（godot-pixel-movement）、3.1 秒（html5-cyberpunk-engine，起 Chrome）。`build` 8 到 15 秒（含起点那次验证）。
- **进程。** pytest 在新的进程组里跑，结束或超时（900 秒）都整组杀掉。

