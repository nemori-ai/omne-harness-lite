--------------------------- MODULE ContentSwap ---------------------------
(* One path. Omne puts new content there on the condition that the content it was based on is     *)
(* still there. Programs outside omne write the same path at any time: by replacing the file      *)
(* (write another, rename over it) or in place (into the file that is there). No system call      *)
(* compares and replaces content in one step, so the question is what each order of calls can     *)
(* lose without saying so.                                                                        *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Protocol,     \* writes: "check-rename" | "link-check-rename" | "exchange" | "move-away"
                \* removals: "take-away" | "link-check-unlink"
  ByVersion,    \* TRUE: compare the time and size of the file. FALSE: compare its content
  Serial,       \* TRUE: omne's own writers of one path take turns
  LookAgain,    \* TRUE: after setting the held file aside, look at it again before letting it go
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
  last,         \* what each omne writer last saw in the file it holds
  answer,       \* what each omne writer told its caller
  kept,         \* contents omne set aside for a person
  outside,      \* contents written by outside programs
  covered,      \* contents a later writer knew of when it wrote over them
  rep, inp, crash

vars == <<tgt, data, used, next, look, pc, seen, basis, mine, side, last, answer, kept, outside,
          covered, rep, inp, crash>>

Init ==
  /\ tgt = 1 /\ data = [i \in Inodes |-> IF i = 1 THEN Base ELSE None] /\ used = {1}
  /\ next = 1 /\ look = {1}
  /\ pc = [w \in Writers |-> "idle"] /\ seen = [w \in Writers |-> None]
  /\ basis = [w \in Writers |-> Base] /\ mine = [w \in Writers |-> None]
  /\ side = [w \in Writers |-> None] /\ last = [w \in Writers |-> Base]
  /\ answer = [w \in Writers |-> "none"] /\ kept = {} /\ outside = {} /\ covered = {}
  /\ rep = 0 /\ inp = 0 /\ crash = 0

Free == CHOOSE i \in Inodes \ used : \A j \in Inodes \ used : i <= j
Busy(w) == pc[w] \notin {"idle", "end"}
Removing == Protocol \in {"take-away", "link-check-unlink"}
Linking == Protocol \in {"link-check-rename", "link-check-unlink"}

(* ---- outside programs ---- *)
Replace ==
  /\ rep < Replacing /\ Inodes \ used # {}
  /\ rep' = rep + 1
  /\ data' = [data EXCEPT ![Free] = next] /\ used' = used \cup {Free}
  /\ tgt' = Free /\ next' = next + 1 /\ outside' = outside \cup {next}
  /\ covered' = covered \cup (IF tgt = None THEN {} ELSE {data[tgt]})
  /\ look' \in {look, look \cup {Free}}
  /\ UNCHANGED <<pc, seen, basis, mine, side, last, answer, kept, inp, crash>>

WriteInto ==
  /\ inp < InPlace /\ tgt # None
  /\ inp' = inp + 1
  /\ data' = [data EXCEPT ![tgt] = next]
  /\ next' = next + 1 /\ outside' = outside \cup {next}
  /\ covered' = covered \cup {data[tgt]}
  /\ look' \in {look, look \ {tgt}}
  /\ UNCHANGED <<tgt, used, pc, seen, basis, mine, side, last, answer, kept, rep, crash>>

(* A program that opened the old file before it was replaced writes into it, while omne still holds it. *)
WriteHeld ==
  /\ inp < InPlace
  /\ \E w \in Writers :
       /\ pc[w] \in {"recheck", "aside"} /\ side[w] # tgt
       /\ data' = [data EXCEPT ![side[w]] = next]
       /\ covered' = covered \cup {data[side[w]]}
       /\ look' \in {look, look \ {side[w]}}
  /\ inp' = inp + 1 /\ next' = next + 1 /\ outside' = outside \cup {next}
  /\ UNCHANGED <<tgt, used, pc, seen, basis, mine, side, last, answer, kept, rep, crash>>

(* ---- one omne writer ---- *)
Turn(w) == Serial => \A v \in Writers \ {w} : ~Busy(v)

Start(w) ==
  /\ pc[w] = "idle" /\ Turn(w) /\ Inodes \ used # {}
  /\ IF Removing
     THEN UNCHANGED <<mine, used, data, next>>
     ELSE /\ mine' = [mine EXCEPT ![w] = Free] /\ used' = used \cup {Free}
          /\ data' = [data EXCEPT ![Free] = next] /\ next' = next + 1
  /\ pc' = [pc EXCEPT ![w] = IF Linking /\ tgt # None THEN "link" ELSE "check"]
  /\ UNCHANGED <<tgt, look, seen, basis, side, last, answer, kept, outside, covered, rep, inp, crash>>

Same(w, i) == IF ByVersion THEN i \in look ELSE data[i] = basis[w]

Finish(w, a) == pc' = [pc EXCEPT ![w] = "end"] /\ answer' = [answer EXCEPT ![w] = a]

Link(w) ==
  /\ pc[w] = "link" /\ side' = [side EXCEPT ![w] = tgt] /\ pc' = [pc EXCEPT ![w] = "check"]
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, last, answer, kept, outside, covered,
                 rep, inp, crash>>

Check(w) ==
  /\ pc[w] = "check"
  /\ LET i == IF Linking THEN side[w] ELSE tgt IN
     IF i # None /\ Same(w, i)
     THEN /\ pc' = [pc EXCEPT ![w] = CASE Protocol = "exchange" -> "swap"
                                          [] Protocol = "move-away" -> "away"
                                          [] Protocol = "take-away" -> "take"
                                          [] Protocol = "link-check-unlink" -> "unlink"
                                          [] OTHER -> "rename"]
          /\ UNCHANGED answer
     ELSE Finish(w, "conflict")
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, last, kept, outside, covered,
                 rep, inp, crash>>

