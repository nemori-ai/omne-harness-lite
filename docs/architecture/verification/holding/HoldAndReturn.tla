--------------------------- MODULE HoldAndReturn ---------------------------
(* What a process holds for a piece of work: an entry in a table that outlives
   the work, and a listener on a signal that outlives it. The rules are those
   of 「进程替工作持有的东西」:
     - the entry goes once the work is over and nobody may ask about it again;
     - it goes whole: the record and what the record had reach of;
     - asking twice for the same thing finds the same entry;
     - a wait takes its listener off however it ends, also when whoever waited
       left in the middle.
   Works come and go while the process lives, so whatever one of them leaves
   behind adds up. Each Bad* constant breaks one rule the way it was broken. *)
EXTENDS Naturals, FiniteSets
CONSTANTS Works,
          BadNoWayOut,          \* the table is only ever added to
          BadConditionNeverHolds, \* the return asks for a trace of the work that its end already removed
          BadOtherCopy,         \* the end is told to another copy of the table than the one that holds
          BadKeyEachTime,       \* the key is a new object at every ask, so the same thing is entered again
          BadOnlyTheRecord,     \* the record goes, what it had reach of stays
          BadListenerLeft,      \* a wait that ended leaves its listener on the signal
          BadLeftMidWait,       \* whoever waited leaves, and nobody ends the wait
          BadReturnedEarly      \* the entry goes while somebody may still ask

VARIABLES phase,    \* of each work: "new", "running", "over"
          owes,     \* works whose result is not confirmed: a repeated ask may still come
          listed,   \* works under way that the bookkeeping of the table lists
          told,     \* works whose end the table was told of, not yet dealt with
          held,     \* entries: [work, key, part]
          waits,    \* works a wait of which has a listener on the signal of the process
          ended,    \* waits that are over, whose listener is about to go
          lost      \* a repeated ask found nothing
vars == <<phase, owes, listed, told, held, waits, ended, lost>>

Keys == 1..2
Parts == {"record", "reach"}
Entry(w, k) == {[work |-> w, key |-> k, part |-> p] : p \in Parts}
Of(w) == {e \in held : e.work = w}

Init == /\ phase = [w \in Works |-> "new"] /\ owes = {} /\ listed = {} /\ told = {}
        /\ held = {} /\ waits = {} /\ ended = {} /\ lost = FALSE

Begin(w) == /\ phase[w] = "new" /\ phase' = [phase EXCEPT ![w] = "running"]
            /\ owes' = owes \cup {w} /\ listed' = listed \cup {w}
            /\ held' = held \cup Entry(w, 1)
            /\ UNCHANGED <<told, waits, ended, lost>>

\* The work asks for the same thing again.
Again(w) == /\ phase[w] = "running"
            /\ held' = held \cup Entry(w, IF BadKeyEachTime THEN 2 ELSE 1)
            /\ UNCHANGED <<phase, owes, listed, told, waits, ended, lost>>

Wait(w) == /\ phase[w] = "running" /\ w \notin waits /\ waits' = waits \cup {w}
           /\ UNCHANGED <<phase, owes, listed, told, held, ended, lost>>

WaitEnds(w) == /\ phase[w] = "running" /\ w \in waits \ ended /\ ended' = ended \cup {w}
               /\ UNCHANGED <<phase, owes, listed, told, held, waits, lost>>

TakesOff(w) == /\ w \in ended /\ ended' = ended \ {w}
               /\ waits' = IF BadListenerLeft THEN waits ELSE waits \ {w}
               /\ UNCHANGED <<phase, owes, listed, told, held, lost>>

\* Done, failed, cancelled or left: a wait under way ends with the work.
End(w) == /\ phase[w] = "running" /\ phase' = [phase EXCEPT ![w] = "over"]
          /\ listed' = listed \ {w} /\ told' = told \cup {w}
          /\ ended' = IF BadLeftMidWait THEN ended ELSE ended \cup (waits \cap {w})
          /\ UNCHANGED <<owes, held, waits, lost>>

Ask(w) == /\ phase[w] = "over" /\ w \in owes /\ lost' = (lost \/ Of(w) = {})
          /\ UNCHANGED <<phase, owes, listed, told, held, waits, ended>>
Confirm(w) == /\ phase[w] = "over" /\ w \in owes /\ owes' = owes \ {w}
              /\ UNCHANGED <<phase, listed, told, held, waits, ended, lost>>

MayGo(w) == /\ w \in told /\ (w \notin owes \/ BadReturnedEarly)
            /\ ~BadNoWayOut /\ (BadConditionNeverHolds => w \in listed)
Return(w) == /\ MayGo(w) /\ told' = told \ {w}
             /\ held' = CASE BadOtherCopy -> held
                          [] BadOnlyTheRecord -> held \ {e \in Of(w) : e.part = "record"}
                          [] BadKeyEachTime -> held \ Entry(w, 1)
                          [] OTHER -> held \ Of(w)
             /\ UNCHANGED <<phase, owes, listed, waits, ended, lost>>

Step(w) == Begin(w) \/ Again(w) \/ Wait(w) \/ WaitEnds(w) \/ TakesOff(w)
           \/ End(w) \/ Ask(w) \/ Confirm(w) \/ Return(w)
Next == \E w \in Works : Step(w)
Spec == /\ Init /\ [][Next]_vars
        /\ \A w \in Works : /\ WF_vars(Begin(w)) /\ WF_vars(TakesOff(w)) /\ WF_vars(End(w))
                            /\ WF_vars(Confirm(w)) /\ WF_vars(Return(w))

TypeOK == /\ phase \in [Works -> {"new", "running", "over"}] /\ owes \subseteq Works
          /\ listed \subseteq Works /\ told \subseteq Works /\ waits \subseteq Works
          /\ ended \subseteq waits /\ lost \in BOOLEAN
          /\ held \subseteq [work : Works, key : Keys, part : Parts]
\* Everything held has somebody it is held for: what is held follows the work under way, not the work done.
Accounted == /\ \A e \in held : phase[e.work] = "running" \/ e.work \in told
             /\ \A w \in waits : phase[w] = "running" \/ w \in ended
\* A repeated ask that may still come finds its answer.
StillAnswered == ~lost
\* With the work over, nothing of it stays.
LetsGo == <>[](held = {} /\ waits = {})

NeverHeldAfterEnd == \A e \in held : phase[e.work] = "running"
NeverLeftMidWait == \A w \in waits : phase[w] = "running"
=============================================================================
