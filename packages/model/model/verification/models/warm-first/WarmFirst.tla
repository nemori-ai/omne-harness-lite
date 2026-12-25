---------------------------- MODULE WarmFirst ----------------------------
(* Several requests that begin alike start at about the same time: the first requests of
   sub-sessions made in one step, or questions asked together on one opening. The upstream
   makes an entry readable only when the response of the request that writes it has started.
   So a request that begins earlier writes the whole beginning again.

   The gate lets one request go first and holds the others of its key until a response of one
   that is out starts. When all that are out failed, one held takes their place. Each time the
   wait limit runs out one more goes, not all: a second write costs more than a wait. The key
   is the beginning the request says will come again. Requests with different beginnings may
   share all that a coarser key would tell of them, so the model has beginnings of its own.
   Bugs names one defect at a time; each bad-*.cfg must end in a violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Members,     \* the requests of one tenant to one receiver
  Beginnings,  \* the beginnings they have
  WaitLimit,   \* ticks until one more held request goes
  MaxTime,
  MayFail,     \* TRUE when a request may fail before its response starts
  MayHang,     \* TRUE when a request that went first may never start its response
  Bugs

Bug(b) == b \in Bugs

VARIABLES
  begins,    \* per member: its beginning
  state,     \* per member: new | held | sent | started | failed | gone
  first,     \* members that went with nobody of their key out
  readable,  \* the beginnings the upstream has a readable entry of
  warm,      \* the keys the gate believes warm
  turn,      \* per key: the tick its wait limit counts from
  cold,      \* per beginning: requests that wrote it whole
  excused,   \* per beginning: failures, and wait limits that ran out
  now

vars == <<begins, state, first, readable, warm, turn, cold, excused, now>>

States == {"new", "held", "sent", "started", "failed", "gone"}

(* A gate that keys on the system alone takes all these beginnings for one. *)
Key(m) == IF Bug("short-key") THEN "one" ELSE begins[m]
Keys == Beginnings \cup {"one"}
In(k, s) == {m \in Members : Key(m) = k /\ state[m] = s}

TypeOK ==
  /\ begins \in [Members -> Beginnings]
  /\ state \in [Members -> States]
  /\ first \subseteq Members
  /\ readable \subseteq Beginnings
  /\ warm \subseteq Keys
  /\ turn \in [Keys -> 0..MaxTime]
  /\ cold \in [Beginnings -> 0..Cardinality(Members)]
  /\ excused \in [Beginnings -> Nat]
  /\ now \in 0..MaxTime

(* What a set of requests that go now writes: each whose beginning is not readable writes it. *)
Written(set, able) ==
  [b \in Beginnings |-> cold[b] + IF b \in able THEN 0 ELSE Cardinality({m \in set : begins[m] = b})]
Sent(set) == [m \in Members |-> IF m \in set THEN "sent" ELSE state[m]]

(* The clock of the model stops at MaxTime: a request arrives while every wait limit can still run out. *)
Room == now + (Cardinality(Members) - 1) * WaitLimit <= MaxTime

Arrive(m) ==
  /\ state[m] = "new"
  /\ Room
  /\ IF Key(m) \in warm \/ In(Key(m), "sent") = {} \/ Bug("no-gate")
     THEN /\ state' = Sent({m})
          /\ cold' = Written({m}, readable)
          /\ first' = IF In(Key(m), "sent") = {} THEN first \cup {m} ELSE first
          /\ UNCHANGED turn
     ELSE /\ state' = [state EXCEPT ![m] = "held"]
          /\ turn' = IF In(Key(m), "held") = {} THEN [turn EXCEPT ![Key(m)] = now] ELSE turn
          /\ UNCHANGED <<cold, first>>
  /\ UNCHANGED <<begins, readable, warm, excused, now>>

(* The response of a request starts: the entry it wrote is readable, and all held of its key go. *)
Start(m) ==
  /\ state[m] = "sent"
  /\ ~(MayHang /\ m \in first /\ Bug("leader-hangs"))
  /\ readable' = readable \cup {begins[m]}
  /\ warm' = warm \cup {Key(m)}
  /\ LET freed == In(Key(m), "held")
     IN /\ state' = [Sent(freed) EXCEPT ![m] = "started"]
        /\ cold' = Written(freed, readable')
  /\ UNCHANGED <<begins, first, turn, excused, now>>

