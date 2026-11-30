---- MODULE CallLife ----
\* The life of a call Agent hands to a callee (Agent SPEC "一次调用的一生", "取消与责任"): whatever the cancel, the
\* fault and the callee answer, every call reaches an end the execution can settle on, and closing starts no work.
EXTENDS Naturals, FiniteSets

CONSTANTS Calls, Bugs

BugNames == {"custody-intent", "writer-refuses-association", "rehand-closing"}
ASSUME Bugs \subseteq BugNames

VARIABLES
  callee,    \* what the callee holds of the call: "none" | "holding" | "settled" | "excluded"
  known,     \* what the record knows of it: "intent" | "associated"
  arrived,   \* its result is in the receiver
  duty,      \* the record's duty for it: "open" | "fed" | "custody" | "answered"
  stance,    \* "advancing" | "closing" (a cancel Session accepted, or a node fault)
  finished,  \* the record is finished
  rehanded   \* ghost: a call went to its callee again after the callee's authoritative no while closing

vars == <<callee, known, arrived, duty, stance, finished, rehanded>>

Init ==
  /\ callee = [c \in Calls |-> "none"]
  /\ known = [c \in Calls |-> "intent"]
  /\ arrived = [c \in Calls |-> FALSE]
  /\ duty = [c \in Calls |-> "open"]
  /\ stance = "advancing"
  /\ finished = FALSE
  /\ rehanded = FALSE

\* From a cancel or a node fault on, the execution only closes.
Close ==
  /\ stance = "advancing" /\ ~finished
  /\ stance' = "closing"
  /\ UNCHANGED <<callee, known, arrived, duty, finished, rehanded>>

\* After a cancel only what closes it lands; the callee's answer on an issued call is part of that (writer closesCancel).
Writes(k, c) ==
  IF stance = "closing" /\ "writer-refuses-association" \in Bugs
    THEN UNCHANGED known
    ELSE known' = [known EXCEPT ![c] = k]

\* An intent goes to Tool as it was, in either stance (Tool 139): taken or recognised, refused, or taken with its
\* acceptance not known (Tool answers a reference it may not have committed).
HandOver(c) ==
  /\ duty[c] = "open" /\ known[c] = "intent" /\ ~finished
  /\ \/ /\ callee[c] # "excluded"
        /\ callee' = [callee EXCEPT ![c] = IF @ = "none" THEN "holding" ELSE @]
        /\ Writes("associated", c)
        /\ UNCHANGED duty
     \/ /\ callee[c] = "none"
        /\ callee' = [callee EXCEPT ![c] = "excluded"]
        /\ duty' = [duty EXCEPT ![c] = "answered"]
        /\ UNCHANGED known
     \/ /\ callee[c] = "none"
        /\ Writes("associated", c)
        /\ UNCHANGED <<callee, duty>>
  /\ UNCHANGED <<arrived, stance, finished, rehanded>>

\* The drive asks about a call the record holds associated whose callee never took it: the answer is authoritative and
\* fences the call (Tool 276). Advancing hands it over again (Agent 117); closing takes the no as its answer.
Contact(c) ==
  /\ duty[c] = "open" /\ known[c] = "associated" /\ callee[c] \in {"none", "excluded"} /\ ~finished
  /\ IF stance = "advancing" \/ "rehand-closing" \in Bugs
       THEN /\ callee' = [callee EXCEPT ![c] = "holding"]
            /\ rehanded' = (rehanded \/ stance = "closing")
            /\ UNCHANGED duty
       ELSE /\ callee' = [callee EXCEPT ![c] = "excluded"]
            /\ duty' = [duty EXCEPT ![c] = "answered"]
            /\ UNCHANGED rehanded
  /\ UNCHANGED <<known, arrived, stance, finished>>

\* The callee's result comes in; the receiver takes it only for a call whose binding the record has.
Deliver(c) ==
  /\ callee[c] = "holding" /\ known[c] = "associated"
  /\ callee' = [callee EXCEPT ![c] = "settled"]
  /\ arrived' = [arrived EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<known, duty, stance, finished, rehanded>>

\* Advancing: a result is fed to the decider.
Feed(c) ==
  /\ stance = "advancing" /\ duty[c] = "open" /\ arrived[c]
  /\ duty' = [duty EXCEPT ![c] = "fed"]
  /\ UNCHANGED <<callee, known, arrived, stance, finished, rehanded>>

\* Closing: a call whose result is in or whose callee holds it goes to the custodian.
Custody(c) ==
  /\ stance = "closing" /\ duty[c] = "open" /\ ~finished
  /\ \/ arrived[c]
     \/ known[c] = "associated" /\ callee[c] \in {"holding", "settled"}
     \/ "custody-intent" \in Bugs /\ known[c] = "intent"
  /\ duty' = [duty EXCEPT ![c] = "custody"]
  /\ UNCHANGED <<callee, known, arrived, stance, finished, rehanded>>

Finish ==
  /\ ~finished /\ \A c \in Calls : duty[c] # "open"
  /\ finished' = TRUE
  /\ UNCHANGED <<callee, known, arrived, duty, stance, rehanded>>

Next ==
  \/ Close \/ Finish
  \/ \E c \in Calls : HandOver(c) \/ Contact(c) \/ Deliver(c) \/ Feed(c) \/ Custody(c)

Fairness ==
  /\ WF_vars(Finish)
  /\ \A c \in Calls :
       WF_vars(HandOver(c)) /\ WF_vars(Contact(c)) /\ WF_vars(Deliver(c)) /\ WF_vars(Feed(c)) /\ WF_vars(Custody(c))

Spec == Init /\ [][Next]_vars /\ Fairness

TypeOK ==
  /\ callee \in [Calls -> {"none", "holding", "settled", "excluded"}]
  /\ known \in [Calls -> {"intent", "associated"}]
  /\ arrived \in [Calls -> BOOLEAN]
  /\ duty \in [Calls -> {"open", "fed", "custody", "answered"}]
  /\ stance \in {"advancing", "closing"}
  /\ finished \in BOOLEAN
  /\ rehanded \in BOOLEAN

\* Session's settle predicate (loopCustodyKept): the record is finished and every call it handed over has its result.
Settled == finished /\ \A c \in Calls : duty[c] = "custody" => arrived[c]

\* Only a call its callee holds, or whose result is in, goes to the custodian (W-4: an intent did, and nothing came).
NoCustodyWithoutProducer == \A c \in Calls : duty[c] = "custody" => callee[c] \in {"holding", "settled"}

\* Closing starts no work: a call whose callee said no is not handed over again.
NoHandOverWhileClosing == ~rehanded

\* An execution that only closes settles.
ClosingSettles == (stance = "closing") ~> Settled
====
