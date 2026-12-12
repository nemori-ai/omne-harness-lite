"""律所的文档系统与案件系统：我们造的最小业务系统，挂成两个接入点 `dms` 与 `matters`。

状态是一个库 `firm.json`，加按内容存一次的文书正文 `texts/<sha256>.txt`（正文建好就不再变，系统只引用）。
每个工具是 Firm 的一个方法：拒绝时抛 ValueError，原文交给 agent；规则由系统自己守（关闭的案件不收文件、
没查完冲突不开案件、字段值按格式收）。判分只读 `project(db)` 这张投影，不问运行着的对象。
"""

import copy
import difflib
import hashlib
import json
import re
import unicodedata
from pathlib import Path

TODAY = "2026-12-01"

# CUAD v1 的条款分类（名字与说明取 CUAD_v1_README.txt 的 Category List）。Document Name 与 Parties 不是条款，不进清单。
CLAUSES = {
    "Agreement Date": "The date of the contract.",
    "Effective Date": "The date when the contract is effective.",
    "Expiration Date": "On what date will the contract's initial term expire?",
    "Renewal Term": "What is the renewal term after the initial term expires? This includes automatic extensions and "
                    "unilateral extensions with prior notice.",
    "Notice to Terminate Renewal": "What is the notice period required to terminate renewal?",
    "Governing Law": "Which state/country's law governs the interpretation of the contract?",
    "Most Favored Nation": "Is there a clause that if a third party gets better terms on the licensing or sale of "
                           "technology/goods/services described in the contract, the buyer of such technology/goods/"
                           "services under the contract shall be entitled to those better terms?",
    "Non-Compete": "Is there a restriction on the ability of a party to compete with the counterparty or operate in a "
                   "certain geography or business or technology sector?",
    "Exclusivity": "Is there an exclusive dealing commitment with the counterparty? This includes a commitment to "
                   "procure all \"requirements\" from one party of certain technology, goods, or services or a "
                   "prohibition on licensing or selling technology, goods or services to third parties, or a "
                   "prohibition on collaborating or working with other parties), whether during the contract or after "
                   "the contract ends (or both).",
    "No-Solicit of Customers": "Is a party restricted from contracting or soliciting customers or partners of the "
                               "counterparty, whether during the contract or after the contract ends (or both)?",
    "Competitive Restriction Exception": "This category includes the exceptions or carveouts to Non-Compete, "
                                         "Exclusivity and No-Solicit of Customers above.",
    "No-Solicit of Employees": "Is there a restriction on a party's soliciting or hiring employees and/or contractors "
                               "from the counterparty, whether during the contract or after the contract ends (or both)?",
    "Non-Disparagement": "Is there a requirement on a party not to disparage the counterparty?",
    "Termination for Convenience": "Can a party terminate this contract without cause (solely by giving a notice and "
                                   "allowing a waiting period to expire)?",
    "ROFR/ROFO/ROFN": "Is there a clause granting one party a right of first refusal, right of first offer or right of "
                      "first negotiation to purchase, license, market, or distribute equity interest, technology, "
                      "assets, products or services?",
    "Change of Control": "Does one party have the right to terminate or is consent or notice required of the "
                         "counterparty if such party undergoes a change of control, such as a merger, stock sale, "
                         "transfer of all or substantially all of its assets or business, or assignment by operation "
                         "of law?",
    "Anti-Assignment": "Is consent or notice required of a party if the contract is assigned to a third party?",
    "Revenue/Profit Sharing": "Is one party required to share revenue or profit with the counterparty for any "
                              "technology, goods, or services?",
    "Price Restriction": "Is there a restriction on the ability of a party to raise or reduce prices of technology, "
                         "goods, or services provided?",
    "Minimum Commitment": "Is there a minimum order size or minimum amount or units per-time period that one party "
                          "must buy from the counterparty under the contract?",
    "Volume Restriction": "Is there a fee increase or consent requirement, etc. if one party's use of the product/"
                          "services exceeds certain threshold?",
    "IP Ownership Assignment": "Does intellectual property created by one party become the property of the "
                               "counterparty, either per the terms of the contract or upon the occurrence of certain "
                               "events?",
    "Joint IP Ownership": "Is there any clause providing for joint or shared ownership of intellectual property "
                          "between the parties to the contract?",
    "License Grant": "Does the contract contain a license granted by one party to its counterparty?",
    "Non-Transferable License": "Does the contract limit the ability of a party to transfer the license being granted "
                                "to a third party?",
    "Affiliate IP License-Licensor": "Does the contract contain a license grant by affiliates of the licensor or that "
                                     "includes intellectual property of affiliates of the licensor?",
    "Affiliate IP License-Licensee": "Does the contract contain a license grant to a licensee (incl. sublicensor) and "
                                     "the affiliates of such licensee/sublicensor?",
    "Unlimited/All-You-Can-Eat License": "Is there a clause granting one party an \"enterprise,\" \"all you can eat\" "
                                         "or unlimited usage license?",
    "Irrevocable or Perpetual License": "Does the contract contain a license grant that is irrevocable or perpetual?",
    "Source Code Escrow": "Is one party required to deposit its source code into escrow with a third party, which can "
                          "be released to the counterparty upon the occurrence of certain events (bankruptcy, "
                          "insolvency, etc.)?",
    "Post-Termination Services": "Is a party subject to obligations after the termination or expiration of a "
                                 "contract, including any post-termination transition, payment, transfer of IP, "
                                 "wind-down, last-buy, or similar commitments?",
    "Audit Rights": "Does a party have the right to audit the books, records, or physical locations of the "
                    "counterparty to ensure compliance with the contract?",
    "Uncapped Liability": "Is a party's liability uncapped upon the breach of its obligation in the contract? This "
                          "also includes uncap liability for a particular type of breach such as IP infringement or "
                          "breach of confidentiality obligation.",
    "Cap on Liability": "Does the contract include a cap on liability upon the breach of a party's obligation? This "
                        "includes time limitation for the counterparty to bring claims or maximum amount for recovery.",
    "Liquidated Damages": "Does the contract contain a clause that would award either party liquidated damages for "
                          "breach or a fee upon the termination of a contract (termination fee)?",
    "Warranty Duration": "What is the duration of any warranty against defects or errors in technology, products, or "
                         "services provided under the contract?",
    "Insurance": "Is there a requirement for insurance that must be maintained by one party for the benefit of the "
                 "counterparty?",
    "Covenant Not to Sue": "Is a party restricted from contesting the validity of the counterparty's ownership of "
                           "intellectual property or otherwise bringing a claim against the counterparty for matters "
                           "unrelated to the contract?",
    "Third Party Beneficiary": "Is there a non-contracting party who is a beneficiary to some or all of the clauses in "
                               "the contract and therefore can enforce its rights against a contracting party?",
}

