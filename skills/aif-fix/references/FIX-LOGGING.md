# Fix diagnostics

Follow the project policy and any explicit logging level. Preserve required audit events. No fix-specific prefix is required.

Reuse the project's configurable logger, levels and redaction rules. Add diagnostics only for actionable events at service, I/O or error boundaries. Avoid duplicate logging. If no logger exists, preserve the existing error path and do not introduce a logger or ad hoc console output by default.

Allowlist safe fields such as operation name, duration and stable error code. Never log raw inputs, results, headers, exception objects, secrets or personal data, even at DEBUG. Avoid instrumentation in pure functions, cryptographic primitives, hot loops and tests. Use the test runner for results.
