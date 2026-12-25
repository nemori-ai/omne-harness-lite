# 生成各份配置：正例全开，每个负对照只关一条
import sys
NAMES = "KeepsOut NestSnap Remembers Window Consumes SparesOnly NoFollow Inherits InheritsNow InheritsNamed LiftByPerson CutsAll ById SessionFirst SeesCarried AgentCannotUnmark DeleteKeeps Routed Numbered".split()
INV = "NeverWritesReadonly OnlyWhatWasNamed FreedIsFree NeverTooStrict"
def write(name, budget, off=(), spec="Spec", inv=INV):
    lines = [f"SPECIFICATION {spec}", f"CONSTANTS Budget = {budget}"]
    lines += [f"  {n} = {'FALSE' if n in off else 'TRUE'}" for n in NAMES]
    open(name + ".cfg", "w").write("\n".join(lines + [f"INVARIANTS {inv}", "CHECK_DEADLOCK FALSE"]) + "\n")
write("holds", 4)
write("holds-long", 8, spec="SpecLong")
write("holds-nest", 7, spec="SpecNest")
write("holds-random", 9)
bad = {"out": "KeepsOut", "nest-live": "NestSnap", "forgets": "Remembers", "window": "Window", "not-consumed": "Consumes",
  "deepest": "SparesOnly", "follow": "NoFollow", "no-inherit": "Inherits", "inherit-block": "InheritsNow", "inherit-named": "InheritsNamed",
  "by-state": "LiftByPerson", "direct": "CutsAll", "by-place": "ById", "drb-first": "SessionFirst", "unchanged": "SeesCarried",
  "unmark": "AgentCannotUnmark", "delete": "DeleteKeeps", "no-route": "Routed", "unnumbered": "Numbered"}
longer = {"by-place": 5, "drb-first": 5, "unchanged": 5, "unnumbered": 6, "nest-live": 6, "no-route": 5}
for k, v in bad.items():
    write("bad-" + k, longer.get(k, 4), [v], "SpecNest" if k in ("nest-live", "no-route") else "SpecLong" if k in longer else "Spec")
write("witness-detached", 4, inv="NeverCutWhileDetached")
write("witness-halfway", 5, spec="SpecLong", inv="NeverHalfway")

def small(name, consts, inv, extra=""):
    open(name + ".cfg", "w").write(f"SPECIFICATION Spec\nCONSTANTS {consts}\n" + (f"INVARIANTS {inv}\n" if inv else "") + extra + "CHECK_DEADLOCK FALSE\n")
C = "Budget = {} Stays = {} AnyoneNames = {} OnlyNamed = {}"
B = {True: "TRUE", False: "FALSE"}
def copy(name, budget, stays=True, anyone=True, only=True, inv="NeverPastTheCopy NamingIsEnough"):
    small(name, C.format(budget, B[stays], B[anyone], B[only]), inv)
copy("copy-holds", 7); copy("copy-bad-gone", 5, stays=False); copy("copy-bad-person-only", 5, anyone=False); copy("copy-bad-any-named", 5, only=False)
copy("copy-witness", 5, inv="NeverBarredAfter")
I = "Budget = 6 Sleeps = {} AsksSeq = {} Hides = {}"
def idle(name, sleeps=True, seq=True, hides=True, inv="NothingDangles AwakeWhenUsed ListedWhenUsed HiddenWhenUnused"):
    small(name, I.format(B[sleeps], B[seq], B[hides]), inv)
idle("idle-holds"); idle("idle-bad-release", sleeps=False); idle("idle-bad-unasked", seq=False); idle("idle-bad-listed", hides=False)
idle("idle-witness", inv="NeverHidden")
def hand(name, rec): small(name, f"Changes = 2 Crashes = 2 Recognizes = {B[rec]}", "FirstOneStands", "PROPERTIES GetsThere\n")
hand("hand-holds", True); hand("hand-bad-conflict", False)
