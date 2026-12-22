# Service notes

One file per service: what SYP implements, which values are volatile and where
they live, and the Phase 0 checklist that must be confirmed against live
traffic before each adapter is considered stable.

Rules that apply to every adapter:

- All requests run in the page's MAIN world through the service's page agent
  (`src/services/<service>/page-agent.ts`), never from the extension origin,
  unless the notes say otherwise.
- All volatile values live in `src/services/<service>/endpoints.ts`.
- Parsers are pure (`parse.ts`) and tested against fixtures in
  `src/services/<service>/fixtures/`. When a response shape changes, record a
  sanitized fixture (strip tokens, user IDs and personal data) and fix the
  parser.
- Pacing defaults live in each adapter's `limits`; the "Gentle" preset doubles
  every gap.
