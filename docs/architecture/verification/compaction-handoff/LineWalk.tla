------------------------------- MODULE LineWalk -------------------------------
(* One input that is sent along a line, and nothing else: which segments handed off, which know the input, where
   an attempt stands. CompactionHandoff maps every token it sends to this module and TLC checks the mapping
   there (live.cfg). Here the first states are ALL the states that satisfy the invariant, reached or not, so one
   step from each of them shows that the invariant is inductive on a line of this length. *)
EXTENDS Naturals

CONSTANTS Length,      \* the segments are 1..Length, in the order of the line
          From,        \* the segment the input is addressed to
          RecallFirst  \* a segment that knows the input says so before it says who goes on with the work

VARIABLES gone,        \* 0..Length: the first so many segments have handed off
          known,       \* SUBSET 1..Length: they accepted the input, whatever became of it there
          at           \* 0..Length: the segment an attempt has come to; 0: it begins again
walk == <<gone, known, at>>

TypeOK == gone \in 0..Length /\ known \in SUBSET (From..Length) /\ at \in {0} \cup From..Length

NothingBehind ==
  \A s \in known \cup ({at} \ {0}) : \A r \in From..(s - 1) : r <= gone /\ r \notin known

AcceptedOnce == \A s, r \in known : s = r

Place == IF at = 0 THEN From ELSE at

HandOff == gone < Length /\ gone' = gone + 1 /\ UNCHANGED <<known, at>>
Hop == /\ Place <= gone /\ Place < Length /\ (RecallFirst => Place \notin known)
       /\ at' = Place + 1 /\ UNCHANGED <<gone, known>>
Accept == /\ Place > gone /\ Place \notin known
          /\ known' = known \cup {Place} /\ at' = Place /\ UNCHANGED gone
(* Told an end, not yet, or nothing: the attempt stands where it came to or is over. *)
Pause == at' \in {0, Place} /\ UNCHANGED <<gone, known>>

Next == HandOff \/ Hop \/ Accept \/ Pause
Moves == Next \/ UNCHANGED walk

Start == gone = 0 /\ known = {} /\ at = 0
Spec == Start /\ [][Next]_walk

AnyState == TypeOK /\ NothingBehind
Inductive == AnyState /\ [][Next]_walk
==============================================================================
