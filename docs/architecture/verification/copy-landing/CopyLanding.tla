--------------------------- MODULE CopyLanding ---------------------------
(* Several isolated copies of one source directory. Agents write in the copies, a person writes   *)
(* in the source, and the changes of a copy are landed in the source file by file: no call        *)
(* changes several files at once, and omne may stop between any two of them. A landing can be     *)
(* taken back, and a copy can go back to an earlier checkpoint.                                   *)
(* What a file holds is the set of the edits in it. Merging is three-way: an edit one side added  *)
(* or took away since the base is added or taken away. Two edits that touch the same place clash. *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Copies, Paths,
  Edits,        \* records [id, by, path]; by is a copy or "person"
  Clashes,      \* sets of two ids that touch the same place
  Compare,      \* TRUE: a file is written only while it holds what the merge was made from
  Intent,       \* TRUE: what will be written is recorded before the first file is
  BaseFrom,     \* "head": what was landed. "dir": what the copy holds when the landing ends
  Confirmed,    \* TRUE: discarding a copy needs the unlanded edits the person was shown
  FoldKept,     \* TRUE: what a write had to set aside is merged in again
  BaseGoesBack, \* TRUE: going back, or taking a landing back, takes the base back too
  MarksToo,     \* TRUE: taking a landing back takes back the base of the checkpoints made since
  WholeSum,     \* TRUE: what a landing brought is added up over every time it was asked for again
  OnlyTheTop,   \* TRUE: a landing is taken back only while nothing else has moved the base since
  GoBack,       \* TRUE: checkpoints, going back and taking a landing back are in play
  Races,        \* how many times a person may write in the instant omne writes the same file
  MaxCrash, MaxTry, MaxLand

VARIABLES
  src,          \* the source directory: path -> ids
  dir,          \* each copy's directory
  base,         \* the version each copy's changes are counted from
  mark,         \* each copy's checkpoint to go back to: [on, dir, base, n]
  count,        \* landings each copy has finished; a checkpoint remembers the number
  last,         \* each copy's last landing, to take back: [on, b, head, base, n]
  state,        \* each copy: "open", "discarded"
  made,         \* edits made so far
  op,           \* the landing (or taking back) under way, or Idle
  paused,       \* a landing that stopped half way while taking it back has written nothing yet
  told,         \* per copy, the unlanded ids the person was shown last
  answers,      \* what was answered: <<copy, answer>>
  landed,       \* own ids on record as landed and not taken back
  undone,       \* ids a landing brought and a person took back
  kept,         \* ids a write displaced and set aside
  dropped,      \* ids given up knowingly
  safe,         \* ids in a checkpoint made before going back
  races, crash

vars == <<src, dir, base, mark, count, last, state, made, op, paused, told, answers, landed, undone, kept,
          dropped, safe, races, crash>>
Empty == [p \in Paths |-> {}]
Idle == [copy |-> "none", kind |-> "none", step |-> "idle", b |-> Empty, head |-> Empty,
         start |-> Empty, back |-> Empty, from |-> Empty, expect |-> Empty, scanned |-> {},
         into |-> Empty, left |-> {}, aside |-> Empty, try |-> 0, durable |-> FALSE, n |-> 0, sum |-> Empty, mine |-> {}]
NoMark == [on |-> FALSE, dir |-> Empty, base |-> Empty, n |-> 0]
NoLast == [on |-> FALSE, b |-> Empty, head |-> Empty, base |-> Empty, n |-> 0, mine |-> {}]
Ids(t) == UNION {t[p] : p \in Paths}
Own(c) == {e.id : e \in {f \in Edits : f.by = c}}

Init ==
  /\ src = Empty /\ dir = [c \in Copies |-> Empty] /\ base = [c \in Copies |-> Empty]
  /\ mark = [c \in Copies |-> NoMark] /\ last = [c \in Copies |-> NoLast]
  /\ count = [c \in Copies |-> 0]
  /\ state = [c \in Copies |-> "open"] /\ made = {} /\ op = Idle /\ paused = Idle
  /\ told = [c \in Copies |-> {}] /\ answers = {} /\ landed = {} /\ undone = {} /\ kept = {}
  /\ dropped = {} /\ safe = {} /\ races = 0 /\ crash = 0

Merge3(b, ours, theirs) == (ours \cap theirs) \cup (ours \ b) \cup (theirs \ b)
ClashOn(b, ours, theirs) ==
  \E x \in ours \ (theirs \cup b), y \in (theirs \ (ours \cup b)) \cup (b \ theirs) :
    x # y /\ {x, y} \in Clashes
Unlanded(c) == Ids(dir[c]) \ Ids(base[c])

Edit(e) ==
  /\ e.id \notin made /\ made' = made \cup {e.id}
  /\ IF e.by = "person"
     THEN /\ src' = [src EXCEPT ![e.path] = @ \cup {e.id}] /\ UNCHANGED dir
     ELSE /\ state[e.by] = "open"
          /\ dir' = [dir EXCEPT ![e.by][e.path] = @ \cup {e.id}] /\ UNCHANGED src
  /\ UNCHANGED <<base, mark, count, last, state, op, paused, told, answers, landed, undone, kept, dropped, safe, races, crash>>

(* ---- landing, and taking a landing back: the same steps with three other versions ---- *)
Started(c, kind, b, head, back, aside, durable, n, mine) ==
  [Idle EXCEPT !.copy = c, !.kind = kind, !.step = "scan", !.b = b, !.head = head,
               !.back = back, !.aside = aside, !.try = 1, !.durable = durable, !.n = n, !.mine = mine]
Begin(c) ==
  /\ op = Idle /\ state[c] = "open" /\ Unlanded(c) # {} /\ count[c] < MaxLand
  /\ op' = Started(c, "land", base[c], dir[c], base[c], Empty, FALSE, count[c] + 1, {})
  /\ UNCHANGED <<src, dir, base, mark, count, last, state, made, paused, told, answers, landed, undone, kept, dropped, safe, races, crash>>
(* What the landing brought, on top of the source as it was before: not the source as it is when  *)
(* the landing ends, which may hold what a person wrote meanwhile.                                *)
Brought(o) == IF WholeSum THEN o.sum ELSE [p \in Paths |-> Merge3(o.b[p], o.start[p], o.head[p])]
TakeBack(c) ==
  /\ GoBack /\ state[c] = "open"
  /\ \/ /\ op = Idle /\ last[c].on
        /\ op' = Started(c, "undo", last[c].b, last[c].head, last[c].base, Empty, FALSE, last[c].n, last[c].mine)
        /\ UNCHANGED paused
     \/ /\ op.copy = c /\ op.step = "stuck" /\ op.kind = "land"
        /\ op' = Started(c, "undo", Brought(op), op.start, op.back, op.aside, TRUE, op.n,
                         (Own(c) \cap Ids(src)) \ landed)
        /\ paused' = op
  /\ UNCHANGED <<src, dir, base, mark, count, last, state, made, told, answers, landed, undone, kept, dropped, safe, races, crash>>

