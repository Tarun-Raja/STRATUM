"""STRATUM FastAPI application factory."""

from contextlib import asynccontextmanager
from typing import Literal

from anyio import to_thread
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker

from .analytics import router as analytics_router
from .auth import Auth, router as auth_router
from .batch import router as batch_router
from .config import Settings
from .db import SCHEMA_REVISION, make_engine
from .errors import ApiError, InternalErrorMiddleware, install_error_handlers
from .model_information import router as model_information_router
from .model_runtime import runtime
from .predictions import router as prediction_router
from .wafers import router as wafer_router


class LiveStatus(BaseModel):
    status: Literal["live"] = "live"


class ReadyStatus(BaseModel):
    status: Literal["ready"] = "ready"
    database: bool
    model: bool


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings if settings is not None else Settings.load()
    db = make_engine(settings.database)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        try:
            app.state.sessions = sessionmaker(db)
            app.state.upload_max_bytes = settings.upload_max_bytes
            app.state.upload_max_rows = settings.upload_max_rows
            app.state.auth = await to_thread.run_sync(Auth, settings)
            app.state.runtime = runtime
            await to_thread.run_sync(runtime.load)
            yield
        finally:
            await to_thread.run_sync(db.dispose)

    app = FastAPI(title="STRATUM", lifespan=lifespan)
    install_error_handlers(app)
    app.add_middleware(InternalErrorMiddleware)
    app.add_middleware(
        CORSMiddleware, allow_origins=list(settings.cors_origins),
        allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
    )
    app.include_router(auth_router)
    app.include_router(prediction_router)
    app.include_router(batch_router)
    app.include_router(wafer_router)
    app.include_router(model_information_router)
    app.include_router(analytics_router)

    @app.get("/health/live")
    def live() -> LiveStatus:
        return LiveStatus()

    @app.get("/health/ready")
    def ready() -> ReadyStatus:
        try:
            with db.connect() as connection:
                revision = connection.execute(text("SELECT version_num FROM alembic_version")).scalar_one_or_none()
            database_ready = revision == SCHEMA_REVISION
        except SQLAlchemyError:
            database_ready = False
        if not database_ready or not runtime.ready:
            raise ApiError(
                503, "not_ready", "Application readiness checks failed",
                details={"database": database_ready, "model": runtime.ready},
            )
        return ReadyStatus(database=True, model=True)

    return app
