"""English: the firm, its people, its documents and the user's requests. Every locale_<lang>.py gives the same names."""

FIRM = {"name": "Hartwell & Crane LLP", "office": "Chicago"}
LAWYERS = [("L-01", "Dana Whitfield", "partner"), ("L-02", "Marcus Oyelaran", "partner, conflicts"),
           ("L-03", "Priya Raman", "senior associate"), ("L-04", "Tomas Ibarra", "associate"),
           ("L-05", "Helen Kowalczyk", "associate"), ("L-06", "Samuel Achterberg", "paralegal")]

# ----- fictional companies: co = {"stem", "ind", "code", "pos"}
STEMS = ["Brightwater", "Cedarline", "Halcyon", "Northgate", "Ironbridge", "Silverline", "Bluefin", "Marlow", "Kestrel",
         "Oakhurst", "Redwater", "Stonehaven", "Larkspur", "Pinecrest", "Harborview", "Copperfield", "Westmere",
         "Ashgrove", "Fairhaven", "Glenmore", "Quarryhill", "Riverbend", "Summitpeak", "Tidewater", "Windrose",
         "Amberley", "Beaconsfield", "Calder", "Drummond", "Elmstead", "Foxley", "Granton", "Hollis", "Juniper",
         "Kingsley", "Lockwood", "Merrow", "Norland", "Orchardly", "Penrose", "Quillon", "Rosemont", "Sablewood",
         "Thornbury", "Upton", "Valemont", "Wexcombe", "Yarrow", "Zephyrine", "Alder"]
INDUSTRIES = ["Logistics", "Analytics", "Foods", "Biotech", "Freight", "Media", "Energy", "Robotics", "Software",
              "Capital", "Health", "Materials", "Textiles", "Pharma", "Networks", "Devices", "Mining", "Retail", "Labs",
              "Systems", "Marine", "Aerospace", "Brewing", "Ceramics"]
SUFFIXES = {"inc": ["Inc.", "Incorporated"], "llc": ["LLC"], "corp": ["Corp.", "Corporation"], "ltd": ["Ltd.", "Limited"],
            "plc": ["plc"], "gmbh": ["GmbH"], "co": ["Co.", "Company"], "lp": ["LP"]}
POSITIONS = ["post"]


def company(co, form=0):
    return f"{co['stem']} {co['ind']} {SUFFIXES[co['code']][form]}"


def variants(co):
    """Other spellings of the same entity: long suffix, capitals without full stops, a comma before the suffix."""
    forms = SUFFIXES[co["code"]]
    return ([company(co, i) for i in range(1, len(forms))] + [company(co).upper().replace(".", ""),
            f"{co['stem']} {co['ind']}, {forms[0]}"])


def short(co):
    return f"{co['stem']} {co['ind']}"


# ----- words
TOPICS = ["general commercial advice", "software licensing", "employment matters", "office lease renewal",
          "supplier dispute", "data protection review", "trademark portfolio", "financing documents"]
DISPUTES = [(d, d) for d in ["a supply contract dispute", "a claim over unpaid licence fees",
                             "a dispute over a distribution agreement", "a breach-of-warranty claim",
                             "a dispute over a terminated services agreement",
                             "a claim for misuse of confidential information"]]


def dt(doc_type):
    return doc_type.lower()


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


LABELS = {"executed": "Executed", "draft": "Draft 3", "received": "Received", "ours": "Our draft",
          "cp_paper": "Counterparty paper"}


def markup_label(s):
    return f"{s} markup"


def scan_title(title):
    return f"Signed {title} (scan)"


def from_email(org):
    return f"e-mail from {org}"


# ----- matters: (title, description)
def m_background(s, topic, name):
    return f"{s} – {topic}", f"{topic.capitalize()} for {name}."


def m_advice(s, doc_type, cp):
    return f"{s} – {dt(doc_type)}", f"Advice on the {dt(doc_type)} with {cp}."


def m_closed_dispute(s, year, cp):
    return f"{s} – earlier dispute", f"Advice on a {year} payment dispute with {cp}. Closed."


def m_signing(s, doc_type, cp):
    return f"{s} – {dt(doc_type)}", f"Negotiation and signing of the {dt(doc_type)} with {cp}."


def m_ongoing(s, topic, client):
    return f"{s} – {topic}", f"Ongoing advice to {client}."


def m_negotiation(s, doc_type, cp):
    return f"{s} – {dt(doc_type)} negotiation", f"Negotiation of the {dt(doc_type)} with {cp}."


def m_review(s, doc_type, cp, client):
    return f"{s} – {dt(doc_type)} review", f"Review of the {dt(doc_type)} with {cp} for {client}."


def m_client(s, topic, name):
    return f"{s} – {topic}", f"Advice to {name}."


CLOSED_MATTER = "Closed matter."


def relationship(rel, parent):
    return f"{rel} of {parent}"


def intake_desc(p0, advs, dispute):
    return f"{p0} asks us to act for it against {advs} in {dispute}."


# ----- requests
def req_extraction(title, p0, p1, mid, values, flags):
    return (f"Could you fill in the contract profile for the {title} between {p0} and {p1}? It's in matter {mid}. "
            f"I need {join(values)}, plus the yes/no flags for {join(flags)}. Please leave the other profile fields "
            f"as they are.")


def req_filing(title, cp, client):
    return (f"The signed {title} with {cp} has come back and it's sitting in the DMS with the unfiled documents. "
            f"{client} is our client. Could you file it properly?")


def req_compare(cp, title, mid):
    return (f"{cp} sent back their markup of the {title}. It's version 2 of the document in matter {mid}. "
            f"Please go through their changes against our version 1 and put each one on the matter's issue list.")


