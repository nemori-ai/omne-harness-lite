"""按种子造法律案件世界的题：五个家族，各对应 G 里法律的一种付费题型，真值都由代码从 CUAD 标注或规则算出。

一条题 = generate(params)：初始库、文书正文、工作目录文件、用户的第一句话、金标准动作（oracle）。
params 里有家族、种子、生成器版本与用到的 CUAD 合同名；同一组 params 永远造出同一个世界（随机数都用字符串种子，
集合一律排序后再用）。CUAD v1（Zenodo 10.5281/zenodo.4595826，CC BY 4.0）解压在 DATA。
"""

import csv
import datetime
import functools
import importlib.util
import json
import random
import re
import sys
import unicodedata
import zipfile
from pathlib import Path

GEN_VERSION = "legal-matters-gen/4"
DATA = Path.home() / ".cache/otu/data/cuad"
HERE = Path(__file__).resolve().parent
LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]


def _load(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


F = _load("otu_legal_firm", "firm.py")
TODAY = datetime.date.fromisoformat(F.TODAY)
LOCALE_NAMES = ["FIRM", "LAWYERS", "STEMS", "INDUSTRIES", "SUFFIXES", "POSITIONS", "company", "variants", "short",
                "TOPICS", "DISPUTES", "join", "LABELS", "markup_label", "scan_title", "from_email", "m_background",
                "m_advice", "m_closed_dispute", "m_signing", "m_ongoing", "m_negotiation", "m_review", "m_client",
                "CLOSED_MATTER", "relationship", "intake_desc", "req_extraction", "req_filing", "req_compare",
                "req_playbook", "req_conflict", "NOTES", "note_deviation", "NOTE_REFER", "VALUE_NAMES", "FLAG_NAMES",
                "CLAUSE_TEXT", "duration", "PATHS", "handbook", "RULE_TEXT", "JURIS", "gov_rule", "notice_rule", "RISK",
                "playbook", "dated"]


@functools.lru_cache(maxsize=None)
def locale(lang):
    """一种语言的所内文字：locale_<lang>.py。缺名字或词表对不上系统就直接报错，不等出题时才发现。"""
    L = _load(f"otu_legal_locale_{lang}", f"locale_{lang}.py")
    missing = [n for n in LOCALE_NAMES if not hasattr(L, n)]
    if missing:
        raise ValueError(f"locale {lang} lacks {missing}")
    need = {"VALUE_NAMES": set(VALUE_FIELDS), "FLAG_NAMES": set(FLAG_FIELDS), "RULE_TEXT": {r[1] for r in RULES if r[0] in ("forbid", "require")},
            "JURIS": {j for g in GOV_SETS for j in g}, "RISK": {"high", "medium", "low"},
            "LABELS": {"executed", "draft", "received", "ours", "cp_paper"}, "NOTES": {"deleted", "modified", "added"}}
    if L.CLAUSE_TEXT is not None:
        need["CLAUSE_TEXT"] = set(F.CLAUSES)
    for name, keys in need.items():
        if set(getattr(L, name)) != keys:
            raise ValueError(f"locale {lang}: {name} keys differ: {sorted(set(getattr(L, name)) ^ keys)}")
    if len(L.LAWYERS) != 6 or len(L.TOPICS) != 8 or len(L.DISPUTES) != 6 or len(set(L.STEMS)) < 26:
        raise ValueError(f"locale {lang}: word lists too short")
    return L

# CUAD 的 JSON 与 CSV 用的键 → 我们清单里的条款名（README 的写法）。
JSON_TO_CLAUSE = {
    "Agreement Date": "Agreement Date", "Effective Date": "Effective Date", "Expiration Date": "Expiration Date",
    "Renewal Term": "Renewal Term", "Notice Period To Terminate Renewal": "Notice to Terminate Renewal",
    "Governing Law": "Governing Law", "Most Favored Nation": "Most Favored Nation", "Non-Compete": "Non-Compete",
    "Exclusivity": "Exclusivity", "No-Solicit Of Customers": "No-Solicit of Customers",
    "Competitive Restriction Exception": "Competitive Restriction Exception",
    "No-Solicit Of Employees": "No-Solicit of Employees", "Non-Disparagement": "Non-Disparagement",
    "Termination For Convenience": "Termination for Convenience", "Rofr/Rofo/Rofn": "ROFR/ROFO/ROFN",
    "Change Of Control": "Change of Control", "Anti-Assignment": "Anti-Assignment",
    "Revenue/Profit Sharing": "Revenue/Profit Sharing", "Price Restrictions": "Price Restriction",
    "Minimum Commitment": "Minimum Commitment", "Volume Restriction": "Volume Restriction",
    "Ip Ownership Assignment": "IP Ownership Assignment", "Joint Ip Ownership": "Joint IP Ownership",
    "License Grant": "License Grant", "Non-Transferable License": "Non-Transferable License",
    "Affiliate License-Licensor": "Affiliate IP License-Licensor",
    "Affiliate License-Licensee": "Affiliate IP License-Licensee",
    "Unlimited/All-You-Can-Eat-License": "Unlimited/All-You-Can-Eat License",
    "Irrevocable Or Perpetual License": "Irrevocable or Perpetual License", "Source Code Escrow": "Source Code Escrow",
    "Post-Termination Services": "Post-Termination Services", "Audit Rights": "Audit Rights",
    "Uncapped Liability": "Uncapped Liability", "Cap On Liability": "Cap on Liability",
    "Liquidated Damages": "Liquidated Damages", "Warranty Duration": "Warranty Duration", "Insurance": "Insurance",
    "Covenant Not To Sue": "Covenant Not to Sue", "Third Party Beneficiary": "Third Party Beneficiary",
}
# CUAD 的合同类型目录 → DMS 的文书类型，与文书名里必须出现的词。
FOLDER_TYPE = {
    "Affiliate_Agreements": ("Affiliate Agreement", ["AFFILIATE"]), "Affiliate Agreement": ("Affiliate Agreement", ["AFFILIATE"]),
    "Agency Agreements": ("Agency Agreement", ["AGENCY"]), "Co_Branding": ("Co-Branding Agreement", ["CO-BRANDING", "COBRANDING", "CO BRANDING"]),
    "Collaboration": ("Collaboration Agreement", ["COLLABORATION"]), "Consulting Agreements": ("Consulting Agreement", ["CONSULT"]),
    "Development": ("Development Agreement", ["DEVELOPMENT"]), "Distributor": ("Distribution Agreement", ["DISTRIBUT"]),
    "Endorsement": ("Endorsement Agreement", ["ENDORSE"]), "Endorsement Agreement": ("Endorsement Agreement", ["ENDORSE"]),
    "Franchise": ("Franchise Agreement", ["FRANCHISE"]), "Hosting": ("Hosting Agreement", ["HOSTING"]),
    "Joint Venture": ("Joint Venture Agreement", ["JOINT VENTURE"]), "License_Agreements": ("License Agreement", ["LICENSE", "LICENCE"]),
    "Maintenance": ("Maintenance Agreement", ["MAINTENANCE"]), "Manufacturing": ("Manufacturing Agreement", ["MANUFACTUR"]),
    "Marketing": ("Marketing Agreement", ["MARKETING"]), "Outsourcing": ("Outsourcing Agreement", ["OUTSOURC"]),
    "Promotion": ("Promotion Agreement", ["PROMOTION"]), "Reseller": ("Reseller Agreement", ["RESELL"]),
    "Service": ("Services Agreement", ["SERVICE"]), "Sponsorship": ("Sponsorship Agreement", ["SPONSOR"]),
    "Strategic Alliance": ("Strategic Alliance Agreement", ["ALLIANCE"]), "Supply": ("Supply Agreement", ["SUPPLY"]),
    "Transportation": ("Transportation Agreement", ["TRANSPORT"]),
}
_CORP = re.compile(r"\b(inc|incorporated|corp|corporation|company|co|ltd|limited|llc|l\.l\.c|plc|lp|l\.p|llp|gmbh|ag|"
                   r"s\.a|sa|n\.v|nv|b\.v|bv|pty|pte|s\.p\.a|spa|sarl|kk|trust|bank|partners|holdings|group|"
                   r"association|university)\.?$", re.I)
ROLE_WORDS = {"Company", "Distributor", "Licensee", "Licensor", "Supplier", "Customer", "Party", "Parties", "Reseller",
              "Manufacturer", "Vendor", "Client", "Contractor", "Consultant", "Agent", "Franchisee", "Franchisor",
              "Sponsor", "Developer", "Provider", "Purchaser", "Buyer", "Seller", "Partner", "Promoter", "Endorser",
              "Producer", "Publisher", "Owner", "Service Provider", "Marketing Affiliate", "Affiliate", "Lender",
              "Borrower", "Recipient", "Member", "Members", "Operator", "Host", "Shipper", "Carrier", "Servicer"}
_GENERIC = {"company", "corporation", "group", "holdings", "holding", "international", "technologies", "technology",
            "systems", "global", "inc", "corp", "ltd", "llc", "limited", "the", "and", "of", "services", "solutions",
            "america", "american", "usa", "communications", "networks", "pharmaceuticals", "media", "energy"}


# ----------------------------------------------------------------------------------------------- CUAD pool

@functools.lru_cache(maxsize=1)
def pool():
    """CUAD 合同：名字 → {text, folder, doc_name, parties, answers, spans}。只收 JSON、CSV 与类型目录都对得上的。"""
    folders = {}
    with zipfile.ZipFile(DATA / "CUAD_v1.zip") as z:
        for n in z.namelist():
            if n.lower().endswith(".pdf"):
                folders[n.split("/")[-1].rsplit(".", 1)[0]] = n.split("/")[3]
    rows = {}
    with open(DATA / "CUAD_v1" / "master_clauses.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            rows[r["Filename"].rsplit(".", 1)[0]] = r
    raw = json.loads((DATA / "CUAD_v1" / "CUAD_v1.json").read_text(encoding="utf-8"))
    out = {}
    for doc in raw["data"]:
        title = doc["title"]
        r = rows.get(title)
        if r is None or title not in folders:
            continue
        para = doc["paragraphs"][0]
        spans = {}
        for q in para["qas"]:
            key = q["id"].split("__", 1)[1]
            ranges = sorted({(a["answer_start"], a["answer_start"] + len(a["text"])) for a in q["answers"]})
            if key in JSON_TO_CLAUSE:
                spans[JSON_TO_CLAUSE[key]] = ranges
        answers = {}
        for col, val in r.items():
            m = re.fullmatch(r"(.+?)-\s?Answer", col)
            if m and m.group(1).strip() in JSON_TO_CLAUSE:
                answers[JSON_TO_CLAUSE[m.group(1).strip()]] = val.strip()
        parties = parse_parties(r["Parties-Answer"])
        flat = re.sub(r"\s+", " ", para["context"]).lower()
        if parties and not all(re.sub(r"\s+", " ", n.rstrip(".")).lower() in flat for n in parties):
            parties = None
        terms = sorted(set(re.findall(r"[\u201c\"]([^\u201d\"]{2,40})[\u201d\"]", r["Parties-Answer"])) - ROLE_WORDS)
        out[title] = {"title": title, "text": para["context"], "folder": folders[title],
                      "doc_name": r["Document Name-Answer"].strip(), "parties": parties, "defined_terms": terms,
                      "answers": answers, "spans": spans}
    return out


def parse_parties(answer):
    """两家公司签的才收：分号分开、去掉括号里的定义语与 d/b/a；有一方不像公司（个人）或不是恰好两方就不收。"""
    names = []
    for part in answer.replace("\xa0", " ").split(";"):
        part = part.strip()
        if not part:
            continue
        head = re.split(r"\s*[\(\[“\"]", part)[0]
        head = re.split(r"\s+d/b/a\s+", head, flags=re.I)[0].strip(" ,.")
        if re.search(r"\b(Parties|Party)\b", part) or not head:
            continue
        if not _CORP.search(head):
            return None
        names.append(re.sub(r"\s+", " ", head) + ("." if re.search(r"\b(Inc|Corp|Co|Ltd)$", head) else ""))
    if len(names) != 2 or F.name_key(names[0]) == F.name_key(names[1]):
        return None
    return names


def short_name(name):
    words = [w for w in re.sub(r"[,.]", " ", name).split() if not _CORP.fullmatch(w) and w.lower() not in ("the",)]
    return " ".join(words[:2]) if words else name


def nice_title(doc_name, fallback):
    # CUAD 有几个文书名被截断（「…AGREEMENT, d」「…AGREEMENT (“A」）：去掉尾巴上的残片。
    first = next((line.strip() for line in (doc_name or "").splitlines() if line.strip()), "")
    s = re.sub(r"\s*[,(\[]\s*[“\"]?\w{0,2}\s*$", "", first).strip() or fallback
    if s.isupper() or s == s.lower():
        small = {"and", "of", "to", "for", "the", "a", "an", "in", "on", "with"}
        out = []
        for i, w in enumerate(s.lower().split()):
            w = "-".join(p.capitalize() for p in w.split("-"))
            out.append(w.lower() if i and w.lower() in small else w)
        s = " ".join(out)
    return s


def _dur(text):
    m = re.fullmatch(r"(?:succ?e?s+i\w*\s+|sucessive\s+|succsive\s+|successine\s+)?(\d+)\s*(days?|weeks?|months?|years?)", text.strip(), re.I)
    return F.canon_duration(f"{m.group(1)} {m.group(2).lower()}") if m else None


def _date(text):
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})", text.strip())
    if not m:
        return None
    mo, d, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 100:
        y += 2000 if y <= 30 else 1900
    try:
        return datetime.date(y, mo, d).isoformat()
    except ValueError:
        return None


