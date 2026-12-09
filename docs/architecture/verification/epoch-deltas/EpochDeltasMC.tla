---------------------------- MODULE EpochDeltasMC ----------------------------
EXTENDS EpochDeltas
NeedsOf == [t \in {"edit", "ask", "notify"} |->
              IF t = "ask" THEN {"answers"} ELSE IF t = "notify" THEN {"present"} ELSE {}]
=============================================================================
