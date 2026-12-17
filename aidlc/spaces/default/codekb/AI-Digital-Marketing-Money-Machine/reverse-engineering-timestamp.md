# Reverse Engineering Timestamp

## Run Record

- Date: 2026-12-12
- Commit: 980a9b324b919a51e904e7aa192214691ac69592
- Kind: full rescan of the unrecorded project-root repository
- Performed by: aidlc-developer-agent (Reverse Engineering, collaborators off:
  scan and synthesis in one pass)
- Depth: Standard; breadth: full, paths `./`

The scan read the application source, migrations, tests, configuration and CI. It
did not run the test suite, the build or the app, and did not open build output,
dependencies, environment files or the AI-DLC workspace.

## Scope of Analysis

```yaml
scope_version: 1
kind: full
intent: ai-digital-business
fingerprint: bacbf78d5e03c51323bf2c1efd741579efcda6f4
analyzed:
  paths:
    - ./
  components:
    - shared
    - db
    - auth
    - workspace
    - queue
    - rules
    - facts
    - clock
    - chronicle
    - voice
    - mind
    - shop
    - face
    - app
    - ui
    - middleware
shallow:
  paths:
    - demo/
    - drizzle/meta/
```
