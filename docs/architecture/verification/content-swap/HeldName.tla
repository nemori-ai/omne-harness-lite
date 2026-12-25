---------------------------- MODULE HeldName ----------------------------
(* One path again, and the two names omne uses beside it: one for content that was never at the   *)
(* path, one for what may have been there. ContentSwap asks what one change can lose. This model   *)
(* asks what stands under those names when what comes off the path cannot be set aside (a          *)
(* directory, a link, a file nobody can read), when a change is undone, and when omne stops and    *)
(* somebody comes by later. Omne's changes of one path take turns, so there is one at a time.      *)
(* What a name holds moves with it: a rename or an exchange carries the thing, not a copy.         *)
EXTENDS Naturals

CONSTANTS
  Tidy,         \* what the next one does with what a stop left under the held name:
                \*   "all": sets files aside, puts the rest back or gives it a name people see
                \*   "files-only": sets files aside, cannot go on with anything else
                \*   "drop": takes it away and says nothing
  ByContent,    \* TRUE: a draft that was at the path is looked into before it is taken away.
                \* FALSE: that it is omne's own file is enough
  Ops,          \* what omne's changes are: "replace", "remove"
  Changes,      \* how many changes omne makes
  Files, Odds,  \* how many times outside programs put a file, or what cannot be set aside, at the path
  InPlace,      \* how many times outside programs write into a file they have open
  Deletes,      \* how many times outside programs delete what is at the path
  Crashes       \* how many times omne may stop at any point

VARIABLES
  place, held, staged,  \* what each name holds
  found,                \* what stands beside the path under a name people see
  pc, op,               \* of the change under way
  basis, own, last,     \* the content it was based on, the content it wrote, what it last set aside
  stopped,              \* TRUE: the last change stopped before its end
  kept,                 \* contents set aside, and told
  written,              \* contents that outside programs wrote, or that omne said it wrote
  covered,              \* contents written over or deleted by one who had seen them
  next, changes, files, odds, inp, dels, crash

vars == <<place, held, staged, found, pc, op, basis, own, last, stopped, kept, written, covered,
          next, changes, files, odds, inp, dels, crash>>
bounds == <<changes, files, odds, inp, dels, crash>>

Nothing == [kind |-> "none", data |-> 0, from |-> 0, shown |-> FALSE]
(* `from` tells one thing from another whatever is written into it. *)
Thing(kind, data, shown) == [kind |-> kind, data |-> data, from |-> data, shown |-> shown]
Has(name) == name.kind # "none"
Data(name) == IF Has(name) THEN {name.data} ELSE {}

Init ==
  /\ place = Thing("file", 1, TRUE) /\ held = Nothing /\ staged = Nothing /\ found = {}
  /\ pc = "idle" /\ op = "replace" /\ basis = 0 /\ own = 0 /\ last = 0 /\ stopped = FALSE
  /\ kept = {} /\ written = {1} /\ covered = {} /\ next = 2
  /\ changes = 0 /\ files = 0 /\ odds = 0 /\ inp = 0 /\ dels = 0 /\ crash = 0

(* ---- outside programs ---- *)
Put(kind) ==
  /\ place' = Thing(kind, next, TRUE) /\ next' = next + 1 /\ written' = written \cup {next}
  /\ covered' = covered \cup Data(place)
  /\ UNCHANGED <<held, staged, found, pc, op, basis, own, last, stopped, kept, changes, inp, dels, crash>>
PutFile == files < Files /\ files' = files + 1 /\ Put("file") /\ UNCHANGED odds
PutOdd == odds < Odds /\ odds' = odds + 1 /\ Put("odd") /\ UNCHANGED files

Delete ==
  /\ dels < Deletes /\ Has(place) /\ dels' = dels + 1
  /\ covered' = covered \cup Data(place) /\ place' = Nothing
  /\ UNCHANGED <<held, staged, found, pc, op, basis, own, last, stopped, kept, written, next,
                 changes, files, odds, inp, crash>>

(* A program has the file open from when it was at the path, and writes into it wherever it is now. *)
WriteInto ==
  /\ inp < InPlace /\ inp' = inp + 1
  /\ \/ /\ place.kind = "file" /\ place' = [place EXCEPT !.data = next]
        /\ covered' = covered \cup {place.data} /\ UNCHANGED held
     \/ /\ held.kind = "file" /\ held.shown /\ held' = [held EXCEPT !.data = next]
        /\ covered' = covered \cup {held.data} /\ UNCHANGED place
  /\ next' = next + 1 /\ written' = written \cup {next}
  /\ UNCHANGED <<staged, found, pc, op, basis, own, last, stopped, kept, changes, files, odds, dels, crash>>

(* ---- omne ---- *)
End == pc' = "idle" /\ stopped' = FALSE

Start ==
  /\ pc = "idle" /\ changes < Changes /\ changes' = changes + 1
  /\ op' \in Ops /\ pc' = "tidy"
  /\ UNCHANGED <<place, held, staged, found, basis, own, last, stopped, kept, written, covered, next,
                 files, odds, inp, dels, crash>>

(* The held name is given up. What it held goes where the rule says. *)
PutBackOrShow ==
  /\ held' = Nothing
  /\ IF Has(place) THEN found' = found \cup {held} /\ UNCHANGED place
                   ELSE place' = held /\ UNCHANGED found
SetAside ==
  /\ held' = Nothing /\ UNCHANGED <<place, found>>
  /\ kept' = IF held.data \in Data(place) THEN kept ELSE kept \cup {held.data}

Clear ==
  /\ pc = "tidy" /\ staged' = Nothing
  /\ CASE ~Has(held) -> pc' = "ready" /\ UNCHANGED <<place, held, found, kept, stopped>>
       [] Has(held) /\ Tidy = "drop" ->
            pc' = "ready" /\ held' = Nothing /\ UNCHANGED <<place, found, kept, stopped>>
       [] held.kind = "file" /\ Tidy # "drop" -> pc' = "ready" /\ SetAside /\ UNCHANGED stopped
       [] held.kind = "odd" /\ Tidy = "all" ->
            pc' = "ready" /\ PutBackOrShow /\ UNCHANGED <<kept, stopped>>
       [] held.kind = "odd" /\ Tidy = "files-only" ->
            End /\ UNCHANGED <<place, held, found, kept>>
  /\ UNCHANGED <<op, basis, own, last, written, covered, next, bounds>>

(* A read or a listing comes by and clears, and makes no change of its own. *)
Leave ==
  /\ pc = "ready" /\ End
  /\ UNCHANGED <<place, held, staged, found, op, basis, own, last, kept, written, covered, next, bounds>>

Stage ==
  /\ pc = "ready" /\ op = "replace" /\ place.kind = "file"
  /\ staged' = Thing("file", next, FALSE) /\ own' = next /\ next' = next + 1 /\ pc' = "check"
  /\ UNCHANGED <<place, held, found, op, basis, last, stopped, kept, written, covered, bounds>>

Check ==
  /\ pc = "check" \/ (pc = "ready" /\ op = "remove")
  /\ IF place.kind = "file"
     THEN /\ basis' = place.data /\ last' = place.data
          /\ pc' = IF op = "remove" THEN "take" ELSE "name"
          /\ UNCHANGED <<staged, stopped>>
     ELSE End /\ staged' = Nothing /\ UNCHANGED <<basis, last>>
  /\ UNCHANGED <<place, held, found, op, own, kept, written, covered, next, bounds>>

(* The draft gets the held name before the exchange, so nothing that was at the path is ever under *)
(* the other one.                                                                                  *)
Name ==
  /\ pc = "name" /\ held' = staged /\ staged' = Nothing /\ pc' = "swap"
  /\ UNCHANGED <<place, found, op, basis, own, last, stopped, kept, written, covered, next, bounds>>

Exchange == place' = [held EXCEPT !.shown = TRUE] /\ held' = place
(* The content the change was based on goes with the caller's knowledge, whatever happens next.    *)
Knowing == covered' = IF basis \in Data(place) THEN covered \cup {basis} ELSE covered

Swap ==
  /\ pc = "swap"
  /\ IF Has(place) THEN Exchange /\ pc' = "judge" /\ UNCHANGED stopped
                   ELSE held' = Nothing /\ End /\ UNCHANGED place
  /\ Knowing
  /\ UNCHANGED <<staged, found, op, basis, own, last, kept, written, next, bounds>>

Take ==
  /\ pc = "take"
  /\ IF Has(place) THEN held' = place /\ place' = Nothing /\ pc' = "judge" /\ UNCHANGED stopped
                   ELSE End /\ UNCHANGED <<place, held>>
  /\ Knowing
  /\ UNCHANGED <<staged, found, op, basis, own, last, kept, written, next, bounds>>

(* The held name now holds exactly what came off the path. *)
Release ==
  /\ pc = "judge" /\ held.kind = "file" /\ held.data = last
  /\ held' = Nothing /\ End
  /\ written' = IF op = "replace" THEN written \cup {own} ELSE written
  /\ UNCHANGED <<place, staged, found, op, basis, own, last, kept, covered, next, bounds>>
Keep ==
  /\ pc = "judge" /\ held.kind = "file" /\ held.data # last
  /\ kept' = kept \cup {held.data} /\ last' = held.data
  /\ UNCHANGED <<place, held, staged, found, pc, op, basis, own, stopped, written, covered, next, bounds>>
Undo ==
  /\ pc = "judge" /\ held.kind = "odd"
  /\ IF op = "replace" /\ Has(place)
     THEN Exchange /\ pc' = "undone" /\ UNCHANGED <<found, stopped>>
     ELSE PutBackOrShow /\ End
  /\ UNCHANGED <<staged, op, basis, own, last, kept, written, covered, next, bounds>>

(* What came back is omne's draft, which was at the path for a moment, or what somebody put there  *)
(* since. The second is dealt with as if a stop had left it.                                       *)
Undone ==
  /\ pc = "undone" /\ End
  /\ LET isOwn == held.from = own IN
     CASE isOwn /\ (~ByContent \/ held.data = own) ->
            held' = Nothing /\ UNCHANGED <<place, found, kept>>
       [] ~(isOwn /\ (~ByContent \/ held.data = own)) /\ held.kind = "file" -> SetAside
       [] ~isOwn /\ held.kind = "odd" -> PutBackOrShow /\ UNCHANGED kept
  /\ UNCHANGED <<staged, op, basis, own, last, written, covered, next, bounds>>

(* A stop leaves the names as they are. *)
Crash ==
  /\ crash < Crashes /\ pc # "idle" /\ crash' = crash + 1 /\ pc' = "idle" /\ stopped' = TRUE
  /\ UNCHANGED <<place, held, staged, found, op, basis, own, last, kept, written, covered, next,
                 changes, files, odds, inp, dels>>

Next == PutFile \/ PutOdd \/ Delete \/ WriteInto \/ Start \/ Clear \/ Leave \/ Stage \/ Check \/ Name
        \/ Swap \/ Take \/ Release \/ Keep \/ Undo \/ Undone \/ Crash
Spec == Init /\ [][Next]_vars

(* ---- properties ---- *)
(* What was written is at the path, or set aside, or beside it under a name people see, or was      *)
(* written over by one who had seen it. It may also wait under the held name for the next one.      *)
NothingLostSilently ==
  pc = "idle" => \A c \in written :
    \/ c \in Data(place) \/ c \in kept \/ c \in covered \/ \E t \in found : t.data = c
    \/ c \in Data(held)
(* Once omne has come to an end by itself, nothing is under its own two names. *)
NothingLeftHidden == pc = "idle" /\ ~stopped => ~Has(held) /\ ~Has(staged)
(* The name for drafts never holds what was at the path. *)
DraftNeverShown == ~staged.shown
(* A write never leaves the path empty, not when it is undone either. *)
WriteKeepsPath == [][op = "replace" /\ pc' # pc /\ Has(place) => Has(place')]_vars
=============================================================================
