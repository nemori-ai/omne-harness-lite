---------------------------- MODULE TenantWrites ----------------------------
(* One tenant under the daemon. Several worker processes serve it. The ledger of the storage service names the holder
   of the tenant unit; the holder can lose the unit (its lease is released, or its process falls) and another process
   claims it. The holder opens the tenant's governance as its provider: it is the writer. A commit of any process is
   fenced on the holder's epoch. Every process keeps views of the tenant's shared state (the assets it placed, the
   plugins it follows, the governance it reads). A view is the set of commits it shows: the committing process shows
   its own commit at once, a reread shows at least everything up to the position it knew of when it began.

   The storage service numbers the commits of the tenant and remembers which process made each. A notice of every
   commit reaches every process in order, some time later. A process ignores the notice of its own commit; the notice
   of another process's commit starts a reread. A process records the position its views are caught up to.

   A client calls with calls that name the tenant and no session; it makes one call at a time. A session run on
   SessionProc reads what its process shows, and writes through it; the client may be told of the run's writes
   through the session's stream. A read is two steps, as in the code: the check where the call arrives, then the
   answer; a process that passed its check answers even if the unit moved in between. Answering may itself commit
   (the read path keeps its own books).

   The rules under test:
     - ClaimIsWriter: the process that claims the unit is the writer at once, not at a later beat;
     - Fenced: a process that is not the holder commits a write fenced on the holder's epoch instead of refusing it;
     - Resync: the process that committed a write shows it at once in its own views;
     - Adopt: where a run starts, its process first catches its views up with the store;
     - Routing: where the door sends a tenant call first: "roundrobin" over the processes; "hash", one process fixed
       by a hash over the live ones, moved when they change; "holder", a hint that may be anything, and the gate of
       the process decides who answers;
     - Serve: who answers a tenant call where it arrives: "ledger", only the process the ledger names, else a
       redirect to it; "belief", a process that believes it holds, so one that lost the unit and has not noticed;
       "any", the process it arrived at;
     - ReadIndex: what the check reads from the store, and when the answer first rereads: "none", never;
       "position", when the store's position is past the recorded one; "foreign", when the last commit of another
       process is past the recorded one;
     - Record: the position a reread records when it ends: "before", one known before it began; "after", the
       store's position when it ends;
     - OwnAdvance: the notice of a process's own commit moves its recorded position;
     - Tokens: the client carries what it saw, and the answer first catches up to it;
     - ObserveRun: the client is told of the run's writes.

   Properties: no write is refused for want of a writer (NoLostWrite); no read shows less than what its reader wrote
   or saw before it asked (ReadYourWrites); no tenant call is answered by a process the ledger did not name at its
   check (SingleAnswerer); a process shows every commit up to the position it recorded (Recorded); an answer does not
   reread when every commit past the recorded position is the answering process's own (QuietOwn). Every bad-*.cfg
   drops one rule and must end in a violation. *)
EXTENDS Naturals, TLC

CONSTANTS Procs, SessionProc, None, ClaimIsWriter, Fenced, Resync, Adopt, Routing, Serve, ReadIndex, Record,
          OwnAdvance, ReadPathCommits, Tokens, ObserveRun, MaxV, MaxMoves

ASSUME SessionProc \in Procs /\ None \notin Procs
ASSUME ClaimIsWriter \in BOOLEAN /\ Fenced \in BOOLEAN /\ Resync \in BOOLEAN /\ Adopt \in BOOLEAN
ASSUME Routing \in {"roundrobin", "hash", "holder"} /\ Serve \in {"ledger", "belief", "any"}
ASSUME ReadIndex \in {"none", "position", "foreign"} /\ Record \in {"before", "after"}
ASSUME OwnAdvance \in BOOLEAN /\ ReadPathCommits \in BOOLEAN /\ Tokens \in BOOLEAN /\ ObserveRun \in BOOLEAN

