--------------------------- MODULE CopyLanding ---------------------------
(* Several isolated copies of one source directory. Agents write in the copies, a person writes   *)
(* in the source, and the changes of a copy are landed in the source file by file: no call        *)
(* changes several files at once, and omne may stop between any two of them.                      *)
(* What a file holds is the set of the edits in it. Merging three versions takes the edits of     *)
(* both sides; two edits that touch the same place clash, unless one side already holds both.     *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Copies, Paths,
  Edits,        \* records [id, by, path]; by is a copy or "person"
  Clashes,      \* sets of two ids that touch the same place
  Compare,      \* TRUE: a file is written only while it holds what the merge was made from
  Intent,       \* TRUE: what will be written is recorded before the first file is
  BaseFrom,     \* "head": what was landed. "dir": what the copy holds when the landing ends
  Confirmed,    \* TRUE: discarding a copy needs the unlanded edits the person was shown
  MaxCrash, MaxTry

VARIABLES
  src,          \* the source directory: path -> ids
  dir,          \* each copy's directory
  base,         \* the version of the source line each copy's changes are counted from
  state,        \* each copy: "open", "discarded"
  made,         \* edits made so far
  op,           \* the landing under way, or Idle
  told,         \* per copy, the unlanded ids the person was shown last
  answers,      \* what landings answered: <<copy, answer>>
  dropped,      \* ids given up knowingly
  crash

vars == <<src, dir, base, state, made, op, told, answers, dropped, crash>>
Empty == [p \in Paths |-> {}]
Idle == [copy |-> "none", step |-> "idle", head |-> Empty, from |-> Empty, scanned |-> {},
         into |-> Empty, left |-> {}, try |-> 0, durable |-> FALSE]
Ids(t) == UNION {t[p] : p \in Paths}

Init ==
  /\ src = Empty /\ dir = [c \in Copies |-> Empty] /\ base = [c \in Copies |-> Empty]
  /\ state = [c \in Copies |-> "open"] /\ made = {} /\ op = Idle
  /\ told = [c \in Copies |-> {}] /\ answers = {} /\ dropped = {} /\ crash = 0

Unlanded(c) == Ids(dir[c]) \ Ids(base[c])

Edit(e) ==
  /\ e.id \notin made /\ made' = made \cup {e.id}
  /\ IF e.by = "person"
     THEN /\ src' = [src EXCEPT ![e.path] = @ \cup {e.id}] /\ UNCHANGED dir
     ELSE /\ state[e.by] = "open"
          /\ dir' = [dir EXCEPT ![e.by][e.path] = @ \cup {e.id}] /\ UNCHANGED src
  /\ UNCHANGED <<base, state, op, told, answers, dropped, crash>>

ClashOn(b, ours, theirs) ==
  \E x \in ours \ (theirs \cup b), y \in theirs \ (ours \cup b) : {x, y} \in Clashes

(* ---- landing ---- *)
Begin(c) ==
  /\ op = Idle /\ state[c] = "open" /\ Unlanded(c) # {}
  /\ op' = [copy |-> c, step |-> "scan", head |-> dir[c], from |-> Empty, scanned |-> {},
            into |-> Empty, left |-> {}, try |-> 1, durable |-> FALSE]
  /\ UNCHANGED <<src, dir, base, state, made, told, answers, dropped, crash>>

(* The source is read file by file; a person may write between two of them. *)
Scan(p) ==
  /\ op.step = "scan" /\ p \notin op.scanned
  /\ op' = [op EXCEPT !.from[p] = src[p], !.scanned = @ \cup {p}]
  /\ UNCHANGED <<src, dir, base, state, made, told, answers, dropped, crash>>

Merge ==
  /\ op.step = "scan" /\ op.scanned = Paths
  /\ IF \E p \in Paths : ClashOn(base[op.copy][p], op.from[p], op.head[p])
     THEN /\ answers' = answers \cup {<<op.copy, IF op.durable THEN "partly" ELSE "conflicts">>}
          /\ op' = IF op.durable THEN [op EXCEPT !.step = "stuck"] ELSE Idle
     ELSE /\ op' = [op EXCEPT !.step = "write", !.durable = Intent \/ @,
                              !.into = [p \in Paths |-> op.from[p] \cup op.head[p]],
                              !.left = {p \in Paths : ~(op.head[p] \subseteq op.from[p])}]
          /\ UNCHANGED answers
  /\ UNCHANGED <<src, dir, base, state, made, told, dropped, crash>>

Write(p) ==
  /\ op.step = "write" /\ p \in op.left
  /\ IF ~Compare \/ src[p] = op.from[p]
     THEN src' = [src EXCEPT ![p] = op.into[p]] ELSE UNCHANGED src
  /\ op' = [op EXCEPT !.left = @ \ {p}]
  /\ UNCHANGED <<dir, base, state, made, told, answers, dropped, crash>>

