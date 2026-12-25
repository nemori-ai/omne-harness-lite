------------------------------ MODULE Telling ------------------------------
(* What one call did with files, and how that reaches the record of each instance and the session.               *)
(* The ledger of the call keeps the result, and with it, in one commit, that the record is owed being told.      *)
(* The host pays that debt from the ledger, in its own name; pushing the result is another thing.                *)
(*   A  is the instance at /w,  B  the one at /w/pkg inside it,  D  is /w/sub of A attached by itself.           *)
(*   File a is in /w, b in /w/pkg, s in /w/sub, o in none. A2 is what is attached at /w once A is given up.      *)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Bad, MaxCrash

Member == {"A", "B", "D"}
InstOf(r) == IF r = "D" THEN "A" ELSE r
Inst == {"A", "B"}
Place == Inst \cup {"A2"}
File == {"a", "b", "s", "o"}

VARIABLES
  members,    \* what the call was pinned to
  own,        \* the session itself takes the result (else a program or Tools does)
  exec,       \* live, gone (its process is), over, lost
  acted,      \* the one thing the call does was done
  truth,      \* what became of files: <<file, whose it was then, "sure" | "maybe" | "read">>
  seen,       \* in memory: what the host saw. [files, whole]
  touches,    \* durable, with the result
  shown,      \* a first result was made while it still ran: it was stopped, or left the foreground
  owed,       \* durable, in the commit that ends the run: "no", "touches", "unseen"
  told,       \* in memory: the instances told of what is owed
  recs, ids, gaps,   \* durable: the record of each instance; a gap says that something is missing
  heard,      \* durable: what the session knows it touched
  pushed,     \* what the consumer has: "none", "first", "last"
  access,     \* the tenant may still have the result pushed, and the ledger still takes the end of the run
  svc, keep,  \* the owner of the record is there; it can read how long a record is kept
  swapped,    \* A was given up and A2 attached in its place
  crashes
vars == <<members, own, exec, acted, truth, seen, touches, shown, owed, told, recs, ids, gaps, heard, pushed, access, svc, keep, swapped, crashes>>

Nothing == [files |-> {}, whole |-> TRUE]
Init == /\ members \in SUBSET Member \ {{}} /\ own \in BOOLEAN
        /\ exec = "live" /\ acted = FALSE /\ truth = {} /\ seen = Nothing /\ touches = Nothing /\ shown = FALSE
        /\ owed = "no" /\ told = {} /\ recs = [i \in Inst |-> <<>>] /\ ids = {} /\ gaps = [i \in Place |-> 0]
        /\ heard = {} /\ pushed = "none" /\ access = TRUE /\ svc = TRUE /\ keep = TRUE /\ swapped = FALSE /\ crashes = 0

Pinned == {InstOf(r) : r \in members}
In(i, f) == IF i = "A" THEN f /= "o" ELSE f = "b"
(* Whose a file is: of the pinned instance whose root is the deepest over it. *)
True(f) == IF In("B", f) /\ "B" \in Pinned THEN "B" ELSE IF In("A", f) /\ "A" \in Pinned THEN "A" ELSE "none"
Owner(f) == CASE Bad = "outermost" /\ In("A", f) /\ "A" \in Pinned -> "A"
              [] Bad = "owner-by-attached" /\ f = "a" /\ "A" \notin members -> "none"
              [] OTHER -> True(f)
Now(f) == IF True(f) = "A" /\ swapped THEN "A2" ELSE True(f)

(* ---- The run ---- *)
rest == <<members, own, touches, shown, owed, told, recs, ids, heard, pushed, access, svc, keep, swapped, crashes>>
Did(what, files, whole) ==
  /\ exec = "live" /\ ~acted /\ acted' = TRUE
  /\ truth' = {<<w[1], Now(w[1]), w[2]>> : w \in what}
  /\ seen' = [files |-> {<<Owner(t[1]), t[1], t[2]>> : t \in {u \in files : Owner(u[1]) /= "none"}},
              whole |-> whole \/ Bad = "drop-unsure"]
  (* A gap from before the file changed tells nobody that it did: its reader has read past it. *)
  /\ gaps' = [i \in Place |-> 0]
  /\ UNCHANGED <<exec, rest>>
Read(f) == Did({<<f, "read">>}, {<<f, "read">>}, TRUE)
Write(f) == \/ Did({<<f, "sure">>}, {<<f, "sure">>}, TRUE)
            \/ Did({<<f, "maybe">>}, {}, FALSE)                 \* the answer was: not known
            \/ Did({<<f, "sure">>}, {}, Bad = "cannot-place-means-none")   \* done, and where it lies was not told
Move(f, g) == \/ Did({<<f, "sure">>, <<g, "sure">>}, {<<f, "sure">>, <<g, "sure">>}, TRUE)
              \/ Did({<<f, "sure">>, <<g, "sure">>}, {<<f, "sure">>}, FALSE)   \* a directory into another instance