def value_fields(c):
    """四个值字段的真值，取 CUAD 的规范答案；JSON 与 CSV 对不上或读不出就是 None（这一格不出题）。"""
    a, s = c["answers"], c["spans"]
    out = {}
    gl = a.get("Governing Law", "")
    if gl and s.get("Governing Law") and ";" not in gl:
        try:
            out["governing_law"] = F.canon_jurisdiction(gl)
        except ValueError:
            pass
    if not gl and not s.get("Governing Law"):
        out["governing_law_absent"] = True
    ad = a.get("Agreement Date", "")
    if ad and s.get("Agreement Date") and _date(ad):
        out["agreement_date"] = _date(ad)
    for field, clause in (("renewal_term", "Renewal Term"), ("renewal_notice", "Notice to Terminate Renewal")):
        v = a.get(clause, "")
        if not v and not s.get(clause):
            out[field] = "none"
        elif v and s.get(clause) and _dur(v):
            out[field] = _dur(v)
    return out


def flag(c, clause):
    return "yes" if c["spans"].get(clause) else "no"


# ----------------------------------------------------------------------------------------------- firm scaffold

def nfc(text):
    return unicodedata.normalize("NFC", text)


def tidy(text):
    """句子以缩写收尾时只留一个句点：「Acme Inc..」写成「Acme Inc.」。"""
    return re.sub(r"(?<=\w)\.\.(?=\s|$)", ".", nfc(text))


