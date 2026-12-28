### Step 3: Implement the Fix

Correct the root cause with the smallest change. Preserve error propagation and existing audit events. For example, fix a parser in place and report a safe error code at the service boundary only if useful. Keep the parser free of logging side effects.

Verify with the same regression check selected before implementation. Diagnostic output alone cannot prove the fix.
