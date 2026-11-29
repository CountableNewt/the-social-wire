# Contributing

Read the full [CONTRIBUTING.md](https://tangled.org/samclemente.me/the-social-wire/blob/main/CONTRIBUTING.md) and the repository `AGENTS.md` before changing code.

## Clone and install

```bash
git clone https://tangled.org/samclemente.me/the-social-wire
cd the-social-wire
bun install
```

Never work directly on `main`. If the checkout is already on an issue branch, keep using it. Otherwise create a focused `feature/`, `fix/`, `chore/`, `refactor/`, or `test/` branch.

## Choose a surface

| Area | Reference |
|------|-----------|
| Web | [apps/web/README.md](https://tangled.org/samclemente.me/the-social-wire/blob/main/apps/web/README.md) |
| Apple | [apps/apple/README.md](https://tangled.org/samclemente.me/the-social-wire/blob/main/apps/apple/README.md) |
| AppView | `services/appview` |

The backend is Go AppView with `APP_ENV=dev|prod` and an absolute SQLite path. Use disposable local databases and the required scheduling/draft configuration; never point experiments at hosted data. Native shared Swift code lives in `apps/apple/Packages/ReadStateCore`.

## Working expectations

- Keep diffs focused and follow existing architecture.
- Add or update tests in the owning package.
- Add matching Bruno requests and OpenAPI coverage when routes change.
- Run type checks, lint, builds, and tests appropriate to the affected surfaces.
- Do not commit secrets or real environment files.
- Do not commit, push, open a PR, or deploy unless that action is explicitly requested.

See [[Testing]] for commands and CI mapping.

## Documentation Source and Publishing

The technical wiki lives in `docs/wiki/`; the non-technical user guide lives in `docs/user-guide/`. Keep implementation details in the wiki and task-oriented instructions in the user guide. Both use Lichen-compatible double-bracket links within a guide and relative Markdown links between guides.

Only explicitly approved public pages are eligible for publishing. `_Sidebar.md` supplies repository navigation; each guide's Home page is its public index. Do not publish every file under `docs/`, internal runbooks, migration evidence, or credentials.

Production CI publishing, dry-run validation, page identity, and recovery are documented in the [Lichen publishing runbook](https://tangled.org/samclemente.me/the-social-wire/blob/main/docs/runbooks/lichen-publishing.md). Changes must pass validation and test-wiki acceptance before Production publishing is enabled. Preserve existing Lichen history and reconcile manual edits rather than overwriting them.

Edit repository Markdown first. Lichen and the historical GitHub Wiki do not synchronize changes back to this repository.

Related: [[Monorepo-map]], [[Testing]], [[Deployment-and-environments]].
