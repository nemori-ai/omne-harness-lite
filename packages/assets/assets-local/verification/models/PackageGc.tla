---- MODULE PackageGc ----
EXTENDS Naturals, FiniteSets

\* One version directory of one content, several processes. Publishers pin, look, swap in and
\* commit; scanners take an unrecorded directory out of sight, read the pins, read the record,
\* then put it back or remove it. Processes die at any step; a publisher that died leaves its
\* pin until the same slot starts again and clears its own staging area. A directory taken out
\* of sight gets a name no earlier one had: a scanner judges the very entry whose pins it read.

CONSTANTS Publishers, Scanners, Bug, MaxCrashes, MaxMoves, None

VARIABLES final, trash, record, pin, ppc, rpc, entry, sawPin, sawRec, crashes, purged, moves

vars == <<final, trash, record, pin, ppc, rpc, entry, sawPin, sawRec, crashes, purged, moves>>

Bugs ==
  {"none", "record-before-pins", "no-move", "look-before-pin", "unpin-before-commit", "reuse-names"}

ASSUME Bug \in Bugs

PublisherStates ==
  {"idle", "pinned", "sawThere", "sawAbsent", "reuse", "stage", "tocommit", "committed", "done", "dead"}
ScannerStates == {"idle", "listed", "cand", "moved", "pinsRead", "recRead", "decide"}
InPlace == 0
Names == (1..MaxMoves) \cup Scanners

TypeOK ==
  /\ final \in BOOLEAN
  /\ trash \subseteq Names
  /\ record \in BOOLEAN
  /\ pin \in [Publishers -> BOOLEAN]
  /\ ppc \in [Publishers -> PublisherStates]
  /\ rpc \in [Scanners -> ScannerStates]
  /\ entry \in [Scanners -> Names \cup {None, InPlace}]
  /\ sawPin \in [Scanners -> BOOLEAN]
  /\ sawRec \in [Scanners -> BOOLEAN]
  /\ crashes \in 0..MaxCrashes
  /\ purged \in BOOLEAN
  /\ moves \in 0..MaxMoves

Init ==
  /\ final = FALSE
  /\ trash = {}
  /\ record = FALSE
  /\ pin = [p \in Publishers |-> FALSE]
  /\ ppc = [p \in Publishers |-> "idle"]
  /\ rpc = [r \in Scanners |-> "idle"]
  /\ entry = [r \in Scanners |-> None]
  /\ sawPin = [r \in Scanners |-> FALSE]
  /\ sawRec = [r \in Scanners |-> FALSE]
  /\ crashes = 0
  /\ purged = FALSE
  /\ moves = 0

scanner == <<rpc, entry, sawPin, sawRec>>

\* ---- a publish ----

Pin(p) ==
  /\ IF Bug = "look-before-pin" THEN ppc[p] \in {"sawThere", "sawAbsent"} ELSE ppc[p] = "idle"
  /\ pin' = [pin EXCEPT ![p] = TRUE]
  /\ ppc' = [ppc EXCEPT ![p] =
       IF Bug # "look-before-pin" THEN "pinned"
       ELSE IF ppc[p] = "sawThere" THEN "reuse" ELSE "stage"]
  /\ UNCHANGED <<final, trash, record, scanner, crashes, purged, moves>>

Look(p) ==
  /\ ppc[p] = (IF Bug = "look-before-pin" THEN "idle" ELSE "pinned")
  /\ ppc' = [ppc EXCEPT ![p] =
       IF Bug = "look-before-pin"
       THEN (IF final THEN "sawThere" ELSE "sawAbsent")
       ELSE (IF final THEN "reuse" ELSE "stage")]
  /\ UNCHANGED <<final, trash, record, pin, scanner, crashes, purged, moves>>

\* The staging of the old order is gone once the directory is in place.
released(p) == IF Bug = "unpin-before-commit" THEN [pin EXCEPT ![p] = FALSE] ELSE pin

