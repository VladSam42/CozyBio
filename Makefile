.PHONY: setup dev backend frontend lint clean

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

lint:
	cd frontend && pnpm lint
	cd backend && uv run python -m py_compile src/backend/main.py

clean:
	rm -rf frontend/node_modules frontend/dist
	rm -rf backend/.venv
