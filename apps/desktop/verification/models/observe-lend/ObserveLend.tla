---- MODULE ObserveLend ----
EXTENDS Naturals, FiniteSets

CONSTANTS Lends, MaxGen, MaxShots, SkipGeneration, FrameBeforeMark, PageResumesAny

VARIABLES st, by, gen, marked, inflight, delivered, overruled

vars == <<st, by, gen, marked, inflight, delivered, overruled>>

States == {"none", "choosing", "watching", "paused", "ended"}
Live == {"choosing", "watching", "paused"}
Shot == [lend : Lends, gen : 0..MaxGen, clean : BOOLEAN]
Delivery == [lend : Lends, marked : BOOLEAN, clean : BOOLEAN]

TypeOK ==
  /\ st \in [Lends -> States]
  /\ by \in [Lends -> {"nobody", "person", "page"}]
  /\ gen \in [Lends -> 0..MaxGen]
  /\ marked \in [Lends -> BOOLEAN]
  /\ inflight \subseteq Shot
  /\ delivered \subseteq Delivery
  /\ overruled \in BOOLEAN

Init ==
  /\ st = [l \in Lends |-> "none"]
  /\ by = [l \in Lends |-> "nobody"]
  /\ gen = [l \in Lends |-> 0]
  /\ marked = [l \in Lends |-> FALSE]
  /\ inflight = {}
  /\ delivered = {}
  /\ overruled = FALSE

Taint(ls) == {IF s.lend \in ls THEN [s EXCEPT !.clean = FALSE] ELSE s : s \in inflight}

Ask(l) ==
  /\ st[l] = "none"
  /\ st' = [st EXCEPT ![l] = "choosing"]
  /\ UNCHANGED <<by, gen, marked, inflight, delivered, overruled>>

Pick(l) ==
  /\ st[l] = "choosing"
  /\ st' = [st EXCEPT ![l] = "watching"]
  /\ marked' = [marked EXCEPT ![l] = ~FrameBeforeMark]
  /\ UNCHANGED <<by, gen, inflight, delivered, overruled>>

Mark(l) ==
  /\ FrameBeforeMark
  /\ st[l] = "watching"
  /\ ~marked[l]
  /\ marked' = [marked EXCEPT ![l] = TRUE]
  /\ UNCHANGED <<st, by, gen, inflight, delivered, overruled>>

Dispatch(l) ==
  /\ st[l] = "watching"
  /\ Cardinality({s \in inflight : s.lend = l}) < MaxShots
  /\ inflight' = inflight \cup {[lend |-> l, gen |-> gen[l], clean |-> TRUE]}
  /\ UNCHANGED <<st, by, gen, marked, delivered, overruled>>

Return(s) ==
  /\ s \in inflight
  /\ inflight' = inflight \ {s}
  /\ delivered' =
       IF st[s.lend] = "watching" /\ (SkipGeneration \/ s.gen = gen[s.lend])
       THEN delivered \cup {[lend |-> s.lend, marked |-> marked[s.lend], clean |-> s.clean]}
       ELSE delivered
  /\ UNCHANGED <<st, by, gen, marked, overruled>>

Pause(l, who) ==
  /\ st[l] = "watching"
  /\ gen[l] < MaxGen
  /\ st' = [st EXCEPT ![l] = "paused"]
  /\ by' = [by EXCEPT ![l] = who]
  /\ gen' = [gen EXCEPT ![l] = @ + 1]
  /\ inflight' = Taint({l})
  /\ UNCHANGED <<marked, delivered, overruled>>

PersonTakesPause(l) ==
  /\ st[l] = "paused"
  /\ by[l] = "page"
  /\ by' = [by EXCEPT ![l] = "person"]
  /\ UNCHANGED <<st, gen, marked, inflight, delivered, overruled>>

Resume(l, who) ==
  /\ st[l] = "paused"
  /\ gen[l] < MaxGen
  /\ who = "person" \/ by[l] = "page" \/ PageResumesAny
  /\ st' = [st EXCEPT ![l] = "watching"]
  /\ by' = [by EXCEPT ![l] = "nobody"]
  /\ gen' = [gen EXCEPT ![l] = @ + 1]
  /\ overruled' = (overruled \/ (who = "page" /\ by[l] = "person"))
  /\ UNCHANGED <<marked, inflight, delivered>>

End(l) ==
  /\ st[l] \in Live
  /\ st' = [st EXCEPT ![l] = "ended"]
  /\ by' = [by EXCEPT ![l] = "nobody"]
  /\ marked' = [marked EXCEPT ![l] = FALSE]
  /\ inflight' = Taint({l})
  /\ UNCHANGED <<gen, delivered, overruled>>

PageGone ==
  /\ \E l \in Lends : st[l] \in Live
  /\ st' = [l \in Lends |-> IF st[l] \in Live THEN "ended" ELSE st[l]]
  /\ by' = [l \in Lends |-> "nobody"]
  /\ marked' = [l \in Lends |-> FALSE]
  /\ inflight' = Taint({l \in Lends : st[l] \in Live})
  /\ UNCHANGED <<gen, delivered, overruled>>

Next ==
  \/ \E l \in Lends :
       \/ Ask(l) \/ Pick(l) \/ Mark(l) \/ Dispatch(l) \/ End(l) \/ PersonTakesPause(l)
       \/ \E who \in {"person", "page"} : Pause(l, who) \/ Resume(l, who)
  \/ \E s \in inflight : Return(s)
  \/ PageGone

Spec == Init /\ [][Next]_vars

MarkedWhenDelivered == \A d \in delivered : d.marked
OnlyWatchedTime == \A d \in delivered : d.clean
MarkOnlyWhileLent == \A l \in Lends : marked[l] => st[l] \in {"watching", "paused"}
PersonPauseHolds == ~overruled
NeverDelivered == delivered = {}
====
