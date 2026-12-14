---------------------------- MODULE SlotSeats ----------------------------
(* The worker slots of one storage provider, when more transaction domains want a writer than there are slots.
   A domain is out or has a seat. An operation holds its domain while it runs. A domain with no seat that wants to
   run waits in a queue.

   The rules under test:
     - MinStay: a seat is not taken back before the domain has had it for this many ticks;
     - Yield = "mark": when a domain waits and no seat is free, the domain that has stayed longest (and at least
       MinStay) is marked leaving: it starts no new operation, and gives its seat up when the one under way ends.
       Yield = "idle" takes a seat back only from a domain found with no operation under way;
     - Order = "fifo": a freed seat goes to the domain that has waited longest.

   Properties: the seats in use never exceed the slots (Within); seats are taken back no faster than Slots per
   Quantum ticks (RateBound), which is what keeps the provider from reopening a domain on every operation; a waiting
   domain gets a seat in the end (Served). Every bad-*.cfg drops one rule and must end in a violation. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Domains, Slots, MinStay, Quantum, Yield, Order, MaxTicks, MaxTaken

ASSUME /\ Yield \in {"mark", "idle"} /\ Order \in {"fifo", "any"}
       /\ Slots \in Nat \ {0} /\ Quantum \in Nat \ {0}

VARIABLES seated,   \* the domain has a seat
          held,     \* an operation of the domain is under way
          stay,     \* ticks the domain has had its seat, counted up to MinStay
          leaving,  \* the domain was told to give its seat up
          queue,    \* the domains waiting for a seat, longest first
          ticks, taken

vars == <<seated, held, stay, leaving, queue, ticks, taken>>

In == {d \in Domains : seated[d]}
Waiting == {queue[i] : i \in 1..Len(queue)}
Full == Cardinality(In) >= Slots
Min(a, b) == IF a < b THEN a ELSE b

Init == /\ seated = [d \in Domains |-> FALSE] /\ held = [d \in Domains |-> FALSE]
        /\ stay = [d \in Domains |-> 0] /\ leaving = [d \in Domains |-> FALSE]
        /\ queue = <<>> /\ ticks = 0 /\ taken = 0

Want(d) == /\ ~seated[d] /\ d \notin Waiting /\ queue' = Append(queue, d)
           /\ UNCHANGED <<seated, held, stay, leaving, ticks, taken>>

Without(i) == [j \in 1..(Len(queue) - 1) |-> IF j < i THEN queue[j] ELSE queue[j + 1]]

Grant == /\ queue # <<>> /\ ~Full
         /\ \E i \in 1..Len(queue) :
              /\ Order = "fifo" => i = 1
              /\ seated' = [seated EXCEPT ![queue[i]] = TRUE]
              /\ stay' = [stay EXCEPT ![queue[i]] = 0]
              /\ queue' = Without(i)
         /\ UNCHANGED <<held, leaving, ticks, taken>>

Stayed(d) == seated[d] /\ stay[d] >= MinStay

Mark == /\ Yield = "mark" /\ queue # <<>> /\ Full /\ \A d \in Domains : ~leaving[d]
        /\ \E d \in Domains : /\ Stayed(d) /\ \A e \in In : stay[e] <= stay[d]
                              /\ leaving' = [leaving EXCEPT ![d] = TRUE]
        /\ UNCHANGED <<seated, held, stay, queue, ticks, taken>>

Use(d) == /\ seated[d] /\ ~held[d] /\ ~leaving[d] /\ held' = [held EXCEPT ![d] = TRUE]
          /\ UNCHANGED <<seated, stay, leaving, queue, ticks, taken>>

Done(d) == /\ held[d] /\ held' = [held EXCEPT ![d] = FALSE]
           /\ UNCHANGED <<seated, stay, leaving, queue, ticks, taken>>

TakeBack(d) == /\ seated[d] /\ ~held[d]
               /\ IF Yield = "mark" THEN leaving[d] ELSE queue # <<>> /\ Full /\ Stayed(d)
               /\ seated' = [seated EXCEPT ![d] = FALSE] /\ leaving' = [leaving EXCEPT ![d] = FALSE]
               /\ stay' = [stay EXCEPT ![d] = 0]
               /\ taken' = Min(taken + 1, MaxTaken)
               /\ UNCHANGED <<held, queue, ticks>>

Tick == /\ ticks' = Min(ticks + 1, MaxTicks)
        /\ stay' = [d \in Domains |-> IF seated[d] THEN Min(stay[d] + 1, MinStay) ELSE 0]
        /\ UNCHANGED <<seated, held, leaving, queue, taken>>

Next == \/ \E d \in Domains : Want(d) \/ Use(d) \/ Done(d) \/ TakeBack(d)
        \/ Grant \/ Mark \/ Tick

Fairness == /\ WF_vars(Tick) /\ WF_vars(Grant) /\ WF_vars(Mark)
            /\ \A d \in Domains : WF_vars(Done(d)) /\ WF_vars(TakeBack(d))

Spec == Init /\ [][Next]_vars /\ Fairness

Within == Cardinality(In) <= Slots
RateBound == ticks < MaxTicks => taken * Quantum <= Slots * ticks
Served == \A d \in Domains : (d \in Waiting) ~> seated[d]
=============================================================================
