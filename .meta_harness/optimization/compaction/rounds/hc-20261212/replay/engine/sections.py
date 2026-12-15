"""Prospective paragraph selection. No meaning, permission or temporal fact is inferred."""
from dataclasses import dataclass
from hashlib import sha256
import re
import r13

# Delimiters are layout clues, not proof of independence.
CONTINUATION=re.compile(r"^\s*(?:[#>\-*]+\s*)?(?:(?:except|but|otherwise|unless|however|instead|although|subject to|only if|provided|whereas|note that|in that case|correction|caveat|warning|until)\b|但是|但|然而|注意|除非|例外|前提|只有|若|如果|否则|改为|更正|修正|撤回|同时|不过)",re.I)
QUALIFIER=re.compile(r"\b(?:except|unless|only if|provided that|without|instead|correction|no longer|supersed\w*|must not|do not|isn't|cannot|don't|never|pending|unverified|unknown|denied|unconfirmed|do not repeat|at most|at least)\b|[=<>≤≥]\s*\d|禁止|不得|不要|不许|不能|不超过|不低于|待核|尚未|未决|例外|改为|撤回|更正|前提|至多|至少",re.I)
HEADER=re.compile(r"^(?:#{1,6}\s+[^\n]+|\*\*[^\n]+\*\*|[^\n]{1,60}[：:])\s*$")
NOTICE="Excerpts of a generated summary. Other paragraphs, including possible corrections, are missing. Treat each excerpt as partial evidence."


@dataclass(frozen=True)
class Section:
    number:int
    start:int
    end:int
    text:str

    def record(self):
        return dict(number=self.number,start=self.start,end=self.end,
                    sha256=sha256(self.text.encode()).hexdigest())


def parse(text):
    if not isinstance(text,str) or "```" in text or "~~~" in text:
        return []
    return [Section(n,m.start(),m.end(),m.group()) for n,m in
            enumerate(re.finditer(r"\S[\s\S]*?(?=\r?\n[ \t]*\r?\n|\Z)",text),1)]


def groups(sections):
    out=[]
    for p in sections:
        if out:
            last=out[-1][-1].text.rstrip()
        if out and (HEADER.fullmatch(last) or last.endswith((":", "：",",","，","/","→"))
                    or CONTINUATION.match(p.text)):
            out[-1].append(p)
        else:
            out.append([p])
    return out


def render(selected,total):
    parts=[NOTICE]
    for p in sorted(selected,key=lambda x:x.number):
        parts.append(f"[Paragraph {p.number} of {total}]\n"+p.text)
    return "\n\n".join(parts)


def select(text,byte_limit,*,strict):
    """Keep explicit prohibitions and qualifications together, or reject a strict proposal."""
    parts=parse(text)
    blocks=groups(parts)
    if len(blocks)<2:
        return None
    required=[i for i,b in enumerate(blocks) if any(QUALIFIER.search(p.text) for p in b)]
    focus=[i for i,b in enumerate(blocks) if any(r13.LIMIT.search(p.text) or r13.UNCERTAIN.search(p.text) for p in b)]
    order=list(dict.fromkeys([*reversed(required),0,*reversed(focus),*reversed(range(len(blocks)))]))
    chosen=[]
    for i in order:
        proposed=chosen+blocks[i]
        if len(render(proposed,len(parts)).encode())<=byte_limit:
            chosen=proposed
        elif strict and i in required:
            return None
    if not chosen or len(chosen)==len(parts):
        return None
    chosen.sort(key=lambda s:s.number)
    return render(chosen,len(parts)),[p.record() for p in chosen]


def check(text,shown,records):
    parsed=parse(text)
    if not parsed or not records:
        return False
    wanted={r["number"] for r in records}
    if any(len(wanted.intersection(p.number for p in g)) not in (0,len(g)) for g in groups(parsed)):
        return False
    selected=[p for p in parsed if p.number in wanted]
    return (len(selected)<len(parsed) and [p.record() for p in selected]==records
            and render(selected,len(parsed))==shown)