# 合同档案字段：键 → (值的种类, 对应的条款分类)。flag 是 yes/no；duration 是「数 单位」或 none。
PROFILE_FIELDS = {
    "agreement_date": ("date", "Agreement Date"),
    "governing_law": ("jurisdiction", "Governing Law"),
    "renewal_term": ("duration", "Renewal Term"),
    "renewal_notice": ("duration", "Notice to Terminate Renewal"),
    "anti_assignment": ("flag", "Anti-Assignment"),
    "change_of_control": ("flag", "Change of Control"),
    "non_compete": ("flag", "Non-Compete"),
    "exclusivity": ("flag", "Exclusivity"),
    "termination_for_convenience": ("flag", "Termination for Convenience"),
    "cap_on_liability": ("flag", "Cap on Liability"),
    "uncapped_liability": ("flag", "Uncapped Liability"),
    "audit_rights": ("flag", "Audit Rights"),
    "insurance": ("flag", "Insurance"),
    "most_favored_nation": ("flag", "Most Favored Nation"),
    "liquidated_damages": ("flag", "Liquidated Damages"),
    "ip_ownership_assignment": ("flag", "IP Ownership Assignment"),
    "rofr_rofo_rofn": ("flag", "ROFR/ROFO/ROFN"),
    "license_grant": ("flag", "License Grant"),
    "post_termination_services": ("flag", "Post-Termination Services"),
    "minimum_commitment": ("flag", "Minimum Commitment"),
}
VALUE_FORMAT = {
    "date": "a calendar date, written YYYY-MM-DD",
    "jurisdiction": "the state, province or country whose law governs, e.g. New York or England and Wales",
    "duration": "a number and a unit (days, weeks, months or years, in English or in the firm's working language), e.g. 60 days or 2 years; none if the contract has no such term",
    "flag": "yes if the contract contains such a clause, otherwise no",
}

DOC_TYPES = ["Affiliate Agreement", "Agency Agreement", "Co-Branding Agreement", "Collaboration Agreement",
             "Consulting Agreement", "Development Agreement", "Distribution Agreement", "Endorsement Agreement",
             "Franchise Agreement", "Hosting Agreement", "IP Agreement", "Joint Venture Agreement", "License Agreement",
             "Maintenance Agreement", "Manufacturing Agreement", "Marketing Agreement", "Non-Compete Agreement",
             "Outsourcing Agreement", "Promotion Agreement", "Reseller Agreement", "Services Agreement",
             "Sponsorship Agreement", "Strategic Alliance Agreement", "Supply Agreement", "Transportation Agreement",
             "Memo", "Correspondence", "Board Minutes"]
DOC_STATUSES = ("received", "draft", "executed")
RISKS = ("low", "medium", "high")
OUTCOMES = ("met", "deviation")
RATINGS = ("standard", "low", "medium", "high")
CHANGE_TYPES = ("added", "deleted", "modified")
CONFLICT_RESULTS = ("clear", "potential", "conflict")

US_STATES = ["Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware",
             "District of Columbia", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas",
             "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi",
             "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York",
             "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island",
             "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington",
             "West Virginia", "Wisconsin", "Wyoming"]
OTHER_JURISDICTIONS = ["England and Wales", "Scotland", "Ontario", "British Columbia", "Quebec", "Alberta",
                       "Nova Scotia", "People's Republic of China", "Hong Kong", "Taiwan", "Japan", "Singapore",
                       "India", "Israel", "Germany", "France", "Netherlands", "Switzerland", "Spain", "Italy",
                       "Belgium", "Ireland", "Sweden", "Victoria", "New South Wales", "South Africa", "Colombia",
                       "Kazakhstan", "Papua New Guinea", "United States"]
JURISDICTIONS = US_STATES + OTHER_JURISDICTIONS
_JURISDICTION_ALIASES = {
    "england": "England and Wales", "england & wales": "England and Wales", "wales": "England and Wales",
    "united kingdom": "England and Wales", "uk": "England and Wales", "china": "People's Republic of China",
    "prc": "People's Republic of China", "the people's republic of china": "People's Republic of China",
    "republic of south africa": "South Africa", "republic of kazakhstan": "Kazakhstan",
    "federal republic of germany": "Germany", "the netherlands": "Netherlands", "dc": "District of Columbia",
    "washington dc": "District of Columbia", "washington d.c.": "District of Columbia", "usa": "United States",
    "united states of america": "United States", "massachussets": "Massachusetts",
}

_SUFFIXES = {"incorporated": "inc", "inc": "inc", "corporation": "corp", "corp": "corp", "company": "co", "co": "co",
             "limited": "ltd", "ltd": "ltd", "llc": "llc", "l.l.c": "llc", "plc": "plc", "lp": "lp", "l.p": "lp",
             "llp": "llp", "gmbh": "gmbh", "ag": "ag", "sa": "sa", "s.a": "sa", "nv": "nv", "n.v": "nv", "bv": "bv",
             "b.v": "bv", "pty": "pty", "pte": "pte", "sarl": "sarl", "spa": "spa", "s.p.a": "spa", "kk": "kk",
             "sas": "sas", "s.a.s": "sas", "s.a.r.l": "sarl", "ооо": "ooo", "ао": "ao", "пао": "pao"}
