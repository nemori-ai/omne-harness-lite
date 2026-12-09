---------------------- MODULE GovernanceRegistrar ----------------------
EXTENDS Naturals, TLC
CONSTANTS Bad, Decls
VARIABLES phase, source, prepared, proven, lease, original, reply, observed, asked
vars == <<phase,source,prepared,proven,lease,original,reply,observed,asked>>
All(v) == [d \in Decls |-> v]
Init == /\ phase = "new" /\ source = TRUE /\ prepared = FALSE
        /\ proven = FALSE /\ lease = All("absent") /\ original = All("none")
        /\ reply = All("none") /\ observed = All("absent") /\ asked = {}
Accept == /\ phase = "new" /\ phase' = "accepted"
          /\ UNCHANGED <<source,prepared,proven,lease,original,reply,observed,asked>>
Prepare == /\ phase = "accepted" /\ (source \/ Bad = "skip-source")
           /\ prepared' = TRUE /\ proven' = source /\ phase' = "prepared"
           /\ UNCHANGED <<source,lease,original,reply,observed,asked>>
Apply == /\ phase = "prepared" /\ prepared /\ phase' = "committed"
         /\ IF Bad = "partial-apply"
            THEN \E d \in Decls : lease' = [lease EXCEPT ![d] = "active"]
            ELSE lease' = All("active")
         /\ original' = All("active")
         /\ UNCHANGED <<source,prepared,proven,reply,observed,asked>>
Seal == /\ phase \in {"accepted","prepared"} /\ phase' = "aborted"
        /\ UNCHANGED <<source,prepared,proven,lease,original,reply,observed,asked>>
Offline == /\ ~prepared /\ source' = FALSE
           /\ UNCHANGED <<phase,prepared,proven,lease,original,reply,observed,asked>>
OfflineAfterProof == /\ prepared /\ source' = FALSE
                    /\ UNCHANGED <<phase,prepared,proven,lease,original,reply,observed,asked>>
Release(d) == /\ phase = "committed" /\ lease[d] = "active"
              /\ lease' = IF Bad = "release-sibling" THEN All("released")
                          ELSE [lease EXCEPT ![d] = "released"]
              /\ asked' = asked \cup {d}
              /\ original' = IF Bad = "rewrite-original"
                             THEN [original EXCEPT ![d] = "released"] ELSE original
              /\ UNCHANGED <<phase,source,prepared,proven,reply,observed>>
Retry == /\ phase = "committed"
         /\ reply' = IF Bad = "source-first" /\ ~source THEN All("unavailable")
                     ELSE IF Bad = "old-state" THEN original ELSE lease
         /\ observed' = lease
         /\ UNCHANGED <<phase,source,prepared,proven,lease,original,asked>>
Next == Accept \/ Prepare \/ Apply \/ Seal \/ Offline \/ OfflineAfterProof
        \/ (\E d \in Decls : Release(d)) \/ Retry
OriginalStable == \A d \in Decls : original[d] \in {"none","active"}
RecognizeOffline == phase = "committed" => \A d \in Decls : reply[d] # "unavailable"
PreparedProof == prepared => proven
NoStaleReply == (\E d \in Decls : reply[d] # "none") => reply = observed
BundleAtomic == \/ phase = "committed" /\ \A d \in Decls : lease[d] # "absent"
                \/ phase # "committed" /\ \A d \in Decls : lease[d] = "absent"
OnlyAskedReleased == \A d \in Decls : lease[d] = "released" => d \in asked
Spec == Init /\ [][Next]_vars
=============================================================================
