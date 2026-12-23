--------------------------- MODULE CopyLanding ---------------------------
(* Several agents each work in an isolated copy of one source directory; people write in the      *)
(* source. When an agent says it is done, omne itself lands its changes: it first takes the       *)
(* source into the copy, has the result checked there, and then writes that very result to the    *)
(* source, file by file. No call changes several files at once, and omne may stop between any two *)
(* of them. What clashes, or fails the check, goes back to the agent. Any landing can be undone.  *)
(* What a file holds is the set of the edits in it. Merging is three-way. Two edits that touch    *)
(* the same place clash; two edits that touch different places may still not work together.      *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  Copies, Paths,
  Edits,        \* records [id, by, path]; by is a copy or "person"
  Clashes,      \* sets of two ids that touch the same place
  Broken,       \* sets of two ids that do not work together
  Again,        \* the edit an agent makes in place of its own when it settles a clash or a failed check
  TakeInFirst,  \* TRUE: the source is taken into the copy before the check
  LeaveClashing, \* TRUE: a file that clashes is not touched while the agent works
  ForgetClash,  \* TRUE: such a file counts as taken in although it was not
  Check,        \* TRUE: what is about to be written was checked
  Compare,      \* TRUE: a file is written only while it holds what the merge was made from
  Intent,       \* TRUE: what will be written is recorded before the first file is
  Rounds,       \* TRUE: a landing that had to look again records each round by itself
  PeopleBefore, \* TRUE: what a person wrote meanwhile counts as there before the round
  FoldKept,     \* TRUE: what a write had to set aside is merged in again
  BaseGoesBack, \* TRUE: going back to a checkpoint takes the base back too
  GoBack,       \* TRUE: checkpoints and going back are in play
  Undos,        \* how many landings may be undone
  Races,        \* how many times a person may write in the instant omne writes the same file
  MaxCrash,
  MaxLog        \* how many landings and undoings there may be

VARIABLES
  src,      \* the source directory: path -> ids
  dir,      \* each copy's directory
  base,     \* the source as it was last taken into the copy
  phase,    \* each copy: "work", "done" (the agent says so), "rework"
  op,       \* the landing or undoing under way, or Idle; at most one per source
  log,      \* finished and half-finished landings: [by, of, rounds]; rounds: [before, after]
  mark,     \* each copy's checkpoint
  made, dropped, safe, kept, undone,
  answers, races, crash

vars == <<src, dir, base, phase, op, log, mark, made, dropped, safe, kept, undone, answers, races, crash>>
Empty == [p \in Paths |-> {}]
Idle == [who |-> "none", kind |-> "none", step |-> "idle", now |-> Empty, from |-> Empty, into |-> Empty, seen |-> {},
         left |-> {}, wrote |-> {}, aside |-> Empty, durable |-> FALSE, of |-> 0, rounds |-> <<>>]
NoMark == [on |-> FALSE, dir |-> Empty, base |-> Empty]
Ids(t) == UNION {t[p] : p \in Paths}
Own(c) == {e.id : e \in {f \in Edits : f.by = c}}
Agents == UNION {Own(c) : c \in Copies}

Merge3(b, ours, theirs) == (ours \cap theirs) \cup (ours \ b) \cup (theirs \ b)
Merged(b, ours, theirs) == [p \in Paths |-> Merge3(b[p], ours[p], theirs[p])]
ClashIds(b, ours, theirs) ==
  {x \in ours \ (theirs \cup b) : \E y \in (theirs \ (ours \cup b)) \cup (b \ theirs) : x # y /\ {x, y} \in Clashes}
  \cup {x \in b \ ours : \E y \in theirs \ (ours \cup b) : x # y /\ {x, y} \in Clashes}
Clashing(b, ours, theirs) == UNION {ClashIds(b[p], ours[p], theirs[p]) : p \in Paths}
Bad(t) == \E pair \in Broken : pair \subseteq Ids(t)
Unlanded(c) == Ids(dir[c]) \ Ids(base[c])

Init ==
  /\ src = Empty /\ dir = [c \in Copies |-> Empty] /\ base = [c \in Copies |-> Empty]
  /\ phase = [c \in Copies |-> "work"] /\ op = Idle /\ log = <<>>
  /\ mark = [c \in Copies |-> NoMark]
  /\ made = {} /\ dropped = {} /\ safe = {} /\ kept = {} /\ undone = {} /\ answers = {}
  /\ races = 0 /\ crash = 0

(* An agent, or something it left running, may write in the copy at any moment. *)
Edit(e) ==
  /\ e.id \notin made /\ e.id \notin {Again[i] : i \in DOMAIN Again} /\ made' = made \cup {e.id}
  /\ IF e.by = "person"
     THEN src' = [src EXCEPT ![e.path] = @ \cup {e.id}] /\ UNCHANGED dir
     ELSE dir' = [dir EXCEPT ![e.by][e.path] = @ \cup {e.id}] /\ UNCHANGED src
  /\ UNCHANGED <<base, phase, op, log, mark, dropped, safe, kept, undone, answers, races, crash>>

(* Between two steps of the agent the source is taken in, so that it hears early what changed.    *)
(* A file that clashes is left as the agent has it, and so is what its changes are counted from:  *)
(* the agent is told, and it is settled when the agent says it is done.                           *)
Replace(t, bad) == [p \in Paths |-> (t[p] \ bad) \cup {Again[i] : i \in {k \in bad \cap t[p] : k \in DOMAIN Again}}]
Clean(c, p) == ClashIds(base[c][p], dir[c][p], src[p]) = {} \/ ~LeaveClashing
Early(c) ==
  /\ TakeInFirst /\ phase[c] = "work" /\ op.who # c
  /\ \E p \in Paths : Clean(c, p) /\ base[c][p] # src[p]
  /\ dir' = [dir EXCEPT ![c] = [p \in Paths |-> IF Clean(c, p) THEN Merge3(base[c][p], dir[c][p], src[p]) ELSE dir[c][p]]]
  /\ base' = [base EXCEPT ![c] = [p \in Paths |-> IF Clean(c, p) \/ ForgetClash THEN src[p] ELSE base[c][p]]]
  /\ UNCHANGED <<src, phase, op, log, mark, made, dropped, safe, kept, undone, answers, races, crash>>

SaysDone(c) ==
  /\ phase[c] = "work" /\ Unlanded(c) # {} /\ phase' = [phase EXCEPT ![c] = "done"]
  /\ UNCHANGED <<src, dir, base, op, log, mark, made, dropped, safe, kept, undone, answers, races, crash>>

Begin(c) ==
  /\ op = Idle /\ phase[c] = "done" /\ Len(log) < MaxLog
  /\ op' = [Idle EXCEPT !.who = c, !.kind = "land", !.step = "look"]
  /\ UNCHANGED <<src, dir, base, phase, log, mark, made, dropped, safe, kept, undone, answers, races, crash>>

Look(p) ==
  /\ op.step = "look" /\ p \notin op.seen
  /\ op' = [op EXCEPT !.now[p] = src[p], !.seen = @ \cup {p}]
  /\ UNCHANGED <<src, dir, base, phase, log, mark, made, dropped, safe, kept, undone, answers, races, crash>>

WithAside == [p \in Paths |-> op.now[p] \cup op.aside[p]]
ToWrite(into, now) == {p \in Paths : into[p] # now[p]}

(* The source is in the copy now. What clashes, or fails the check, goes back to the agent. The   *)
(* place in the queue is given up unless the source already shows a part of this landing.         *)
Settle ==
  /\ op.kind = "land" /\ op.step = "look" /\ op.seen = Paths
  /\ LET c == op.who
         from == WithAside
         bad == Clashing(base[c], dir[c], from) \cap Own(c)
         t == Merged(base[c], dir[c], from)
         broken == Check /\ Bad(t)
         back == bad # {} \/ broken
         into == IF TakeInFirst THEN t ELSE Merged(base[c], from, dir[c]) IN
     /\ IF TakeInFirst THEN dir' = [dir EXCEPT ![c] = t] /\ base' = [base EXCEPT ![c] = from]
                       ELSE UNCHANGED <<dir, base>>
     /\ IF back
        THEN /\ phase' = [phase EXCEPT ![c] = "rework"]
             /\ op' = IF op.durable THEN [op EXCEPT !.step = "wait"] ELSE Idle
             /\ answers' = answers \cup {<<c, IF bad # {} THEN "clash" ELSE "check failed">>}
             /\ IF bad # {} THEN dir'[c] = t ELSE TRUE
        ELSE /\ UNCHANGED <<phase, answers>>
             /\ op' = [op EXCEPT !.step = "write", !.from = WithAside, !.into = into, !.left = ToWrite(into, op.now),
                                 !.wrote = {}, !.durable = Intent \/ @]
  /\ UNCHANGED <<src, log, mark, made, dropped, safe, kept, undone, races, crash>>

(* The agent settles it in its copy: its own edit gives way to one that fits. *)
Rework(c) ==
  /\ phase[c] = "rework"
  /\ LET mine == {x \in Ids(dir[c]) \cap Own(c) \cap DOMAIN Again :
                    \E y \in Ids(dir[c]) \cup Ids(base[c]) : x # y /\ {x, y} \in Clashes \cup Broken} IN
     /\ dir' = [dir EXCEPT ![c] = Replace(@, mine)]
     /\ made' = made \cup {Again[i] : i \in mine} /\ dropped' = dropped \cup mine
  /\ phase' = [phase EXCEPT ![c] = "done"]
  /\ op' = IF op.who = c THEN [op EXCEPT !.step = "look", !.seen = {}] ELSE op
  /\ UNCHANGED <<src, base, log, mark, safe, kept, undone, answers, races, crash>>

(* The time is up, or the agent stops, while a part is in the source: what was written becomes a  *)
(* record of its own, which can be undone, and the place is given up.                             *)
StopHalf ==
  /\ op.step = "wait" /\ op' = Idle
  /\ log' = Append(log, [by |-> op.who, of |-> 0, rounds |-> op.rounds])
  /\ safe' = safe \cup Ids(op.aside) /\ answers' = answers \cup {<<op.who, "half">>}
  /\ UNCHANGED <<src, dir, base, phase, mark, made, dropped, kept, undone, races, crash>>

Write(p) ==
  /\ op.step = "write" /\ p \in op.left
  /\ IF ~Compare \/ src[p] = op.now[p]
     THEN /\ src' = [src EXCEPT ![p] = op.into[p]]
          /\ op' = [op EXCEPT !.left = @ \ {p}, !.wrote = @ \cup {p}, !.aside[p] = {}]
     ELSE UNCHANGED src /\ op' = [op EXCEPT !.left = @ \ {p}]
  /\ UNCHANGED <<dir, base, phase, log, mark, made, dropped, safe, kept, undone, answers, races, crash>>

(* A person writes between the last look and the change of name: omne's content is there, the     *)
(* person's was found afterwards and set aside (see ContentSwap).                                 *)
WriteOver(p, e) ==
  /\ op.step = "write" /\ p \in op.left /\ src[p] = op.now[p] /\ races < Races
  /\ e.by = "person" /\ e.path = p /\ e.id \notin made
  /\ races' = races + 1 /\ made' = made \cup {e.id} /\ kept' = kept \cup {e.id}
  /\ src' = [src EXCEPT ![p] = op.into[p]]
  /\ op' = [op EXCEPT !.left = @ \ {p}, !.wrote = @ \cup {p}, !.aside[p] = IF FoldKept THEN {e.id} ELSE {}]
  /\ UNCHANGED <<dir, base, phase, log, mark, dropped, safe, undone, answers, crash>>

(* A round is what the source was and what it became, for the files this round wrote. What a      *)
(* person wrote and omne had to set aside belongs to what was there before, not to the landing.   *)
Round == LET was == IF PeopleBefore THEN op.from ELSE op.now IN
         [before |-> was, after |-> [p \in Paths |-> IF p \in op.wrote THEN op.into[p] ELSE was[p]]]
AllRounds == IF Rounds \/ op.rounds = <<>> THEN Append(op.rounds, Round)
             ELSE <<[before |-> op.rounds[1].before, after |-> Round.after]>>
Contained(p) == Merge3(op.now[p], src[p], op.into[p]) = src[p] /\ op.aside[p] = {}
Close ==
  /\ op.step = "write" /\ op.left = {}
  /\ IF \A p \in Paths : Contained(p)
     THEN /\ op' = Idle /\ log' = Append(log, [by |-> op.who, of |-> op.of, rounds |-> AllRounds])
          /\ answers' = answers \cup {<<op.who, IF op.kind = "land" THEN "landed" ELSE "undone">>}
          /\ IF op.kind = "land"
             THEN /\ base' = [base EXCEPT ![op.who] = op.into]
                  /\ phase' = [phase EXCEPT ![op.who] = "work"]
             ELSE UNCHANGED <<base, phase>>
     ELSE /\ op' = [op EXCEPT !.step = "look", !.seen = {}, !.rounds = AllRounds, !.wrote = {}]
          /\ answers' = answers \cup {<<op.who, "again">>}
          /\ UNCHANGED <<log, base, phase>>
  /\ UNCHANGED <<src, dir, mark, made, dropped, safe, kept, undone, races, crash>>

(* ---- undoing any one landing: its rounds are taken out of the source as it is now, last first ---- *)
RECURSIVE Out(_, _), OutClash(_, _)
Out(rs, t) == IF rs = <<>> THEN t
              ELSE LET r == rs[Len(rs)] IN Out(SubSeq(rs, 1, Len(rs) - 1), Merged(r.after, t, r.before))
OutClash(rs, t) == IF rs = <<>> THEN FALSE
              ELSE LET r == rs[Len(rs)] IN
                   Clashing(r.after, t, r.before) # {} \/ OutClash(SubSeq(rs, 1, Len(rs) - 1), Merged(r.after, t, r.before))
Brought(i) == UNION {Ids(log[i].rounds[k].after) \ Ids(log[i].rounds[k].before) : k \in DOMAIN log[i].rounds}
Undo(i) ==
  /\ op = Idle /\ i \in DOMAIN log /\ log[i].of = 0 /\ Cardinality({k \in DOMAIN log : log[k].of # 0}) < Undos
  /\ \A k \in DOMAIN log : log[k].of # i
  /\ op' = [Idle EXCEPT !.who = "person", !.kind = "undo", !.step = "look", !.of = i]
  /\ UNCHANGED <<src, dir, base, phase, log, mark, made, dropped, safe, kept, undone, answers, races, crash>>
(* What later work builds on is not torn out: it is given to an agent, together with what a write *)
(* had to set aside.                                                                             *)
SettleUndo ==
  /\ op.kind = "undo" /\ op.step = "look" /\ op.seen = Paths
  /\ LET rs == log[op.of].rounds
         into == Out(rs, WithAside) IN
     IF OutClash(rs, WithAside)
     THEN /\ answers' = answers \cup {<<"person", "given to an agent">>}
          /\ op' = Idle /\ UNCHANGED undone /\ safe' = safe \cup Ids(op.aside)
          /\ log' = IF op.durable THEN Append(log, [by |-> "person", of |-> op.of, rounds |-> op.rounds]) ELSE log
     ELSE /\ op' = [op EXCEPT !.step = "write", !.from = WithAside, !.into = into, !.left = ToWrite(into, op.now),
                              !.wrote = {}, !.durable = Intent \/ @]
          /\ undone' = undone \cup Brought(op.of) /\ UNCHANGED <<answers, log, safe>>
  /\ UNCHANGED <<src, dir, base, phase, mark, made, dropped, kept, races, crash>>

(* After a stop the record says what to go on with; what had been written is told by looking. *)
Crash ==
  /\ op.step \in {"look", "write", "wait"} /\ crash < MaxCrash /\ crash' = crash + 1
  /\ op' = IF ~op.durable THEN Idle
           ELSE IF op.step = "write"
           THEN [op EXCEPT !.left = {p \in Paths : op.into[p] # op.now[p] /\ ~Contained(p) /\ op.aside[p] = {}},
                           !.wrote = {p \in Paths : op.into[p] # op.now[p] /\ Merge3(op.now[p], src[p], op.into[p]) = src[p]}]
           ELSE op
  /\ UNCHANGED <<src, dir, base, phase, log, mark, made, dropped, safe, kept, undone, answers, races>>

(* ---- checkpoints of a copy ---- *)
Checkpoint(c) ==
  /\ GoBack /\ ~mark[c].on /\ phase[c] = "work"
  /\ mark' = [mark EXCEPT ![c] = [on |-> TRUE, dir |-> dir[c], base |-> base[c]]]
  /\ UNCHANGED <<src, dir, base, phase, op, log, made, dropped, safe, kept, undone, answers, races, crash>>
Return(c) ==
  /\ mark[c].on /\ op.who # c /\ dir[c] # mark[c].dir
  /\ dir' = [dir EXCEPT ![c] = mark[c].dir]
  /\ base' = IF BaseGoesBack THEN [base EXCEPT ![c] = mark[c].base] ELSE base
  /\ phase' = [phase EXCEPT ![c] = "work"] /\ safe' = safe \cup Ids(dir[c])
  /\ UNCHANGED <<src, op, log, mark, made, dropped, kept, undone, answers, races, crash>>

Next ==
  \/ \E e \in Edits : Edit(e)
  \/ \E c \in Copies : Early(c) \/ SaysDone(c) \/ Begin(c) \/ Rework(c) \/ Checkpoint(c) \/ Return(c)
  \/ \E p \in Paths : Look(p) \/ Write(p) \/ \E e \in Edits : WriteOver(p, e)
  \/ \E i \in DOMAIN log : Undo(i)
  \/ Settle \/ SettleUndo \/ StopHalf \/ Close \/ Crash
Spec == Init /\ [][Next]_vars

(* ---- properties ---- *)
(* An edit that reached the source stays, unless the landing that brought it is undone. *)
SourceKeeps ==
  [][\A p \in Paths : src[p] \ src'[p] \subseteq (IF op.kind = "undo" THEN Brought(op.of) ELSE {})]_vars
(* Two agents' edits that do not work together are never both in the source. *)
SourceWorks == ~Bad(src)
(* What is written to the source is, file for file, what the copy holds and the check saw. *)
WrittenWasSeen == (op.kind = "land" /\ op.step = "write") => (op.into = base[op.who] \/ Merged(base[op.who], op.into, op.into) = op.into) /\ (Check => ~Bad(op.into))
(* A part of a landing in the source is on record until the landing is finished. *)
Recorded == UNION {Brought(i) : i \in DOMAIN log}
HalfIsOnRecord == (Agents \cap Ids(src)) \subseteq Recorded \/ op.durable
KeptIsNotForgotten == kept \subseteq Ids(src) \cup Ids(op.aside) \cup safe
(* An edit made in a copy is there, in the source, in a checkpoint or in the record of a landing, *)
(* or its own agent replaced it.                                                                  *)
NothingVanishes ==
  \A e \in Edits : (e.id \in made /\ e.by # "person") =>
    e.id \in Ids(dir[e.by]) \cup Ids(src) \cup dropped \cup safe \cup Recorded
(* The base of a copy is the source as it was: every own edit in it is in the source or undone. *)
BaseIsTrue == \A c \in Copies : (Ids(base[c]) \cap Agents) \subseteq Ids(src) \cup undone \cup Ids(op.into)
(* An undoing that ended in one piece took out all that the landing brought. *)
UndoneIsGone ==
  [][(op.kind = "undo" /\ op.step = "write" /\ op'.step = "idle") => Brought(op.of) \cap Ids(src') = {}]_vars
(* ---- each of these must be reachable, so its negation must be violated ---- *)
(* An undoing takes nothing a person wrote. *)
UndoKeepsOthers ==
  [][op.kind = "undo" => (Ids(src) \ Ids(src')) \cap (made \ Agents) = {}]_vars
NeverBothLanded == ~(\A c \in Copies : <<c, "landed">> \in answers)
NeverReworkedAndLanded == ~(\E c \in Copies : {<<c, "clash">>, <<c, "landed">>} \subseteq answers)
NeverCheckedAndLanded == ~(\E c \in Copies : {<<c, "check failed">>, <<c, "landed">>} \subseteq answers)
NeverUndoneInTheMiddle == ~(\E i \in DOMAIN log : log[i].of # 0 /\ log[i].of < i - 1)
NeverHalf == ~(op.step = "wait")
NeverStoppedHalf == \A c \in Copies : <<c, "half">> \notin answers
NeverGiven == <<"person", "given to an agent">> \notin answers
=============================================================================