(* All written: look again. A file someone changed meanwhile sends the landing back to reading. *)
Close ==
  /\ op.step = "write" /\ op.left = {}
  /\ IF \A p \in Paths : op.head[p] \subseteq src[p]
     THEN /\ base' = [base EXCEPT ![op.copy] = IF BaseFrom = "head" THEN op.head ELSE dir[op.copy]]
          /\ answers' = answers \cup {<<op.copy, "landed">>} /\ op' = Idle
     ELSE /\ UNCHANGED base
          /\ IF op.try < MaxTry
             THEN op' = [op EXCEPT !.step = "scan", !.scanned = {}, !.try = @ + 1] /\ UNCHANGED answers
             ELSE op' = [op EXCEPT !.step = "stuck"]
                  /\ answers' = answers \cup {<<op.copy, "partly">>}
  /\ UNCHANGED <<src, dir, state, made, told, dropped, crash>>

(* A person or the agent asks again for a landing that stopped half way. *)
Again ==
  /\ op.step = "stuck" /\ op.try < MaxTry + 1
  /\ op' = [op EXCEPT !.step = "scan", !.scanned = {}, !.try = @ + 1,
                      !.head = [p \in Paths |-> @[p] \cup dir[op.copy][p]]]
  /\ UNCHANGED <<src, dir, base, state, made, told, answers, dropped, crash>>

Crash ==
  /\ op.step \in {"scan", "write"} /\ crash < MaxCrash /\ crash' = crash + 1
  /\ op' = IF op.durable THEN [op EXCEPT !.step = "scan", !.scanned = {}] ELSE Idle
  /\ UNCHANGED <<src, dir, base, state, made, told, answers, dropped>>

(* The agent brings the source into its copy and settles what clashes there. *)
TakeIn(c) ==
  /\ state[c] = "open" /\ (op.copy # c \/ op.step = "stuck")
  /\ dir' = [dir EXCEPT ![c] = [p \in Paths |-> @[p] \cup src[p]]]
  /\ base' = [base EXCEPT ![c] = src]
  /\ dir'[c] # dir[c]
  /\ UNCHANGED <<src, state, made, op, told, answers, dropped, crash>>

(* ---- discarding ---- *)
Show(c) ==
  /\ state[c] = "open" /\ told[c] # Unlanded(c) /\ told' = [told EXCEPT ![c] = Unlanded(c)]
  /\ UNCHANGED <<src, dir, base, state, made, op, answers, dropped, crash>>
Discard(c) ==
  /\ state[c] = "open" /\ op.copy # c
  /\ Confirmed => told[c] = Unlanded(c)
  /\ told[c] # {}
  /\ state' = [state EXCEPT ![c] = "discarded"] /\ dropped' = dropped \cup told[c]
  /\ UNCHANGED <<src, dir, base, made, op, told, answers, crash>>

Next ==
  \/ \E e \in Edits : Edit(e)
  \/ \E c \in Copies : Begin(c) \/ TakeIn(c) \/ Show(c) \/ Discard(c)
  \/ \E p \in Paths : Scan(p) \/ Write(p)
  \/ Merge \/ Close \/ Again \/ Crash
Spec == Init /\ [][Next]_vars

(* ---- properties ---- *)
(* An edit that reached the source stays: landing never takes one away, a person's or another's. *)
SourceKeeps == [][\A p \in Paths : src[p] \subseteq src'[p]]_vars
(* What a copy counts as landed is in the source. *)
LandedIsThere == \A c \in Copies, p \in Paths : base[c][p] \subseteq src[p]
(* A landing that has begun to show in the source is on record until it is finished. *)
HalfIsOnRecord ==
  \A c \in Copies :
    LET mine == {e.id : e \in {f \in Edits : f.by = c}}
        shown == mine \cap Ids(src)
    IN shown \subseteq Ids(base[c]) \/ op.copy = c
(* An edit made in a copy is in the copy or the source, or was given up by someone who saw it. *)
NothingVanishes ==
  \A e \in Edits : (e.id \in made /\ e.by # "person") =>
    \/ state[e.by] = "open" /\ e.id \in Ids(dir[e.by])
    \/ e.id \in Ids(src) \/ e.id \in dropped
(* ---- each of these must be reachable, so its negation must be violated ---- *)
NeverBothLanded == ~(\A c \in Copies : <<c, "landed">> \in answers)
NeverPartly == \A c \in Copies : <<c, "partly">> \notin answers
NeverSettledAfterClash == ~(\E c \in Copies : {<<c, "conflicts">>, <<c, "landed">>} \subseteq answers)
=============================================================================
