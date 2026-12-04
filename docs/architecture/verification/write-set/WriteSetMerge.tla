---------------------------- MODULE WriteSetMerge ----------------------------
(***************************************************************************)
(* One owner of a transaction domain and its write set. The owner works    *)
(* in phases: a phase is the commands between two effects that leave the   *)
(* owner. A command is executed at once against the facts of the domain    *)
(* and joins the write set; the write set is committed at the boundary of  *)
(* the phase and passes the gate (is on disk) before the effect leaves.    *)
(*                                                                         *)
(* The domain keeps a committed log; `synced` of it is on disk. A kill of  *)
(* the process loses the write set, a power loss also loses the committed  *)
(* commands that are not on disk. What is left is always a prefix. The     *)
(* owner reads the facts it wrote from its own view (the log and the write *)
(* set after it); a reader of the store sees the committed log only.       *)
(*                                                                         *)
(* A commit of the write set may answer unknown: the whole set landed or   *)
(* none of it. The owner recognises it as a whole from the log before it   *)
(* goes on. The environment may force a commit inside a phase (a barrier,  *)
(* a read from outside, a bound on what the set holds).                    *)
(*                                                                         *)
(* Negative flags:                                                         *)
(*   EffectBeforeSettle  the effect leaves before its phase is on disk     *)
(*   ReadFromStore       the owner reads its own facts from the store      *)
(*   SettleEachCommand   the owner commits after every command             *)
(*   ResendOnUnknown     an unknown commit is sent again, not recognised   *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Phases, K, Vals, MaxKills, MaxPowerLosses, MaxForced, MaxUnknowns,
          EffectBeforeSettle, ReadFromStore, SettleEachCommand, ResendOnUnknown

Total == Phases * K
PhaseOf(i) == ((i - 1) \div K) + 1
LastOf(p) == p * K
Command == [id : 1..Total, val : Vals, saw : 0..Total]
Effect == [phase : 1..Phases, val : Vals]

VARIABLES
  log,       \* the committed commands of the domain: a kill does not lose them
  synced,    \* how many of them are on disk: a power loss does not lose these
  ws,        \* the write set: executed and answered, not committed
  alive,     \* the owner process runs
  doubt,     \* a commit of the write set answered unknown and is not recognised yet
  effects,   \* what left the owner
  settles,   \* history: commits of the write set that committed a command
  offcuts,   \* history: of those, the ones that cut a phase in two
  merged,    \* history: of those, the ones that carried more than one command
  landed,    \* history: unknown commits that had landed
  forced, kills, losses, unknowns

vars == <<log, synced, ws, alive, doubt, effects, settles, offcuts, merged, landed,
          forced, kills, losses, unknowns>>

View == log \o ws
AtBoundary(n) == n % K = 0
Sent(p) == \E e \in effects : e.phase = p

Init ==
  /\ log = << >> /\ synced = 0 /\ ws = << >>
  /\ alive = TRUE /\ doubt = FALSE
  /\ effects = {}
  /\ settles = 0 /\ offcuts = 0 /\ merged = 0 /\ landed = 0
  /\ forced = 0 /\ kills = 0 /\ losses = 0 /\ unknowns = 0

(* The owner executes the next command. The first command of a phase waits  *)
(* for the effect of the phase before it.                                  *)
Stage(v) ==
  LET next == Len(View) + 1 IN
  /\ alive /\ ~doubt
  /\ next <= Total
  /\ (next > 1 /\ AtBoundary(next - 1)) => Sent(PhaseOf(next - 1))
  /\ ws' = Append(ws, [id |-> next, val |-> v,
                       saw |-> IF ReadFromStore THEN Len(log) ELSE next - 1])
  /\ UNCHANGED <<log, synced, alive, doubt, effects, settles, offcuts, merged, landed,
                 forced, kills, losses, unknowns>>

Committed(isForced) ==
  /\ log' = log \o ws
  /\ ws' = << >>
  /\ settles' = settles + 1
  /\ offcuts' = IF AtBoundary(Len(View)) THEN offcuts ELSE offcuts + 1
  /\ merged' = IF Len(ws) > 1 THEN merged + 1 ELSE merged
  /\ forced' = IF isForced THEN forced + 1 ELSE forced

(* The owner commits its write set at the boundary of the phase.           *)
Settle ==
  /\ alive /\ ~doubt /\ Len(ws) > 0
  /\ SettleEachCommand \/ AtBoundary(Len(View))
  /\ Committed(FALSE)
  /\ UNCHANGED <<synced, alive, doubt, effects, landed, kills, losses, unknowns>>

(* The environment makes the write set commit inside a phase.              *)
Forced ==
  /\ alive /\ ~doubt /\ Len(ws) > 0
  /\ forced < MaxForced
  /\ Committed(TRUE)
  /\ UNCHANGED <<synced, alive, doubt, effects, landed, kills, losses, unknowns>>

(* The commit answers unknown: all of the set landed, or none of it.       *)
SettleUnknown(lands) ==
  /\ alive /\ ~doubt /\ Len(ws) > 0 /\ AtBoundary(Len(View))
  /\ unknowns < MaxUnknowns
  /\ unknowns' = unknowns + 1
  /\ doubt' = TRUE
  /\ IF lands
       THEN /\ log' = log \o ws
            /\ settles' = settles + 1
            /\ merged' = IF Len(ws) > 1 THEN merged + 1 ELSE merged
            /\ landed' = landed + 1
       ELSE UNCHANGED <<log, settles, merged, landed>>
  /\ UNCHANGED <<synced, ws, alive, effects, offcuts, forced, kills, losses>>

