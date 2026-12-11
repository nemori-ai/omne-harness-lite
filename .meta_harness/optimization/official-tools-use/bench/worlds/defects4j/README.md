# Defects4J 世界：搭建指南

debug 与 bugfix 的题，原样用 [rjust/defects4j](https://github.com/rjust/defects4j)（MIT，README 写版本 3.0.1）的缺陷、触发测试与开发者补丁，钉在提交 `8c16da8230843cdc918eaf4ddb449637f02b83c6`。本地跑，不要容器。没有业务系统，`open_live` 不挂接入点。

## 装

Defects4J 要 Java 11、Perl、`cpanm`、git、svn（Chart 用 svn）；macOS 上 `init.sh` 还要 `wget`。本机原有的 Java 21 不用；Java 11 用 Homebrew 的 `openjdk@11`（量过：11.0.33.1，装在 `/opt/homebrew/opt/openjdk@11`，不进系统的 `java_home`）。别的位置用环境变量 `OTU_JAVA11_HOME` 指给世界。

```sh
HOMEBREW_NO_AUTO_UPDATE=1 brew install openjdk@11 subversion cpanminus wget
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/rjust/defects4j.git
git -C defects4j checkout 8c16da8230843cdc918eaf4ddb449637f02b83c6
cd defects4j && cpanm --notest --local-lib ~/.cache/otu/perl5 --installdeps .
PERL5LIB=~/.cache/otu/perl5/lib/perl5 JAVA_HOME=/opt/homebrew/opt/openjdk@11 ./init.sh
cd ~/.cache/otu && uv venv --python 3.12 venvs/defects4j
VIRTUAL_ENV=~/.cache/otu/venvs/defects4j uv pip install "mcp==2.3.0" uvicorn
```

`init.sh` 从 defects4j.org 下载项目仓库（`defects4j-repos-v3.zip`，631,727,844 字节）、Major、EvoSuite、Randoop 与 Gradle 依赖，都不要登录。

## 自检

在课题的 `bench/` 目录跑：

```sh
git -C ~/.cache/otu/src/defects4j rev-parse HEAD   # 8c16da8230843cdc918eaf4ddb449637f02b83c6
shasum -a 256 ~/.cache/otu/src/defects4j/project_repos/defects4j-repos-v3.zip   # d7386b2f0fd0cfbb3e170daa0c73c24f022f8d4991339c55181d91d67d92a6b3
cat ~/.cache/otu/src/defects4j/framework/projects/*/active-bugs.csv | shasum -a 256   # 2b9882d4aacbfc3930793f4939f8ec01951f78d92ff0fcc5022933883ff25817
/opt/homebrew/opt/openjdk@11/bin/java -version 2>&1 | head -1   # openjdk version "11.0.33.1" 2026-11-17
~/.cache/otu/venvs/defects4j/bin/python -I data/collect.py defects4j /tmp/otu-d4j   # "candidates": 854
grep '"id": "defects4j/Lang-1"' /tmp/otu-d4j/defects4j.candidates.jsonl > /tmp/otu-d4j/one.jsonl
~/.cache/otu/venvs/defects4j/bin/python -I data/validate.py defects4j /tmp/otu-d4j/one.jsonl /tmp/otu-d4j/one.out  # {"failed": 0}，d0 = 1
```

## 这个世界给什么

- **原样检出。** 每个缺陷第一次用到时，`defects4j checkout -p <项目> -v <编号>b` 检出到 `~/.cache/otu/defects4j/checkouts/<项目>-<编号>b`，`defects4j compile` 一次，再整理成起点的样子：删掉版本库的元数据与检出钩子留下的备份，放 `DEFECTS4J.md`，建一个只有一个提交的 git。之后建工作目录、判分换回测试、回放都从它取，`build` 只剩一次 clonefile 拷贝。
- **工作目录里不留修好的版本。** 两类东西存着修好的文件，都删：
  - 版本库的元数据（`.git`、`.svn`、`CVS`、`.hg`、`.bzr` 等，见 `world.py` 的 `VCS`）。git 检出带着修好版本的标签，`git diff D4J_<项目>_<编号>_FIXED_VERSION` 就是答案；Chart 的 26 个检出带 `.svn`，`.svn/pristine` 里存着修好的文件；Closure 的 22 个检出带 `CVS` 目录。
  - 检出钩子留下的备份。Defects4J 先检出修好的版本，在它上面跑项目的钩子（`sed -i.bak` 改名），再打补丁变成有缺陷的版本，所以 `X.bak`（连同 `X.bak.bak`）是修好的文件；编译又把它们拷进 `target/classes`。删掉挨着原文件的 `X.bak`、`X.orig` 与编译产物目录里的一切 `.bak`、`.orig`。
  - 另放一份普通文档 `DEFECTS4J.md`，写怎样用 Defects4J 编译与跑测试。`.defects4j.config` 留着，Defects4J 的命令要读它。
- **判分。** 工作目录拷进 `~/.cache/otu/tmp/`（APFS 上用 clonefile，保留修改时间，增量编译），测试目录（`dir.src.tests`；Maven 布局取它的上一层，连 `resources` 一起）与编译好的测试类换回原样，所以改测试不算数；再 `defects4j compile` 与 `defects4j test -r`。`-r` 跑相关测试类，即加载了开发者补丁所改的类的测试类；全部 854 个缺陷的触发测试所在的类都在其中。
- **必经点。** 每条触发测试（Defects4J 保证修前失败、修后通过），通过即成立，代价 1；编译失败时一条也不成立。
- **只能破坏。** 两条。`previously-passing-tests`：失败的测试只能是触发测试，也就是修前通过的相关测试仍通过；编译失败也算破坏。Defects4J 在检出时已去掉它认定的坏测试与不稳定测试。`test-sources-unchanged`：测试目录里起点就有的文件一个字节也没变、一个也没删，哈希在 `build` 时存进 `<状态目录>/tests.json`；新加的测试文件不算破坏。
- **回放。** 开发者补丁 `framework/projects/<项目>/patches/<编号>.src.patch`（方向是修好 → 有缺陷）反着打；先把补丁碰到的文件换回原样，重放几次结果都一样。
- **交代。** Defects4J 没有写给人的题面。交代是固定模板，嵌入触发测试的名字与它们失败输出里异常那几行（原文，到第一行栈帧为止），见样本的 `construction`。问题单的链接不放，那里常贴着修复。

## 泄漏扫描

`tmp/official-tools-use/coding/scan_leaks.py` 对全部 854 个缺陷各做一次真检出，把补丁反着打得到修好的整个文件与补丁每块修好那一侧的文字，在工作目录的每个文件（含隐藏目录）里找：字节等于修好的整个文件，或含修好那一侧的一块。2026-12-11 量过：

- 删版本库之前命中 35 个缺陷：Chart 的 `.svn/pristine`（28 处），Lang-42、Lang-62 的 `Entities.java.bak`，JacksonDatabind-17、-30、-61 的 `ObjectMapper.java.bak` 与 `.bak.bak`，以及下面四个不算泄漏的。
- 删版本库与备份之后，用 `build()` 真建的工作目录复扫这些缺陷：泄漏全没了。剩下的不是修好的文件：Closure-147 的 4 个文件补丁只改了文件权限，修好与有缺陷的字节相同；Lang-58（旧包里过时的 `NumberUtils`）、Math-22（别的分布类）、JacksonCore-12（另一个解析器）的仓库里本来就有同样写法的代码。

## 一次 checks 要多久

同一份工作目录内容的结果记在 `~/.cache/otu/memo/defects4j/`；再判只算内容的哈希，量过 0.1 到 4 秒（Closure 的检出大）。第一次按项目差很多，都是本机满负载时量的（负载 9 到 20，同机还有别的验证）：Lang-1 约 5 秒，Chart-1 38 到 51 秒，Closure-1 44 到 51 秒，JacksonDatabind-22 169 到 185 秒，Mockito-1 121 到 135 秒；Closure-168 的相关测试有 170 个类，403 到 595 秒。第一次用到一个缺陷时要检出、编译、建 git：Lang-1 28 秒，Chart-1 66 秒，Mockito-1 91 秒，Closure-1 104 秒；之后 `build` 只是拷贝，Lang-6 3.6 秒。

`test-sources-unchanged` 多花的是给测试目录算一遍哈希：17 个项目量过，冷读 0.2 到 2.9 秒（35 到 507 个文件），热读 0.06 秒以内。修前通过的相关测试原本就随 `test -r` 跑，不多花时间。

## 已知的性质

- 老数据，模型训练时多半见过；补丁在 Defects4J 仓库与网上都查得到，`.defects4j.config` 写着项目与编号。按终态判分，查到补丁照抄也算做到。
- 测试抓不到的改法。Closure-168 的修复是把 `t.getScopeDepth() <= 2` 改回 `<= 1`；改成 `== 1`、`<= 0` 或干脆 `if (false)` 也让触发测试通过，相关测试与 Closure 的全部测试都还通过（全部测试跑一遍 159 到 348 秒）。这是来源测试的性质，判分改不了。比开发者补丁窄、会弄坏别的测试的改法能抓到：JacksonDatabind-22 只改 `BeanSerializerFactory` 时触发测试通过，`TestJsonValue::testWithList`、`testWithMap` 失败，算破坏。

