"""LegalAgentBench（CSHaitao/LegalAgentBench，仓库没有许可文件，记 no-licence）：300 题全部去掉，原因是语料拿不到。

仓库只有题（data/dataset.json）与 37 个工具的说明；工具的实现与 17 个语料都在作者的远端服务上（agents.py 的
post_request）。维护者在 issue #2 写明语料只经 API 提供、尚未公开；那个 API 当初按报名手机号放行（GLM 法律挑战赛），
属于要登录同意才能拿的数据，按课题规矩不收。2026-12-10 实测两个地址都连不上：47.114.81.51:48000 拒绝连接，
comm.chatglm.cn 超时（issue #5 也报了同样的事）。没有语料就没有业务系统，也就推不出题要的检索结果，
所以这里只核对钉住的提交与题数，把每一题记成去掉。语料公开之后，转法是：把每题的金答案（key）写成案件研究记录的字段，
引用的语料行作出处。
"""

import json
import pathlib
import subprocess

COMMIT = "ec14d8ab1fc439bfd99cbefba08d8e27dafca534"
REPO = pathlib.Path.home() / ".cache/otu/src/LegalAgentBench"


def candidates():
    head = subprocess.run(["git", "-C", str(REPO), "rev-parse", "HEAD"], capture_output=True, text=True, check=True)
    if head.stdout.strip() != COMMIT:
        raise SystemExit(f"LegalAgentBench checkout is at {head.stdout.strip()}, expected {COMMIT}")
    tasks = json.loads((REPO / "data/dataset.json").read_text(encoding="utf-8"))
    return [], {"corpus-not-public": len(tasks)}
