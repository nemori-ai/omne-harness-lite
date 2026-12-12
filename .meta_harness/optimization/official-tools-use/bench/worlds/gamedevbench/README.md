# GameDevBench 世界：搭建指南

游戏开发的题，原样用 [waynchi/gamedevbench](https://github.com/waynchi/gamedevbench)（Apache-2.0）的 Godot 项目、题面、测试场景与参考解，钉在提交 `54589a477d6c1a15255707a861db6b01126797aa`。没有业务系统，`open_live` 不挂接入点；agent 的 Shell 经 `AGENT_BIN = ["godot"]` 拿到 Godot。

## 装

Godot 4.4.1（来源锁这个版本），macOS 通用包，本机 arm64 上跑；SHA-512 与官方 `SHA512-SUMS.txt` 一致：

```sh
mkdir -p ~/.cache/otu/godot/dl ~/.cache/otu/godot/4.4.1 && cd ~/.cache/otu/godot
curl -sSLo dl/Godot_v4.4.1-stable_macos.universal.zip \
  https://github.com/godotengine/godot/releases/download/4.4.1-stable/Godot_v4.4.1-stable_macos.universal.zip
shasum -a 512 dl/Godot_v4.4.1-stable_macos.universal.zip
# e72933ed15db495a29c918b27adc83596b6a4dc59ec72c927e1591333df14f0eb57c515a94f9f5a0ed8a13053d55f6aedf56f2a2d828add2ef3f79c698db714b
# sha256: 6c670596d21afb7917c739d0b85b10b4ac6a44051ffa2a672f90bc7da5062864
unzip -q dl/Godot_v4.4.1-stable_macos.universal.zip -d 4.4.1
xattr -dr com.apple.quarantine 4.4.1/Godot.app
```

来源与 venv（判分只用来源的 `ValidationParser`，它只依赖标准库，所以不装来源的包与它那一串 agent 依赖）：

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/waynchi/gamedevbench.git
git -C gamedevbench checkout 54589a477d6c1a15255707a861db6b01126797aa
cd gamedevbench && bash unzip_tasks.sh          # 题与参考解按题打成 zip，解开到 tasks/ 与 tasks_gt/
cd ~/.cache/otu && uv venv --python 3.12 venvs/gamedevbench
VIRTUAL_ENV=~/.cache/otu/venvs/gamedevbench uv pip install "mcp==2.3.0" uvicorn pyyaml==6.0.2
printf '#!/bin/sh\nexec "%s" "$@"\n' "$HOME/.cache/otu/godot/4.4.1/Godot.app/Contents/MacOS/Godot" > venvs/gamedevbench/bin/godot
chmod +x venvs/gamedevbench/bin/godot
```

`venvs/gamedevbench/bin/godot` 是给 agent 的那一个命令（`run/deploy.mjs` 把它链进 PATH）。判分直接调 `~/.cache/otu/godot/4.4.1/Godot.app/Contents/MacOS/Godot`，可用 `OTU_GODOT` 换。

## 自检

在课题的 `bench/` 目录跑：

```sh
~/.cache/otu/venvs/gamedevbench/bin/godot --headless --version   # 4.4.1.stable.official.49a5bc7b6
git -C ~/.cache/otu/src/gamedevbench rev-parse HEAD              # 54589a477d6c1a15255707a861db6b01126797aa
git -C ~/.cache/otu/src/gamedevbench status --short | wc -l      # 0（解开的 tasks/、tasks_gt/ 被 .gitignore 盖住）
~/.cache/otu/venvs/gamedevbench/bin/python -I data/collect.py gamedevbench /tmp/otu-gdb   # "candidates": 323, requires-display 10
grep -E '"id": "gamedevbench/task_000[234]"' /tmp/otu-gdb/gamedevbench.candidates.jsonl > /tmp/otu-gdb/three.jsonl
~/.cache/otu/venvs/gamedevbench/bin/python -I data/validate.py gamedevbench /tmp/otu-gdb/three.jsonl /tmp/otu-gdb/three.out
# {"failed": 0}；task_0002 的 d0 = 3，task_0003 与 task_0004 的 d0 = 1
```

## 这个世界给什么

- **工作目录。** 来源交给 agent 的沙箱：`tasks/<题>` 去掉测试脚本与测试场景（`scripts/test.gd`、`.uid`、`scenes/test.tscn`）、`task_config.json`、`*.md`、`*.log` 与隐藏文件，再照来源先跑一次 `godot --headless --import --quit`，所以起点带 `.godot/` 导入缓存。来源的过滤（`_create_sandbox_environment`）去掉一切 `test` 打头的文件，连 task_0024、task_0025、task_0122 项目自己的 `resources/items/test_*.tres` 也去掉了，参考解因此过不了来源的 agent 判分；这里只去掉判分用的那三个文件。
- **交代。** `task_config.json` 的 `instruction` 原文。来源给 agent 的提示另拼了几句 Godot 用法（`GODOT_EXEC_PATH`、`/workspace`、录屏的命令），那几句不收。
- **判分。** 照来源 `validate`：工作目录拷进临时目录，盖上来源的 `scripts/test.gd`（与 `.uid`）、`scenes/test.tscn`，`--import --quit` 之后无头跑 `res://scenes/test.tscn`，用来源的 `ValidationParser` 读 `VALIDATION_PASSED`/`VALIDATION_FAILED`。来源的测试大多遇到第一处不符就退出，只给一个总结论，所以必经点只有一个 `test-scene-passes`，代价是参考解要写或删的文件数（Godot 自己生成的 `.uid`、`.import` 不算）。
- **只能破坏。** `assets-untouched`：起点就有、参考解没动的素材文件（图片、音频、模型、字体）不许删也不许改。清单在 `build` 时存进 `<状态目录>/assets.json`。
- **回放。** 参考解（`tasks_gt/<题>` 同样过滤后与起点的差）一步写进工作目录：文件全文，非 UTF-8 的用 base64。
- **子领域。** 来源没有逐题的四类标签（只有论文的占比：2D 33.3%、3D 26.7%、UI 20.1%、玩法 19.8%）。转换器按参考解改了什么来标（规则在 `data/sources/gamedevbench.py` 的 `_subdomain`），323 条标出 2d 176、gameplay-logic 69、ui 50、3d 28：3D 偏少、2D 偏多，是规则的近似，不是来源的标签。
- **家族。** 同一个教程项目：沿 `variant_of` 找到原题，取原题的视频号、教程来源或仓库；323 条分成 84 个家族。

## 量过的（2026-12-10，本机负载 25 到 60，同机有别的验证在跑）

- **候选。** 333 道里 `requires_display` 10 道不收，转出 323 条；`validate.py` 过 318 条，2d 174、gameplay-logic 67、ui 49、3d 28，83 个家族。
- **没过的 5 条，都是参考解在 agent 判分下过不了（`oracle-does-not-finish`）。** task_0082、task_0089、task_0107、task_0112：来源 `tasks/` 下的 `scripts/test.gd`（agent 跑完后判分用的）与 `tasks_gt/` 下的（来源校验参考解用的）不是同一份，参考解只过后者（333 道里两份不同的共 11 道，`scenes/test.tscn` 不同的 34 道）。task_0030：测试报 `Main scene missing`，它的主场景用 SunshineClouds2 的计算着色器，本机无头跑过不了；原因未再深查。
- **一次 checks。** 记忆命中 0.002 到 0.006 秒；新内容第一次 4.3 到 7.3 秒（task_0003、task_0150，主要是 `--import`）。`build` 4 到 7 秒（含起点导入）；素材多的题第一次冷导入量过 16.5 秒（task_0002）。
- **进程。** 每次调 Godot 都在新的进程组里跑，结束或超时（600 秒，来源的 `TIMEOUT`）都整组杀掉；超时的结论不记忆。
- **冒烟。** `gamedevbench/task_0003` 照手写金标准路径（读场景、写参考解、用 `godot` 跑一次项目）在真实部署里回放：`dN: 0`，没有破坏；agent 的 Shell 经 `AGENT_BIN` 跑 `godot` 退出码 0。

## 不收的

- `requires_display` 为真的 10 道：来源在 Linux 上用 Xvfb 开窗口跑，本机只无头跑。
- macOS 没有 bubblewrap，来源的 strict 隔离（命名空间、断网）不在这里；判分在临时目录里跑，不在工作目录里跑。
