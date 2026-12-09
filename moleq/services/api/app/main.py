"""MoleQ local compute service. Bind to loopback only (see scripts/run-api.mjs)."""
from __future__ import annotations

import logging
import uuid
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import config
from .artifacts.store import Store
from .errors import ApiError
from .jobs.manager import JobManager
from .routes.api import router


def create_app(data_dir: Path | None = None) -> FastAPI:
    app = FastAPI(title="MoleQ compute service", version=config.APP_VERSION, docs_url="/api/docs", openapi_url="/api/openapi.json")
    store = Store(data_dir or config.DATA_DIR)
    app.state.store = store
    app.state.jobs = JobManager(store)
    logging.basicConfig(filename=store.logs / "api.log", level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    log = logging.getLogger("moleq")

    # DNS-rebinding protection and strict local origins.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=config.ALLOWED_HOSTS)
    app.add_middleware(CORSMiddleware, allow_origins=config.ALLOWED_ORIGINS, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])

    @app.exception_handler(ApiError)
    async def api_error(_req: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(status_code=exc.status, content={"error": exc.to_dict()})

    @app.exception_handler(Exception)
    async def unexpected(_req: Request, exc: Exception) -> JSONResponse:
        log_id = uuid.uuid4().hex[:10]
        log.exception("unhandled error %s", log_id)
        return JSONResponse(status_code=500, content={"error": {"code": "ENGINE_ERROR", "message": "Unexpected service error.", "recoverable": True, "logId": log_id}})

    app.include_router(router)

    # Production local build: serve the built frontend from the same origin if present.
    dist = config.REPO_ROOT / "apps" / "web" / "dist"
    if dist.exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str) -> FileResponse:
            if path == "api" or path.startswith("api/"):  # unknown API paths stay JSON 404s, not the app page
                raise ApiError("NOT_FOUND", f"Unknown API path /{path}.", 404)
            return FileResponse(dist / "index.html")

    return app


app = create_app()
