# Monorepo Layout

The canonical source is [samclemente.me/the-social-wire](https://tangled.org/samclemente.me/the-social-wire).

```text
the-social-wire/
  apps/
    web/          # Next.js web app, using Bun
    apple/        # Native SwiftUI app and shared ReadStateCore package
  services/
    appview/      # Go public API, projections, publishing and maintenance
  packages/
    lexicons/     # ATProto record and service schemas
    spec/         # OpenAPI and endpoint transport contracts
    read-state/   # Shared web read-state protocol implementation
  docs/
    architecture/ # Current architecture and protocol references
    runbooks/     # Operator procedures, excluded from public publishing
    test-plans/   # Verification expectations per surface
    wiki/         # Public technical wiki Markdown
    user-guide/   # Public non-technical user guide Markdown
    historical/   # Retired references, excluded from publishing
  scripts/        # CI, maintenance and verification tools
  .tangled/workflows/
                    # Canonical Web/Go checks and controlled deployments
  .github/workflows/
                    # Historical integration retained during acceptance
  vercel.ts         # Root Vercel Services configuration
```

The backend runtime lives in `services/appview/cmd` and `services/appview/internal`. The Apple app remains a client. There is no root Swift package; the native shared package is `apps/apple/Packages/ReadStateCore`.

- [[Architecture]] — runtime boundaries and data ownership
- [[Thin-AppView]] — reader projections and bootstrap
- [[Service-API]] — public routes and contracts
- [[Deployment-and-environments]] — Vercel releases and environment boundaries
- [[Testing]] — package checks and CI ownership
