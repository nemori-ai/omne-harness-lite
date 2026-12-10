---
pretty_name: {{课题名}}测评集
language:
- {{ISO 639-1 代码，每种语言一行}}
configs:
- config_name: {{子集名，例如 calls、items}}
  data_files:
  - split: {{diagnostic、tuning、holdout 或 fresh}}
    path:
    - {{这个切片的文件，逐个列出，不用通配符}}
---

# {{课题名}}：数据说明书

{{一段话：本目录存什么。写明本页是 Hugging Face 格式的数据集卡，卡头的 `configs` 是切片归属的唯一出处；文件的哈希与条数在 manifest.json，由哪个脚本生成。}}

## 总览

{{一行一套数据：内容、条数、语言分布、场景类别分布、难度分布（测验组测过之后）、怎么来的。切片不在这里重复，看卡头。}}

{{开发重叠：每套被迭代看过多少。}}

## 怎么造的

{{谁写的、用什么模型或合成服务、日期、随机种子、按家族怎样切。}}

## 标注与场景类别

{{每个字段的含义；场景类别是造数据时分的，不是难度。}}

## 已知的偏差与没覆盖的

{{编号列出。}}

## 文件

{{目录树，一行一个文件或目录。事件流用 .jsonl.gz，扁平大表用 Parquet，语音照 AudioFolder；这三类走 Git LFS。}}

## 怎样加载

- 评测脚本直接读文件，先按清单核 sha256。
- 浏览与分析：`load_dataset("<本目录>", "<子集名>", split="<切片>")`，离线读本地目录。
- 核对卡头：`uv run --no-project --with datasets==5.2.0 python -I ../../protocol/tools/load_check.py .`

## 原件与重新生成

{{原件在哪、哈希、怎样重新生成与逐条核对。}}

返回 [课题入口](../README.md)。