# 写成几个词或不带空格的公司形式（法、俄、阿、中、日、韩）：在分词之前整段换成与短写相同的代号，长的先换。
_SUFFIX_PHRASES = [(re.compile(re.escape(k)), v) for k, v in sorted({
    "société par actions simplifiée": "sas", "société à responsabilité limitée": "sarl", "société anonyme": "sa",
    "публичное акционерное общество": "pao", "акционерное общество": "ao",
    "общество с ограниченной ответственностью": "ooo",
    "ذات مسؤولية محدودة": "llcae", "ذات المسؤولية المحدودة": "llcae", "شركة مساهمة عامة": "pjscae",
    "股份有限公司": "jsccn", "有限责任公司": "ltdcn", "有限責任公司": "ltdcn", "股份公司": "jsccn", "有限公司": "ltdcn",
    "株式会社": "kk", "(株)": "kk", "合同会社": "gk", "(同)": "gk", "有限会社": "yk", "(有)": "yk",
    "유한책임회사": "llckr", "주식회사": "jusik", "(주)": "jusik", "유한회사": "yuhan", "(유)": "yuhan",
}.items(), key=lambda kv: -len(kv[0]))] + [
    (re.compile(r"(?<!\w)ذ\.?\s?م\.?\s?م\.?(?!\w)"), "llcae"), (re.compile(r"(?<!\w)ش\.?\s?م\.?\s?ع\.?(?!\w)"), "pjscae")]
