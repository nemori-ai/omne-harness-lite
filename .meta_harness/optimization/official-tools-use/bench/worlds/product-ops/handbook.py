"""工作目录里的公司规程：每条题的真值都由代码照这些文字算出。规程只写业务规则，不提官方工具。

九份规程的正文在每种语言的语言包里（l10n/<语言>.py 的 DOCS），文件名也是那种语言的人会起的名字；节假日在同一个包的
HOLIDAYS 里，冲刺规划政策里列出的节假日由它填，算容量用的也是它，两处不会对不上。
"""

ORDER = ("metrics", "runbook", "experiments", "taxonomy", "triage", "planning", "releases", "style", "playbook")


def files(L):
    out = {}
    for key in ORDER:
        name, text = L.DOCS[key]
        out[f"docs/{name}"] = text.replace("{holidays}", L.holidays_text()) if key == "planning" else text
    return out