(* A defective gate lets the held requests go as soon as the first one is on the wire. *)
EarlyRelease ==
  /\ Bug("release-on-send")
  /\ \E k \in Keys :
       /\ In(k, "sent") # {} /\ In(k, "held") # {}
       /\ state' = Sent(In(k, "held"))
       /\ cold' = Written(In(k, "held"), readable)
  /\ UNCHANGED <<begins, first, readable, warm, turn, excused, now>>

(* A request fails before its response starts. When no other of its key is out, one held takes its place. *)
Fail(m) ==
  /\ MayFail
  /\ state[m] = "sent"
  /\ excused' = [excused EXCEPT ![begins[m]] = @ + 1]
  /\ LET held == In(Key(m), "held")
         alone == In(Key(m), "sent") = {m}
     IN IF alone /\ held # {} /\ ~Bug("no-promote")
        THEN \E n \in held :
               /\ state' = [Sent({n}) EXCEPT ![m] = "failed"]
               /\ cold' = Written({n}, readable)
               /\ turn' = [turn EXCEPT ![Key(m)] = now]
        ELSE /\ state' = [state EXCEPT ![m] = "failed"]
             /\ UNCHANGED <<cold, turn>>
  /\ UNCHANGED <<begins, first, readable, warm, now>>

Due(k) == In(k, "held") # {} /\ now >= turn[k] + WaitLimit

(* The wait limit of a key runs out: one more goes, and the limit counts anew for the rest. *)
Over(k) ==
  /\ ~Bug("no-wait-limit")
  /\ Due(k)
  /\ \E n \in In(k, "held") :
       LET going == IF Bug("all-at-limit") THEN In(k, "held") ELSE {n}
       IN /\ state' = Sent(going)
          /\ cold' = Written(going, readable)
          /\ excused' = [excused EXCEPT ![begins[n]] = @ + 1]
  /\ turn' = [turn EXCEPT ![k] = now]
  /\ UNCHANGED <<begins, first, readable, warm, now>>

(* The caller withdraws a held request. *)
Withdraw(m) ==
  /\ state[m] = "held"
  /\ state' = [state EXCEPT ![m] = "gone"]
  /\ UNCHANGED <<begins, first, readable, warm, turn, cold, excused, now>>

Tick ==
  /\ now < MaxTime
  \* Time does not pass a wait limit that is due: the limit fires first.
  /\ Bug("no-wait-limit") \/ \A k \in Keys : ~Due(k)
  /\ now' = now + 1
  /\ UNCHANGED <<begins, state, first, readable, warm, turn, cold, excused>>

Init ==
  /\ begins \in [Members -> Beginnings]
  /\ state = [m \in Members |-> "new"]
  /\ first = {}
  /\ readable = {}
  /\ warm = {}
  /\ turn = [k \in Keys |-> 0]
  /\ cold = [b \in Beginnings |-> 0]
  /\ excused = [b \in Beginnings |-> 0]
  /\ now = 0

Next ==
  \/ \E m \in Members : Arrive(m) \/ Start(m) \/ Fail(m) \/ Withdraw(m)
  \/ \E k \in Keys : Over(k)
  \/ EarlyRelease
  \/ Tick

Fairness ==
  /\ \A m \in Members : WF_vars(Arrive(m)) /\ WF_vars(Start(m))
  /\ \A k \in Keys : WF_vars(Over(k))
  /\ WF_vars(Tick)

Spec == Init /\ [][Next]_vars /\ Fairness

(* A beginning is written once, and once more for each failure and each wait limit that ran out. *)
ColdBounded == \A b \in Beginnings : cold[b] <= 1 + excused[b]

(* A held request never stays held: it goes, or the caller withdraws it. *)
NobodyStuck == \A m \in Members : (state[m] = "held") ~> (state[m] # "held")

(* While a beginning is neither readable nor excused, one request of it at most is on the wire. *)
OneAtATime ==
  \A b \in Beginnings :
    b \notin readable /\ excused[b] = 0 =>
      Cardinality({m \in Members : begins[m] = b /\ state[m] = "sent"}) <= 1

=============================================================================