SwapIn(p) ==
  /\ ppc[p] = "stage"
  /\ final' = TRUE
  /\ pin' = released(p)
  /\ ppc' = [ppc EXCEPT ![p] = "tocommit"]
  /\ UNCHANGED <<trash, record, scanner, crashes, purged, moves>>

Reuse(p) ==
  /\ ppc[p] = "reuse"
  /\ pin' = released(p)
  /\ ppc' = [ppc EXCEPT ![p] = "tocommit"]
  /\ UNCHANGED <<final, trash, record, scanner, crashes, purged, moves>>

Commit(p) ==
  /\ ppc[p] = "tocommit"
  /\ record' = TRUE
  /\ ppc' = [ppc EXCEPT ![p] = "committed"]
  /\ UNCHANGED <<final, trash, pin, scanner, crashes, purged, moves>>

\* A conflict or a refusal: nothing is recorded, and what was swapped in stays as an orphan.
Refused(p) ==
  /\ ppc[p] = "tocommit"
  /\ ppc' = [ppc EXCEPT ![p] = "committed"]
  /\ UNCHANGED <<final, trash, record, pin, scanner, crashes, purged, moves>>

\* A scan that died may have left the directory out of sight: a publish that was recorded swaps it in again.
Mend(p) ==
  /\ ppc[p] = "committed"
  /\ record
  /\ ~final
  /\ final' = TRUE
  /\ UNCHANGED <<trash, record, pin, ppc, scanner, crashes, purged, moves>>

Unpin(p) ==
  /\ ppc[p] = "committed"
  /\ pin' = [pin EXCEPT ![p] = FALSE]
  /\ ppc' = [ppc EXCEPT ![p] = "done"]
  /\ UNCHANGED <<final, trash, record, scanner, crashes, purged, moves>>

Again(p) ==
  /\ ppc[p] = "done"
  /\ ppc' = [ppc EXCEPT ![p] = "idle"]
  /\ UNCHANGED <<final, trash, record, pin, scanner, crashes, purged, moves>>

PublisherDies(p) ==
  /\ ppc[p] \notin {"idle", "done", "dead"}
  /\ crashes < MaxCrashes
  /\ crashes' = crashes + 1
  /\ ppc' = [ppc EXCEPT ![p] = "dead"]
  /\ UNCHANGED <<final, trash, record, pin, scanner, purged, moves>>

\* The same slot starts again: it clears its own staging area, pins included.
SlotStarts(p) ==
  /\ ppc[p] = "dead"
  /\ pin' = [pin EXCEPT ![p] = FALSE]
  /\ ppc' = [ppc EXCEPT ![p] = "idle"]
  /\ UNCHANGED <<final, trash, record, scanner, crashes, purged, moves>>

\* ---- a scan ----

List(r) ==
  /\ rpc[r] = "idle"
  /\ final
  /\ rpc' = [rpc EXCEPT ![r] = "listed"]
  /\ UNCHANGED <<final, trash, record, pin, ppc, entry, sawPin, sawRec, crashes, purged, moves>>

FirstRead(r) ==
  /\ rpc[r] = "listed"
  /\ rpc' = [rpc EXCEPT ![r] = IF record THEN "idle" ELSE "cand"]
  /\ UNCHANGED <<final, trash, record, pin, ppc, entry, sawPin, sawRec, crashes, purged, moves>>

named(r) == IF Bug = "reuse-names" THEN r ELSE moves + 1

Move(r) ==
  /\ rpc[r] = "cand"
  /\ IF Bug = "no-move"
     THEN /\ entry' = [entry EXCEPT ![r] = InPlace]
          /\ rpc' = [rpc EXCEPT ![r] = "moved"]
          /\ UNCHANGED <<final, trash, moves>>
     ELSE IF final /\ moves < MaxMoves
          THEN /\ final' = FALSE
               /\ moves' = moves + 1
               /\ trash' = trash \cup {named(r)}
               /\ entry' = [entry EXCEPT ![r] = named(r)]
               /\ rpc' = [rpc EXCEPT ![r] = "moved"]
          ELSE /\ rpc' = [rpc EXCEPT ![r] = "idle"]
               /\ UNCHANGED <<final, trash, entry, moves>>
  /\ UNCHANGED <<record, pin, ppc, sawPin, sawRec, crashes, purged>>