(* The owner recognises the unknown commit as a whole: it builds its view  *)
(* again from the log and keeps nothing of the set it held.                *)
Recognise ==
  /\ alive /\ doubt /\ ~ResendOnUnknown
  /\ ws' = << >> /\ doubt' = FALSE
  /\ UNCHANGED <<log, synced, alive, effects, settles, offcuts, merged, landed,
                 forced, kills, losses, unknowns>>

Resend ==
  /\ alive /\ doubt /\ ResendOnUnknown
  /\ log' = log \o ws
  /\ ws' = << >> /\ doubt' = FALSE
  /\ UNCHANGED <<synced, alive, effects, settles, offcuts, merged, landed,
                 forced, kills, losses, unknowns>>

Sync ==
  /\ synced < Len(log)
  /\ synced' = Len(log)
  /\ UNCHANGED <<log, ws, alive, doubt, effects, settles, offcuts, merged, landed,
                 forced, kills, losses, unknowns>>

(* The effect of a phase leaves the owner: its commands are on disk first. *)
Leave(p) ==
  /\ alive /\ ~doubt
  /\ Len(View) >= LastOf(p)
  /\ EffectBeforeSettle \/ synced >= LastOf(p)
  /\ effects' = effects \cup {[phase |-> p, val |-> View[LastOf(p)].val]}
  /\ UNCHANGED <<log, synced, ws, alive, doubt, settles, offcuts, merged, landed,
                 forced, kills, losses, unknowns>>

Kill ==
  /\ alive /\ kills < MaxKills
  /\ kills' = kills + 1
  /\ alive' = FALSE /\ ws' = << >> /\ doubt' = FALSE
  /\ UNCHANGED <<log, synced, effects, settles, offcuts, merged, landed,
                 forced, losses, unknowns>>

PowerLoss ==
  /\ alive /\ losses < MaxPowerLosses
  /\ losses' = losses + 1
  /\ alive' = FALSE /\ ws' = << >> /\ doubt' = FALSE
  /\ log' = SubSeq(log, 1, synced)
  /\ UNCHANGED <<synced, effects, settles, offcuts, merged, landed,
                 forced, kills, unknowns>>

Recover ==
  /\ ~alive
  /\ alive' = TRUE
  /\ UNCHANGED <<log, synced, ws, doubt, effects, settles, offcuts, merged, landed,
                 forced, kills, losses, unknowns>>

Next ==
  \/ \E v \in Vals : Stage(v)
  \/ Settle \/ Forced \/ Sync
  \/ \E lands \in BOOLEAN : SettleUnknown(lands)
  \/ Recognise \/ Resend
  \/ \E p \in 1..Phases : Leave(p)
  \/ Kill \/ PowerLoss \/ Recover

Fairness ==
  /\ WF_vars(\E v \in Vals : Stage(v))
  /\ WF_vars(Settle) /\ WF_vars(Sync) /\ WF_vars(Recognise) /\ WF_vars(Recover)
  /\ \A p \in 1..Phases : WF_vars(Leave(p) /\ ~Sent(p))

Spec == Init /\ [][Next]_vars /\ Fairness

----------------------------------------------------------------------------
TypeOK ==
  /\ log \in Seq(Command) /\ ws \in Seq(Command)
  /\ synced \in 0..Total /\ synced <= Len(log)
  /\ alive \in BOOLEAN /\ doubt \in BOOLEAN
  /\ effects \subseteq Effect

(* An effect that left rests on commands that are on disk, as they are.    *)
EffectRestsOnDisk ==
  \A e \in effects :
    /\ synced >= LastOf(e.phase)
    /\ log[LastOf(e.phase)].val = e.val

(* A phase has one effect: what left is never taken back and done another way. *)
OneEffectPerPhase ==
  \A e1, e2 \in effects : e1.phase = e2.phase => e1 = e2

(* Every command was computed from all the commands before it. While a     *)
(* commit is in doubt the owner holds a set it may not build on.           *)
ReadsOwnWrites ==
  /\ \A j \in 1..Len(log) : log[j].saw = j - 1
  /\ ~doubt => \A j \in 1..Len(View) : View[j].saw = j - 1

(* The log holds each command once, in order: a prefix of the work.        *)
LogIsPrefix ==
  \A j \in 1..Len(log) : log[j].id = j

(* The owner cuts a phase in two only when the environment forces it.      *)
SettleAtBoundary == offcuts <= forced

(* With nothing forced and nothing lost, a phase costs one commit.         *)
OneSettlePerPhase == (forced = 0 /\ losses = 0) => settles <= Phases

Done == \A p \in 1..Phases : Sent(p)
Finishes == <>Done

(* Witnesses: each states that a path never happens.                       *)
W_NoMergedSettle == merged = 0
W_NoFinishAfterCrash == ~(Done /\ kills > 0 /\ losses > 0)
W_NoRecognisedLanding == ~(Done /\ landed > 0)
W_NoForcedCut == ~(Done /\ offcuts > 0)
=============================================================================
