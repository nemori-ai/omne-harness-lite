--------------------------- MODULE ContentSwap ---------------------------
(* One path. Omne puts new content there on the condition that the content it was based on is     *)
(* still there. Programs outside omne write the same path at any time: by replacing the file      *)
(* (write another, rename over it) or in place (into the file that is there). No system call      *)
(* compares and replaces content in one step, so the question is what each order of calls can     *)
(* lose without saying so.                                                                        *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Protocol,     \* "check-rename" | "link-check-rename" | "exchange" | "move-away"
  ByVersion,    \* TRUE: compare the time and size of the file. FALSE: compare its content
  Serial,       \* TRUE: omne's own writers of one path take turns
  Replacing,    \* how many times outside programs may replace the file
  InPlace,      \* how many times outside programs may write into the file that is there
  Crashes       \* how many times omne may stop at any point

Writers == {1, 2}
Inodes == 1..6
Base == 0
None == 99

VARIABLES
  tgt,          \* the inode at the path
  data,         \* what each inode holds
  used,         \* inodes given out
  next,         \* the next content name: every write has a content of its own
  look,         \* the inodes whose time and size look like the ones the writer was based on
  pc, seen, basis, mine, side,    \* of each omne writer
  answer,       \* what each omne writer told its caller
  kept,         \* contents omne set aside for a person
  outside,      \* contents written by outside programs
  covered,      \* contents a later writer knew of when it wrote over them
  rep, inp, crash

vars == <<tgt, data, used, next, look, pc, seen, basis, mine, side, answer, kept, outside,
          covered, rep, inp, crash>>

Init ==
  /\ tgt = 1 /\ data = [i \in Inodes |-> IF i = 1 THEN Base ELSE None] /\ used = {1}
  /\ next = 1 /\ look = {1}
  /\ pc = [w \in Writers |-> "idle"] /\ seen = [w \in Writers |-> None]
  /\ basis = [w \in Writers |-> Base] /\ mine = [w \in Writers |-> None]
  /\ side = [w \in Writers |-> None]
  /\ answer = [w \in Writers |-> "none"] /\ kept = {} /\ outside = {} /\ covered = {}
  /\ rep = 0 /\ inp = 0 /\ crash = 0

Free == CHOOSE i \in Inodes \ used : \A j \in Inodes \ used : i <= j
Busy(w) == pc[w] \notin {"idle", "end"}

(* ---- outside programs ---- *)
Replace ==
  /\ rep < Replacing /\ Inodes \ used # {}
  /\ rep' = rep + 1
  /\ data' = [data EXCEPT ![Free] = next] /\ used' = used \cup {Free}
  /\ tgt' = Free /\ next' = next + 1 /\ outside' = outside \cup {next}
  /\ covered' = covered \cup (IF tgt = None THEN {} ELSE {data[tgt]})
  /\ look' \in {look, look \cup {Free}}
  /\ UNCHANGED <<pc, seen, basis, mine, side, answer, kept, inp, crash>>

WriteInto ==
  /\ inp < InPlace /\ tgt # None
  /\ inp' = inp + 1
  /\ data' = [data EXCEPT ![tgt] = next]
  /\ next' = next + 1 /\ outside' = outside \cup {next}
  /\ covered' = covered \cup {data[tgt]}
  /\ look' \in {look, look \ {tgt}}
  /\ UNCHANGED <<tgt, used, pc, seen, basis, mine, side, answer, kept, rep, crash>>

(* ---- one omne writer ---- *)
Turn(w) == Serial => \A v \in Writers \ {w} : ~Busy(v)

Start(w) ==
  /\ pc[w] = "idle" /\ Turn(w) /\ Inodes \ used # {}
  /\ mine' = [mine EXCEPT ![w] = Free] /\ used' = used \cup {Free}
  /\ data' = [data EXCEPT ![Free] = next] /\ next' = next + 1
  /\ pc' = [pc EXCEPT ![w] = IF Protocol = "link-check-rename" THEN "link" ELSE "check"]
  /\ UNCHANGED <<tgt, look, seen, basis, side, answer, kept, outside, covered, rep, inp, crash>>

Same(w, i) == IF ByVersion THEN i \in look ELSE data[i] = basis[w]

Finish(w, a) == pc' = [pc EXCEPT ![w] = "end"] /\ answer' = [answer EXCEPT ![w] = a]

Link(w) ==
  /\ pc[w] = "link" /\ side' = [side EXCEPT ![w] = tgt] /\ pc' = [pc EXCEPT ![w] = "check"]
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, answer, kept, outside, covered,
                 rep, inp, crash>>

Check(w) ==
  /\ pc[w] = "check"
  /\ LET i == IF Protocol = "link-check-rename" THEN side[w] ELSE tgt IN
     IF Same(w, i)
     THEN /\ pc' = [pc EXCEPT ![w] = CASE Protocol = "exchange" -> "swap"
                                          [] Protocol = "move-away" -> "away"
                                          [] OTHER -> "rename"]
          /\ UNCHANGED answer
     ELSE Finish(w, "conflict")
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, kept, outside, covered,
                 rep, inp, crash>>