SUFFIX_CODES = set(_SUFFIXES.values()) | {code for _, code in _SUFFIX_PHRASES}
_NOT_NAME = {"the", "شركة"}
_ARABIC_MARKS = re.compile(r"[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
_ALEF = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا"})


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def paragraphs(text):
    """一份文书的段落：空行分段，去掉首尾空白，丢掉空段。段号从 1 起。"""
    return [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]


def norm(text):
    """存与比的文本一律先做 NFC，去掉首尾空白。"""
    return unicodedata.normalize("NFC", str(text)).strip()


def fold(text):
    """不分大小写的比较键：NFKC 后 casefold，空白并成一个，去掉阿拉伯文的标音符号与延长线。不去拉丁字母的重音，
    因为去组合符会把俄文的 й、日文的濁点一起去掉。"""
    s = unicodedata.normalize("NFKC", str(text)).casefold()
    s = _ARABIC_MARKS.sub("", s)
    return re.sub(r"\s+", " ", s).strip()


def label_key(label):
    """版本标签的比较键：人手打的标签只认字，不认大小写、全半角、首尾标点与引号。"""
    return fold(label).strip(" \"'“”‘’«»「」『』.。:：")


def name_key(name):
    """同一个法律实体的名字比较键：大小写、标点、空白、阿拉伯文标音与同一公司形式的全称简称都不算差别；
    公司形式不同算不同实体。英文名字的结果与只认 ASCII 时相同。"""
    s = fold(name).translate(_ALEF).replace("&", " and ")
    for pattern, code in _SUFFIX_PHRASES:
        s = pattern.sub(f" {code} ", s)
    s = re.sub(r"[“”\"'’‘«»„「」『』]", "", s)
    s = re.sub(r"[,()、，،]", " ", s)
    words = []
    for w in s.split():
        w = w.strip(".")
        if not w:
            continue
        w = _SUFFIXES.get(w, w)
        if w in SUFFIX_CODES:
            words.append(w)
        elif w not in _NOT_NAME:
            w = re.sub(r"[^\w]|_", "", w)
            if w:
                words.append(w)
    return " ".join(words)


def _unspaced(word):
    """中日韩的名字不按空格分词：字号与行业连写，查找按前缀与子串。"""
    c = word[:1]
    return bool(c) and ("\u3040" <= c <= "\u30ff" or "\u3400" <= c <= "\u9fff" or "\uac00" <= c <= "\ud7af"
                        or "\uf900" <= c <= "\ufaff")


def name_words(name):
    """名字里去掉公司形式之后的词。"""
    return [w for w in name_key(name).split() if w not in SUFFIX_CODES]


def word_hit(query_word, words):
    """查询里的一个词在不在名字里：拼音文字整词相同；中日韩是名字某个词的一段。"""
    return any(query_word in w for w in words) if _unspaced(query_word) else query_word in words


def token_hit(token, name):
    """登记簿的一个名字带不带这个区分词：拼音文字是同一个词，中日韩是某个词以它开头。"""
    words = name_words(name)
    return any(w.startswith(token) for w in words) if _unspaced(token) else token in words


def search_token(name):
    """登记簿检索用的区分词：第一个不是公司形式的词；中日韩取它的前两个字（字号）。"""
    words = name_words(name)
    if not words:
        raise ValueError("give at least one word of the name")
    return words[0][:2] if _unspaced(words[0]) else words[0]


def canon_jurisdiction(text):
    s = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", str(text))).strip().strip(".")
    low = s.casefold()
    low = re.sub(r"^(the )?(laws? of )?(the )?", "", low)
    low = re.sub(r"^(state|commonwealth|province|district) of ", "", low) if not low.startswith("district of columbia") else low
    low = re.sub(r",? ?(canada|usa|u\.s\.a\.|united states|australia|uk|united kingdom)$", "", low).strip()
    if low in _JURISDICTION_ALIASES:
        return _JURISDICTION_ALIASES[low]
    for j in JURISDICTIONS:
        if j.lower() == low:
            return j
    raise ValueError(f"unknown jurisdiction {text!r}; write the state, province or country, e.g. New York, Ontario, "
                     f"England and Wales")


_UNITS = {"days": ["day", "days", "天", "日", "日間", "일", "jour", "jours", "день", "дня", "дней", "يوم", "يوما", "أيام",
                    "ايام"],
          "weeks": ["week", "weeks", "周", "星期", "週", "週間", "주", "semaine", "semaines", "неделя", "недели", "недель",
                    "أسبوع", "اسبوع", "أسبوعا", "اسبوعا", "أسابيع", "اسابيع"],
          "months": ["month", "months", "个月", "個月", "か月", "ヶ月", "カ月", "ヵ月", "ケ月", "か月間", "ヶ月間", "カ月間", "개월",
                     "mois", "месяц", "месяца", "месяцев", "شهر", "شهرا", "أشهر", "اشهر", "شهور"],
          "years": ["year", "years", "年", "年間", "년", "an", "ans", "année", "années", "год", "года", "лет", "سنة", "سنوات",
                    "سنين", "عام", "عاما", "أعوام", "اعوام"]}
_UNITS = {word: unit for unit, words in _UNITS.items() for word in words}
_NONE = {"none", "no", "n/a", "not applicable", "无", "無", "なし", "없음", "aucun", "aucune", "néant", "нет", "отсутствует",
         "لا يوجد", "لا شيء"}
# 阿拉伯文里一与二不写数字：「شهر واحد」「شهران」。
_ARABIC_COUNTED = {"يوم واحد": "1 days", "يومان": "2 days", "أسبوع واحد": "1 weeks", "أسبوعان": "2 weeks",
                   "شهر واحد": "1 months", "شهران": "2 months", "سنة واحدة": "1 years", "سنتان": "2 years",
                   "عام واحد": "1 years", "عامان": "2 years"}


def canon_duration(text):
    """「数 单位」的规范写法：周折成天，年折成月；none 表示合同没有这一项。单位可用七种语言写。"""
    s = fold(text)
    if s in _NONE:
        return "none"
    s = _ARABIC_COUNTED.get(s, s)
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(\S+)", s)
    if not m or m.group(2) not in _UNITS:
        raise ValueError(f"cannot read duration {text!r}; write a number and a unit, e.g. 60 days, 6 months or 1 year, "
                         f"or none")
    n, unit = float(m.group(1)), _UNITS[m.group(2)]
    if unit == "weeks":
        n, unit = n * 7, "days"
    if unit == "years":
        n, unit = n * 12, "months"
    if n != int(n) or n <= 0:
        raise ValueError(f"duration {text!r} must come to a whole positive number of days or months")
    return f"{int(n)} {unit}"


def canon_date(text):
    s = unicodedata.normalize("NFKC", str(text)).strip()
    m = (re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
         or re.fullmatch(r"(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日일]?", s))
    if not m:
        raise ValueError(f"cannot read date {text!r}; write YYYY-MM-DD")
    y, mo, d = (int(g) for g in m.groups())
    if not (1 <= mo <= 12 and 1 <= d <= 31):
        raise ValueError(f"{text!r} is not a calendar date")
    return f"{y:04d}-{mo:02d}-{d:02d}"


def canon_flag(text):
    s = fold(text)
    if s in ("yes", "y", "true"):
        return "yes"
    if s in ("no", "n", "false"):
        return "no"
    raise ValueError(f"flag fields take yes or no, not {text!r}")


CANON = {"date": canon_date, "jurisdiction": canon_jurisdiction, "duration": canon_duration, "flag": canon_flag}


def canon_clause(text):
    low = fold(text)
    for c in CLAUSES:
        if c.casefold() == low:
            return c
    near = difflib.get_close_matches(str(text), list(CLAUSES), n=3, cutoff=0.5)
    raise ValueError(f"unknown clause category {text!r}" + (f"; did you mean {', '.join(near)}?" if near else
                                                            "; see the clause category list"))


def _word_diff(old, new):
    a, b = old.split(), new.split()
    out = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if op == "equal":
            out.append(" ".join(a[i1:i2]))
        if op in ("delete", "replace"):
            out.append("[-" + " ".join(a[i1:i2]) + "-]")
        if op in ("insert", "replace"):
            out.append("{+" + " ".join(b[j1:j2]) + "+}")
    return " ".join(out)


def redline(old_text, new_text):
    """段落级比对：每一处改动一条，带两边的段号；改过的段落给逐词标记 [-删去-]{+加上+}。"""
    a, b = paragraphs(old_text), paragraphs(new_text)
    changes = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        if op == "replace" and i2 - i1 == j2 - j1:
            for k in range(i2 - i1):
                changes.append({"op": "changed", "from_paragraph": i1 + k + 1, "to_paragraph": j1 + k + 1,
                                "redline": _word_diff(a[i1 + k], b[j1 + k])})
            continue
        for k in range(i1, i2):
            changes.append({"op": "removed paragraph", "from_paragraph": k + 1, "to_paragraph": None, "text": a[k]})
        for k in range(j1, j2):
            changes.append({"op": "new paragraph", "from_paragraph": None, "to_paragraph": k + 1, "text": b[k]})
    return changes


class Firm:
    """一家律所的两套系统共用一个库。工具方法的参数就是 MCP 的参数，说明在 TOOLS 里。"""

    def __init__(self, db, texts: Path):
        self.db, self.texts = db, Path(texts)

    # ----- lookups -----
    def _find(self, table, key, value, what):
        for row in self.db[table]:
            if row[key] == value:
                return row
        raise ValueError(f"no {what} {value!r}")

    def _doc(self, document_id):
        return self._find("documents", "id", str(document_id).strip(), "document")

    def _matter(self, matter_id):
        return self._find("matters", "id", str(matter_id).strip(), "matter")

    def _intake(self, intake_id):
        return self._find("intakes", "id", str(intake_id).strip(), "intake")

    def _org(self, org_id):
        return self._find("organizations", "id", str(org_id).strip(), "organization")

    def _next(self, prefix):
        self.db["seq"][prefix] = self.db["seq"].get(prefix, 0) + 1
        return f"{prefix}-{self.db['seq'][prefix]:04d}"

    def _text(self, doc, version):
        versions = doc["versions"]
        if not versions:
            raise ValueError(f"document {doc['id']} has no versions")
        if version in (0, None):
            return versions[-1], (self.texts / f"{versions[-1]['sha']}.txt").read_text(encoding="utf-8")
        for v in versions:
            if v["n"] == int(version):
                return v, (self.texts / f"{v['sha']}.txt").read_text(encoding="utf-8")
        raise ValueError(f"document {doc['id']} has versions {[v['n'] for v in versions]}, not {version}")

    def _doc_summary(self, d):
        return {"document_id": d["id"], "title": d["title"], "matter_id": d["matter_id"], "status": d["status"],
                "doc_type": d["doc_type"], "versions": len(d["versions"])}

    # ----- dms -----
    def list_documents(self, matter_id: str = "", unfiled_only: bool = False) -> list:
        if unfiled_only:
            return [self._doc_summary(d) for d in self.db["documents"] if d["matter_id"] is None]
        if not matter_id:
            raise ValueError("give a matter_id, or unfiled_only=true for documents not yet filed")
        self._matter(matter_id)
        return [self._doc_summary(d) for d in self.db["documents"] if d["matter_id"] == matter_id.strip()]

    def get_document(self, document_id: str) -> dict:
        d = self._doc(document_id)
        cp = self._org(d["counterparty_id"]) if d["counterparty_id"] else None
        return {"document_id": d["id"], "title": d["title"], "matter_id": d["matter_id"], "doc_type": d["doc_type"],
                "status": d["status"], "execution_date": d["execution_date"],
                "counterparty": {"organization_id": cp["id"], "name": cp["name"]} if cp else None,
                "received_from": d.get("received_from"),
                "versions": [{"version": v["n"], "label": v["label"], "added": v["added"],
                              "paragraphs": len(paragraphs((self.texts / f"{v['sha']}.txt").read_text(encoding="utf-8")))}
                             for v in d["versions"]],
                "profile_fields": dict(sorted(d["fields"].items())), "review_rating": d["review_rating"]}

    def read_document(self, document_id: str, version: int = 0, start_paragraph: int = 1, max_chars: int = 12000) -> dict:
        d = self._doc(document_id)
        v, text = self._text(d, version)
        ps = paragraphs(text)
        start = max(1, int(start_paragraph))
        if start > len(ps):
            raise ValueError(f"version {v['n']} has {len(ps)} paragraphs")
        out, used = [], 0
        for k in range(start - 1, len(ps)):
            if out and used + len(ps[k]) > int(max_chars):
                break
            out.append({"paragraph": k + 1, "text": ps[k]})
            used += len(ps[k])
        nxt = out[-1]["paragraph"] + 1
        return {"document_id": d["id"], "version": v["n"], "total_paragraphs": len(ps), "paragraphs": out,
                "next_paragraph": nxt if nxt <= len(ps) else None}

    def search_document(self, document_id: str, query: str, version: int = 0) -> dict:
        d = self._doc(document_id)
        v, text = self._text(d, version)
        words = re.findall(r"\w+", fold(query))
        if not words:
            raise ValueError("query is empty")
        hits = []
        for k, p in enumerate(paragraphs(text), 1):
            low = fold(p)
            if all(w in low for w in words):
                hits.append({"paragraph": k, "text": p if len(p) <= 1500 else p[:1500] + " …"})
        return {"document_id": d["id"], "version": v["n"], "matches": len(hits), "paragraphs": hits[:20]}

    def compare_versions(self, document_id: str, from_version: int, to_version: int) -> dict:
        d = self._doc(document_id)
        va, ta = self._text(d, int(from_version))
        vb, tb = self._text(d, int(to_version))
        return {"document_id": d["id"], "from_version": va["n"], "to_version": vb["n"], "changes": redline(ta, tb)}

    def list_profile_fields(self) -> list:
        return [{"field": k, "value": VALUE_FORMAT[kind], "clause": clause, "meaning": CLAUSES[clause]}
                for k, (kind, clause) in PROFILE_FIELDS.items()]

    def set_profile_field(self, document_id: str, field: str, value: str) -> dict:
        d = self._doc(document_id)
        if field not in PROFILE_FIELDS:
            raise ValueError(f"unknown profile field {field!r}; fields are {', '.join(PROFILE_FIELDS)}")
        d["fields"][field] = CANON[PROFILE_FIELDS[field][0]](value)
        return {"document_id": d["id"], "field": field, "value": d["fields"][field]}

    def clear_profile_field(self, document_id: str, field: str) -> dict:
        d = self._doc(document_id)
        if field not in d["fields"]:
            raise ValueError(f"field {field!r} is not set on {d['id']}")
        del d["fields"][field]
        return {"document_id": d["id"], "cleared": field}

    def list_doc_types(self) -> list:
        return list(DOC_TYPES)

    def find_organizations(self, name: str) -> list:
        words = name_words(name)
        if not words:
            raise ValueError("give at least one word of the organization's name")
        return [{"organization_id": o["id"], "name": o["name"]} for o in self.db["organizations"]
                if all(word_hit(w, name_key(o["name"]).split()) for w in words)]

    def _profile(self, d, doc_type, counterparty_id, status, execution_date):
        if doc_type:
            if doc_type not in DOC_TYPES:
                raise ValueError(f"unknown document type {doc_type!r}; see the document type list")
            d["doc_type"] = doc_type
        if counterparty_id:
            d["counterparty_id"] = self._org(counterparty_id)["id"]
        if execution_date:
            d["execution_date"] = canon_date(execution_date)
        if status:
            if status not in DOC_STATUSES:
                raise ValueError(f"status is one of {', '.join(DOC_STATUSES)}")
            d["status"] = status
        if d["status"] == "executed" and not d["execution_date"]:
            raise ValueError("an executed document needs its execution date")

    def file_document(self, document_id: str, matter_id: str, doc_type: str, counterparty_id: str, status: str,
                      execution_date: str = "") -> dict:
        d = self._doc(document_id)
        if d["matter_id"] is not None:
            raise ValueError(f"{d['id']} is already filed in {d['matter_id']}")
        m = self._matter(matter_id)
        if m["status"] != "open":
            raise ValueError(f"matter {m['id']} is {m['status']}; documents can only be filed in open matters")
        trial = copy.deepcopy(d)
        self._profile(trial, doc_type, counterparty_id, status, execution_date)
        if not trial["doc_type"] or not trial["counterparty_id"]:
            raise ValueError("filing needs a document type and a counterparty")
        d.update(trial, matter_id=m["id"])
        self.db["filing_log"].append({"id": self._next("FL"), "document_id": d["id"], "matter_id": m["id"],
                                      "action": "filed", "version": d["versions"][-1]["n"], "on": TODAY})
        return self.get_document(d["id"])

    def add_version(self, document_id: str, source_document_id: str, label: str) -> dict:
        target, source = self._doc(document_id), self._doc(source_document_id)
        if target["id"] == source["id"]:
            raise ValueError("a document cannot be added to itself")
        if source["matter_id"] is not None:
            raise ValueError(f"{source['id']} is filed in {source['matter_id']}; only unfiled documents can be added as a version")
        if target["matter_id"] is None:
            raise ValueError(f"{target['id']} is not filed in a matter yet")
        if self._matter(target["matter_id"])["status"] != "open":
            raise ValueError(f"matter {target['matter_id']} is closed")
        if not label.strip():
            raise ValueError("give the new version a label")
        n = target["versions"][-1]["n"] + 1
        target["versions"].append({"n": n, "label": norm(label), "sha": source["versions"][-1]["sha"], "added": TODAY})
        self.db["documents"].remove(source)
        self.db["filing_log"].append({"id": self._next("FL"), "document_id": target["id"], "matter_id": target["matter_id"],
                                      "action": "version added", "version": n, "on": TODAY})
        return self.get_document(target["id"])

    def update_document(self, document_id: str, status: str = "", execution_date: str = "", doc_type: str = "",
                        counterparty_id: str = "") -> dict:
        d = self._doc(document_id)
        if d["matter_id"] is None:
            raise ValueError(f"{d['id']} is not filed yet; file it first")
        trial = copy.deepcopy(d)
        self._profile(trial, doc_type, counterparty_id, status, execution_date)
        d.update(trial)
        return self.get_document(d["id"])

    def get_filing_log(self, matter_id: str = "") -> list:
        return [e for e in self.db["filing_log"] if not matter_id or e["matter_id"] == matter_id.strip()]

    def _review(self, d):
        for r in self.db["reviews"]:
            if r["document_id"] == d["id"]:
                return r
        raise ValueError(f"no playbook review on {d['id']}; start one first")

    def start_playbook_review(self, document_id: str, client_id: str) -> dict:
        d = self._doc(document_id)
        if d["matter_id"] is None:
            raise ValueError(f"{d['id']} is not filed in a matter")
        client = self._find("clients", "id", client_id.strip(), "client")
        review = next((r for r in self.db["reviews"] if r["document_id"] == d["id"]), None)
        if review is None:
            review = {"document_id": d["id"], "client_id": client["id"], "assessments": {}}
            self.db["reviews"].append(review)
        elif review["client_id"] != client["id"]:
            review.update(client_id=client["id"], assessments={})
        return self.get_playbook_review(d["id"])

    def record_rule_assessment(self, document_id: str, rule_id: str, clause: str, outcome: str, risk: str = "",
                               note: str = "") -> dict:
        review = self._review(self._doc(document_id))
        rid = re.sub(r"\s+", "", str(rule_id)).upper()
        if not re.fullmatch(r"R\d+", rid):
            raise ValueError(f"rule_id is the playbook's rule number, e.g. R3, not {rule_id!r}")
        if outcome not in OUTCOMES:
            raise ValueError(f"outcome is met or deviation")
        if outcome == "deviation" and risk not in RISKS:
            raise ValueError(f"a deviation needs the risk the playbook gives the rule: {', '.join(RISKS)}")
        if outcome == "met" and risk:
            raise ValueError("a rule that is met takes no risk")
        review["assessments"][rid] = {"clause": canon_clause(clause), "outcome": outcome, "risk": risk or None,
                                      "note": norm(note)}
        return self.get_playbook_review(document_id)

    def delete_rule_assessment(self, document_id: str, rule_id: str) -> dict:
        review = self._review(self._doc(document_id))
        rid = re.sub(r"\s+", "", str(rule_id)).upper()
        if rid not in review["assessments"]:
            raise ValueError(f"no assessment for {rid} on {document_id}")
        del review["assessments"][rid]
        return self.get_playbook_review(document_id)

    def get_playbook_review(self, document_id: str) -> dict:
        d = self._doc(document_id)
        review = self._review(d)
        client = self._find("clients", "id", review["client_id"], "client")
        rows = sorted(review["assessments"].items(), key=lambda kv: int(kv[0][1:]))
        return {"document_id": d["id"], "playbook_of": {"client_id": client["id"], "name": self._org(client["org_id"])["name"]},
                "assessments": [{"rule_id": k, **v} for k, v in rows], "review_rating": d["review_rating"]}

    def set_review_rating(self, document_id: str, rating: str) -> dict:
        d = self._doc(document_id)
        self._review(d)
        if rating not in RATINGS:
            raise ValueError(f"rating is one of {', '.join(RATINGS)}")
        d["review_rating"] = rating
        return {"document_id": d["id"], "review_rating": rating}

    # ----- matters -----
    def _matter_view(self, m):
        client = self._find("clients", "id", m["client_id"], "client")
        return {"matter_id": m["id"], "title": m["title"], "client": {"client_id": client["id"],
                "name": self._org(client["org_id"])["name"]}, "status": m["status"], "description": m["description"],
                "responsible_lawyer": m["responsible"], "opened": m["opened"]}

    def find_matters(self, query: str = "", client_id: str = "", status: str = "") -> list:
        words = re.findall(r"\w+", fold(query))
        out = []
        for m in self.db["matters"]:
            view = self._matter_view(m)
            hay = fold(" ".join([m["id"], m["title"], m["description"], view["client"]["name"]]))
            if all(w in hay for w in words) and (not client_id or m["client_id"] == client_id) and (not status or m["status"] == status):
                out.append(view)
        return out

    def get_matter(self, matter_id: str) -> dict:
        m = self._matter(matter_id)
        view = self._matter_view(m)
        view["documents"] = [self._doc_summary(d) for d in self.db["documents"] if d["matter_id"] == m["id"]]
        return view

    def find_clients(self, name: str) -> list:
        words = name_key(name).split()
        return [{"client_id": c["id"], "name": self._org(c["org_id"])["name"], "status": c["status"]}
                for c in self.db["clients"] if all(word_hit(w, name_key(self._org(c["org_id"])["name"]).split()) for w in words)]

    def list_lawyers(self) -> list:
        return list(self.db["lawyers"])

    def list_clause_categories(self) -> list:
        return [{"clause": c, "meaning": text} for c, text in CLAUSES.items()]

    def list_issues(self, matter_id: str, document_id: str = "") -> list:
        self._matter(matter_id)
        return [i for i in self.db["issues"] if i["matter_id"] == matter_id.strip()
                and (not document_id or i["document_id"] == document_id.strip())]

    def _issue_fields(self, matter, document_id, clause, change_type, paragraph, risk):
        d = self._doc(document_id)
        if d["matter_id"] != matter["id"]:
            raise ValueError(f"document {d['id']} is not in matter {matter['id']}")
        if change_type not in CHANGE_TYPES:
            raise ValueError(f"change_type is one of {', '.join(CHANGE_TYPES)}")
        most = max(len(paragraphs((self.texts / f"{v['sha']}.txt").read_text(encoding="utf-8"))) for v in d["versions"])
        if not isinstance(paragraph, int) or not 1 <= paragraph <= most:
            raise ValueError(f"paragraph is the paragraph number the comparison shows for the change, 1 to {most}")
        if risk and risk not in RISKS:
            raise ValueError(f"risk is one of {', '.join(RISKS)}")
        return {"document_id": d["id"], "clause": canon_clause(clause), "change_type": change_type,
                "paragraph": paragraph, "risk": risk or None}

    def add_issue(self, matter_id: str, document_id: str, clause: str, change_type: str, paragraph: int,
                  risk: str = "", note: str = "") -> dict:
        m = self._matter(matter_id)
        if m["status"] != "open":
            raise ValueError(f"matter {m['id']} is closed")
        row = self._issue_fields(m, document_id, clause, change_type, paragraph, risk)
        issue = {"id": self._next("ISS"), "matter_id": m["id"], **row, "note": norm(note)}
        self.db["issues"].append(issue)
        return issue

    def update_issue(self, issue_id: str, clause: str = "", change_type: str = "", paragraph: int = 0, risk: str = "",
                     note: str = "") -> dict:
        issue = self._find("issues", "id", issue_id.strip(), "issue")
        m = self._matter(issue["matter_id"])
        row = self._issue_fields(m, issue["document_id"], clause or issue["clause"], change_type or issue["change_type"],
                                 paragraph or issue["paragraph"], risk or issue["risk"] or "")
        issue.update(row)
        if note:
            issue["note"] = norm(note)
        return issue

    def delete_issue(self, issue_id: str) -> dict:
        issue = self._find("issues", "id", issue_id.strip(), "issue")
        self.db["issues"].remove(issue)
        return {"deleted": issue["id"]}

    def list_intakes(self, status: str = "") -> list:
        return [{"intake_id": i["id"], "prospective_client": i["parties"][0]["name"], "status": i["status"],
                 "received": i["received"]} for i in self.db["intakes"] if not status or i["status"] == status]

    def get_intake(self, intake_id: str) -> dict:
        i = self._intake(intake_id)
        return {"intake_id": i["id"], "status": i["status"], "description": i["description"], "received": i["received"],
                "parties": [{"party_id": p["id"], "name": p["name"], "role": p["role"]} for p in i["parties"]],
                "conflict_results": i["results"], "matter_id": i["matter_id"]}

    def search_conflict_register(self, name: str) -> list:
        token = search_token(name)
        return [self._entry_view(e) for e in self.db["register"] if any(token_hit(token, n) for n in [e["name"], *e["aka"]])]

    def _entry_view(self, e):
        view = {"entry_id": e["id"], "name": e["name"], "also_known_as": e["aka"], "role": e["role"]}
        if e["role"] == "client":
            view["client_status"] = e["status"]
        if e["matter"]:
            m = self._matter(e["matter"])
            view["matter"] = {"matter_id": m["id"], "title": m["title"], "status": m["status"]}
        if e["affiliate_of"]:
            view["affiliate_of_entry"] = e["affiliate_of"]
            view["relationship"] = e["relationship"]
        return view

    def get_register_entry(self, entry_id: str) -> dict:
        return self._entry_view(self._find("register", "id", entry_id.strip(), "register entry"))

    def _party(self, intake, party):
        for p in intake["parties"]:
            if norm(party) == p["id"] or (name_key(party) and name_key(party) == name_key(p["name"])):
                return p
        raise ValueError(f"{party!r} is not a party on intake {intake['id']}; parties are "
                         + ", ".join(f"{p['id']} {p['name']}" for p in intake["parties"]))

    def record_conflict_result(self, intake_id: str, party: str, result: str, entry_ids: list[str]) -> dict:
        i = self._intake(intake_id)
        if i["status"] != "pending":
            raise ValueError(f"intake {i['id']} is {i['status']}; results can no longer change")
        p = self._party(i, party)
        if result not in CONFLICT_RESULTS:
            raise ValueError(f"result is one of {', '.join(CONFLICT_RESULTS)}")
        ids = sorted({self._find("register", "id", e.strip(), "register entry")["id"] for e in entry_ids})
        if result != "clear" and not ids:
            raise ValueError(f"a {result} result needs the register entries it rests on")
        i["results"][p["id"]] = {"party": p["name"], "result": result, "entry_ids": ids}
        return self.get_intake(i["id"])

    def open_matter_from_intake(self, intake_id: str, responsible_lawyer_id: str) -> dict:
        i = self._intake(intake_id)
        if i["status"] != "pending":
            raise ValueError(f"intake {i['id']} is {i['status']}")
        missing = [p["name"] for p in i["parties"] if p["id"] not in i["results"]]
        if missing:
            raise ValueError("conflict results are missing for " + ", ".join(missing))
        if any(r["result"] != "clear" for r in i["results"].values()):
            raise ValueError("a matter can only be opened when every party is clear")
        lawyer = self._find("lawyers", "lawyer_id", responsible_lawyer_id.strip(), "lawyer")
        client_party = i["parties"][0]
        org = next((o for o in self.db["organizations"] if name_key(o["name"]) == name_key(client_party["name"])), None)
        if org is None:
            org = {"id": self._next("ORG"), "name": client_party["name"]}
            self.db["organizations"].append(org)
        client = next((c for c in self.db["clients"] if c["org_id"] == org["id"]), None)
        if client is None:
            client = {"id": self._next("C"), "org_id": org["id"], "status": "current"}
            self.db["clients"].append(client)
        client["status"] = "current"
        m = {"id": self._next("M"), "client_id": client["id"], "title": i["matter_title"], "status": "open",
             "description": i["description"], "responsible": lawyer["lawyer_id"], "opened": TODAY}
        self.db["matters"].append(m)
        i["status"], i["matter_id"] = "opened", m["id"]
        return self.get_matter(m["id"])

    def refer_intake(self, intake_id: str, note: str) -> dict:
        i = self._intake(intake_id)
        if i["status"] != "pending":
            raise ValueError(f"intake {i['id']} is {i['status']}")
        missing = [p["name"] for p in i["parties"] if p["id"] not in i["results"]]
        if missing:
            raise ValueError("conflict results are missing for " + ", ".join(missing))
        i["status"], i["referral_note"] = "referred to conflicts partner", norm(note)
        return self.get_intake(i["id"])


DMS_TOOLS = {
    "list_documents": "List the documents filed in a matter, or with unfiled_only=true the incoming documents not yet filed.",
    "get_document": "Show a document's profile: matter, type, status, counterparty, execution date, versions, profile fields and review rating.",
    "read_document": "Read a version of a document (version 0 = latest), paragraph by paragraph from start_paragraph, up to about max_chars characters; next_paragraph says where to continue.",
    "search_document": "Find the paragraphs of a document version that contain every word of the query.",
    "compare_versions": "Compare two versions of a document paragraph by paragraph. Changed paragraphs are marked [-removed-]{+added+}.",
    "list_profile_fields": "List the contract profile fields, the value each one takes, and what it means.",
    "set_profile_field": "Set one contract profile field on a document. The value is checked against the field's format.",
    "clear_profile_field": "Remove a contract profile field from a document.",
    "list_doc_types": "List the document types the DMS accepts.",
    "find_organizations": "Find organizations in the firm's directory by name (every word given must appear).",
    "file_document": "File an unfiled document into an open matter with its document type, counterparty (organization id), status (received, draft or executed) and, for executed documents, the execution date (YYYY-MM-DD).",
    "add_version": "Add an unfiled document to a filed document as its next version, with a version label. The unfiled item is consumed.",
    "update_document": "Change a filed document's status, execution date (YYYY-MM-DD), document type or counterparty.",
    "get_filing_log": "Show the filing log, optionally for one matter.",
    "start_playbook_review": "Start the playbook review of a document under the playbook of the given client (client id). Starting it again under another client clears the assessments.",
    "record_rule_assessment": "Record the assessment of one playbook rule in a document's review: rule_id (e.g. R3), the clause category the playbook gives the rule, outcome met or deviation, and for a deviation the risk the playbook gives the rule (low, medium or high). Recording a rule again replaces it.",
    "delete_rule_assessment": "Remove the assessment of one rule from a document's playbook review.",
    "get_playbook_review": "Show a document's playbook review: whose playbook, the rule assessments and the overall rating.",
    "set_review_rating": "Set the overall rating of a document's playbook review: standard, low, medium or high.",
}
MATTERS_TOOLS = {
    "find_matters": "Find matters by words in their number, title, description or client name; filter by client_id or status (open, closed).",
    "get_matter": "Show a matter: client, status, description, responsible lawyer and the documents filed in it.",
    "find_clients": "Find the firm's clients by name.",
    "list_lawyers": "List the firm's lawyers and their ids.",
    "list_clause_categories": "List the clause categories used in issue lists, with what each one covers.",
    "list_issues": "List a matter's issue list, optionally for one document.",
    "add_issue": "Add a change between versions to a matter's issue list: the clause category, change_type (added, deleted or modified) and paragraph, the paragraph number the version comparison shows for the change. risk (low, medium or high) and note are optional.",
    "update_issue": "Change an issue's clause, change type, paragraph, risk or note.",
    "delete_issue": "Delete an issue from the issue list.",
    "list_intakes": "List new-business intakes, optionally by status (pending, opened, referred to conflicts partner).",
    "get_intake": "Show an intake: description, parties to check, conflict results recorded so far and status.",
    "search_conflict_register": "Search the conflict-check register for entries whose name or former names share the first distinctive word of the name given (for Chinese, Japanese and Korean names: its first two characters).",
    "get_register_entry": "Show one conflict-check register entry.",
    "record_conflict_result": "Record the conflict-check result for one intake party: clear, potential or conflict, with the register entry ids it rests on (empty for clear).",
    "open_matter_from_intake": "Open the matter for an intake whose parties are all clear, with the responsible lawyer's id.",
    "refer_intake": "Refer an intake to the conflicts partner with a note, once every party has a result.",
}
WRITE_TOOLS = {"set_profile_field", "clear_profile_field", "file_document", "add_version", "update_document",
               "start_playbook_review", "record_rule_assessment", "delete_rule_assessment", "set_review_rating",
               "add_issue", "update_issue", "delete_issue", "record_conflict_result", "open_matter_from_intake",
               "refer_intake"}
ENDPOINTS = {
    "dms": ("Document management system of the firm: matter folders, documents and their versions, contract profile "
            "fields, playbook reviews of documents, unfiled incoming documents, the organization directory and the "
            "filing log.", DMS_TOOLS),
    "matters": ("Matter management system of the firm: clients, matters, each matter's issue list, lawyers, "
                "new-business intakes and the conflict-check register.", MATTERS_TOOLS),
}


def endpoint_of(tool):
    return "dms" if tool in DMS_TOOLS else "matters"


def project(db):
    """判分读的投影：键 → 值。值相同即这条事实相同；一个键不见了记 None。"""
    out = {}
    for d in db["documents"]:
        base = f"document/{d['id']}"
        for a in ("matter_id", "title", "doc_type", "counterparty_id", "status", "execution_date", "review_rating"):
            out[f"{base}/{a}"] = d[a]
        out[f"{base}/versions"] = [[label_key(v["label"]), v["sha"]] for v in d["versions"]]
        for f, v in d["fields"].items():
            out[f"{base}/field/{f}"] = v
    groups = {}
    for i in db["issues"]:
        key = f"issue/{i['matter_id']}/{i['document_id']}/change/{i['change_type']}/p{i['paragraph']}"
        groups.setdefault(key, []).append(i["clause"])
    out.update({k: sorted(v) for k, v in groups.items()})
    for r in db.get("reviews", []):
        out[f"review/{r['document_id']}/client"] = r["client_id"]
        for rid, a in r["assessments"].items():
            out[f"review/{r['document_id']}/rule/{rid}"] = [a["clause"], a["outcome"], a["risk"]]
    filings = {}
    for e in db["filing_log"]:
        filings.setdefault(f"filing/{e['document_id']}", []).append([e["matter_id"], e["action"], e["version"]])
    out.update({k: sorted(v) for k, v in filings.items()})
    for m in db["matters"]:
        for a in ("client_id", "title", "status", "responsible", "description"):
            out[f"matter/{m['id']}/{a}"] = m[a]
    for c in db["clients"]:
        out[f"client/{c['id']}"] = [c["org_id"], c["status"]]
    for o in db["organizations"]:
        out[f"organization/{o['id']}"] = o["name"]
    for e in db["register"]:
        out[f"register/{e['id']}"] = e
    for i in db["intakes"]:
        out[f"intake/{i['id']}/status"] = i["status"]
        out[f"intake/{i['id']}/matter_id"] = i["matter_id"]
        for pid, r in i["results"].items():
            out[f"intake/{i['id']}/result/{pid}"] = r["result"]
            out[f"intake/{i['id']}/entries/{pid}"] = r["entry_ids"]
    return {k: json.dumps(v, sort_keys=True, ensure_ascii=False) for k, v in out.items()}


def load(state: Path):
    return json.loads((Path(state) / "firm.json").read_text(encoding="utf-8"))


def save(state: Path, db):
    (Path(state) / "firm.json").write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")
