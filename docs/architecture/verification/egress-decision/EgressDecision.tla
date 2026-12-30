---------------------------- MODULE EgressDecision ----------------------------
(* One sandboxed environment, the connections its processes open, and who may let each of them through.

   Every connection leaves by one proxy. The proxy keeps a table, one entry for each destination of the call that
   holds the environment. A destination without an entry is asked about: the proxy holds the connection and puts one
   question to the guard of that call. Only an answer to that question, for that call, opens the destination.
   The call that starts it may bring destinations that were ruled open for it before; they are not asked about.
   A call may end while processes it left stay: the environment is then kept by nobody who can answer. A terminal is
   taken up by the next call, which starts with an empty table.

   Rules under test:
     AnswerNamesCall     an answer counts only for the call it was asked for;
     LostMeansShut       a guard that cannot answer lets nothing through;
     KeptAsksNobody      while no call holds the environment, a new destination is refused;
     RecordFirst         a connection is written down before its first byte passes;
     HoldIsBounded       a held connection is refused when its time is up;
     OneQuestion         connections to one destination share the question that is out;
     BroughtIsRuled      what a call brings along was ruled open for it, by the same authority. *)
EXTENDS Naturals, FiniteSets

CONSTANTS AnswerNamesCall, LostMeansShut, KeptAsksNobody, RecordFirst, HoldIsBounded, OneQuestion, BroughtIsRuled,
          Dests, Conns, MaxCalls

VARIABLES holder,       \* "call": a call holds the environment; "kept": only processes it left; "gone"
          call,         \* the number of the call that holds it, or held it last
          table,        \* what the proxy knows of each destination for that call
          asks,         \* questions the guard has not answered yet, as <<call, destination, connection>>
          ruled,        \* what the authority said, as <<call, destination>>; only "open" is kept
          conn, dest, under,   \* a connection: its state, where to, and the call it was let through for
          log, proxy, openedKept, askedTwice

vars == <<holder, call, table, asks, ruled, conn, dest, under, log, proxy, openedKept, askedTwice>>
Calls == 1..MaxCalls
Empty == [d \in Dests |-> "none"]
Brought(ds) == [d \in Dests |-> IF d \in ds THEN "open" ELSE "none"]

Init == /\ holder = "call" /\ call = 1 /\ asks = {}
        /\ \E ds \in SUBSET Dests :
             table = Brought(ds) /\ ruled = IF BroughtIsRuled THEN {<<1, d>> : d \in ds} ELSE {}
        /\ conn = [k \in Conns |-> "new"] /\ dest \in [Conns -> Dests] /\ under = [k \in Conns |-> 0]
        /\ log = {} /\ proxy = "up" /\ openedKept = FALSE /\ askedTwice = FALSE

Held(d) == {k \in Conns : conn[k] = "held" /\ dest[k] = d}
Up == proxy \in {"up", "back"}
Live == Up /\ holder # "gone"
MayAsk == holder = "call" \/ ~KeptAsksNobody

(* Lets connections through, or refuses them; `written` says whether they are in the record by then. *)
Through(ks) == /\ conn' = [k \in Conns |-> IF k \in ks THEN "through" ELSE conn[k]]
               /\ under' = [k \in Conns |-> IF k \in ks THEN call ELSE under[k]]
               /\ log' = IF RecordFirst THEN log \cup ks ELSE log
Refuse(ks) == /\ conn' = [k \in Conns |-> IF k \in ks THEN "ended" ELSE conn[k]]
              /\ log' = log \cup ks /\ UNCHANGED under

Dial(k) ==
  /\ Live /\ conn[k] = "new"
  /\ LET d == dest[k] IN
     \/ /\ table[d] = "open" /\ Through({k}) /\ UNCHANGED <<table, asks, askedTwice>>
     \/ /\ table[d] = "shut" /\ Refuse({k}) /\ UNCHANGED <<table, asks, askedTwice>>
     \/ /\ table[d] = "none" /\ ~MayAsk /\ Refuse({k}) /\ UNCHANGED <<table, asks, askedTwice>>
     \/ /\ table[d] = "asking" /\ OneQuestion
        /\ conn' = [conn EXCEPT ![k] = "held"] /\ UNCHANGED <<under, log, table, asks, askedTwice>>
     \/ /\ (table[d] = "none" /\ MayAsk) \/ (table[d] = "asking" /\ ~OneQuestion)
        /\ conn' = [conn EXCEPT ![k] = "held"] /\ table' = [table EXCEPT ![d] = "asking"]
        /\ asks' = asks \cup {<<call, d, k>>}
        /\ askedTwice' = (askedTwice \/ \E a \in asks : a[1] = call /\ a[2] = d)
        /\ UNCHANGED <<under, log>>
  /\ UNCHANGED <<holder, call, ruled, dest, proxy, openedKept>>

(* An answer that was not asked for this call, or that comes when nobody holds the environment, changes nothing. *)
Counts(a) == /\ Live /\ table[a[2]] = "asking"
             /\ (AnswerNamesCall => a[1] = call)
             /\ (holder = "call" \/ ~KeptAsksNobody)

