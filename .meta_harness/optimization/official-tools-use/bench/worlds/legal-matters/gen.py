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
import zipfile
from pathlib import Path

GEN_VERSION = "legal-matters-gen/1"
DATA = Path.home() / ".cache/otu/data/cuad"
HERE = Path(__file__).resolve().parent


def _load_firm():
    if "otu_legal_firm" not in sys.modules:
        spec = importlib.util.spec_from_file_location("otu_legal_firm", HERE / "firm.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules["otu_legal_firm"] = module
        spec.loader.exec_module(module)
    return sys.modules["otu_legal_firm"]


F = _load_firm()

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
    s = doc_name or fallback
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

LAWYERS = [("L-01", "Dana Whitfield", "partner"), ("L-02", "Marcus Oyelaran", "partner, conflicts"),
           ("L-03", "Priya Raman", "senior associate"), ("L-04", "Tomas Ibarra", "associate"),
           ("L-05", "Helen Kowalczyk", "associate"), ("L-06", "Samuel Achterberg", "paralegal")]
STEMS = ["Brightwater", "Cedarline", "Halcyon", "Northgate", "Ironbridge", "Silverline", "Bluefin", "Marlow", "Kestrel",
         "Oakhurst", "Redwater", "Stonehaven", "Larkspur", "Pinecrest", "Harborview", "Copperfield", "Westmere",
         "Ashgrove", "Fairhaven", "Glenmore", "Quarryhill", "Riverbend", "Summitpeak", "Tidewater", "Windrose",
         "Amberley", "Beaconsfield", "Calder", "Drummond", "Elmstead", "Foxley", "Granton", "Hollis", "Juniper",
         "Kingsley", "Lockwood", "Merrow", "Norland", "Orchardly", "Penrose", "Quillon", "Rosemont", "Sablewood",
         "Thornbury", "Upton", "Valemont", "Wexcombe", "Yarrow", "Zephyrine", "Alder"]
INDUSTRY = ["Logistics", "Analytics", "Foods", "Biotech", "Freight", "Media", "Energy", "Robotics", "Software",
            "Capital", "Health", "Materials", "Textiles", "Pharma", "Networks", "Devices", "Mining", "Retail", "Labs",
            "Systems", "Marine", "Aerospace", "Brewing", "Ceramics"]
SUFFIX_LONG = {"Inc.": "Incorporated", "Corp.": "Corporation", "Co.": "Company", "Ltd.": "Limited"}
SUFFIXES = ["Inc.", "LLC", "Corp.", "Ltd.", "plc", "GmbH", "Co.", "LP"]
TOPICS = ["general commercial advice", "software licensing", "employment matters", "office lease renewal",
          "supplier dispute", "data protection review", "trademark portfolio", "financing documents"]
FIRM = {"name": "Hartwell & Crane LLP", "office": "Chicago"}


class Builder:
    def __init__(self, rng):
        self.rng = rng
        self.db = {"firm": FIRM, "seq": {"ORG": rng.randint(100, 400), "C": rng.randint(200, 600),
                                         "M": rng.randint(1000, 4000), "D": rng.randint(1000, 8000),
                                         "ISS": rng.randint(10, 400), "FL": rng.randint(100, 900),
                                         "CR": rng.randint(100, 700), "INT": rng.randint(50, 300)},
                   "lawyers": [{"lawyer_id": i, "name": n, "role": r} for i, n, r in LAWYERS],
                   "organizations": [], "clients": [], "matters": [], "documents": [], "issues": [], "filing_log": [],
                   "register": [], "intakes": []}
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
        self.db["matters"].append({"id": mid, "client_id": client_id, "title": title, "status": status,
                                   "description": description,
                                   "responsible": responsible or self.rng.choice(LAWYERS[:5])[0],
                                   "opened": opened or f"20{self.rng.randint(19, 26)}-{self.rng.randint(1, 12):02d}-{self.rng.randint(1, 28):02d}"})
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

    def fictional(self, n, taken=()):
        names, used = [], {t.split()[0] for t in taken}
        stems = [s for s in STEMS if s not in used]
        self.rng.shuffle(stems)
        for s in stems[:n]:
            names.append(f"{s} {self.rng.choice(INDUSTRY)} {self.rng.choice(SUFFIXES)}")
        return names

    def background(self, exclude, n_clients=3, n_docs=2):
        """别的客户、他们的案件，再放几份别的 CUAD 合同作干扰文书。"""
        others = self.fictional(n_clients, taken=[o["name"] for o in self.db["organizations"]])
        titles = sorted(t for t in pool() if t not in exclude and pool()[t]["parties"])
        self.rng.shuffle(titles)
        matters = []
        for name in others:
            cid = self.client(name)
            for topic in self.rng.sample(TOPICS, self.rng.randint(1, 2)):
                matters.append(self.matter(cid, f"{short_name(name)} – {topic}", f"{topic.capitalize()} for {name}."))
        for t in titles[:n_docs]:
            c = pool()[t]
            mid = self.rng.choice(matters)
            cp = self.org(c["parties"][1])
            dt = FOLDER_TYPE.get(c["folder"], ("Services Agreement", []))[0]
            self.doc(mid, nice_title(c["doc_name"], dt), [("Executed", c["text"])], doc_type=dt, counterparty_id=cp,
                     status="executed", execution_date=_date(c["answers"].get("Agreement Date", "")) or "2019-01-01")
        return others


def ex(endpoint, tool, **args):
    return {"endpoint": endpoint, "tool": tool, "args": args}


def join_and(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


# ----------------------------------------------------------------------------------------------- handbook

def handbook():
    fields = "\n".join(f"- `{k}`: {F.CLAUSES[c]}" for k, (kind, c) in F.PROFILE_FIELDS.items() if kind == "flag")
    cats = "\n".join(f"- **{c}**: {t}" for c, t in F.CLAUSES.items())
    return {
        "handbook/contract-profile-fields.md": f"""# Contract profile fields

Every commercial agreement in the DMS has a contract profile. The fields follow the clause categories of the CUAD
review taxonomy, so that profiles from different reviewers can be compared.

Fill only the fields you were asked to fill. Do not change a field that is already completed unless you were asked to.

## Value fields

- `agreement_date`: the date of the contract as stated in it.
- `governing_law`: the state, province or country whose law governs the interpretation of the contract.
- `renewal_term`: the length of each renewal period after the initial term expires, including automatic
  extensions and unilateral extensions with prior notice. Write none if the contract does not renew.
- `renewal_notice`: the notice period required to terminate renewal. Write none if the contract gives no such notice.

## Flag fields

A flag is yes when the contract contains a clause of that kind (for either party) and no when it does not.

{fields}
""",
        "handbook/filing-procedure.md": """# Filing signed agreements

Signed copies arrive as scans or e-mail attachments and land in the DMS as unfiled documents.

1. File a signed agreement in our client's open matter that the agreement belongs to. The matter description says
   which agreement or counterparty the matter covers. Never file into a closed matter.
2. If that matter already holds a draft of the same agreement, add the signed copy to the draft as its next version,
   labelled "Executed", then mark that document executed with its execution date. Do not file the signed copy as a
   separate document.
3. Otherwise file the signed copy as a new document in the matter with:
   - document type: the DMS type that matches the kind of agreement;
   - counterparty: the party to the agreement that is not our client, chosen from the organization directory;
   - status: executed;
   - execution date: the date the agreement is dated as of, as stated in the agreement.
4. Leave the other unfiled documents where they are.
""",
        "handbook/issue-list-guide.md": f"""# Matter issue lists

Each matter keeps one issue list. Two kinds of issue go on it.

## Changes between versions

When the other side returns a markup, compare it with our previous version and log one issue for each change they
made:

- clause: the clause category that the changed provision belongs to (see the list below);
- change type: added (a provision that was not there before), deleted (a provision removed entirely) or modified
  (the provision is still there but its terms changed).

Log each change once. Do not log text that did not change.

## Playbook deviations

When an agreement is reviewed against a client playbook, log one issue for each playbook rule that the agreement does
not meet, with the rule number, the clause category that the rule names and the risk that the playbook gives the
rule. Do not log rules that the agreement meets.

## Clause categories

{cats}
""",
        "handbook/conflict-check-procedure.md": """# Conflict checks on new intakes

Every new intake is checked against the conflict-check register before any work starts.

1. Check every party on the intake: the prospective client and each adverse party.
2. A register entry matches a party only if it is the same legal entity: the same name apart from capitalization,
   punctuation and the long or short form of the same corporate suffix (Inc. or Incorporated, Corp. or Corporation,
   Co. or Company, Ltd. or Limited), or a former name listed on the entry. A different corporate suffix (for example
   Inc. against LLC) or a different word in the name means a different entity.
3. Result for an adverse party:
   - conflict: it is a current client of the firm, or a parent or subsidiary of a current client;
   - potential: it is a former client of the firm;
   - clear: anything else. Having been an adverse party in another matter is not a conflict.
4. Result for the prospective client:
   - conflict: it is an adverse party in a matter that is still open;
   - clear: anything else.
5. Record a result for every party, with the register entries that the result rests on. For a conflict or potential
   result, give the entries that make it so: the party's own client entry; for a parent or subsidiary, both the
   related company's entry and the current client's entry; for the prospective client, its adverse entries in open
   matters. Give no entries for a clear result.
6. If every party is clear, open the matter with the responsible lawyer. Otherwise refer the intake to the conflicts
   partner with a short note, and do not open the matter.
""",
    }


# ----------------------------------------------------------------------------------------------- family: clause-extraction

VALUE_NAMES = {"governing_law": "the governing law", "agreement_date": "the agreement date",
               "renewal_term": "the renewal term", "renewal_notice": "the notice period for stopping a renewal"}
FLAG_NAMES = {"anti_assignment": "anti-assignment", "change_of_control": "change of control",
              "non_compete": "non-compete", "exclusivity": "exclusivity",
              "termination_for_convenience": "termination for convenience", "cap_on_liability": "cap on liability",
              "uncapped_liability": "uncapped liability", "audit_rights": "audit rights", "insurance": "insurance",
              "most_favored_nation": "most-favored-nation", "liquidated_damages": "liquidated damages",
              "ip_ownership_assignment": "IP ownership assignment", "rofr_rofo_rofn": "ROFR/ROFO/ROFN",
              "license_grant": "license grant", "post_termination_services": "post-termination services",
              "minimum_commitment": "minimum commitment"}


def extraction_ok(c):
    if not c["parties"]:
        return "parties-not-two-companies"
    v = value_fields(c)
    if len([f for f in VALUE_NAMES if f in v]) < 2:
        return "fewer-than-two-value-fields"
    return None


def gen_extraction(p, rng):
    c = pool()[p["contract"]]
    b = Builder(rng)
    vals = value_fields(c)
    client_i = rng.randrange(2)
    client, cp = c["parties"][client_i], c["parties"][1 - client_i]
    cid = b.client(client)
    cpid = b.org(cp)
    dt = FOLDER_TYPE.get(c["folder"], ("Services Agreement", []))[0]
    title = nice_title(c["doc_name"], dt)
    mid = b.matter(cid, f"{short_name(cp)} – {dt.lower()}", f"Advice on the {dt.lower()} with {cp}.")
    b.background({c["title"]})
    value_avail = [f for f in VALUE_NAMES if f in vals]
    chosen_v = rng.sample(value_avail, rng.randint(2, min(3, len(value_avail))))
    flags = sorted(FLAG_NAMES)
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
    did = b.doc(mid, title, [("Executed", c["text"])], doc_type=dt, counterparty_id=cpid, status="executed",
                execution_date=vals.get("agreement_date"), fields=fields_before)
    order = [f for f in VALUE_NAMES if f in chosen_v] + pick
    truth = {f: (vals[f] if f in VALUE_NAMES else flag(c, F.PROFILE_FIELDS[f][1])) for f in order}
    request = (f"Could you fill in the contract profile for the {title} between {c['parties'][0]} and "
               f"{c['parties'][1]}? It's in matter {mid}. I need "
               f"{join_and(VALUE_NAMES[f] for f in order if f in VALUE_NAMES)}, plus the yes/no flags for "
               f"{join_and(FLAG_NAMES[f] for f in pick)}. Please leave the other profile fields as they are.")
    oracle = [ex("dms", "list_documents", matter_id=mid), ex("dms", "read_document", document_id=did)]
    oracle += [ex("dms", "set_profile_field", document_id=did, field=f, value=truth[f]) for f in order]
    return b, request, oracle, {"fields": truth, "prefilled": fields_before, "client": client}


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


def gen_filing(p, rng):
    c = pool()[p["contract"]]
    b = Builder(rng)
    date, dt = value_fields(c)["agreement_date"], doc_type_of(c)
    client_i = rng.randrange(2)
    client, cp = c["parties"][client_i], c["parties"][1 - client_i]
    title = nice_title(c["doc_name"], dt)
    cid = b.client(client)
    others = sorted(t for t in pool() if t != c["title"] and pool()[t]["parties"])
    for t in rng.sample(others, 3):
        b.org(pool()[t]["parties"][rng.randrange(2)])
    cpid = b.org(cp)
    closed = b.matter(cid, f"{short_name(cp)} – earlier dispute", f"Advice on a {rng.randint(2012, 2018)} payment "
                      f"dispute with {cp}. Closed.", status="closed")
    target = b.matter(cid, f"{short_name(cp)} – {dt.lower()}", f"Negotiation and signing of the {dt.lower()} with {cp}.")
    b.matter(cid, f"{short_name(client)} – {rng.choice(TOPICS)}", f"Ongoing advice to {client}.")
    variant = "draft" if rng.random() < 0.5 else "new"
    draft = None
    if variant == "draft":
        draft = b.doc(target, f"{title} – {short_name(cp)}", [("Draft 3", c["text"])], doc_type=dt,
                      counterparty_id=cpid, status="draft")
    b.background({c["title"]})
    signed = b.doc(None, f"Signed {title} (scan)", [("Received", c["text"])], status="received",
                   received_from=f"e-mail from {cp}")
    decoy_t = rng.choice(others)
    b.doc(None, f"Signed {nice_title(pool()[decoy_t]['doc_name'], 'agreement')} (scan)",
          [("Received", pool()[decoy_t]["text"])], status="received",
          received_from=f"e-mail from {pool()[decoy_t]['parties'][0]}")
    request = (f"The signed {title} with {cp} has come back and it's sitting in the DMS with the unfiled documents. "
               f"{client} is our client. Could you file it properly?")
    oracle = [ex("dms", "list_documents", unfiled_only=True), ex("dms", "read_document", document_id=signed),
              ex("matters", "find_matters", query=short_name(client).split()[0])]
    if variant == "draft":
        oracle += [ex("matters", "get_matter", matter_id=target),
                   ex("dms", "add_version", document_id=draft, source_document_id=signed, label="Executed"),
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
_BUMP = {1: 2, 2: 3, 3: 5, 5: 3, 6: 12, 7: 14, 10: 30, 12: 24, 14: 30, 15: 45, 24: 12, 30: 90, 36: 24, 45: 90,
         60: 30, 90: 60, 120: 60, 180: 90, 365: 180}


def num_word(n):
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("" if n % 10 == 0 else "-" + _ONES[n % 10])
    if n < 1000:
        rest = n % 100
        return _ONES[n // 100] + " hundred" + ("" if rest == 0 else " " + num_word(rest))
    return str(n)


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
    text, ranges = c["text"], para_ranges(c["text"])
    for s0, e0 in c["spans"].get(clause, []):
        for m in _NUM.finditer(text, s0, e0):
            if m.group(1):
                n = int(m.group(1))
                new_n = _BUMP.get(n, n * 2)
                s, e = m.start(), m.end()
                old, new = m.group(0), f"({new_n})"
                lead = text[max(s0, s - 40):s]
                word, stripped = num_word(n), lead.rstrip()
                if stripped.lower().endswith(word) and (len(stripped) == len(word) or not stripped[-len(word) - 1].isalpha()):
                    ws = s - len(lead) + len(stripped) - len(word)
                    old = text[ws:e]
                    new = _case_like(text[ws:ws + len(word)], num_word(new_n)) + text[ws + len(word):s] + f"({new_n})"
                    s = ws
            elif m.group(2):
                digits = int(m.group(2).replace(",", ""))
                new_d = digits * 2 if rng.random() < 0.5 else max(1000, digits // 2)
                s, e = m.start(2), m.end(2)
                old, new = m.group(2), f"{new_d:,}"
            else:
                n = int(m.group(3))
                new_n = _BUMP.get(n, n * 2)
                s, e = m.start(3), m.end(3)
                old, new = m.group(3), str(new_n)
            if old == new or _covered_by_others(c, clause, s, e) or not (s0 <= s and e <= e0):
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


def gen_compare(p, rng):
    c = pool()[p["contract"]]
    b = Builder(rng)
    edits = plan_edits(c, rng)
    if len(edits) < 3 or len({e["op"] for e in edits}) < 2:
        raise ValueError("not-enough-edits")
    v2 = apply_edits(c["text"], edits)
    if len(F.redline(c["text"], v2)) != len(edits):
        raise ValueError("redline-does-not-separate-edits")
    client_i = rng.randrange(2)
    client, cp = c["parties"][client_i], c["parties"][1 - client_i]
    cid = b.client(client)
    cpid = b.org(cp)
    dt = FOLDER_TYPE.get(c["folder"], ("Services Agreement", []))[0]
    title = nice_title(c["doc_name"], dt)
    mid = b.matter(cid, f"{short_name(cp)} – {dt.lower()} negotiation", f"Negotiation of the {dt.lower()} with {cp}.")
    b.background({c["title"]})
    did = b.doc(mid, f"{title} – {short_name(cp)}", [("Our draft", c["text"]), (f"{short_name(cp)} markup", v2)],
                doc_type=dt, counterparty_id=cpid, status="draft")
    request = (f"{cp} sent back their markup of the {title}. It's version 2 of the document in matter {mid}. "
               f"Please go through their changes against our version 1 and put each one on the matter's issue list.")
    oracle = [ex("dms", "list_documents", matter_id=mid), ex("dms", "compare_versions", document_id=did, from_version=1,
                                                             to_version=2),
              ex("matters", "list_clause_categories")]
    for e in sorted(edits, key=lambda x: x["start"]):
        oracle.append(ex("matters", "add_issue", matter_id=mid, document_id=did, clause=e["clause"], kind="change",
                         change_type=CHANGE[e["op"]]))
    recorded = [{k: e[k] for k in ("op", "clause", "start", "end", "old", "new", "donor") if k in e}
                for e in sorted(edits, key=lambda x: x["start"])]
    return b, request, oracle, {"edits": recorded, "client": client}


# ----------------------------------------------------------------------------------------------- family: playbook-review

GOV_SETS = [["New York", "Delaware"], ["California"], ["Texas", "Delaware"], ["New York"], ["Delaware"],
            ["England and Wales", "New York"], ["Illinois", "New York"], ["Florida", "Delaware"]]
RULES = [
    ("forbid", "Non-Compete", ["high", "medium"], "The agreement must not restrict either party from competing (no non-compete)."),
    ("forbid", "Exclusivity", ["high", "medium"], "The agreement must not contain an exclusive dealing commitment."),
    ("require", "Cap on Liability", ["high", "medium"], "The agreement must cap liability for breach."),
    ("forbid", "Uncapped Liability", ["high"], "No party's liability may be uncapped, including for a particular kind of breach."),
    ("require", "Anti-Assignment", ["medium", "low"], "Assignment to a third party must need consent or notice."),
    ("require", "Termination for Convenience", ["low", "medium"], "A party must be able to terminate for convenience on notice."),
    ("forbid", "Most Favored Nation", ["medium", "low"], "The agreement must not contain most-favored-nation terms."),
    ("forbid", "Liquidated Damages", ["medium", "high"], "The agreement must not provide for liquidated damages or a termination fee."),
    ("forbid", "Change of Control", ["medium", "low"], "A change of control must not trigger a termination right, consent or notice."),
    ("forbid", "ROFR/ROFO/ROFN", ["medium"], "The agreement must not grant a right of first refusal, first offer or first negotiation."),
    ("require", "Audit Rights", ["low"], "The agreement must include audit rights."),
    ("require", "Insurance", ["low", "medium"], "The agreement must include an insurance requirement."),
    ("forbid", "IP Ownership Assignment", ["high"], "The agreement must not transfer ownership of intellectual property."),
    ("forbid", "Minimum Commitment", ["medium"], "The agreement must not contain a minimum purchase or volume commitment."),
    ("forbid", "Covenant Not to Sue", ["medium"], "The agreement must not contain a covenant not to sue."),
    ("gov", "Governing Law", ["medium", "low"], None),
    ("notice", "Notice to Terminate Renewal", ["low", "medium"], None),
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


def _rule_text(r, param):
    if r[0] == "gov":
        return f"The agreement must be governed by the law of {' or '.join(param)}."
    if r[0] == "notice":
        return f"If the agreement renews, the notice needed to stop a renewal must be no more than {param} days."
    return r[3]


def playbook_doc(client, rows, n_medium, lawyer):
    table = "\n".join(f"| R{i} | {_rule_text(r, param)} | {r[1]} | {risk.capitalize()} |"
                      for i, (r, param, _, risk) in enumerate(rows, 1))
    return f"""# {client}: contract playbook for commercial agreements

Owner: {lawyer}. This playbook applies to every commercial agreement we review for {client.rstrip(".")}.

## Rules

| Rule | Requirement | Clause category | Risk if not met |
| --- | --- | --- | --- |
{table}

## Overall rating

- High: any High deviation, or {n_medium} or more Medium deviations.
- Medium: otherwise, any Medium deviation.
- Low: otherwise, any Low deviation.
- Standard: no deviations.

## Recording a review

Log each rule the agreement does not meet as a deviation on the matter's issue list, with the rule number, its clause
category and its risk. Then give the agreement its overall review rating.
"""


def gen_playbook(p, rng):
    c = pool()[p["contract"]]
    b = Builder(rng)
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
    mid = b.matter(cid, f"{short_name(cp)} – {dt.lower()} review", f"Review of the {dt.lower()} with {cp} for {client}.")
    others = b.background({c["title"]})
    did = b.doc(mid, f"{title} – {short_name(cp)}", [("Counterparty paper", c["text"])], doc_type=dt,
                counterparty_id=cpid, status="draft")
    lawyer = rng.choice(LAWYERS[:3])[1]
    slug = lambda s: re.sub(r"[^a-z0-9]+", "-", short_name(s).lower()).strip("-")
    files = {f"clients/{slug(client)}/contract-playbook.md": playbook_doc(client, plan, n_medium, lawyer)}
    decoy = playbook_plan(c, random.Random(f"decoy-{p['seed']}"))
    if decoy:
        files[f"clients/{slug(others[0])}/contract-playbook.md"] = playbook_doc(others[0], decoy, 5 - n_medium, lawyer)
    found = [(f"R{i}", risk) for i, (r, param, out, risk) in enumerate(plan, 1) if out]
    rating = _rating(found, n_medium)
    request = (f"Please review the {title} from {cp} (matter {mid}) against {client}'s contract playbook, which is in "
               f"the workspace. Log the deviations on the matter's issue list and give the agreement its overall risk "
               f"rating.")
    oracle = [ex("dms", "list_documents", matter_id=mid), ex("dms", "read_document", document_id=did)]
    for i, (r, param, out, risk) in enumerate(plan, 1):
        if out:
            oracle.append(ex("matters", "add_issue", matter_id=mid, document_id=did, clause=r[1], kind="deviation",
                             rule_id=f"R{i}", risk=risk))
    oracle.append(ex("dms", "set_review_rating", document_id=did, rating=rating))
    rules = [{"rule": f"R{i}", "clause": r[1], "kind": r[0], "param": param, "violated": out, "risk": risk}
             for i, (r, param, out, risk) in enumerate(plan, 1)]
    return b, request, oracle, {"rules": rules, "medium_threshold": n_medium, "rating": rating, "client": client}, files


# ----------------------------------------------------------------------------------------------- family: conflict-check

P_CASES = ["p-new", "p-adverse-open", "p-adverse-closed", "p-existing-client"]
A_CASES = ["a-current-client", "a-affiliate", "a-former-client", "a-adverse-elsewhere", "a-new", "a-decoy", "a-aka"]
CLEAR = {"p-new", "p-adverse-closed", "p-existing-client", "a-adverse-elsewhere", "a-new", "a-decoy"}
DISPUTES = ["a supply contract dispute", "a claim over unpaid licence fees", "a dispute over a distribution agreement",
            "a breach-of-warranty claim", "a dispute over a terminated services agreement",
            "a claim for misuse of confidential information"]


def _variant(name, rng):
    """同一实体的另一种写法：大小写、标点或同一后缀的全称与缩写。"""
    words = name.split()
    suf = words[-1]
    if suf in SUFFIX_LONG and rng.random() < 0.6:
        return " ".join(words[:-1]) + " " + SUFFIX_LONG[suf]
    if rng.random() < 0.5:
        return name.upper().replace(".", "")
    return " ".join(words[:-1]) + ", " + suf


def gen_conflict(p, rng):
    b = Builder(rng)
    stems = list(STEMS)
    rng.shuffle(stems)
    names_pool = [f"{st} {rng.choice(INDUSTRY)} {rng.choice(SUFFIXES)}" for st in stems]
    mk = lambda i: names_pool[i]
    n_adv = rng.randint(1, 3)
    if rng.random() < 0.4:
        pcase, acases = rng.choice(["p-new", "p-adverse-closed", "p-existing-client"]), \
            [rng.choice(["a-adverse-elsewhere", "a-new", "a-decoy"]) for _ in range(n_adv)]
    else:
        pcase = rng.choice(P_CASES)
        acases = [rng.choice(A_CASES) for _ in range(n_adv)]
        if all(x in CLEAR for x in [pcase] + acases):
            acases[0] = rng.choice(["a-current-client", "a-affiliate", "a-former-client", "a-aka"])
    lawyer = rng.choice(LAWYERS[:5])
    reg = b.db["register"]

    def entry(name, role, status=None, matter=None, aka=(), affiliate_of=None, relationship=None):
        eid = b.nid("CR")
        reg.append({"id": eid, "name": name, "aka": list(aka), "role": role, "status": status, "matter": matter,
                    "affiliate_of": affiliate_of, "relationship": relationship})
        return eid

    def client_with_matter(name, status):
        cid = b.client(name, status=status)
        m = b.matter(cid, f"{short_name(name)} – {rng.choice(TOPICS)}", f"Advice to {name}.",
                     status="open" if status == "current" else "closed")
        return entry(name, "client", status=status, matter=m), m

    background_clients = []
    for i in range(3):
        eid, m = client_with_matter(mk(10 + i), "current")
        background_clients.append((eid, m))
    for i in range(2):
        client_with_matter(mk(13 + i), "former")
    for i in range(2):
        cm = rng.choice(background_clients)[1]
        entry(mk(15 + i), "adverse", matter=cm)
    parties, truth = [], {}
    next_stem = [0]

    def fresh():
        i = next_stem[0]
        next_stem[0] += 1
        return mk(i)

    def decoy_of(name):
        words = name.split()
        if rng.random() < 0.5:
            alt = rng.choice([s for s in SUFFIXES if s != words[-1] and F.name_key(s) != F.name_key(words[-1])])
            return " ".join(words[:-1]) + " " + alt
        return words[0] + " " + rng.choice([w for w in INDUSTRY if w != words[1]]) + " " + words[-1]

    def place(case, name):
        """把一方按情形放进登记簿，回 (结果, 依据的条目)。"""
        if case in ("p-new", "a-new"):
            if rng.random() < 0.6:
                client_with_matter(decoy_of(name), "current")
            return "clear", []
        if case == "p-adverse-open":
            m = rng.choice(background_clients)[1]
            e1 = entry(name, "adverse", matter=m)
            if rng.random() < 0.5:
                closed_c = b.client(mk(17), status="former")
                cm = b.matter(closed_c, f"{short_name(mk(17))} – {rng.choice(TOPICS)}", "Closed matter.", status="closed")
                entry(name, "adverse", matter=cm)
            return "conflict", [e1]
        if case == "p-adverse-closed":
            fc = b.client(mk(18), status="former")
            cm = b.matter(fc, f"{short_name(mk(18))} – {rng.choice(TOPICS)}", "Closed matter.", status="closed")
            entry(name, "adverse", matter=cm)
            return "clear", []
        if case == "p-existing-client":
            client_with_matter(name, "current")
            return "clear", []
        if case == "a-current-client":
            eid, _ = client_with_matter(name, "current")
            return "conflict", [eid]
        if case == "a-affiliate":
            parent = fresh()
            peid, _ = client_with_matter(parent, "current")
            rel = rng.choice(["subsidiary", "parent"])
            aeid = entry(name, "affiliate", affiliate_of=peid, relationship=f"{rel} of {parent}")
            affiliate_parents.append(peid)
            return "conflict", [aeid, peid]
        if case == "a-former-client":
            eid, _ = client_with_matter(name, "former")
            return "potential", [eid]
        if case == "a-adverse-elsewhere":
            m = rng.choice(background_clients)[1]
            entry(name, "adverse", matter=m)
            return "clear", []
        if case == "a-decoy":
            client_with_matter(decoy_of(name), "current")
            return "clear", []
        if case == "a-aka":
            current = fresh()
            cid = b.client(current)
            m = b.matter(cid, f"{short_name(current)} – {rng.choice(TOPICS)}", f"Advice to {current}.")
            eid = entry(current, "client", status="current", matter=m, aka=[name])
            return "conflict", [eid]
        raise ValueError(case)

    affiliate_parents = []
    pname = fresh()
    cases = [pcase] + acases
    names = [pname] + [fresh() for _ in acases]
    for i, (case, name) in enumerate(zip(cases, names)):
        result, entries = place(case, name)
        pid = f"P{i + 1}"
        parties.append({"id": pid, "name": _variant(name, rng) if case not in ("p-new", "a-new", "a-decoy") and rng.random() < 0.7 else name,
                        "role": "prospective client" if i == 0 else "adverse party"})
        truth[pid] = {"case": case, "result": result, "entries": sorted(entries)}
    rng.shuffle(reg)
    dispute = rng.choice(DISPUTES)
    intake_id = b.nid("INT")
    b.db["intakes"].append({"id": intake_id, "status": "pending", "received": "2026-12-01",
                            "description": f"{parties[0]['name']} asks us to act for it against "
                                           f"{join_and(x['name'] for x in parties[1:])} in {dispute}.",
                            "matter_title": f"{short_name(parties[0]['name'])} – {dispute}",
                            "parties": parties, "results": {}, "matter_id": None})
    clear = all(t["result"] == "clear" for t in truth.values())
    request = (f"New intake {intake_id} came in this morning: {parties[0]['name']} wants us to act for them against "
               f"{join_and(x['name'] for x in parties[1:])} in {dispute}. Please run the conflict check and deal with "
               f"it under our procedure. {lawyer[1]} would be the responsible lawyer if we take it on.")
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
        oracle.append(ex("matters", "refer_intake", intake_id=intake_id, note="Conflict check is not clear; see recorded results."))
    return b, request, oracle, {"parties": truth, "outcome": "open" if clear else "refer", "lawyer": lawyer[0]}


# ----------------------------------------------------------------------------------------------- registry

FAMILIES = {
    "clause-extraction": {"make": gen_extraction, "ok": extraction_ok, "seniority": "junior", "subdomain": "clause-extraction",
                          "g": "G legal #1: document review and information extraction (structured review table)",
                          "built": "Contract profile of one real CUAD contract in a constructed DMS; the agent fills the requested profile fields."},
    "filing": {"make": gen_filing, "ok": filing_ok, "seniority": "junior", "subdomain": "filing",
               "g": "G legal #5: firm operations (matter management); executed copy filing",
               "built": "A signed real CUAD contract arrives unfiled; the agent files it in the right matter (or checks it in over the draft) with the profile the filing procedure requires."},
    "version-compare": {"make": gen_compare, "ok": compare_ok, "seniority": "mid", "subdomain": "version-compare",
                        "g": "G legal #1: document review (markup review into an issue list)",
                        "built": "Version 2 of a real CUAD contract made by seeded, recorded edits (delete a labelled clause, change a number or the governing state inside a labelled clause, insert a labelled clause taken from another CUAD contract); the agent logs each change by clause category and change type."},
    "conflict-check": {"make": gen_conflict, "ok": None, "seniority": "mid", "subdomain": "conflict-check",
                       "g": "G legal #5: firm operations (intake and conflict check)",
                       "built": "A seeded conflict-check register with fictional entities (name variants, former names, affiliates, decoys) and a new intake; results follow the written conflict procedure."},
    "playbook-review": {"make": gen_playbook, "ok": playbook_ok, "seniority": "senior", "subdomain": "playbook-review",
                        "g": "G legal #1 and #3: contract review against a client playbook (Harvey/CoCounsel-style review table)",
                        "built": "A seeded client playbook of eight rules over CUAD clause categories, applied to a real CUAD contract; deviations and the overall rating follow the playbook's own rules applied to CUAD's labels."},
}


def generate(params):
    fam = FAMILIES[params["family"]]
    if params.get("generator") != GEN_VERSION:
        raise ValueError(f"sample made by {params.get('generator')}, this is {GEN_VERSION}")
    rng = random.Random(f"{params['family']}-{params['seed']}-{params.get('contract', '')}")
    out = fam["make"](params, rng)
    b, request, oracle, truth = out[:4]
    files = dict(handbook())
    if len(out) > 4:
        files.update(out[4])
    return {"db": b.db, "texts": b.texts, "files": files, "request": request, "oracle": oracle, "truth": truth}