(* The old file is moved out of the way first: for a moment the path holds nothing. *)
Away(w) ==
  /\ pc[w] = "away" /\ tgt # None /\ side' = [side EXCEPT ![w] = tgt] /\ tgt' = None
  /\ pc' = [pc EXCEPT ![w] = "rename"]
  /\ UNCHANGED <<data, used, next, look, seen, basis, mine, last, answer, kept, outside, covered,
                 rep, inp, crash>>

Rename(w) ==
  /\ pc[w] = "rename" /\ tgt' = mine[w]
  /\ covered' = covered \cup {basis[w]}
  /\ IF Protocol = "link-check-rename"
     THEN pc' = [pc EXCEPT ![w] = "recheck"] /\ UNCHANGED answer
     ELSE Finish(w, "saved")
  /\ UNCHANGED <<data, used, next, look, seen, basis, mine, side, last, kept, outside, rep, inp, crash>>

(* The file that was there is still held. The last look and letting go of it are one step: what   *)
(* is written into it after that look is outside the promise.                                     *)
Still(w) == IF ByVersion THEN side[w] \in look ELSE data[side[w]] = last[w]

Recheck(w) ==
  /\ pc[w] = "recheck"
  /\ IF Still(w)
     THEN /\ Finish(w, IF last[w] = basis[w] THEN "saved" ELSE "saved-kept")
          /\ covered' = covered \cup (IF last[w] = basis[w] THEN {basis[w]} ELSE {})
          /\ UNCHANGED last
     ELSE /\ pc' = [pc EXCEPT ![w] = "aside"] /\ last' = [last EXCEPT ![w] = data[side[w]]]
          /\ UNCHANGED <<answer, covered>>
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, kept, outside, rep, inp, crash>>

(* What was read is copied aside. The copy takes time, so the held file is looked at once more. *)
Aside(w) ==
  /\ pc[w] = "aside" /\ kept' = kept \cup {last[w]}
  /\ IF LookAgain THEN pc' = [pc EXCEPT ![w] = "recheck"] /\ UNCHANGED answer
     ELSE Finish(w, "saved-kept")
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, last, outside, covered,
                 rep, inp, crash>>

Swap(w) ==
  /\ pc[w] = "swap" /\ side' = [side EXCEPT ![w] = tgt] /\ tgt' = mine[w]
  /\ pc' = [pc EXCEPT ![w] = "recheck"]
  /\ UNCHANGED <<data, used, next, look, seen, basis, mine, last, answer, kept, outside, covered,
                 rep, inp, crash>>

(* A removal ends with nothing at the path, so it may take what is there away first and look at    *)
(* exactly that. Taking the name away instead leaves only the file linked before the check.       *)
TakeAway(w) ==
  /\ pc[w] \in {"take", "unlink"} /\ tgt # None /\ tgt' = None
  /\ side' = IF pc[w] = "take" THEN [side EXCEPT ![w] = tgt] ELSE side
  /\ pc' = [pc EXCEPT ![w] = "recheck"]
  /\ UNCHANGED <<data, used, next, look, seen, basis, mine, last, answer, kept, outside, covered,
                 rep, inp, crash>>

(* A stop leaves the files as they are. The held file is found again by its name and kept. *)
Crash(w) ==
  /\ crash < Crashes /\ Busy(w) /\ crash' = crash + 1
  /\ Finish(w, "unknown")
  /\ kept' = IF side[w] # None THEN kept \cup {data[side[w]]} ELSE kept
  /\ UNCHANGED <<tgt, data, used, next, look, seen, basis, mine, side, last, outside, covered, rep, inp>>

Next == Replace \/ WriteInto \/ WriteHeld \/ \E w \in Writers :
          Start(w) \/ Link(w) \/ Check(w) \/ Away(w) \/ Rename(w) \/ Recheck(w) \/ Aside(w) \/ Swap(w)
          \/ TakeAway(w) \/ Crash(w)
Spec == Init /\ [][Next]_vars

(* ---- properties ---- *)
Written == outside \cup {data[mine[w]] : w \in {v \in Writers : mine[v] # None /\ answer[v] \in {"saved", "saved-kept"}}}
Settled == \A w \in Writers : ~Busy(w)
(* What was written is there, or was set aside, or was written over by one who had seen it. *)
NothingLostSilently == Settled => \A c \in Written : (tgt # None /\ c = data[tgt]) \/ c \in kept \/ c \in covered
(* The path never points at nothing. Asked of writes only: a removal is meant to leave nothing.    *)
AlwaysThere == tgt # None
=============================================================================