RulesOpen(a) ==
  /\ a \in asks /\ asks' = asks \ {a} /\ ruled' = ruled \cup {<<a[1], a[2]>>}
  /\ IF Counts(a)
       THEN /\ table' = [table EXCEPT ![a[2]] = "open"] /\ Through(Held(a[2]))
            /\ openedKept' = (openedKept \/ holder = "kept")
       ELSE UNCHANGED <<table, conn, under, log, openedKept>>
  /\ UNCHANGED <<holder, call, dest, proxy, askedTwice>>

RulesShut(a) ==
  /\ a \in asks /\ asks' = asks \ {a}
  /\ IF Counts(a) THEN /\ table' = [table EXCEPT ![a[2]] = "shut"] /\ Refuse(Held(a[2]))
                  ELSE UNCHANGED <<table, conn, under, log>>
  /\ UNCHANGED <<holder, call, ruled, dest, proxy, openedKept, askedTwice>>

(* The guard threw, or what it rests on cannot be read. The next connection may ask again. *)
GuardLost(a) ==
  /\ a \in asks /\ asks' = asks \ {a}
  /\ IF ~Counts(a) THEN UNCHANGED <<table, conn, under, log>>
     ELSE IF LostMeansShut
            THEN table' = [table EXCEPT ![a[2]] = "none"] /\ Refuse(Held(a[2]))
            ELSE table' = [table EXCEPT ![a[2]] = "open"] /\ Through(Held(a[2]))
  /\ UNCHANGED <<holder, call, ruled, dest, proxy, openedKept, askedTwice>>

TimeIsUp(k) == /\ HoldIsBounded /\ conn[k] = "held" /\ Refuse({k})
               /\ UNCHANGED <<holder, call, table, asks, ruled, dest, proxy, openedKept, askedTwice>>
Writes(k) == /\ conn[k] = "through" /\ k \notin log /\ log' = log \cup {k}
             /\ UNCHANGED <<holder, call, table, asks, ruled, conn, dest, under, proxy, openedKept, askedTwice>>
Closes(k) == /\ conn[k] = "through" /\ conn' = [conn EXCEPT ![k] = "ended"]
             /\ UNCHANGED <<holder, call, table, asks, ruled, dest, under, log, proxy, openedKept, askedTwice>>

(* The call ends and processes stay. What it was told stays; what is still out is given up with it. *)
CallEnds == /\ holder = "call" /\ holder' = "kept"
            /\ table' = IF KeptAsksNobody THEN [d \in Dests |-> IF table[d] = "asking" THEN "none" ELSE table[d]] ELSE table
            /\ IF KeptAsksNobody /\ Up
                 THEN Refuse({k \in Conns : conn[k] = "held"}) ELSE UNCHANGED <<conn, under, log>>
            /\ UNCHANGED <<call, asks, ruled, dest, proxy, openedKept, askedTwice>>
NextCall == /\ holder = "kept" /\ call < MaxCalls /\ holder' = "call" /\ call' = call + 1
            /\ table' = Empty
            /\ UNCHANGED <<asks, ruled, conn, dest, under, log, proxy, openedKept, askedTwice>>
AllEnd == conn' = [k \in Conns |-> IF conn[k] \in {"held", "through"} THEN "ended" ELSE conn[k]]
EnvironmentEnds == /\ holder # "gone" /\ holder' = "gone" /\ AllEnd
                   /\ UNCHANGED <<call, table, asks, ruled, dest, under, log, proxy, openedKept, askedTwice>>
(* Another proxy takes the doors of the environments that are still there, and knows nothing. *)
ProxyDies == /\ proxy = "up" /\ proxy' = "down" /\ AllEnd /\ table' = Empty
             /\ UNCHANGED <<holder, call, asks, ruled, dest, under, log, openedKept, askedTwice>>
ProxyBack == /\ proxy = "down" /\ proxy' = "back" /\ asks' = {}
             /\ UNCHANGED <<holder, call, table, ruled, conn, dest, under, log, openedKept, askedTwice>>

Next == \/ \E k \in Conns : Dial(k) \/ TimeIsUp(k) \/ Writes(k) \/ Closes(k)
        \/ \E a \in asks : RulesOpen(a) \/ RulesShut(a) \/ GuardLost(a)
        \/ CallEnds \/ NextCall \/ EnvironmentEnds \/ ProxyDies \/ ProxyBack

Fair == \A k \in Conns : WF_vars(TimeIsUp(k))
Spec == Init /\ [][Next]_vars /\ Fair

NothingWithoutAnswer == \A k \in Conns : conn[k] = "through" => <<under[k], dest[k]>> \in ruled
WrittenBeforeItPasses == \A k \in Conns : conn[k] = "through" => k \in log
NothingNewWhenKept == ~openedKept
AskedOnce == ~askedTwice
GoneIsQuiet == (holder = "gone" \/ proxy = "down") => \A k \in Conns : conn[k] \notin {"held", "through"}
NobodyWaitsForever == \A k \in Conns : (conn[k] = "held") ~> (conn[k] # "held")
=============================================================================
