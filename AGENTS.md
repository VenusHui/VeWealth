# Repository Guidelines

## Project Structure & Module Organization
- `backend/`: FastAPI service. Core config in `app/core/`, API routes in `app/routers/`, domain logic in `app/services/`, market data providers in `app/providers/`, SQLAlchemy models in `app/models/`, schemas in `app/schemas/`, and tests in `backend/tests/`.
- `frontend/`: Next.js 14 (App Router) UI. Route pages live in `frontend/app/**/page.tsx` (/, /login, /depth, /watchlist, /backtest, /alerts), shared UI in `frontend/app/components/`, backtest-specific components in `frontend/app/backtest/components/`, and client utilities in `frontend/app/lib/`.
- `docs/`: architecture/design notes and implementation plans (`docs/plans/`), frontend migration docs (`docs/frontend/`).
- Root scripts: `start.sh` (local backend + frontend), `docker-start.sh` (Docker prod-style startup), `docker-compose.yml`.

## Build, Test, and Development Commands
- `./start.sh`: starts backend (`python dev_server.py`) and frontend (`npm run dev`) together.
- `cd backend && pip install -r requirements.txt && python dev_server.py`: run backend with reload on `:8001`.
- `cd frontend && npm ci && npm run dev`: run frontend on `:3000`.
- `cd frontend && npm run build && npm run start`: production build/start for Next.js.
- `cd backend && black --check .`: Python format check used by CI.
- `cd frontend && npm run lint`: ESLint/Next lint check used by CI.

## Coding Style & Naming Conventions
- Python: PEP 8, 4-space indentation, type hints where practical; format with Black.
- TypeScript/React: follow Next.js ESLint defaults; existing code uses 2-space indentation and single quotes.
- Naming: Python modules/functions `snake_case`; React components/types `PascalCase`; route folders should be descriptive and lowercase.

## Testing Guidelines
- Backend tests live in `backend/tests/` with `test_*.py` naming. Current test files: `test_backtest_registry.py`, `test_backtest_service.py`, `test_backtest_strategy_management.py`, `test_backtest_strategy_v2_migration.py`, `test_backtest_strategy_validation.py`.
- Run backend tests with `cd backend && python -m unittest discover -s tests -p 'test_*.py'`.
- Add focused tests for new strategy logic, validators, and API behavior changes. No fixed coverage threshold is currently enforced; maintain or improve existing coverage in touched areas.

## Commit & Pull Request Guidelines
- Follow Conventional Commits seen in history: `feat(scope): ...`, `fix(scope): ...`, `style(scope): ...`, `refactor(scope): ...`, `docs(scope): ...`.
- Use clear scopes like `frontend`, `backtest`, or `watchlist`.
- PRs should include: concise change summary, linked issue (if any), testing evidence (commands/results), and screenshots/GIFs for UI changes.
- Ensure CI passes (`black --check`, `npm run lint`, Docker build jobs) before requesting review.
- When opening a PR from an Orca session, append `<!-- orca-session: $ORCA_AGENT_SESSION_ID -->` to the PR body so the Orca bot “PR 评审” can notify the session after review. Fix review findings, push, then trigger re-review with `orca orchestration send --to "bot:PR 评审" --type question --subject "重新评审 PR #<N>" --body "PR #<N> 已推送新提交 <new_sha>，请重新评审"`; repeat until `PASS`.

## Security & Configuration Tips
- Never commit secrets. Keep env values in `backend/settings/.local.env` or `.prod.env` and `frontend/.env.local`.
- For production, rotate `SECRET_KEY`/`MASTER_KEY`, restrict `CORS_ORIGINS`, and verify `ENV` before deployment.
