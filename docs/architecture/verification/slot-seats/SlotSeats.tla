---------------------------- MODULE SlotSeats ----------------------------
(* The worker slots of one storage provider, when more transaction domains want a writer than there are slots.
   A domain is out or has a seat. An operation holds its domain while it runs. A domain with no seat that wants to
   run waits in a queue.

   The rules under test:
     - MinStay: a domain that came back Backs times in a row, each within MinStay of being taken back, keeps its
       seat this many ticks;
     - Yield = "mark": when a domain waits and no seat is free, a seat with no operation under way whose domain
       does not keep coming back so is marked leaving at once, the one used least lately first; with none such, the seat used least lately is marked once it has stayed MinStay (one with an
       operation under way counts as used now). A marked seat starts no new operation, and gives its seat up when
       the one under way ends. Yield = "idle" takes back only a seat with no operation under way;
     - Pay = "spend": a seat that keeps coming back, with no operation under way, may be marked before it has stayed MinStay
       for one credit. There are at most Slots credits, all there at the start, and Refill come back each tick, so
       that a round of Slots comes back in MinStay: the pace at which seats that stay MinStay are taken anyway;
     - Order = "fifo": a freed seat goes to the domain that has waited longest.

   Properties: the seats in use never exceed the slots (Within); domains that came back Backs times in a row, each
   within Quantum ticks, are taken back again so no more often than one round of Slots and what came back since allow (RateBound), which is what keeps the
   provider from reopening a domain on every operation; a waiting domain gets a seat in the end (Served). Every bad-*.cfg drops one rule and must end in a violation. *)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Domains, Slots, MinStay, Quantum, Backs, Keeps, Yield, Order, Pay, Refill, MaxTicks

ASSUME /\ Yield \in {"mark", "idle"} /\ Order \in {"fifo", "any"}
       /\ Pay \in {"spend", "free", "never"} /\ Refill \in Nat
       /\ Slots \in Nat \ {0} /\ Quantum \in Nat \ {0}
       /\ Backs \in Nat \ {0} /\ Keeps \in BOOLEAN

VARIABLES seated,   \* the domain has a seat
          held,     \* an operation of the domain is under way
          stay,     \* ticks the domain has had its seat, counted up to MinStay
          leaving,  \* the domain was told to give its seat up
          queue,    \* the domains waiting for a seat, longest first
          recent,   \* the seated domains, used least lately first
          gap,      \* ticks since the domain was last taken back, counted up to Horizon (never: Horizon)
          back,     \* how often in a row the domain came back within Quantum of being taken back, counted to Backs
          credit,   \* how many seats that keep coming back may still be taken before MinStay
          bounces,  \* how often a domain that came back Backs times in a row was taken back again within Quantum
                    \* ticks, counted past the bound by one
          ticks

vars == <<seated, held, stay, leaving, queue, recent, gap, back, credit, bounces, ticks>>

In == {d \in Domains : seated[d]}
Waiting == {queue[i] : i \in 1..Len(queue)}
Full == Cardinality(In) >= Slots
Min(a, b) == IF a < b THEN a ELSE b
Horizon == IF MinStay > Quantum THEN MinStay ELSE Quantum

Allowed == Slots + Refill * MaxTicks

Init == /\ seated = [d \in Domains |-> FALSE] /\ held = [d \in Domains |-> FALSE]
        /\ stay = [d \in Domains |-> 0] /\ leaving = [d \in Domains |-> FALSE]
        /\ queue = <<>> /\ recent = <<>> /\ ticks = 0
        /\ gap = [d \in Domains |-> Horizon] /\ back = [d \in Domains |-> 0]
        /\ credit = Slots /\ bounces = 0

Want(d) == /\ ~seated[d] /\ d \notin Waiting /\ queue' = Append(queue, d)
           /\ UNCHANGED <<seated, held, stay, leaving, recent, gap, back, credit, bounces, ticks>>

Drop(s, i) == [j \in 1..(Len(s) - 1) |-> IF j < i THEN s[j] ELSE s[j + 1]]
Without(i) == Drop(queue, i)
Pos(d) == CHOOSE i \in 1..Len(recent) : recent[i] = d
Unlisted(d) == Drop(recent, Pos(d))

Grant == /\ queue # <<>> /\ ~Full
         /\ \E i \in 1..Len(queue) :
              /\ Order = "fifo" => i = 1
              /\ seated' = [seated EXCEPT ![queue[i]] = TRUE]
              /\ stay' = [stay EXCEPT ![queue[i]] = 0]
              /\ queue' = Without(i)
              /\ recent' = Append(recent, queue[i])
              /\ back' = [back EXCEPT ![queue[i]] =
                                      IF gap[queue[i]] < Quantum THEN Min(@ + 1, Backs) ELSE 0]
         /\ UNCHANGED <<held, leaving, gap, credit, bounces, ticks>>