(* The old file is moved out of the way first: for a moment the path holds nothing. *)
Away(w) ==
  /\ pc[w] = "away" /\ tgt # None /\ side' = [side EXCEPT ![w] = tgt] /\ tgt' = None
  /\ pc' = [pc EXCEPT ![w] = "rename"]
  /\ UNCHANGED <<data, used, next, look, seen, basis, mine, answer, kept, outside, covered,
                 rep, inp, crash>>

Rename(w) ==
  /\ pc[w] = "rename" /\ tgt' = mine[w]
  /\ covered' = covered \cup {basis[w]}
  /\ IF Protocol = "link-check-rename"
     THEN pc' = [pc EXCEPT ![w] = "recheck"] /\ UNCHANGED answer
     ELSE Finish(w, "saved")
  /\ UNCHANGED <<data, used, next, look, seen, basis, mine, side, kept, outside, rep, inp, crash>>

(* The file that was there is still held: what was written into it meanwhile is found and kept. *)
Recheck(w) ==
  /\ pc[w] = "recheck"
  /\ IF data[side[w]] = basis[w] THEN Finish(w, "saved") /\ UNCHANGED kept
     ELSE Finish(w, "saved-kept") /\ kept' = kept \cup {data[side[w]]}
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, outside, covered,
                 rep, inp, crash>>

Swap(w) ==
  /\ pc[w] = "swap" /\ side' = [side EXCEPT ![w] = tgt] /\ tgt' = mine[w]
  /\ pc' = [pc EXCEPT ![w] = "judge"]
  /\ UNCHANGED <<data, used, next, look, seen, basis, mine, answer, kept, outside, covered,
                 rep, inp, crash>>

Judge(w) ==
  /\ pc[w] = "judge"
  /\ IF Same(w, side[w])
     THEN /\ Finish(w, "saved") /\ covered' = covered \cup {basis[w]} /\ UNCHANGED kept
     ELSE /\ Finish(w, "saved-kept") /\ kept' = kept \cup {data[side[w]]} /\ UNCHANGED covered
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, outside, rep, inp, crash>>

(* A stop leaves the files as they are. The held file is found again by its name and kept. *)
Crash(w) ==
  /\ crash < Crashes /\ Busy(w) /\ crash' = crash + 1
  /\ Finish(w, "unknown")
  /\ kept' = IF side[w] # None THEN kept \cup {data[side[w]]} ELSE kept
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, outside, covered, rep, inp>>

Next == Replace \/ WriteInto \/ \E w \in Writers :
          Start(w) \/ Link(w) \/ Check(w) \/ Away(w) \/ Rename(w) \/ Recheck(w) \/ Swap(w) \/ Judge(w) \/ Crash(w)
Spec == Init /\ [][Next]_vars

(* ---- properties ---- *)
Written == outside \cup {data[mine[w]] : w \in {v \in Writers : answer[v] \in {"saved", "saved-kept"}}}
Settled == \A w \in Writers : ~Busy(w)
(* What was written is there, or was set aside, or was written over by one who had seen it. *)
NothingLostSilently == Settled => \A c \in Written : (tgt # None /\ c = data[tgt]) \/ c \in kept \/ c \in covered
(* The path never points at nothing. *)
AlwaysThere == tgt # None
=============================================================================