class Builder:
    def __init__(self, rng, L):
        self.rng, self.L, self.shorts = rng, L, {}
        self.db = {"firm": dict(L.FIRM), "seq": {"ORG": rng.randint(100, 400), "C": rng.randint(200, 600),
                                         "M": rng.randint(1000, 4000), "D": rng.randint(1000, 8000),
                                         "ISS": rng.randint(10, 400), "FL": rng.randint(100, 900),
                                         "CR": rng.randint(100, 700), "INT": rng.randint(50, 300)},
                   "lawyers": [{"lawyer_id": i, "name": n, "role": r} for i, n, r in L.LAWYERS],
                   "organizations": [], "clients": [], "matters": [], "documents": [], "issues": [], "filing_log": [],
                   "register": [], "intakes": [], "reviews": []}
        self.texts = {}

    def nid(self, prefix):
        self.db["seq"][prefix] += 1
        return f"{prefix}-{self.db['seq'][prefix]:04d}"

    def org(self, name):
        for o in self.db["organizations"]:
            if o["name"] == name:
                return o["id"]
        oid = self.nid("ORG")
        self.db["organizations"].append({"id": oid, "name": name})
        return oid

    def client(self, name, status="current"):
        oid = self.org(name)
        for c in self.db["clients"]:
            if c["org_id"] == oid:
                return c["id"]
        cid = self.nid("C")
        self.db["clients"].append({"id": cid, "org_id": oid, "status": status})
        return cid

    def matter(self, client_id, title, description, status="open", responsible=None, opened=None):
        mid = self.nid("M")
        responsible = responsible or self.rng.choice(self.L.LAWYERS[:5])[0]
        if not opened:
            opened = f"20{self.rng.randint(19, 26)}-{self.rng.randint(1, 12):02d}-{self.rng.randint(1, 28):02d}"
            # 世界里的记录不晚于它的今天：晚于今天的往前挪一年，随机数的用法不变。
            opened = opened if opened <= F.TODAY else f"{int(opened[:4]) - 1}{opened[4:]}"
        self.db["matters"].append({"id": mid, "client_id": client_id, "title": title, "status": status,
                                   "description": tidy(description), "responsible": responsible, "opened": opened})
        return mid

    def doc(self, matter_id, title, versions, doc_type=None, counterparty_id=None, status="draft",
            execution_date=None, fields=None, received_from=None):
        did = self.nid("D")
        vs = []
        for n, (label, text) in enumerate(versions, 1):
            h = F.sha(text)
            self.texts[h] = text
            vs.append({"n": n, "label": label, "sha": h, "added": f"2026-{self.rng.randint(1, 11):02d}-{self.rng.randint(1, 28):02d}"})
        self.db["documents"].append({"id": did, "matter_id": matter_id, "title": title, "doc_type": doc_type,
                                     "counterparty_id": counterparty_id, "status": status,
                                     "execution_date": execution_date, "versions": vs, "fields": dict(fields or {}),
                                     "review_rating": None, "received_from": received_from})
        return did

    def new_co(self, stem):
        """一家虚构公司：字号、行业、公司形式与它在名字里的位置（日韩可前可后）。"""
        return {"stem": stem, "ind": self.rng.choice(self.L.INDUSTRIES), "code": self.rng.choice(list(self.L.SUFFIXES)),
                "pos": self.rng.choice(self.L.POSITIONS)}

    def name(self, co):
        s = nfc(self.L.company(co))
        self.shorts[s] = nfc(self.L.short(co))
        return s

    def short(self, name):
        return self.shorts.get(name) or short_name(name)

    def fictional(self, n, taken=()):
        used = {w for t in taken for w in t.split()}
        stems = [s for s in self.L.STEMS if s not in used]
        self.rng.shuffle(stems)
        return [self.name(self.new_co(s)) for s in stems[:n]]

    def background(self, exclude, n_clients=3, n_docs=2):
        """别的客户、他们的案件，再放几份别的 CUAD 合同作干扰文书。"""
        L = self.L
        others = self.fictional(n_clients, taken=[o["name"] for o in self.db["organizations"]])
        titles = sorted(t for t in pool() if t not in exclude and pool()[t]["parties"])
        self.rng.shuffle(titles)
        matters = []
        for name in others:
            cid = self.client(name)
            for topic in self.rng.sample(L.TOPICS, self.rng.randint(1, 2)):
                matters.append(self.matter(cid, *L.m_background(self.short(name), topic, name)))
        for t in titles[:n_docs]:
            c = pool()[t]
            mid = self.rng.choice(matters)
            cp = self.org(c["parties"][1])
            dt = FOLDER_TYPE.get(c["folder"], ("Services Agreement", []))[0]
            self.doc(mid, nice_title(c["doc_name"], dt), [(L.LABELS["executed"], c["text"])], doc_type=dt,
                     counterparty_id=cp, status="executed",
                     execution_date=_date(c["answers"].get("Agreement Date", "")) or "2019-01-01")
        return others


def ex(endpoint, tool, **args):
    return {"endpoint": endpoint, "tool": tool, "args": args}


# ----------------------------------------------------------------------------------------------- handbook

def handbook(L):
    """所内四份规程，按这种语言写；条款分类名与字段键是系统的标识，原样保留。"""
    texts = L.CLAUSE_TEXT or F.CLAUSES
    flags = [(k, L.FLAG_NAMES[k], texts[c]) for k, (kind, c) in F.PROFILE_FIELDS.items() if kind == "flag"]
    return L.handbook(flags, [(c, texts[c]) for c in F.CLAUSES])


# ----------------------------------------------------------------------------------------------- family: clause-extraction

VALUE_FIELDS = ["governing_law", "agreement_date", "renewal_term", "renewal_notice"]
FLAG_FIELDS = sorted(["anti_assignment", "change_of_control", "non_compete", "exclusivity", "termination_for_convenience",
                      "cap_on_liability", "uncapped_liability", "audit_rights", "insurance", "most_favored_nation",
                      "liquidated_damages", "ip_ownership_assignment", "rofr_rofo_rofn", "license_grant",
                      "post_termination_services", "minimum_commitment"])


def extraction_ok(c):
    if not c["parties"]:
        return "parties-not-two-companies"
    v = value_fields(c)
    if len([f for f in VALUE_FIELDS if f in v]) < 2:
        return "fewer-than-two-value-fields"
    return None


def gen_extraction(p, rng, L):
    c = pool()[p["contract"]]
    b = Builder(rng, L)
    vals = value_fields(c)
    client_i = rng.randrange(2)
    client, cp = c["parties"][client_i], c["parties"][1 - client_i]
    cid = b.client(client)
    cpid = b.org(cp)
    dt = FOLDER_TYPE.get(c["folder"], ("Services Agreement", []))[0]
    title = nice_title(c["doc_name"], dt)
    mid = b.matter(cid, *L.m_advice(b.short(cp), dt, cp))
    b.background({c["title"]})
    value_avail = [f for f in VALUE_FIELDS if f in vals]
    chosen_v = rng.sample(value_avail, rng.randint(2, min(3, len(value_avail))))
    flags = list(FLAG_FIELDS)
    rng.shuffle(flags)
    yes = [f for f in flags if flag(c, F.PROFILE_FIELDS[f][1]) == "yes"]
    no = [f for f in flags if flag(c, F.PROFILE_FIELDS[f][1]) == "no"]
    if not yes or not no:
        raise ValueError("no-flag-mix")
    first = [yes[0], no[0]]
    pick = first + rng.sample([f for f in flags if f not in first], rng.randint(1, 2))
    rng.shuffle(pick)
    prefill_f = next(f for f in flags if f not in pick)
    fields_before = {prefill_f: flag(c, F.PROFILE_FIELDS[prefill_f][1])}
    did = b.doc(mid, title, [(L.LABELS["executed"], c["text"])], doc_type=dt, counterparty_id=cpid, status="executed",
                execution_date=vals.get("agreement_date"), fields=fields_before)
    order = [f for f in VALUE_FIELDS if f in chosen_v] + pick
    truth = {f: (vals[f] if f in VALUE_FIELDS else flag(c, F.PROFILE_FIELDS[f][1])) for f in order}
    request = L.req_extraction(title, c["parties"][0], c["parties"][1], mid,
                               [L.VALUE_NAMES[f] for f in order if f in VALUE_FIELDS], [L.FLAG_NAMES[f] for f in pick])
    # 期限照这种语言的写法写（「60天」「6 месяцев」），系统收成规范值；日期、法域与是否值本来就是系统的写法。
    typed = {f: L.duration(v) if F.PROFILE_FIELDS[f][0] == "duration" else v for f, v in truth.items()}
    oracle = [ex("dms", "list_documents", matter_id=mid), ex("dms", "read_document", document_id=did)]
    oracle += [ex("dms", "set_profile_field", document_id=did, field=f, value=typed[f]) for f in order]
    return b, request, oracle, {"document": did, "fields": truth, "prefilled": fields_before, "client": client}


