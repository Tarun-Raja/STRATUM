"""Shared, redacted HTTP error responses."""

import json
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, JsonValue
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException

logger = logging.getLogger(__name__)


class ErrorDetail(BaseModel):
    code: str
    message: str
    details: JsonValue


class ErrorResponse(BaseModel):
    error: ErrorDetail


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, *, details=None, headers=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.details = details
        self.headers = headers


async def require_unique_json_keys(request: Request) -> None:
    # FastAPI's parsed dictionary has already lost duplicate JSON member names.
    def check_pairs(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ApiError(422, "validation_error", "Duplicate JSON member")
        return obj

    if raw := await request.body():
        try:
            json.loads(raw, object_pairs_hook=check_pairs)
        except ValueError:
            raise ApiError(422, "validation_error", "Invalid JSON body") from None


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
        details = []
        for item in error.errors()[:50]:
            location = item["loc"]
            detail = {"location": location, "type": item["type"]}
            if location[:2] == ("body", "inputs"):
                detail["row_index"] = 0
                if len(location) > 2:
                    detail["column"] = location[2]
            details.append(detail)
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