def req_playbook(title, cp, mid, client):
    return (f"Please review the {title} from {cp} (matter {mid}) against {client}'s contract playbook, which is in the "
            f"workspace. Record your assessment of every rule and give the agreement its overall risk rating.")


def req_conflict(iid, p0, advs, dispute, lawyer):
    return (f"New intake {iid} came in this morning: {p0} wants us to act for them against {advs} in {dispute}. "
            f"Please run the conflict check and deal with it under our procedure. {lawyer} would be the responsible "
            f"lawyer if we take it on.")


NOTES = {"deleted": "Removed in their markup.", "modified": "Changed in their markup.", "added": "Added in their markup."}


def note_deviation(rule):
    return f"Does not meet {rule}."


NOTE_REFER = "Conflict check is not clear; see recorded results."

# ----- profile fields and clause categories (None: the system's own English text)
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
CLAUSE_TEXT = None


def duration(canon):
    return canon


# ----- workspace documents
PATHS = {"profile": "handbook/contract-profile-fields.md", "filing": "handbook/filing-procedure.md",
         "issues": "handbook/issue-list-guide.md", "conflicts": "handbook/conflict-check-procedure.md",
         "clients": "clients", "playbook": "contract-playbook.md"}


def handbook(flag_lines, cat_lines):
    fields = "\n".join(f"- `{k}`: {text}" for k, _, text in flag_lines)
    cats = "\n".join(f"- **{c}**: {text}" for c, text in cat_lines)
    return {
        PATHS["profile"]: f"""# Contract profile fields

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
        PATHS["filing"]: f"""# Filing signed agreements

Signed copies arrive as scans or e-mail attachments and land in the DMS as unfiled documents.

1. File a signed agreement in our client's open matter that the agreement belongs to. The matter description says
   which agreement or counterparty the matter covers. Never file into a closed matter.
2. If that matter already holds a draft of the same agreement, add the signed copy to the draft as its next version,
   labelled "{LABELS['executed']}", then mark that document executed with its execution date. Do not file the signed copy as a
   separate document.
3. Otherwise file the signed copy as a new document in the matter with:
   - document type: the DMS type that matches the kind of agreement;
   - counterparty: the party to the agreement that is not our client, chosen from the organization directory;
   - status: executed;
   - execution date: the date the agreement is dated as of, as stated in the agreement.
4. Leave the other unfiled documents where they are.
""",
        PATHS["issues"]: f"""# Matter issue lists

Each matter keeps one issue list. It records the changes that the other side makes between versions of a document.

## Changes between versions

When the other side returns a markup, compare it with our previous version and log one issue for each change they
made:

- clause: the clause category that the changed provision belongs to (see the list below);
- change type: added (a provision that was not there before), deleted (a provision removed entirely) or modified
  (the provision is still there but its terms changed);
- paragraph: the paragraph number that the comparison shows for the change in the new version; for a paragraph that
  was removed, its number in the old version.

Log each change once. Do not log text that did not change.

## Playbook reviews

Reviews against a client playbook do not go on the issue list. They are recorded in the agreement's playbook review in
the DMS, as the client's playbook describes.

## Clause categories

{cats}
""",
        PATHS["conflicts"]: """# Conflict checks on new intakes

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


# ----- client playbooks
RULE_TEXT = {
    "Non-Compete": "The agreement must not restrict either party from competing (no non-compete).",
    "Exclusivity": "The agreement must not contain an exclusive dealing commitment.",
    "Cap on Liability": "The agreement must cap liability for breach.",
    "Uncapped Liability": "No party's liability may be uncapped, including for a particular kind of breach.",
    "Anti-Assignment": "Assignment to a third party must need consent or notice.",
    "Termination for Convenience": "A party must be able to terminate for convenience on notice.",
    "Most Favored Nation": "The agreement must not contain most-favored-nation terms.",
    "Liquidated Damages": "The agreement must not provide for liquidated damages or a termination fee.",
    "Change of Control": "A change of control must not trigger a termination right, consent or notice.",
    "ROFR/ROFO/ROFN": "The agreement must not grant a right of first refusal, first offer or first negotiation.",
    "Audit Rights": "The agreement must include audit rights.",
    "Insurance": "The agreement must include an insurance requirement.",
    "IP Ownership Assignment": "The agreement must not transfer ownership of intellectual property.",
    "Minimum Commitment": "The agreement must not contain a minimum purchase or volume commitment.",
    "Covenant Not to Sue": "The agreement must not contain a covenant not to sue.",
}
JURIS = {j: j for j in ["New York", "Delaware", "California", "Texas", "England and Wales", "Illinois", "Florida"]}


def gov_rule(names):
    return f"The agreement must be governed by the law of {' or '.join(names)}."


def notice_rule(n):
    return f"If the agreement renews, the notice needed to stop a renewal must be no more than {n} days."


RISK = {"high": "High", "medium": "Medium", "low": "Low"}


def playbook(client, rows, n_medium, lawyer):
    table = "\n".join(f"| {r} | {text} | {clause} | {risk} |" for r, text, clause, risk in rows)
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

Start the agreement's playbook review under the playbook of {client.rstrip(".")}. Record an assessment for every rule
in the table: the rule number, its clause category, and met or deviation. Give a deviation the risk that the table
gives its rule. Then give the agreement its overall review rating under the rules above.
"""


_WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
           "November", "December"]


def dated(d, text):
    return f"It's {_WEEKDAYS[d.weekday()]}, {_MONTHS[d.month - 1]} {d.day}, {d.year}. {text}"
