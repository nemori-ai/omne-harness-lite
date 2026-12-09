---------------------------- MODULE EpochDeltas ----------------------------
(* What a session declares to the model and when that may change.

   The tool declarations and the system prompt are fixed for one epoch. An epoch starts with
   the session and with each compaction. Inside an epoch three things still change: the
   session adopts more tools (it never drops one), a condition of the session flips (a person
   can be asked, or cannot), and the model must learn both. They reach the model as notices
   appended to the history, written in the same step that fixes the request. They never edit
   the fixed layers. Whether a call may run is judged when the call arrives, from the facts of
   that moment, not from what was declared.

   Bugs names one defect at a time; each bad-*.cfg must end in a violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Tools,     \* every tool
  First,     \* the tools the session has adopted when it starts
  Conds,     \* the conditions of a session that may flip
  Needs,     \* per tool: the conditions a call of it needs
  MaxEpoch,
  Bugs

Bug(b) == b \in Bugs
Unsaid == {"unsaid"}

VARIABLES
  adopted,   \* tools the session has adopted
  held,      \* conditions that hold now
  fixed,     \* tools in the fixed layers of this epoch
  added,     \* tools the notices of this epoch added
  toldHeld,  \* the conditions the model was told last in this epoch, or Unsaid
  epoch,
  flying,    \* a request is out
  seen,      \* the tools the request in flight shows the model
  lastShown, \* the fixed layers of the request sent last, with its epoch
  moved,     \* two requests of one epoch had different fixed layers
  misled,    \* a request told the model a set of usable tools that was not the true one
  illegal    \* calls that ran although the facts of that moment did not allow them

vars == <<adopted, held, fixed, added, toldHeld, epoch, flying, seen, lastShown, moved, misled, illegal>>

Usable(set, conds) == {t \in set : Needs[t] \subseteq conds}

(* The fixed layers as they go on the wire. A defective sender cuts them by the conditions. *)
Shown == IF Bug("cut-by-conditions") THEN Usable(fixed, held) ELSE fixed

Adopt(t) ==
  /\ t \in Tools \ adopted
  /\ adopted' = adopted \cup {t}
  /\ fixed' = IF Bug("adopt-into-fixed") THEN fixed \cup {t} ELSE fixed
  /\ UNCHANGED <<held, added, toldHeld, epoch, flying, seen, lastShown, moved, misled, illegal>>

Flip(c) ==
  /\ held' = IF c \in held THEN held \ {c} ELSE held \cup {c}
  /\ UNCHANGED <<adopted, fixed, added, toldHeld, epoch, flying, seen, lastShown, moved, misled, illegal>>

(* A defective preparer writes the notices in a step of their own, ahead of the request. *)
TellAhead ==
  /\ Bug("split-prepare")
  /\ ~flying
  /\ added' = adopted \ fixed
  /\ toldHeld' = held
  /\ UNCHANGED <<adopted, held, fixed, epoch, flying, seen, lastShown, moved, misled, illegal>>

(* The request is fixed and sent. The notices that bring the model up to date are written in
   the same step. *)
Send ==
  /\ ~flying
  /\ LET fresh == ~Bug("skip-notice") /\ ~Bug("split-prepare")
         nowAdded == IF fresh THEN adopted \ fixed ELSE added
         nowHeld == IF fresh THEN held ELSE toldHeld
         shown == Shown
         told == IF nowHeld = Unsaid THEN shown \cup nowAdded ELSE Usable(shown \cup nowAdded, nowHeld)
     IN /\ added' = nowAdded
        /\ toldHeld' = nowHeld
        /\ seen' = fixed \cup nowAdded
        /\ moved' = (moved \/ (lastShown.epoch = epoch /\ lastShown.tools # shown))
        /\ misled' = (misled \/ told # Usable(adopted, held))
        /\ lastShown' = [epoch |-> epoch, tools |-> shown]
  /\ flying' = TRUE
  /\ UNCHANGED <<adopted, held, fixed, epoch, illegal>>

(* The model calls a tool it has seen. The call runs only if the facts of this moment allow it. *)
Call(t) ==
  /\ flying
  /\ t \in seen
  /\ LET allowed == t \in adopted /\ Needs[t] \subseteq held
         runs == IF Bug("trust-declaration") THEN TRUE ELSE allowed
     IN illegal' = IF runs /\ ~allowed THEN illegal + 1 ELSE illegal
  /\ UNCHANGED <<adopted, held, fixed, added, toldHeld, epoch, flying, seen, lastShown, moved, misled>>

Return ==
  /\ flying
  /\ flying' = FALSE
  /\ UNCHANGED <<adopted, held, fixed, added, toldHeld, epoch, seen, lastShown, moved, misled, illegal>>

(* A compaction is adopted: the next epoch takes everything adopted into its fixed layers. *)
Fold ==
  /\ ~flying
  /\ epoch < MaxEpoch
  /\ epoch' = epoch + 1
  /\ fixed' = adopted
  /\ added' = {}
  /\ toldHeld' = Unsaid
  /\ UNCHANGED <<adopted, held, flying, seen, lastShown, moved, misled, illegal>>

Init ==
  /\ adopted = First
  /\ held \in SUBSET Conds
  /\ fixed = First
  /\ added = {}
  /\ toldHeld = Unsaid
  /\ epoch = 1
  /\ flying = FALSE
  /\ seen = {}
  /\ lastShown = [epoch |-> 0, tools |-> {}]
  /\ moved = FALSE
  /\ misled = FALSE
  /\ illegal = 0

Next ==
  \/ \E t \in Tools : Adopt(t) \/ Call(t)
  \/ \E c \in Conds : Flip(c)
  \/ TellAhead \/ Send \/ Return \/ Fold

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ adopted \subseteq Tools
  /\ fixed \subseteq adopted
  /\ added \subseteq adopted
  /\ epoch \in 1..MaxEpoch
  /\ illegal \in Nat

(* Inside one epoch every request carries the same fixed layers. *)
FixedStaysPut == ~moved

(* Each request tells the model exactly the tools it may use at the moment the request is fixed. *)
ToldTheTruth == ~misled

(* No call runs against the facts of the moment it arrives. *)
NoIllegalRun == illegal = 0

(* The notices of an epoch never add a tool the fixed layers already hold. *)
NoDoubleDeclaration == added \cap fixed = {}

=============================================================================