(* The source is read file by file; a person may write between two of them. *)
Scan(p) ==
  /\ op.step = "scan" /\ p \notin op.scanned
  /\ op' = [op EXCEPT !.expect[p] = src[p], !.from[p] = src[p] \cup op.aside[p],
                      !.scanned = @ \cup {p}]
  /\ UNCHANGED <<src, dir, base, mark, count, last, state, made, paused, told, answers, landed, undone, kept, dropped, safe, races, crash>>

Merge ==
  /\ op.step = "scan" /\ op.scanned = Paths
  /\ LET into == [p \in Paths |-> Merge3(op.b[p], op.from[p], op.head[p])] IN
     IF \E p \in Paths : ClashOn(op.b[p], op.from[p], op.head[p])
     THEN /\ answers' = answers \cup {<<op.copy, IF op.durable THEN "partly" ELSE "conflicts">>}
          /\ op' = IF paused # Idle THEN paused
                   ELSE IF op.durable THEN [op EXCEPT !.step = "stuck"] ELSE Idle
          /\ paused' = Idle
     ELSE /\ op' = [op EXCEPT !.step = "write", !.durable = Intent \/ @, !.into = into,
                              !.start = IF ~op.durable /\ op.try = 1 THEN op.from ELSE @,
                              !.sum = [p \in Paths |-> Merge3(op.b[p],
                                         IF ~op.durable /\ op.try = 1 THEN op.from[p] ELSE @[p], op.head[p])],
                              !.left = {p \in Paths : into[p] # op.expect[p]}]
          /\ paused' = Idle /\ UNCHANGED answers
  /\ UNCHANGED <<src, dir, base, mark, count, last, state, made, told, landed, undone, kept, dropped, safe, races, crash>>

Write(p) ==
  /\ op.step = "write" /\ p \in op.left
  /\ IF ~Compare \/ src[p] = op.expect[p]
     THEN /\ src' = [src EXCEPT ![p] = op.into[p]]
          /\ op' = [op EXCEPT !.left = @ \ {p}, !.aside[p] = {}]
     ELSE UNCHANGED src /\ op' = [op EXCEPT !.left = @ \ {p}]
  /\ UNCHANGED <<dir, base, mark, count, last, state, made, paused, told, answers, landed, undone, kept, dropped, safe, races, crash>>

(* A person writes between the last look and the change of name: omne's content is there, the     *)
(* person's was found afterwards and set aside (see ContentSwap).                                 *)
WriteOver(p, e) ==
  /\ op.step = "write" /\ p \in op.left /\ src[p] = op.expect[p] /\ races < Races
  /\ e.by = "person" /\ e.path = p /\ e.id \notin made
  /\ races' = races + 1 /\ made' = made \cup {e.id} /\ kept' = kept \cup {e.id}
  /\ src' = [src EXCEPT ![p] = op.into[p]]
  /\ op' = [op EXCEPT !.left = @ \ {p}, !.aside[p] = IF FoldKept THEN {e.id} ELSE {}]
  /\ UNCHANGED <<dir, base, mark, count, last, state, paused, told, answers, landed, undone, dropped, safe, crash>>

(* All written: look again. A file someone changed meanwhile sends the work back to reading. *)
Reached(p) == Merge3(op.b[p], src[p], op.head[p]) = src[p] /\ op.aside[p] = {}
Close ==
  /\ op.step = "write" /\ op.left = {}
  /\ LET c == op.copy
         mine == Ids(op.head) \cap Own(c)
         gone == Ids(op.b) \ Ids(op.head) IN
     IF \A p \in Paths : Reached(p)
     THEN /\ op' = Idle /\ count' = [count EXCEPT ![c] = IF op.n > @ THEN op.n ELSE @]
          /\ IF op.kind = "land"
             THEN /\ base' = [base EXCEPT ![c] = IF BaseFrom = "head" THEN op.head ELSE dir[c]]
                  /\ last' = [last EXCEPT ![c] = [on |-> TRUE, b |-> Brought(op), head |-> op.start,
                                                  base |-> op.back, n |-> op.n,
                                                  mine |-> mine \ landed]]
                  /\ UNCHANGED mark
                  /\ landed' = landed \cup mine /\ undone' = undone \ Ids(op.head)
                  /\ answers' = answers \cup {<<c, "landed">>}
             ELSE /\ base' = IF BaseGoesBack THEN [base EXCEPT ![c] = op.back] ELSE base
                  /\ mark' = IF MarksToo /\ mark[c].on /\ mark[c].n >= op.n
                             THEN [mark EXCEPT ![c].base = op.back] ELSE mark
                  /\ last' = [last EXCEPT ![c] = NoLast]
                  /\ landed' = landed \ gone /\ undone' = undone \cup gone
                  /\ answers' = answers \cup {<<c, "taken back">>}
     ELSE /\ UNCHANGED <<base, mark, count, last, landed, undone>>
          /\ IF op.try < MaxTry
             THEN op' = [op EXCEPT !.step = "scan", !.scanned = {}, !.try = @ + 1] /\ UNCHANGED answers
             ELSE op' = [op EXCEPT !.step = "stuck"]
                  /\ answers' = answers \cup {<<c, "partly">>}
  /\ UNCHANGED <<src, dir, state, made, paused, told, kept, dropped, safe, races, crash>>

(* A person or the agent asks again for work that stopped half way. *)
Again ==
  /\ op.step = "stuck" /\ op.try < MaxTry + 1
  /\ op' = [op EXCEPT !.step = "scan", !.scanned = {}, !.try = @ + 1,
                      !.b = IF op.kind = "land" THEN base[op.copy] ELSE @,
                      !.head = IF op.kind = "land" THEN dir[op.copy] ELSE @]
  /\ UNCHANGED <<src, dir, base, mark, count, last, state, made, paused, told, answers, landed, undone, kept, dropped, safe, races, crash>>