Act == \E f \in File : Read(f) \/ Write(f) \/ \E g \in File \ {f} : Move(f, g)

(* A stop, or the limit of the foreground: the caller gets a first result now, the run goes on. *)
Stop == /\ exec = "live" /\ ~shown /\ access /\ shown' = TRUE
        /\ owed' = IF Bad = "gap-at-first" THEN "unseen" ELSE owed
        /\ UNCHANGED <<members, own, exec, acted, truth, seen, touches, told, recs, ids, gaps, heard, pushed, access, svc, keep, swapped, crashes>>

Changes(t) == {x \in t.files : x[3] /= "read"}
(* The run ends in one commit: the result with its touches, and what is owed of them. *)
End == /\ exec = "live" /\ access /\ owed \in {"no", "unseen"} /\ exec' = "over"
       /\ touches' = seen /\ told' = {}
       /\ owed' = IF Changes(seen) = {} /\ seen.whole THEN owed ELSE "touches"
       /\ IF Bad = "tell-from-memory"
          THEN /\ recs' = [i \in Inst |-> LET fs == {x[2] : x \in {y \in Changes(seen) : y[1] = i}} IN
                                            IF svc /\ keep /\ fs /= {} THEN Append(recs[i], fs) ELSE recs[i]]
               /\ gaps' = [i \in Place |-> IF svc /\ ~seen.whole /\ i \in Pinned THEN gaps[i] + 1 ELSE gaps[i]]
          ELSE UNCHANGED <<recs, gaps>>
       /\ UNCHANGED <<members, own, acted, truth, seen, shown, ids, heard, pushed, access, svc, keep, swapped, crashes>>
Lose == /\ exec = "gone" /\ access /\ exec' = "lost" /\ told' = {}
        /\ owed' = IF Bad = "forget-lost" \/ (shown /\ Bad \in {"no-word-after-a-stop", "gap-at-first"}) THEN owed ELSE "unseen"
        /\ UNCHANGED <<members, own, acted, truth, seen, touches, shown, recs, ids, gaps, heard, pushed, access, svc, keep, swapped, crashes>>

(* ---- Paying the debt ---- *)
MayTell == owed /= "no" /\ svc /\ (Bad = "asks-the-standing-of-the-caller" => access) /\ Bad /= "tell-from-memory"
Mine(i) == IF owed = "touches" THEN {x[2] : x \in {y \in Changes(touches) : y[1] = i}} ELSE {}
Lacking == owed = "unseen" \/ ~touches.whole
Due == {<<"record", i>> : i \in {j \in Pinned : Mine(j) /= {}}} \cup (IF Lacking THEN {<<"gap", i>> : i \in Pinned} ELSE {})
IdOf(i) == IF Bad = "one-id" THEN "call" ELSE i
(* Whoever is attached in the place of an instance given up reads another record: there it leaves a gap. *)
Beside(i, n) == [p \in Place |-> gaps[p] + (IF p = i THEN n ELSE 0) + (IF p = "A2" /\ i = "A" /\ swapped /\ Bad /= "old-name-only" THEN 1 ELSE 0)]
Record(i) ==
  /\ MayTell /\ <<"record", i>> \in Due \ told
  /\ IF ~keep
     THEN /\ Bad = "record-leaves-a-gap" /\ gaps[i] < 3 /\ gaps' = Beside(i, 1) /\ UNCHANGED <<recs, ids, told>>
     ELSE /\ told' = told \cup {<<"record", i>>}
          /\ IF IdOf(i) \in ids /\ Bad /= "no-id"
             THEN UNCHANGED <<recs, ids, gaps>>
             ELSE recs' = [recs EXCEPT ![i] = Append(@, Mine(i))] /\ ids' = ids \cup {IdOf(i)} /\ gaps' = Beside(i, 0)
Gap(i) == /\ MayTell /\ <<"gap", i>> \in Due \ told
          /\ told' = told \cup {<<"gap", i>>} /\ gaps' = Beside(i, 1) /\ UNCHANGED <<recs, ids>>
Tell == /\ \E i \in Inst : Record(i) \/ Gap(i)
        /\ UNCHANGED <<members, own, exec, acted, truth, seen, touches, shown, owed, heard, pushed, access, svc, keep, swapped, crashes>>
Paid == /\ owed /= "no" /\ (Due \subseteq told \/ Bad = "tell-from-memory") /\ owed' = "no" /\ told' = {} /\ svc' = TRUE /\ keep' = TRUE
        /\ UNCHANGED <<members, own, exec, acted, truth, seen, touches, shown, recs, ids, gaps, heard, pushed, access, swapped, crashes>>

(* ---- Pushing the result: the session takes it itself, or is told of all of it before the consumer takes it ---- *)
Heard == IF ~own /\ Bad = "session-by-share"
         THEN {x \in touches.files : x[1] = "A" \/ {y \in touches.files : y[1] = "A"} = {}}   \* the second share has the id of the first
         ELSE touches.files