VARIABLES store,      \* the commit position of the tenant's facts in the storage service
          by,         \* the process that made each commit
          seen,       \* the commits each process's views show
          pos,        \* the position each process recorded its views as caught up to
          heard,      \* how many notices reached each process
          going,      \* a reread a notice started is under way in the process
          snap,       \* the position that reread knew of when it began: the one of the notice that started it
          holder,     \* the process the ledger names as the holder of the tenant unit, or None
          writer,     \* the holder has opened the tenant's scope as the writer
          believes,   \* each process believes it holds the unit
          hashed,     \* the process the door's hash picks now
          clientSeen, \* the commits the client was told of
          runSeen,    \* the commits the session run wrote, or was handed with its input
          asked,      \* the read in flight: the process that passed its check, or None
          index,      \* the store's position its check read
          others,     \* the position of the last commit of another process its check read
          before,     \* what the client had seen when it asked
          moves,      \* how many times the unit or the hash moved
          lost,       \* a write was refused for want of a writer
          stale,      \* a read showed less than its reader had seen when it asked
          strange,    \* a tenant call was answered by a process the ledger did not name at its check
          costly      \* an answer reread although only its own process had committed since its record

views == <<seen, pos>>
tail == <<heard, going, snap>>
unit == <<holder, writer, believes, hashed, moves>>
read == <<asked, index, others, before>>
flags == <<lost, stale, strange, costly>>
vars == <<store, by, views, tail, unit, read, clientSeen, runSeen, flags>>

Max(a, b) == IF a > b THEN a ELSE b
Upto(n) == 1..n