Crash ==
  /\ op.step \in {"scan", "write"} /\ crash < MaxCrash /\ crash' = crash + 1
  /\ op' = IF op.durable THEN [op EXCEPT !.step = "scan", !.scanned = {}] ELSE Idle
  /\ UNCHANGED <<src, dir, base, mark, count, last, state, made, paused, told, answers, landed, undone, kept, dropped, safe, races>>

(* The agent brings the source into its copy and settles what clashes there. *)
TakeIn(c) ==
  /\ state[c] = "open" /\ (op.copy # c \/ (op.step = "stuck" /\ op.kind = "land"))
  /\ LET now == [p \in Paths |-> src[p] \cup (IF op.copy = c THEN op.aside[p] ELSE {})] IN
     /\ dir' = [dir EXCEPT ![c] = [p \in Paths |-> Merge3(base[c][p], @[p], now[p])]]
     /\ base' = [base EXCEPT ![c] = now]
  /\ base' # base /\ last' = IF OnlyTheTop THEN [last EXCEPT ![c] = NoLast] ELSE last
  /\ UNCHANGED <<src, mark, count, state, made, op, paused, told, answers, landed, undone, kept, dropped, safe, races, crash>>

(* ---- checkpoints ---- *)
Checkpoint(c) ==
  /\ GoBack /\ state[c] = "open" /\ ~mark[c].on
  /\ mark' = [mark EXCEPT ![c] = [on |-> TRUE, dir |-> dir[c], base |-> base[c],
                                   n |-> IF op.copy = c /\ op.kind = "land" /\ op.durable THEN op.n ELSE count[c]]]
  /\ UNCHANGED <<src, dir, base, count, last, state, made, op, paused, told, answers, landed, undone, kept, dropped, safe, races, crash>>
