# Application logging

Honor the plan selection and project requirements. Preserve required audit events.

- `minimal` allows only relevant WARN and ERROR events.
- `standard` (default) also allows significant INFO events.
- `verbose` adds targeted DEBUG diagnostics controlled by the project logger.

Reuse the project's configurable logger, levels and redaction rules. Add diagnostics only for actionable events at service, I/O or error boundaries. Avoid duplicate logging. If no logger exists, preserve the existing error path and do not introduce a logger or ad hoc console output by default.

Allowlist safe fields such as operation name, duration and stable error code. Never log raw inputs, results, headers, exception objects, secrets or personal data, even at DEBUG. Avoid instrumentation in pure functions, cryptographic primitives, hot loops and tests. Use the test runner for results.