(* The position of the last commit a process other than p made. *)
Foreign(p) == LET made == {k \in Upto(store) : by[k] # p}
              IN IF made = {} THEN 0 ELSE CHOOSE m \in made : \A k \in made : k <= m

Init == /\ store = 0 /\ by = [k \in Upto(MaxV) |-> None]
        /\ seen = [p \in Procs |-> {}] /\ pos = [p \in Procs |-> 0] /\ heard = [p \in Procs |-> 0]
        /\ going = [p \in Procs |-> FALSE] /\ snap = [p \in Procs |-> 0]
        /\ holder = None /\ writer = FALSE /\ believes = [p \in Procs |-> FALSE] /\ moves = 0
        /\ hashed \in (IF Routing = "hash" THEN Procs ELSE {SessionProc})
        /\ clientSeen = {} /\ runSeen = {} /\ asked = None /\ index = 0 /\ others = 0 /\ before = {}
        /\ lost = FALSE /\ stale = FALSE /\ strange = FALSE /\ costly = FALSE

(* Where the door sends a tenant call first. *)
Targets == CASE Routing = "roundrobin" -> Procs
             [] Routing = "hash"       -> {hashed}
             [] Routing = "holder"     -> Procs

(* Who answers a tenant call that arrived at p. *)
Answerer(p) == IF Routing # "holder" THEN p
               ELSE CASE Serve = "ledger" -> holder
                      [] Serve = "belief" -> IF believes[p] THEN p ELSE holder
                      [] Serve = "any"    -> p

(* A process claims the free unit, on a call or at a beat; it is the writer at once, or only at a later beat. *)
Claim == /\ holder = None
         /\ \E p \in Procs : /\ holder' = p
                             /\ believes' = IF Serve = "belief" THEN [believes EXCEPT ![p] = TRUE] ELSE believes
         /\ writer' = ClaimIsWriter
         /\ UNCHANGED <<store, by, views, tail, hashed, moves, read, clientSeen, runSeen, flags>>

Beat == /\ holder # None /\ ~writer /\ writer' = TRUE
        /\ UNCHANGED <<store, by, views, tail, holder, believes, hashed, moves, read, clientSeen, runSeen, flags>>

(* A write arrives at process q while there is a holder: committed while there is a writer, by the holder or fenced
   from q; else refused. *)
Committed(q) == writer /\ (q = holder \/ Fenced)
WriteAt(q) == /\ holder # None /\ store < MaxV
              /\ IF Committed(q)
                 THEN /\ store' = store + 1
                      /\ by' = [by EXCEPT ![store + 1] = q]
                      /\ seen' = IF Resync THEN [seen EXCEPT ![q] = @ \cup {store + 1}] ELSE seen
                      /\ lost' = lost
                 ELSE /\ lost' = TRUE /\ UNCHANGED <<store, by, seen>>

ClientWrite == /\ asked = None
               /\ \E p \in Targets : LET q == Answerer(p) IN
                    /\ WriteAt(q)
                    /\ clientSeen' = IF Committed(q) THEN clientSeen \cup {store + 1} ELSE clientSeen
                    /\ strange' = (strange \/ q # holder)
               /\ UNCHANGED <<pos, tail, unit, read, runSeen, stale, costly>>

RunWrite == /\ WriteAt(SessionProc)
            /\ runSeen' = IF Committed(SessionProc) THEN runSeen \cup {store + 1} ELSE runSeen
            /\ UNCHANGED <<pos, tail, unit, read, clientSeen, stale, strange, costly>>

(* The check of a read: the gate says who answers and reads the store's positions. *)
ReadCheck == /\ asked = None /\ holder # None
             /\ \E p \in Targets : LET q == Answerer(p) IN
                  /\ asked' = q
                  /\ index' = store
                  /\ others' = Foreign(q)
                  /\ before' = clientSeen
                  /\ strange' = (strange \/ q # holder)
             /\ UNCHANGED <<store, by, views, tail, unit, clientSeen, runSeen, lost, stale, costly>>

(* The answer of a read: a process whose record is behind what its check read first rereads, after the reread a
   notice started has ended. Answering may commit the read path's own books. *)
ReadAnswer ==
  /\ asked # None
  /\ LET q == asked
         behind == CASE ReadIndex = "none"     -> FALSE
                     [] ReadIndex = "position" -> pos[q] < index
                     [] ReadIndex = "foreign"  -> pos[q] < others
         caught == IF behind THEN seen[q] \cup Upto(store) ELSE seen[q]
         shown == IF Tokens THEN caught \cup before ELSE caught
         commits == ReadPathCommits /\ store < MaxV /\ holder # None /\ Committed(q)
     IN /\ behind => ~going[q]
        /\ seen' = [seen EXCEPT ![q] = IF commits /\ Resync THEN shown \cup {store + 1} ELSE shown]
        /\ pos' = [pos EXCEPT ![q] = IF behind THEN Max(@, index) ELSE @]
        /\ store' = IF commits THEN store + 1 ELSE store
        /\ by' = IF commits THEN [by EXCEPT ![store + 1] = q] ELSE by
        /\ stale' = (stale \/ ~(before \subseteq shown))
        /\ clientSeen' = clientSeen \cup shown
        /\ costly' = (costly \/ (behind /\ \A k \in (pos[q] + 1)..index : by[k] = q))
  /\ asked' = None /\ index' = 0 /\ others' = 0 /\ before' = {}
  /\ UNCHANGED <<tail, unit, runSeen, lost, strange>>

ObserveRunWrite == /\ ObserveRun /\ ~(runSeen \subseteq clientSeen)
                   /\ clientSeen' = clientSeen \cup runSeen
                   /\ UNCHANGED <<store, by, views, tail, unit, read, runSeen, flags>>

(* The next notice reaches a process. Its own commit starts nothing; another's starts a reread, once the reread
   under way has ended. *)
Notice ==
  \E p \in Procs :
    /\ heard[p] < store
    /\ LET k == heard[p] + 1 IN
         /\ heard' = [heard EXCEPT ![p] = k]
         /\ IF by[k] = p
            THEN /\ pos' = IF OwnAdvance THEN [pos EXCEPT ![p] = Max(@, k)] ELSE pos
                 /\ UNCHANGED <<going, snap>>
            ELSE /\ ~going[p]
                 /\ going' = [going EXCEPT ![p] = TRUE]
                 /\ snap' = [snap EXCEPT ![p] = k]
                 /\ pos' = pos
    /\ UNCHANGED <<store, by, seen, unit, read, clientSeen, runSeen, flags>>

(* The notices of a process broke off: it rereads everything and records no new position. *)
Resubscribed ==
  \E p \in Procs :
    /\ heard[p] < store /\ ~going[p]
    /\ heard' = [heard EXCEPT ![p] = store]
    /\ seen' = [seen EXCEPT ![p] = @ \cup Upto(store)]
    /\ UNCHANGED <<store, by, pos, going, snap, unit, read, clientSeen, runSeen, flags>>

RereadEnds ==
  \E p \in Procs :
    /\ going[p]
    /\ seen' = [seen EXCEPT ![p] = @ \cup Upto(snap[p])]
    /\ pos' = [pos EXCEPT ![p] = Max(@, IF Record = "before" THEN snap[p] ELSE store)]
    /\ going' = [going EXCEPT ![p] = FALSE]
    /\ snap' = [snap EXCEPT ![p] = 0]
    /\ UNCHANGED <<store, by, heard, unit, read, clientSeen, runSeen, flags>>

(* The client sends the run an input; where the run starts, its process adopts what is current: with Adopt it first
   catches up with the store. *)
RunStart == /\ runSeen' = runSeen \cup clientSeen
            /\ seen' = IF Adopt THEN [seen EXCEPT ![SessionProc] = @ \cup Upto(store)] ELSE seen
            /\ UNCHANGED <<store, by, pos, tail, unit, read, clientSeen, flags>>

RunRead == /\ stale' = (stale \/ ~(runSeen \subseteq seen[SessionProc]))
           /\ UNCHANGED <<store, by, views, tail, unit, read, clientSeen, runSeen, lost, strange, costly>>

(* The holder loses its lease while it keeps running; it still believes it holds until it notices. *)
Release == /\ holder # None /\ moves < MaxMoves
           /\ holder' = None /\ moves' = moves + 1
           /\ UNCHANGED <<store, by, views, tail, writer, believes, hashed, read, clientSeen, runSeen, flags>>

(* A process falls and starts again: the ledger frees what it held, its views open afresh from the store with no
   recorded position, its notices start from now, and a read it was answering is lost. *)
Fall == /\ moves < MaxMoves
        /\ \E p \in Procs :
             /\ holder' = IF holder = p THEN None ELSE holder
             /\ believes' = [believes EXCEPT ![p] = FALSE]
             /\ seen' = [seen EXCEPT ![p] = Upto(store)]
             /\ pos' = [pos EXCEPT ![p] = 0]
             /\ heard' = [heard EXCEPT ![p] = store]
             /\ going' = [going EXCEPT ![p] = FALSE]
             /\ snap' = [snap EXCEPT ![p] = 0]
             /\ asked' = IF asked = p THEN None ELSE asked
             /\ index' = IF asked = p THEN 0 ELSE index
             /\ others' = IF asked = p THEN 0 ELSE others
             /\ before' = IF asked = p THEN {} ELSE before
        /\ moves' = moves + 1
        /\ UNCHANGED <<store, by, writer, hashed, clientSeen, runSeen, flags>>

(* The live processes change and the door's hash moves with them. *)
Rehash == /\ Routing = "hash" /\ moves < MaxMoves
          /\ \E p \in Procs \ {hashed} : hashed' = p
          /\ moves' = moves + 1
          /\ UNCHANGED <<store, by, views, tail, holder, writer, believes, read, clientSeen, runSeen, flags>>

Forget == \E p \in Procs : /\ believes[p] /\ holder # p
                           /\ believes' = [believes EXCEPT ![p] = FALSE]
                           /\ UNCHANGED <<store, by, views, tail, holder, writer, hashed, moves, read, clientSeen,
                                          runSeen, flags>>

Next == Claim \/ Beat \/ ClientWrite \/ RunWrite \/ ReadCheck \/ ReadAnswer \/ ObserveRunWrite \/ Notice
        \/ Resubscribed \/ RereadEnds \/ RunStart \/ RunRead \/ Release \/ Fall \/ Rehash \/ Forget

Spec == Init /\ [][Next]_vars

(* The processes that are not the session's are alike. *)
Alike == Permutations(Procs \ {SessionProc})

NoLostWrite == ~lost
ReadYourWrites == ~stale
SingleAnswerer == ~strange
Recorded == \A p \in Procs : Upto(pos[p]) \subseteq seen[p]
QuietOwn == ~costly
=============================================================================