Stayed(d) == seated[d] /\ stay[d] >= MinStay

\* The seat used least lately: the first idle one in recent; with every seat held, one that has stayed longest.
Coldest(d) == IF \E e \in In : ~held[e]
              THEN \E i \in 1..Len(recent) : /\ recent[i] = d /\ ~held[d]
                                             /\ \A j \in 1..(i - 1) : held[recent[j]]
              ELSE seated[d] /\ \A e \in In : stay[e] <= stay[d]

\* The domain keeps coming back: its seat keeps MinStay. Keeps = FALSE never takes it so.
Kept(d) == Keeps /\ MinStay > 0 /\ back[d] >= Backs

\* A seat with no operation under way that keeps no MinStay: it may go at once.
Loose(d) == seated[d] /\ ~held[d] /\ ~Kept(d)
LoosestCold(d) == \E i \in 1..Len(recent) : /\ recent[i] = d /\ Loose(d)
                                          /\ \A j \in 1..(i - 1) : ~Loose(recent[j])

\* A seat that keeps coming back may go before MinStay only idle, and only for a credit.
Early(d) == ~held[d] /\ (Pay = "free" \/ (Pay = "spend" /\ credit > 0))

Mark == /\ Yield = "mark" /\ queue # <<>> /\ Full /\ \A d \in Domains : ~leaving[d]
        /\ LET loose == \E e \in In : Loose(e) IN
           \E d \in Domains : /\ IF loose THEN LoosestCold(d) ELSE Coldest(d) /\ (Stayed(d) \/ Early(d))
                              /\ leaving' = [leaving EXCEPT ![d] = TRUE]
                              /\ credit' = IF loose \/ Stayed(d) \/ Pay # "spend" THEN credit ELSE credit - 1
        /\ UNCHANGED <<seated, held, stay, queue, recent, gap, back, bounces, ticks>>

Use(d) == /\ seated[d] /\ ~held[d] /\ ~leaving[d] /\ held' = [held EXCEPT ![d] = TRUE]
          /\ UNCHANGED <<seated, stay, leaving, queue, recent, gap, back, credit, bounces, ticks>>

Done(d) == /\ held[d] /\ held' = [held EXCEPT ![d] = FALSE]
           /\ recent' = Append(Unlisted(d), d)
           /\ UNCHANGED <<seated, stay, leaving, queue, gap, back, credit, bounces, ticks>>

TakeBack(d) == /\ seated[d] /\ ~held[d]
               /\ IF Yield = "mark" THEN leaving[d] ELSE queue # <<>> /\ Full /\ (Stayed(d) \/ ~Kept(d))
               /\ seated' = [seated EXCEPT ![d] = FALSE] /\ leaving' = [leaving EXCEPT ![d] = FALSE]
               /\ stay' = [stay EXCEPT ![d] = 0]
               /\ recent' = Unlisted(d)
               /\ bounces' = IF gap[d] < Quantum /\ back[d] >= Backs THEN Min(bounces + 1, Allowed + 1) ELSE bounces
               /\ gap' = [gap EXCEPT ![d] = 0]
               /\ UNCHANGED <<held, queue, back, credit, ticks>>

Tick == /\ ticks' = Min(ticks + 1, MaxTicks)
        /\ stay' = [d \in Domains |-> IF seated[d] THEN Min(stay[d] + 1, MinStay) ELSE 0]
        /\ gap' = [d \in Domains |-> Min(gap[d] + 1, Horizon)]
        /\ credit' = Min(credit + Refill, Slots)
        /\ UNCHANGED <<seated, held, leaving, queue, recent, back, bounces>>

Next == \/ \E d \in Domains : Want(d) \/ Use(d) \/ Done(d) \/ TakeBack(d)
        \/ Grant \/ Mark \/ Tick

Fairness == /\ WF_vars(Tick) /\ WF_vars(Grant) /\ WF_vars(Mark)
            /\ \A d \in Domains : WF_vars(Done(d)) /\ WF_vars(TakeBack(d))

Spec == Init /\ [][Next]_vars /\ Fairness

\* The domains are alike. Only for a configuration that checks no liveness.
Alike == Permutations(Domains)

Within == Cardinality(In) <= Slots
RateBound == ticks < MaxTicks => bounces <= Slots + Refill * ticks
Served == \A d \in Domains : (d \in Waiting) ~> seated[d]
=============================================================================