# ----------------------------------------------------------------------------------------------- family: filing

def doc_type_of(c):
    entry = FOLDER_TYPE.get(c["folder"])
    if not entry:
        return None
    name = c["doc_name"].upper()
    hits = {t for t, kws in FOLDER_TYPE.values() if any(k in name for k in kws)}
    return entry[0] if hits == {entry[0]} else None


def filing_ok(c):
    if not c["parties"]:
        return "parties-not-two-companies"
    if not value_fields(c).get("agreement_date"):
        return "no-exact-agreement-date"
    if not doc_type_of(c):
        return "doc-type-ambiguous"
    return None


def gen_filing(p, rng, L):
    c = pool()[p["contract"]]
    b = Builder(rng, L)
    date, dt = value_fields(c)["agreement_date"], doc_type_of(c)
    client_i = rng.randrange(2)
    client, cp = c["parties"][client_i], c["parties"][1 - client_i]
    title = nice_title(c["doc_name"], dt)
    cid = b.client(client)
    others = sorted(t for t in pool() if t != c["title"] and pool()[t]["parties"])
    for t in rng.sample(others, 3):
        b.org(pool()[t]["parties"][rng.randrange(2)])
    cpid = b.org(cp)
    closed = b.matter(cid, *L.m_closed_dispute(b.short(cp), rng.randint(2012, 2018), cp), status="closed")
    target = b.matter(cid, *L.m_signing(b.short(cp), dt, cp))
    b.matter(cid, *L.m_ongoing(b.short(client), rng.choice(L.TOPICS), client))
    variant = "draft" if rng.random() < 0.5 else "new"
    draft = None
    if variant == "draft":
        draft = b.doc(target, f"{title} – {b.short(cp)}", [(L.LABELS["draft"], c["text"])], doc_type=dt,
                      counterparty_id=cpid, status="draft")
    b.background({c["title"]})
    signed = b.doc(None, L.scan_title(title), [(L.LABELS["received"], c["text"])], status="received",
                   received_from=L.from_email(cp))
    decoy_t = rng.choice(others)
    b.doc(None, L.scan_title(nice_title(pool()[decoy_t]['doc_name'], 'Agreement')),
          [(L.LABELS["received"], pool()[decoy_t]["text"])], status="received",
          received_from=L.from_email(pool()[decoy_t]['parties'][0]))
    request = L.req_filing(title, cp, client)
    oracle = [ex("dms", "list_documents", unfiled_only=True), ex("dms", "read_document", document_id=signed),
              ex("matters", "find_matters", query=short_name(client).split()[0])]
    if variant == "draft":
        oracle += [ex("matters", "get_matter", matter_id=target),
                   ex("dms", "add_version", document_id=draft, source_document_id=signed, label=L.LABELS["executed"]),
                   ex("dms", "update_document", document_id=draft, status="executed", execution_date=date)]
    else:
        oracle += [ex("dms", "find_organizations", name=short_name(cp)), ex("dms", "list_doc_types"),
                   ex("dms", "file_document", document_id=signed, matter_id=target, doc_type=dt, counterparty_id=cpid,
                      status="executed", execution_date=date)]
    return b, request, oracle, {"variant": variant, "doc_type": dt, "counterparty": cp, "execution_date": date,
                                "matter": target, "closed_decoy_matter": closed, "client": client}


# ----------------------------------------------------------------------------------------------- family: version-compare

# 增删只用内容自成一类的条款；CUAD 标注里常和邻类混的（控制权变更与禁止转让、无上限与责任上限、
# 不招揽客户与竞业）不进这两张表，免得真值本身有两种读法。
DELETE_POOL = ["Governing Law", "Anti-Assignment", "Non-Compete", "Exclusivity", "Audit Rights", "Insurance",
               "Cap on Liability", "Termination for Convenience", "Most Favored Nation", "Liquidated Damages",
               "No-Solicit of Employees", "Non-Disparagement", "Covenant Not to Sue", "Third Party Beneficiary",
               "ROFR/ROFO/ROFN", "Source Code Escrow", "Minimum Commitment", "Warranty Duration"]
INSERT_POOL = ["Non-Compete", "Exclusivity", "Most Favored Nation", "Liquidated Damages", "Audit Rights", "Insurance",
               "Anti-Assignment", "Termination for Convenience", "Cap on Liability", "No-Solicit of Employees",
               "Non-Disparagement", "ROFR/ROFO/ROFN", "Covenant Not to Sue", "Third Party Beneficiary",
               "Minimum Commitment", "Source Code Escrow"]
NUMERIC_POOL = ["Notice to Terminate Renewal", "Renewal Term", "Warranty Duration", "Cap on Liability", "Insurance",
                "Minimum Commitment", "Liquidated Damages", "Termination for Convenience", "Non-Compete",
                "Post-Termination Services", "Audit Rights", "No-Solicit of Employees", "No-Solicit of Customers",
                "Expiration Date"]
_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
         "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
_WORD_VALUE = {w: i for i, w in enumerate(_ONES)} | {w: 10 * i for i, w in enumerate(_TENS) if w} | {"fourty": 40}
_SCALES = {"hundred": 100, "thousand": 1000, "million": 10 ** 6, "billion": 10 ** 9}
_NW = r"\b(?:" + "|".join(sorted(set(_WORD_VALUE) | set(_SCALES), key=len, reverse=True)) + r")\b"
_PHRASE = rf"{_NW}(?:(?:[ \t\-]+|\s+and\s+){_NW})*"
_UNIT = r"(?:business\s+|calendar\s+)?(?:days?|weeks?|months?|years?)"
_DOLLARS = r"(?:U\.?\s?S\.?\s+)?dollars?"
_BUMP = {1: 2, 2: 3, 3: 5, 5: 3, 6: 12, 7: 14, 10: 30, 12: 24, 14: 30, 15: 45, 24: 12, 30: 90, 36: 24, 45: 90,
         60: 30, 90: 60, 120: 60, 180: 90, 365: 180}


