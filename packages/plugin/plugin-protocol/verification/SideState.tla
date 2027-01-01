----------------------------- MODULE SideState -----------------------------
(***************************************************************************)
(* One plugin on one side during hot replacement: an older live generation *)
(* (`over`) keeps serving while the next version loads, and a queued       *)
(* `next` intent tells what happens once the load in flight settles.       *)
(*                                                                         *)
(*   OverSameVersion  negative: when the load in flight fails and `next`   *)
(*                    rolled back to the live `over` generation, `ended`   *)
(*                    starts `loading(over, over: over)` instead of        *)
(*                    staying `loaded(over)`, causing a duplicate load and *)
(*                    a self-unload on completion.                         *)
(***************************************************************************)
EXTENDS FiniteSets

CONSTANTS Versions, OverSameVersion

None == "none"
Keep == "keep"
Unload == "unload"

VARIABLES
  kind,        \* unwanted | loading | loaded | failed
  ver,         \* current version or None
  over,        \* live generation kept while loading, or None
  nextKind,    \* keep | unload | load
  nextVer,     \* version to load when nextKind = "load", else None
  live,        \* subset of Versions currently loaded in the host
  dupLoad,     \* a load effect was emitted for a version already in live
  selfUnload   \* a done step left kind = "loaded" while unloading that version

vars == <<kind, ver, over, nextKind, nextVer, live, dupLoad, selfUnload>>

Init ==
  /\ kind = "unwanted" /\ ver = None /\ over = None
  /\ nextKind = Keep /\ nextVer = None
  /\ live = {} /\ dupLoad = FALSE /\ selfUnload = FALSE

Listed(v) ==
  /\ v \in Versions
  /\ IF kind = "unwanted"
       THEN /\ kind' = "loading" /\ ver' = v /\ over' = None
            /\ nextKind' = Keep /\ nextVer' = None
            /\ dupLoad' = (dupLoad \/ v \in live)
            /\ UNCHANGED <<live, selfUnload>>
     ELSE IF kind = "loading"
       THEN /\ IF v = ver
                 THEN nextKind' = Keep /\ nextVer' = None
                 ELSE nextKind' = "load" /\ nextVer' = v
            /\ UNCHANGED <<kind, ver, over, live, dupLoad, selfUnload>>
     ELSE IF ver = v
       THEN UNCHANGED vars
     ELSE IF kind = "loaded"
       THEN /\ kind' = "loading" /\ ver' = v /\ over' = ver
            /\ nextKind' = Keep /\ nextVer' = None
            /\ dupLoad' = (dupLoad \/ v \in live)
            /\ UNCHANGED <<live, selfUnload>>
     ELSE \* failed
       /\ kind' = "loading" /\ ver' = v /\ over' = None
       /\ nextKind' = Keep /\ nextVer' = None
       /\ dupLoad' = (dupLoad \/ v \in live)
       /\ UNCHANGED <<live, selfUnload>>

Unlisted ==
  IF kind = "loading"
    THEN /\ nextKind' = Unload /\ nextVer' = None
         /\ UNCHANGED <<kind, ver, over, live, dupLoad, selfUnload>>
  ELSE IF kind = "loaded"
    THEN /\ kind' = "unwanted" /\ ver' = None /\ over' = None
         /\ nextKind' = Keep /\ nextVer' = None
         /\ live' = live \ {ver}
         /\ UNCHANGED <<dupLoad, selfUnload>>
  ELSE
    /\ kind' = "unwanted" /\ ver' = None /\ over' = None
    /\ nextKind' = Keep /\ nextVer' = None
    /\ UNCHANGED <<live, dupLoad, selfUnload>>

Done ==
  /\ kind = "loading"
  /\ LET unloaded == IF over = None THEN {} ELSE {over}
         afterLive == (live \cup {ver}) \ unloaded
     IN IF nextKind = Unload
          THEN /\ kind' = "unwanted" /\ ver' = None /\ over' = None
               /\ nextKind' = Keep /\ nextVer' = None
               /\ live' = live \ unloaded
               /\ UNCHANGED <<dupLoad, selfUnload>>
        ELSE IF nextKind = Keep
          THEN /\ kind' = "loaded" /\ ver' = ver /\ over' = None
               /\ nextKind' = Keep /\ nextVer' = None
               /\ live' = afterLive
               /\ selfUnload' = (selfUnload \/ ver \in unloaded)
               /\ UNCHANGED dupLoad
        ELSE \* nextKind = "load"
          /\ kind' = "loading" /\ ver' = nextVer /\ over' = ver
          /\ nextKind' = Keep /\ nextVer' = None
          /\ live' = afterLive
          /\ dupLoad' = (dupLoad \/ nextVer \in afterLive)
          /\ UNCHANGED selfUnload

Broke ==
  /\ kind = "loading"
  /\ LET unloaded == IF over = None THEN {} ELSE {over}
     IN IF nextKind = Unload
          THEN /\ kind' = "unwanted" /\ ver' = None /\ over' = None
               /\ nextKind' = Keep /\ nextVer' = None
               /\ live' = live \ unloaded
               /\ UNCHANGED <<dupLoad, selfUnload>>
        ELSE IF nextKind = Keep
          THEN /\ kind' = "failed" /\ ver' = ver /\ over' = None
               /\ nextKind' = Keep /\ nextVer' = None
               /\ live' = live \ unloaded
               /\ UNCHANGED <<dupLoad, selfUnload>>
        ELSE IF ~OverSameVersion /\ over # None /\ nextVer = over
          THEN /\ kind' = "loaded" /\ ver' = over /\ over' = None
               /\ nextKind' = Keep /\ nextVer' = None
               /\ UNCHANGED <<live, dupLoad, selfUnload>>
        ELSE
          /\ kind' = "loading" /\ ver' = nextVer /\ over' = over
          /\ nextKind' = Keep /\ nextVer' = None
          /\ dupLoad' = (dupLoad \/ nextVer \in live)
          /\ UNCHANGED <<live, selfUnload>>

(* Only the files of the load in flight are not here yet: the older          *)
(* generation goes on as loaded. Without one it waits, which is as failed.  *)
LackingFiles ==
  /\ kind = "loading" /\ nextKind = Keep /\ over # None
  /\ kind' = "loaded" /\ ver' = over /\ over' = None
  /\ UNCHANGED <<nextKind, nextVer, live, dupLoad, selfUnload>>

Next == (\E v \in Versions : Listed(v)) \/ Unlisted \/ Done \/ Broke \/ LackingFiles

Spec == Init /\ [][Next]_vars

(* A loading step never carries the same version as both loading and over. *)
OverDistinct == kind = "loading" => over # ver

(* No duplicate load of an already-live version, and no self-unload.       *)
NoDupOrSelfUnload == ~dupLoad /\ ~selfUnload

(* Whenever the state claims loaded(v), v is actually live in the host.    *)
LoadedIsLive == kind = "loaded" => ver \in live

(* Witness: rollback to live over on failure is reachable.                 *)
W_NoRollback == ~(kind = "loaded" /\ over = None /\ live = {"v1"} /\ ver = "v1")
=============================================================================