ReadyFirst == shown /\ exec \in {"live", "gone"} /\ pushed = "none"
ReadyLast == exec \in {"over", "lost"} /\ pushed /= "last"
MayPush == access /\ (Bad = "told-before-pushed" => owed = "no" /\ (shown /\ exec = "live" => svc))
PushFirst == /\ ReadyFirst /\ MayPush /\ pushed' = "first" /\ UNCHANGED heard
PushLast == /\ ReadyLast /\ MayPush /\ pushed' = "last" /\ heard' = heard \cup Heard
Push == /\ PushFirst \/ PushLast
        /\ UNCHANGED <<members, own, exec, acted, truth, seen, touches, shown, owed, told, recs, ids, gaps, access, svc, keep, swapped, crashes>>

(* ---- What happens around it ---- *)
all == <<members, own, acted, truth, touches, shown, owed, recs, ids, gaps, heard, pushed>>
Crash == /\ crashes < MaxCrash /\ crashes' = crashes + 1 /\ exec' = IF exec = "live" THEN "gone" ELSE exec
         /\ seen' = Nothing /\ told' = {} /\ UNCHANGED <<all, access, svc, keep, swapped>>
(* Whether the owner of the record is there is asked only while something is owed: only then does it move here. *)
Asks == owed /= "no" \/ Bad \in {"tell-from-memory", "told-before-pushed"}
World == \/ access' = ~access /\ UNCHANGED <<svc, keep, swapped>>
         \/ Asks /\ svc' = ~svc /\ UNCHANGED <<access, keep, swapped>>
         \/ Asks /\ keep' = ~keep /\ UNCHANGED <<access, svc, swapped>>
         \/ ~swapped /\ "A" \in Pinned /\ swapped' = TRUE /\ UNCHANGED <<access, svc, keep>>
Around == World /\ UNCHANGED <<all, exec, seen, told, crashes>>

Next == Act \/ Stop \/ End \/ Lose \/ Tell \/ Paid \/ Push \/ Crash \/ Around
Spec == Init /\ [][Next]_vars
Fair == Spec /\ WF_vars(End) /\ WF_vars(Lose) /\ WF_vars(Tell) /\ WF_vars(Paid) /\ WF_vars(Push)

(* ---- What has to hold ---- *)
Ended == exec \in {"over", "lost"}
Placed(t) == \E x \in touches.files : x[2] = t[1]
KeptOf(t) == \E i \in Inst : \E n \in 1..Len(recs[i]) : i = t[2] /\ t[1] \in recs[i][n]
(* Once the ledger has the end of the run, no change is without somebody who knows: a record, a gap, or the debt. *)
Remembered == Ended => \A t \in truth :
  t[2] /= "none" /\ t[3] /= "read" => owed /= "no" \/ KeptOf(t) \/ gaps[t[2]] > 0
(* What was seen and placed is told as it was, not only as something missing. *)
Exactly == (exec = "over" /\ owed = "no") => \A t \in truth : t[3] = "sure" /\ t[2] \in Inst /\ Placed(t) => KeptOf(t)
RightOwner == \A i \in Inst : \A n \in 1..Len(recs[i]) : \A f \in recs[i][n] : True(f) = i
Once == \A i \in Inst : Len(recs[i]) <= 1
(* A debt that has to be paid again leaves one more gap for each time the process went away, and no more. *)
FewGaps == \A p \in Place : gaps[p] <= 1 + crashes + (IF p = "A2" THEN 1 + crashes ELSE 0)
NoGapForNothing == (exec = "over" /\ truth = {}) => gaps = [p \in Place |-> 0]
SessionKnows == pushed = "last" /\ exec = "over" => touches.files \subseteq heard
(* Whether the call holds one of the places a host has for calls: while it does, another may find none left. *)
HoldsAPlace == ~Ended \/ pushed /= "last" \/ (Bad = "holds-its-place" /\ owed /= "no")
(* Neither a consumer nor another call that needs a place ever waits for the owner of the record. *)
NobodyWaits == /\ access /\ (ReadyFirst \/ ReadyLast) => ENABLED Push
               /\ Ended /\ pushed = "last" => ~HoldsAPlace
(* What is owed is paid once the owner of the record is there, whether or not the tenant may still do anything. *)
PaidAtLast == (<>[](svc /\ keep)) => []((owed /= "no") => <>(owed = "no"))

(* Witnesses: each has to be reached. *)
NoLateGap == ~(shown /\ exec = "lost" /\ owed = "no" /\ gaps["A"] > 0)
NoTwoRecords == ~(recs["A"] /= <<>> /\ recs["B"] /= <<>>)
NotWithoutStanding == ~(owed = "no" /\ recs["A"] /= <<>> /\ pushed = "none" /\ ~access)
=============================================================================