\* What an earlier scan, or another one, left out of sight is judged by the same rule.
Adopt(r, e) ==
  /\ rpc[r] = "idle"
  /\ e \in trash
  /\ entry' = [entry EXCEPT ![r] = e]
  /\ rpc' = [rpc EXCEPT ![r] = "moved"]
  /\ UNCHANGED <<final, trash, record, pin, ppc, sawPin, sawRec, crashes, purged, moves>>

ReadPins(r) ==
  /\ rpc[r] = (IF Bug = "record-before-pins" THEN "recRead" ELSE "moved")
  /\ sawPin' = [sawPin EXCEPT ![r] = \E p \in Publishers : pin[p]]
  /\ rpc' = [rpc EXCEPT ![r] = IF Bug = "record-before-pins" THEN "decide" ELSE "pinsRead"]
  /\ UNCHANGED <<final, trash, record, pin, ppc, entry, sawRec, crashes, purged, moves>>

ReadRecord(r) ==
  /\ rpc[r] = (IF Bug = "record-before-pins" THEN "moved" ELSE "pinsRead")
  /\ sawRec' = [sawRec EXCEPT ![r] = record]
  /\ rpc' = [rpc EXCEPT ![r] = IF Bug = "record-before-pins" THEN "recRead" ELSE "decide"]
  /\ UNCHANGED <<final, trash, record, pin, ppc, entry, sawPin, crashes, purged, moves>>

Decide(r) ==
  /\ rpc[r] = "decide"
  /\ LET keep == sawPin[r] \/ sawRec[r]
         held == entry[r] \in trash
     IN IF entry[r] = InPlace
        THEN /\ final' = (final /\ keep)
             /\ purged' = (purged \/ (final /\ ~keep))
             /\ UNCHANGED trash
        ELSE /\ final' = (final \/ (keep /\ held))
             /\ trash' = trash \ {entry[r]}
             /\ purged' = (purged \/ (held /\ ~keep))
  /\ rpc' = [rpc EXCEPT ![r] = "idle"]
  /\ entry' = [entry EXCEPT ![r] = None]
  /\ UNCHANGED <<record, pin, ppc, sawPin, sawRec, crashes, moves>>

ScannerDies(r) ==
  /\ rpc[r] # "idle"
  /\ crashes < MaxCrashes
  /\ crashes' = crashes + 1
  /\ rpc' = [rpc EXCEPT ![r] = "idle"]
  /\ entry' = [entry EXCEPT ![r] = None]
  /\ UNCHANGED <<final, trash, record, pin, ppc, sawPin, sawRec, purged, moves>>

Next ==
  \/ \E p \in Publishers :
       Pin(p) \/ Look(p) \/ SwapIn(p) \/ Reuse(p) \/ Commit(p) \/ Refused(p) \/ Mend(p) \/ Unpin(p)
       \/ Again(p) \/ PublisherDies(p) \/ SlotStarts(p)
  \/ \E r \in Scanners :
       List(r) \/ FirstRead(r) \/ Move(r) \/ ReadPins(r) \/ ReadRecord(r) \/ Decide(r)
       \/ ScannerDies(r) \/ (\E e \in Names : Adopt(r, e))

Spec == Init /\ [][Next]_vars

\* A recorded version has its directory: in place, or out of sight and not yet judged.
RecordedKept == record => (final \/ trash # {})

\* Not a property of the design: it fails, which shows that orphans are in fact removed.
NothingRemoved == ~purged

====