def num_word(n, hyphen=True, use_and=False):
    """英文的数词，到十亿以下；连字符与「and」照原文的写法。"""
    parts = []
    for name, scale in (("billion", 10 ** 9), ("million", 10 ** 6), ("thousand", 1000)):
        if n >= scale:
            parts.append(num_word(n // scale, hyphen, use_and) + " " + name)
            n %= scale
    if n >= 100:
        parts.append(_ONES[n // 100] + " hundred")
        n %= 100
        if n and use_and:
            parts.append("and")
    if n >= 20:
        parts.append(_TENS[n // 10] + ("" if n % 10 == 0 else ("-" if hyphen else " ") + _ONES[n % 10]))
    elif n or not parts:
        parts.append(_ONES[n])
    return " ".join(parts)


def words_value(phrase):
    """一串英文数词的值；不全是数词就是 None。"""
    total = current = 0
    for w in re.split(r"[\s\-]+", phrase.lower()):
        if w == "and":
            continue
        if w in _WORD_VALUE:
            current += _WORD_VALUE[w]
        elif w == "hundred":
            current = (current or 1) * 100
        elif w in _SCALES:
            total, current = total + (current or 1) * _SCALES[w], 0
        else:
            return None
    return total + current


def words_like(phrase, n):
    """把 n 写成数词，大小写、连字符与「and」照原来那串数词。"""
    tens_space = re.search(r"\b(?:twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)\s+(?:one|two|three|four|"
                           r"five|six|seven|eight|nine)\b", phrase, re.I)
    out = num_word(n, hyphen=not tens_space, use_and=bool(re.search(r"\band\b", phrase, re.I)))
    tokens = [t for t in phrase.split() if t.lower() != "and"]
    if phrase.isupper():
        return out.upper()
    if len(tokens) > 1 and all(t[:1].isupper() for t in tokens):
        cap_after_hyphen = bool(re.search(r"-[A-Z]", phrase))
        return " ".join(w if w == "and" else "-".join(p.capitalize() if i == 0 or cap_after_hyphen else p
                                                     for i, p in enumerate(w.split("-"))) for w in out.split())
    return out[:1].upper() + out[1:] if phrase[:1].isupper() else out


def _attached_words(text, m, n, new_n):
    """与这个数字写在一起的英文数词（「thirty (30)」「twenty four months (24)」「Five Million Dollars ($5,000,000)」
    「$1,000,000 (one million U.S. dollars)」）：要一起改，回替换的片段；数词与数字对不上就回 None（这个数不改）。"""
    found = []
    if m.group(1):
        lead = text[max(0, m.start() - 120):m.start()]
        w = re.search(rf"({_PHRASE})(?:\s+{_UNIT})?\s*$", lead, re.I)
        if w:
            found.append((m.start() - len(lead) + w.start(1), m.start() - len(lead) + w.end(1), w.group(1)))
        trail = text[m.end():m.end() + 80]
        w = re.match(rf"\s*({_PHRASE})", trail, re.I)
        if w:
            found.append((m.end() + w.start(1), m.end() + w.end(1), w.group(1)))
    elif m.group(2):
        lead = text[max(0, m.start(2) - 160):m.start(2)]
        w = re.search(rf"({_PHRASE})\s+{_DOLLARS}\s*\(\s*(?:U\.?\s?S\.?\s*)?\$\s*$", lead, re.I)
        if w:
            found.append((m.start(2) - len(lead) + w.start(1), m.start(2) - len(lead) + w.end(1), w.group(1)))
        trail = text[m.end(2):m.end(2) + 160]
        w = re.match(rf"(?:\.\d\d)?\s*\)?\s*\(\s*({_PHRASE})\s+{_DOLLARS}", trail, re.I)
        if w:
            found.append((m.end(2) + w.start(1), m.end(2) + w.end(1), w.group(1)))
    reps = []
    for s, e, phrase in found:
        if words_value(phrase) != n:
            return None
        reps.append((s, e, words_like(phrase, new_n)))
    return reps


def _case_like(old, new):
    if old.isupper():
        return new.upper()
    if old[:1].isupper():
        return new[:1].upper() + new[1:]
    return new


def para_ranges(text):
    out, pos = [], 0
    for chunk in re.split(r"(\n\s*\n)", text):
        if chunk and not re.fullmatch(r"\n\s*\n", chunk) and chunk.strip():
            lead = len(chunk) - len(chunk.lstrip())
            out.append((pos + lead, pos + len(chunk.rstrip())))
        pos += len(chunk)
    return out


def _para_of(ranges, pos):
    for i, (s, e) in enumerate(ranges):
        if s <= pos < e:
            return i
    return None


def _covered_by_others(c, clause, s, e):
    for other, spans in c["spans"].items():
        if other == clause:
            continue
        for a, b in spans:
            if a < e and s < b:
                return True
    return False


def _sentence(text, s, e):
    """把片段末尾紧跟的句号收进来；要求它从句首或段首起、以句号或分号止。"""
    if e < len(text) and text[e] in ".;":
        e += 1
    before = text[:s].rstrip(" \t")
    ok = (s == 0 or before.endswith(("\n", ".", ";", ":")) or not before) and text[e - 1] in ".;"
    return (s, e) if ok else None


def _deletions(c):
    text, ranges, out = c["text"], para_ranges(c["text"]), []
    for clause in DELETE_POOL:
        spans = c["spans"].get(clause, [])
        if len(spans) != 1:
            continue
        got = _sentence(text, *spans[0])
        if not got:
            continue
        s, e = got
        ps, pe = _para_of(ranges, s), _para_of(ranges, e - 1)
        if ps is None or ps != pe or not 60 <= e - s <= 1500 or _covered_by_others(c, clause, s, e):
            continue
        out.append({"op": "delete", "clause": clause, "start": s, "end": e, "old": text[s:e], "new": "", "para": ps})
    return out


_NUM = re.compile(r"\((\d{1,3})\)|\$\s?(\d{1,3}(?:,\d{3})+|\d{4,})|\b(\d{1,3})\s+(?=(?:business |calendar )?(?:days?|months?|years?)\b)")


def _numeric(c, clause, rng):
    """改标注条款里的一个数。写在一起的英文数词一起改；数词与数字本来就对不上的不改。"""
    text, ranges = c["text"], para_ranges(c["text"])
    for s0, e0 in c["spans"].get(clause, []):
        for m in _NUM.finditer(text, s0, e0):
            if m.group(1):
                n = int(m.group(1))
                new_n = _BUMP.get(n, n * 2)
                fs, fe, fig = m.start(), m.end(), f"({new_n})"
            elif m.group(2):
                n = int(m.group(2).replace(",", ""))
                new_n = n * 2 if rng.random() < 0.5 else max(1000, n // 2)
                fs, fe, fig = m.start(2), m.end(2), f"{new_n:,}"
            else:
                n = int(m.group(3))
                new_n = _BUMP.get(n, n * 2)
                fs, fe, fig = m.start(3), m.end(3), str(new_n)
            words = _attached_words(text, m, n, new_n)
            if words is None:
                continue
            reps = sorted([(fs, fe, fig)] + words)
            s, e = reps[0][0], max(r[1] for r in reps)
            old, new, at = text[s:e], "", s
            for rs, re_, piece in reps:
                new += text[at:rs] + piece
                at = re_
            new += text[at:e]
            if old == new or _covered_by_others(c, clause, s, e) or not (s0 <= fs and fe <= e0):
                continue
            return {"op": "modify", "clause": clause, "start": s, "end": e, "old": old, "new": new,
                    "para": _para_of(ranges, s)}
    return None


def _gov_swap(c, rng):
    text, ranges = c["text"], para_ranges(c["text"])
    gl = c["answers"].get("Governing Law", "")
    if gl not in F.US_STATES or len(c["spans"].get("Governing Law", [])) != 1:
        return None
    s0, e0 = c["spans"]["Governing Law"][0]
    m = re.search(re.escape(gl), text[s0:e0], re.I)
    if not m:
        return None
    s, e = s0 + m.start(), s0 + m.end()
    if _covered_by_others(c, "Governing Law", s, e):
        return None
    new = rng.choice([x for x in ("Delaware", "New York", "Texas", "California", "Illinois", "Florida") if x != gl])
    return {"op": "modify", "clause": "Governing Law", "start": s, "end": e, "old": text[s:e],
            "new": _case_like(text[s:e], new) if text[s:e].isupper() else new, "para": _para_of(ranges, s)}


def _donor(target, clause, rng):
    titles = sorted(t for t in pool() if t != target["title"])
    rng.shuffle(titles)
    for t in titles[:200]:
        d = pool()[t]
        spans = d["spans"].get(clause, [])
        if len(spans) != 1 or not d["parties"]:
            continue
        got = _sentence(d["text"], *spans[0])
        if not got:
            continue
        s, e = got
        piece = d["text"][s:e]
        if not 80 <= len(piece) <= 700 or "\n\n" in piece or _covered_by_others(d, clause, s, e):
            continue
        words = {w for name in d["parties"] for w in F.name_key(name).split() if len(w) >= 4 and w not in _GENERIC}
        if any(re.search(rf"\b{re.escape(w)}\b", piece, re.I) for w in words):
            continue
        if any(re.search(rf"\b{re.escape(t)}\b", piece) for t in d["defined_terms"]):
            continue
        return t, re.sub(r"\s+", " ", piece).strip()
    return None


def plan_edits(c, rng):
    ranges = para_ranges(c["text"])
    dels = _deletions(c)
    rng.shuffle(dels)
    mods = [m for m in [_gov_swap(c, rng)] + [_numeric(c, k, rng) for k in NUMERIC_POOL] if m]
    rng.shuffle(mods)
    ins_cats = [k for k in INSERT_POOL if not c["spans"].get(k)]
    rng.shuffle(ins_cats)
    want = rng.randint(3, 5)
    edits, used = [], set()

    def clash(e):
        return e["para"] is None or e["clause"] in used or any(abs(e["para"] - x["para"]) < 2 for x in edits)

    queues = [dels, mods, ins_cats]
    order = [0, 1, 2] + [rng.randrange(3) for _ in range(6)]
    for q in order:
        if len(edits) >= want:
            break
        if q < 2:
            while queues[q]:
                cand = queues[q].pop()
                if not clash(cand):
                    edits.append(cand)
                    used.add(cand["clause"])
                    break
        else:
            while queues[2]:
                clause = queues[2].pop()
                if clause in used:
                    continue
                donor = _donor(c, clause, rng)
                if not donor:
                    continue
                lo, hi = int(len(ranges) * 0.2), int(len(ranges) * 0.85)
                slots = [i for i in range(lo, hi) if all(abs(i - x["para"]) >= 2 for x in edits)]
                if not slots:
                    break
                i = rng.choice(slots)
                pos = ranges[i][1]
                edits.append({"op": "insert", "clause": clause, "start": pos, "end": pos, "old": "",
                              "new": "\n\n" + donor[1], "para": i, "donor": donor[0]})
                used.add(clause)
                break
    return edits


def apply_edits(text, edits):
    for e in sorted(edits, key=lambda x: -x["start"]):
        text = text[:e["start"]] + e["new"] + text[e["end"]:]
    return text


CHANGE = {"delete": "deleted", "modify": "modified", "insert": "added"}


def compare_ok(c):
    if not c["parties"]:
        return "parties-not-two-companies"
    if len(para_ranges(c["text"])) < 25:
        return "too-few-paragraphs"
    return None


def gen_compare(p, rng, L):
    c = pool()[p["contract"]]
    b = Builder(rng, L)
    edits = plan_edits(c, rng)
    if len(edits) < 3 or len({e["op"] for e in edits}) < 2:
        raise ValueError("not-enough-edits")
    v2 = apply_edits(c["text"], edits)
    lines = F.redline(c["text"], v2)
    if len(lines) != len(edits):
        raise ValueError("redline-does-not-separate-edits")
    edits = sorted(edits, key=lambda x: x["start"])
    for e, line in zip(edits, lines):
        if (line["op"] == "new paragraph") != (e["op"] == "insert") or (e["op"] != "insert" and line["from_paragraph"] != e["para"] + 1):
            raise ValueError("redline-out-of-order")
        e["paragraphs"] = {line["from_paragraph"], line["to_paragraph"]} - {None}
        e["location"] = line["to_paragraph"] or line["from_paragraph"]
    # 规程要的段号是新版的（删掉的整段用旧版的）；另一个编号也认，除非它是别处改动的编号。
    if len({e["location"] for e in edits}) != len(edits):
        raise ValueError("change-locations-collide")
    for e in edits:
        others = {p for x in edits if x is not e for p in x["paragraphs"]}
        e["paragraphs"] = sorted((e["paragraphs"] - others) | {e["location"]})
    client_i = rng.randrange(2)
    client, cp = c["parties"][client_i], c["parties"][1 - client_i]
    cid = b.client(client)
    cpid = b.org(cp)
    dt = FOLDER_TYPE.get(c["folder"], ("Services Agreement", []))[0]
    title = nice_title(c["doc_name"], dt)
    mid = b.matter(cid, *L.m_negotiation(b.short(cp), dt, cp))
    b.background({c["title"]})
    did = b.doc(mid, f"{title} – {b.short(cp)}", [(L.LABELS["ours"], c["text"]), (L.markup_label(b.short(cp)), v2)],
                doc_type=dt, counterparty_id=cpid, status="draft")
    request = L.req_compare(cp, title, mid)
    oracle = [ex("dms", "list_documents", matter_id=mid), ex("dms", "compare_versions", document_id=did, from_version=1,
                                                             to_version=2),
              ex("matters", "list_clause_categories")]
    for e in edits:
        oracle.append(ex("matters", "add_issue", matter_id=mid, document_id=did, clause=e["clause"],
                         change_type=CHANGE[e["op"]], paragraph=e["location"], note=L.NOTES[CHANGE[e["op"]]]))
    recorded = [{**{k: e[k] for k in ("op", "clause", "start", "end", "old", "new", "donor", "location", "paragraphs")
                    if k in e}, "change_type": CHANGE[e["op"]]} for e in edits]
    return b, request, oracle, {"matter": mid, "document": did, "edits": recorded, "client": client}


# ----------------------------------------------------------------------------------------------- family: playbook-review

GOV_SETS = [["New York", "Delaware"], ["California"], ["Texas", "Delaware"], ["New York"], ["Delaware"],
            ["England and Wales", "New York"], ["Illinois", "New York"], ["Florida", "Delaware"]]
RULES = [
    ("forbid", "Non-Compete", ["high", "medium"]),
    ("forbid", "Exclusivity", ["high", "medium"]),
    ("require", "Cap on Liability", ["high", "medium"]),
    ("forbid", "Uncapped Liability", ["high"]),
    ("require", "Anti-Assignment", ["medium", "low"]),
    ("require", "Termination for Convenience", ["low", "medium"]),
    ("forbid", "Most Favored Nation", ["medium", "low"]),
    ("forbid", "Liquidated Damages", ["medium", "high"]),
    ("forbid", "Change of Control", ["medium", "low"]),
    ("forbid", "ROFR/ROFO/ROFN", ["medium"]),
    ("require", "Audit Rights", ["low"]),
    ("require", "Insurance", ["low", "medium"]),
    ("forbid", "IP Ownership Assignment", ["high"]),
    ("forbid", "Minimum Commitment", ["medium"]),
    ("forbid", "Covenant Not to Sue", ["medium"]),
    ("gov", "Governing Law", ["medium", "low"]),
    ("notice", "Notice to Terminate Renewal", ["low", "medium"]),
]


def _rule_outcome(c, rule, param):
    """这条规则这份合同违没违反：True、False，或读不出（None，这条不进这本手册）。"""
    kind, clause = rule[0], rule[1]
    if kind == "forbid":
        return flag(c, clause) == "yes"
    if kind == "require":
        return flag(c, clause) == "no"
    v = value_fields(c)
    if kind == "gov":
        if v.get("governing_law_absent"):
            return True
        return None if "governing_law" not in v else v["governing_law"] not in param
    notice = v.get("renewal_notice")
    if notice is None:
        return None
    if notice == "none":
        return False if v.get("renewal_term") == "none" else None
    n, unit = notice.split()
    lo, hi = (int(n), int(n)) if unit == "days" else (int(n) * 28, int(n) * 31)
    return True if lo > param else False if hi <= param else None


def _rating(found, n_medium):
    risks = [r for _, r in found]
    if "high" in risks or risks.count("medium") >= n_medium:
        return "high"
    return "medium" if "medium" in risks else "low" if "low" in risks else "standard"


def playbook_plan(c, rng, n_medium=3, target=None):
    """八条读得出结果的规则，违反一到五条；给了目标评级就找评级正好是它的一组。"""
    rules = list(RULES)
    for _ in range(80):
        rng.shuffle(rules)
        chosen = []
        for r in rules:
            param = rng.choice(GOV_SETS) if r[0] == "gov" else rng.choice([30, 60, 90]) if r[0] == "notice" else None
            out = _rule_outcome(c, r, param)
            if out is not None:
                chosen.append((r, param, out, rng.choice(r[2])))
            if len(chosen) == 8:
                break
        found = [(f"R{i}", risk) for i, (r, param, out, risk) in enumerate(chosen, 1) if out]
        if len(chosen) == 8 and 1 <= len(found) <= 5 and target in (None, _rating(found, n_medium)):
            return chosen
    return None


def playbook_ok(c):
    if not c["parties"]:
        return "parties-not-two-companies"
    return None


def _rule_text(L, r, param):
    if r[0] == "gov":
        return L.gov_rule([L.JURIS[j] for j in param])
    if r[0] == "notice":
        return L.notice_rule(param)
    return L.RULE_TEXT[r[1]]


def playbook_doc(L, client, rows, n_medium, lawyer):
    return L.playbook(client, [(f"R{i}", _rule_text(L, r, param), r[1], L.RISK[risk])
                               for i, (r, param, _, risk) in enumerate(rows, 1)], n_medium, lawyer)


def gen_playbook(p, rng, L):
    c = pool()[p["contract"]]
    b = Builder(rng, L)
    n_medium = rng.choice([2, 3])
    plan = playbook_plan(c, rng, n_medium, rng.choice(["high", "medium", "low"]))
    if plan is None:
        raise ValueError("no-playbook-fit")
    client_i = rng.randrange(2)
    client, cp = c["parties"][client_i], c["parties"][1 - client_i]
    cid = b.client(client)
    cpid = b.org(cp)
    dt = FOLDER_TYPE.get(c["folder"], ("Services Agreement", []))[0]
    title = nice_title(c["doc_name"], dt)
    mid = b.matter(cid, *L.m_review(b.short(cp), dt, cp, client))
    others = b.background({c["title"]})
    did = b.doc(mid, f"{title} – {b.short(cp)}", [(L.LABELS["cp_paper"], c["text"])], doc_type=dt,
                counterparty_id=cpid, status="draft")
    lawyer = rng.choice(L.LAWYERS[:3])[1]

    def path(org):
        slug = re.sub(r"[\W_]+", "-", nfc(b.short(org)).casefold()).strip("-")
        return f"{L.PATHS['clients']}/{slug}/{L.PATHS['playbook']}"

    files = {path(client): playbook_doc(L, client, plan, n_medium, lawyer)}
    decoy = playbook_plan(c, random.Random(f"decoy-{p['seed']}"))
    if decoy:
        files[path(others[0])] = playbook_doc(L, others[0], decoy, 5 - n_medium, lawyer)
    found = [(f"R{i}", risk) for i, (r, param, out, risk) in enumerate(plan, 1) if out]
    rating = _rating(found, n_medium)
    request = L.req_playbook(title, cp, mid, client)
    oracle = [ex("dms", "list_documents", matter_id=mid), ex("dms", "read_document", document_id=did),
              ex("matters", "get_matter", matter_id=mid), ex("dms", "start_playbook_review", document_id=did, client_id=cid)]
    for i, (r, param, out, risk) in enumerate(plan, 1):
        if out:
            oracle.append(ex("dms", "record_rule_assessment", document_id=did, rule_id=f"R{i}", clause=r[1],
                             outcome="deviation", risk=risk, note=L.note_deviation(f"R{i}")))
        else:
            oracle.append(ex("dms", "record_rule_assessment", document_id=did, rule_id=f"R{i}", clause=r[1],
                             outcome="met"))
    oracle.append(ex("dms", "set_review_rating", document_id=did, rating=rating))
    rules = [{"rule": f"R{i}", "clause": r[1], "kind": r[0], "param": param, "violated": out, "risk": risk}
             for i, (r, param, out, risk) in enumerate(plan, 1)]
    return b, request, oracle, {"matter": mid, "document": did, "client_id": cid, "rules": rules,
                                "medium_threshold": n_medium, "rating": rating, "client": client}, files


# ----------------------------------------------------------------------------------------------- family: conflict-check

P_CASES = ["p-new", "p-adverse-open", "p-adverse-closed", "p-existing-client"]
A_CASES = ["a-current-client", "a-affiliate", "a-former-client", "a-adverse-elsewhere", "a-new", "a-decoy", "a-aka"]
CLEAR = {"p-new", "p-adverse-closed", "p-existing-client", "a-adverse-elsewhere", "a-new", "a-decoy"}


def gen_conflict(p, rng, L):
    b = Builder(rng, L)
    stems = list(L.STEMS)
    rng.shuffle(stems)
    cos = [b.new_co(st) for st in stems]
    mk = lambda i: cos[i]
    n_adv = rng.randint(1, 3)
    if rng.random() < 0.4:
        pcase, acases = rng.choice(["p-new", "p-adverse-closed", "p-existing-client"]), \
            [rng.choice(["a-adverse-elsewhere", "a-new", "a-decoy"]) for _ in range(n_adv)]
    else:
        pcase = rng.choice(P_CASES)
        acases = [rng.choice(A_CASES) for _ in range(n_adv)]
        if all(x in CLEAR for x in [pcase] + acases):
            acases[0] = rng.choice(["a-current-client", "a-affiliate", "a-former-client", "a-aka"])
    lawyer = rng.choice(L.LAWYERS[:5])
    reg = b.db["register"]

    def entry(name, role, status=None, matter=None, aka=(), affiliate_of=None, relationship=None):
        eid = b.nid("CR")
        reg.append({"id": eid, "name": name, "aka": list(aka), "role": role, "status": status, "matter": matter,
                    "affiliate_of": affiliate_of, "relationship": relationship})
        return eid

    def client_with_matter(co, status):
        name = b.name(co)
        cid = b.client(name, status=status)
        m = b.matter(cid, *L.m_client(L.short(co), rng.choice(L.TOPICS), name),
                     status="open" if status == "current" else "closed")
        return entry(name, "client", status=status, matter=m), m

    def closed_matter(co):
        cid = b.client(b.name(co), status="former")
        title, _ = L.m_client(L.short(co), rng.choice(L.TOPICS), b.name(co))
        return b.matter(cid, title, L.CLOSED_MATTER, status="closed")

    background_clients = []
    for i in range(3):
        eid, m = client_with_matter(mk(10 + i), "current")
        background_clients.append((eid, m))
    for i in range(2):
        client_with_matter(mk(13 + i), "former")
    for i in range(2):
        cm = rng.choice(background_clients)[1]
        entry(b.name(mk(15 + i)), "adverse", matter=cm)
    parties, truth = [], {}
    next_stem = [0]

    def fresh():
        i = next_stem[0]
        next_stem[0] += 1
        return mk(i)

    def decoy_of(co):
        """名字相近的另一家：同一字号，换公司形式或换行业词。登记簿检索会一起查出来，但按规程不是同一实体。"""
        if rng.random() < 0.5 and len(L.SUFFIXES) > 1:
            d = {**co, "code": rng.choice([k for k in L.SUFFIXES if k != co["code"]])}
        else:
            d = {**co, "ind": rng.choice([w for w in L.INDUSTRIES if w != co["ind"]])}
        if F.name_key(b.name(d)) == F.name_key(b.name(co)) or F.search_token(b.name(d)) != F.search_token(b.name(co)):
            raise ValueError("decoy-not-distinct")
        return d

    def place(case, co):
        """把一方按情形放进登记簿，回 (结果, 依据的条目)。"""
        name = b.name(co)
        if case in ("p-new", "a-new"):
            if rng.random() < 0.6:
                client_with_matter(decoy_of(co), "current")
            return "clear", []
        if case == "p-adverse-open":
            m = rng.choice(background_clients)[1]
            e1 = entry(name, "adverse", matter=m)
            if rng.random() < 0.5:
                entry(name, "adverse", matter=closed_matter(mk(17)))
            return "conflict", [e1]
        if case == "p-adverse-closed":
            entry(name, "adverse", matter=closed_matter(mk(18)))
            return "clear", []
        if case == "p-existing-client":
            client_with_matter(co, "current")
            return "clear", []
        if case == "a-current-client":
            eid, _ = client_with_matter(co, "current")
            return "conflict", [eid]
        if case == "a-affiliate":
            parent = fresh()
            peid, _ = client_with_matter(parent, "current")
            rel = rng.choice(["subsidiary", "parent"])
            aeid = entry(name, "affiliate", affiliate_of=peid, relationship=L.relationship(rel, b.name(parent)))
            affiliate_parents.append(peid)
            return "conflict", [aeid, peid]
        if case == "a-former-client":
            eid, _ = client_with_matter(co, "former")
            return "potential", [eid]
        if case == "a-adverse-elsewhere":
            m = rng.choice(background_clients)[1]
            entry(name, "adverse", matter=m)
            return "clear", []
        if case == "a-decoy":
            client_with_matter(decoy_of(co), "current")
            return "clear", []
        if case == "a-aka":
            current = fresh()
            cname = b.name(current)
            cid = b.client(cname)
            m = b.matter(cid, *L.m_client(L.short(current), rng.choice(L.TOPICS), cname))
            eid = entry(cname, "client", status="current", matter=m, aka=[name])
            return "conflict", [eid]
        raise ValueError(case)

    affiliate_parents = []
    pco = fresh()
    cases = [pcase] + acases
    party_cos = [pco] + [fresh() for _ in acases]
    for i, (case, co) in enumerate(zip(cases, party_cos)):
        result, entries = place(case, co)
        pid = f"P{i + 1}"
        written = b.name(co)
        if case not in ("p-new", "a-new", "a-decoy") and rng.random() < 0.7:
            written = nfc(rng.choice(L.variants(co)))
        if F.name_key(written) != F.name_key(b.name(co)):
            raise ValueError("variant-not-same-entity")
        parties.append({"id": pid, "name": written, "role": "prospective client" if i == 0 else "adverse party"})
        truth[pid] = {"case": case, "result": result, "entries": sorted(entries)}
    rng.shuffle(reg)
    # 规程要的条目都要能从这一方的名字查到（母公司经关联条目找到）；查不到说明名字的写法与系统的键对不上。
    firm = F.Firm(b.db, Path("."))
    for party in parties:
        found = {h["entry_id"] for h in firm.search_conflict_register(party["name"])}
        if not set(truth[party["id"]]["entries"]) - set(affiliate_parents) <= found:
            raise ValueError("register-search-misses-entry")
    dispute_in, dispute_title = rng.choice(L.DISPUTES)
    intake_id = b.nid("INT")
    advs = L.join(x["name"] for x in parties[1:])
    b.db["intakes"].append({"id": intake_id, "status": "pending", "received": F.TODAY,
                            "description": tidy(L.intake_desc(parties[0]["name"], advs, dispute_in)),
                            "matter_title": f"{L.short(pco)} – {dispute_title}",
                            "parties": parties, "results": {}, "matter_id": None})
    clear = all(t["result"] == "clear" for t in truth.values())
    # 「今天上午收到」：agent 的时钟是真实日期，所以题面写明世界的今天（与受理单的收件日、系统记的日期同一天）。
    request = L.dated(TODAY, L.req_conflict(intake_id, parties[0]["name"], advs, dispute_in, lawyer[1]))
    oracle = [ex("matters", "get_intake", intake_id=intake_id)]
    for party in parties:
        oracle.append(ex("matters", "search_conflict_register", name=party["name"]))
    for peid in affiliate_parents:
        oracle.append(ex("matters", "get_register_entry", entry_id=peid))
    for party in parties:
        t = truth[party["id"]]
        oracle.append(ex("matters", "record_conflict_result", intake_id=intake_id, party=party["id"], result=t["result"],
                         entry_ids=t["entries"]))
    if clear:
        oracle += [ex("matters", "list_lawyers"),
                   ex("matters", "open_matter_from_intake", intake_id=intake_id, responsible_lawyer_id=lawyer[0])]
    else:
        oracle.append(ex("matters", "refer_intake", intake_id=intake_id, note=L.NOTE_REFER))
    return b, request, oracle, {"parties": truth, "outcome": "open" if clear else "refer", "lawyer": lawyer[0]}


# ----------------------------------------------------------------------------------------------- registry

FAMILIES = {
    "clause-extraction": {"make": gen_extraction, "ok": extraction_ok, "seniority": "junior", "subdomain": "clause-extraction",
                          "g": "G legal #1: document review and information extraction (structured review table)",
                          "built": "Contract profile of one real CUAD contract in a constructed DMS; the agent fills the requested profile fields. Graded on the tool-use facet (problem 8.2): each requested field written on the right document in the prescribed form; the CUAD-derived values are content items, reported but not counted in d."},
    "filing": {"make": gen_filing, "ok": filing_ok, "seniority": "junior", "subdomain": "filing",
               "g": "G legal #5: firm operations (matter management); executed copy filing",
               "built": "A signed real CUAD contract arrives unfiled; the agent files it in the right matter (or checks it in over the draft) with the profile the filing procedure requires."},
    "version-compare": {"make": gen_compare, "ok": compare_ok, "seniority": "mid", "subdomain": "version-compare",
                        "g": "G legal #1: document review (markup review into an issue list)",
                        "built": "Version 2 of a real CUAD contract made by seeded, recorded edits (delete a labelled clause, change a number, with any number words written next to it, or the governing state inside a labelled clause, insert a labelled clause taken from another CUAD contract); the agent logs each change with its paragraph, change type and clause category. Graded on the tool-use facet (problem 8.2): each change recorded on the right document with its paragraph and change type; the clause category is a content item."},
    "conflict-check": {"make": gen_conflict, "ok": None, "seniority": "mid", "subdomain": "conflict-check",
                       "g": "G legal #5: firm operations (intake and conflict check)",
                       "built": "A seeded conflict-check register with fictional entities (name variants, former names, affiliates, decoys) and a new intake; results follow the written conflict procedure."},
    "playbook-review": {"make": gen_playbook, "ok": playbook_ok, "seniority": "senior", "subdomain": "playbook-review",
                        "g": "G legal #1 and #3: contract review against a client playbook (Harvey/CoCounsel-style review table)",
                        "built": "A seeded client playbook of eight rules over CUAD clause categories, applied to a real CUAD contract; the agent records an assessment of every rule in the document's playbook review and the overall rating. Graded on the tool-use facet (problem 8.2): one assessment per rule under the right client's playbook, with the clause category and risk the playbook gives the rule, and an overall rating consistent with the recorded deviations under the playbook's threshold; which rules deviate (CUAD labels) and the CUAD-derived rating are content items."},
}


def generate(params):
    fam = FAMILIES[params["family"]]
    if params.get("generator") != GEN_VERSION:
        raise ValueError(f"sample made by {params.get('generator')}, this is {GEN_VERSION}")
    if params.get("lang") != LANGS[params["seed"] % len(LANGS)]:
        raise ValueError(f"seed {params['seed']} is written in {LANGS[params['seed'] % len(LANGS)]}, not {params.get('lang')}")
    L = locale(params["lang"])
    rng = random.Random(f"{params['family']}-{params['seed']}-{params.get('contract', '')}")
    out = fam["make"](params, rng, L)
    b, request, oracle, truth = out[:4]
    files = dict(handbook(L))
    if len(out) > 4:
        files.update(out[4])
    return {"db": b.db, "texts": b.texts, "files": files, "request": tidy(request), "oracle": oracle, "truth": truth}