Return(c) ==
  /\ mark[c].on /\ state[c] = "open" /\ op.copy # c
  /\ dir' = [dir EXCEPT ![c] = mark[c].dir] /\ dir' # dir
  /\ base' = IF BaseGoesBack THEN [base EXCEPT ![c] = mark[c].base] ELSE base
  /\ safe' = safe \cup Ids(dir[c])
  /\ last' = IF OnlyTheTop THEN [last EXCEPT ![c] = NoLast] ELSE last
  /\ UNCHANGED <<src, mark, count, state, made, op, paused, told, answers, landed, undone, kept, dropped, races, crash>>

(* ---- discarding ---- *)
Show(c) ==
  /\ state[c] = "open" /\ told[c] # Unlanded(c) /\ told' = [told EXCEPT ![c] = Unlanded(c)]
  /\ UNCHANGED <<src, dir, base, mark, count, last, state, made, op, paused, answers, landed, undone, kept, dropped, safe, races, crash>>
Discard(c) ==
  /\ state[c] = "open" /\ op.copy # c
  /\ Confirmed => told[c] = Unlanded(c)
  /\ told[c] # {}
  /\ state' = [state EXCEPT ![c] = "discarded"] /\ dropped' = dropped \cup told[c]
  /\ UNCHANGED <<src, dir, base, mark, count, last, made, op, paused, told, answers, landed, undone, kept, safe, races, crash>>

Next ==
  \/ \E e \in Edits : Edit(e)
  \/ \E c \in Copies : Begin(c) \/ TakeBack(c) \/ TakeIn(c) \/ Checkpoint(c) \/ Return(c)
                       \/ Show(c) \/ Discard(c)
  \/ \E p \in Paths : Scan(p) \/ Write(p) \/ \E e \in Edits : WriteOver(p, e)
  \/ Merge \/ Close \/ Again \/ Crash
Spec == Init /\ [][Next]_vars

(* ---- properties ---- *)
(* An edit that reached the source stays. Only taking a landing back removes, and only its own. *)
SourceKeeps ==
  [][\A p \in Paths : src[p] \ src'[p] \subseteq
       (IF op.kind = "undo" THEN op.b[p] \ op.head[p] ELSE {})]_vars
(* Taking a landing back takes back all that it brought. *)
TakingBackIsWhole ==
  [][(op.kind = "undo" /\ op.step = "write" /\ op'.step = "idle") => op.mine \cap Ids(src') = {}]_vars
(* What a copy counts as landed is in the source, unless someone took it back; what was taken     *)
(* back of a copy's own counts as not landed again.                                               *)
LandedIsThere ==
  \A c \in Copies, p \in Paths :
    /\ (base[c][p] \cap Own(c)) \subseteq src[p] \cup (IF op.kind = "undo" THEN op.b[p] ELSE {})
    /\ base[c][p] \subseteq src[p] \cup undone \cup Ids(op.aside)
                            \cup (IF op.kind = "undo" THEN op.b[p] ELSE {})
(* A landing that has begun to show in the source is on record until it is finished. *)
HalfIsOnRecord == \A c \in Copies : (Own(c) \cap Ids(src)) \subseteq landed \/ op.copy = c
(* What a write displaced is in the source again, or is on record as set aside. *)
KeptIsNotForgotten == kept \subseteq Ids(src) \cup Ids(op.aside)
(* An edit made in a copy is in the copy, in the source or in a checkpoint, or was given up by    *)
(* someone who saw it.                                                                             *)
NothingVanishes ==
  \A e \in Edits : (e.id \in made /\ e.by # "person") =>
    \/ state[e.by] = "open" /\ e.id \in Ids(dir[e.by])
    \/ e.id \in Ids(src) \/ e.id \in dropped \/ e.id \in safe
(* ---- each of these must be reachable, so its negation must be violated ---- *)
NeverBothLanded == ~(\A c \in Copies : <<c, "landed">> \in answers)
NeverPartly == \A c \in Copies : <<c, "partly">> \notin answers
NeverSettledAfterClash == ~(\E c \in Copies : {<<c, "conflicts">>, <<c, "landed">>} \subseteq answers)
NeverTakenBackFromHalf ==
  ~(\E c \in Copies : {<<c, "partly">>, <<c, "taken back">>} \subseteq answers /\ <<c, "landed">> \notin answers)
NeverLandedAgain ==
  ~(\E c \in Copies : <<c, "taken back">> \in answers /\ last[c].on)
=============================================================================
