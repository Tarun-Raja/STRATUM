"""Shared, redacted HTTP error responses."""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException

logger = logging.getLogger(__name__)


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, *, details=None, headers=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.details = details
        self.headers = headers


def error_response(status, code, message, *, details=None, headers=None):
    return JSONResponse(
        status_code=status,
        content={"error": {"code": code, "message": message, "details": details}},
        headers=headers,
    )


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error(_: Request, error: ApiError):
        return error_response(
            error.status, error.code, str(error), details=error.details, headers=error.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, error: RequestValidationError):
        details = [
            {"location": item["loc"], "type": item["type"]}
            for item in error.errors()[:50]
        ]
        return error_response(422, "validation_error", "Request validation failed", details=details)

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, error: HTTPException):
        code, message = {
            404: ("not_found", "Resource not found"),
            405: ("method_not_allowed", "Method not allowed"),
        }.get(error.status_code, ("http_error", "Request failed"))
        return error_response(error.status_code, code, message, headers=error.headers)

    @app.exception_handler(OperationalError)
    async def database_error(_: Request, __: OperationalError):
        return error_response(503, "database_unavailable", "Database unavailable")


class InternalErrorMiddleware:
    """Keep unexpected request errors out of the server's exception traceback."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        started = False

        async def track_response(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, track_response)
        except Exception as error:
            if scope["type"] != "http" or started:
                raise
            logger.error("Unhandled request failure (%s)", type(error).__name__)
            response = error_response(500, "internal_error", "Internal server error")
            await response(scope, receive, send)
