.PHONY: setup dev backend frontend test lint typecheck format check clean

setup:
	cd backend && uv sync
	cd frontend && pnpm install

dev:
	@trap 'kill 0' INT TERM; \
	$(MAKE) -s backend & \
	$(MAKE) -s frontend & \
	wait

backend:
	cd backend && uv run uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000

frontend:
	cd frontend && pnpm dev

test:
	cd backend && uv run pytest

lint:
	cd backend && uv run ruff check .
	cd frontend && pnpm lint

typecheck:
	cd frontend && pnpm tsc --noEmit

format:
	cd backend && uv run ruff format .

check: lint typecheck test

clean:
	rm -rf frontend/node_modules frontend/dist
	rm -rf backend/.venv
