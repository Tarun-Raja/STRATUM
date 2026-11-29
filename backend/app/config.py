"""Environment-backed application and database configuration."""

import os
from pathlib import Path
from typing import Annotated
from urllib.parse import urlsplit

from dotenv import dotenv_values
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION_ENV = ROOT / ".env"
TEST_ENV = ROOT / ".env.test"


def environment(path: Path) -> dict:
    return {**dotenv_values(path, interpolate=False, encoding="utf-8-sig"), **os.environ}


class DatabaseSettings(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    database_url: SecretStr
    database_password: SecretStr | None = None

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: SecretStr) -> SecretStr:
        try:
            url = make_url(value.get_secret_value())
            if url.drivername == "postgresql+psycopg" and url.database and url.username:
                return value
        except (ArgumentError, ValueError):
            pass
        raise ValueError("A postgresql+psycopg URL with a database and user is required")

    @property
    def url(self) -> URL:
        url = make_url(self.database_url.get_secret_value())
        if self.database_password is not None:
            url = url.set(password=self.database_password.get_secret_value())
        return url


def database_settings(values: dict, prefix: str = "STRATUM_") -> DatabaseSettings:
    return DatabaseSettings(
        database_url=values.get(prefix + "DATABASE_URL"),
        database_password=values.get(prefix + "DATABASE_PASSWORD"),
    )


class Settings(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    database: DatabaseSettings
    jwt_secret: SecretStr
    cors_origins: tuple[str, ...] = ("http://localhost:5173",)
    token_minutes: Annotated[int, Field(ge=1, le=60)] = 15
    login_attempts: Annotated[int, Field(ge=1, le=100)] = 10
    login_window_seconds: Annotated[int, Field(ge=1, le=3600)] = 60
    upload_max_bytes: Annotated[int, Field(gt=0)] = 10 * 1024 * 1024
    upload_max_rows: Annotated[int, Field(gt=0)] = 2000

    @field_validator("jwt_secret")
    @classmethod
    def validate_secret(cls, value: SecretStr) -> SecretStr:
        if len(value.get_secret_value().encode()) < 32:
            raise ValueError("JWT secret must be at least 32 bytes")
        return value

    @field_validator("cors_origins")
    @classmethod
    def validate_origins(cls, origins: tuple[str, ...]) -> tuple[str, ...]:
        for origin in origins:
            parts = urlsplit(origin)
            if (
                parts.scheme not in {"http", "https"} or not parts.hostname
                or parts.username is not None or parts.path or parts.query or parts.fragment
                or "*" in origin or origin != f"{parts.scheme}://{parts.netloc}"
            ):
                raise ValueError("CORS origins must be explicit HTTP or HTTPS origins")
        return origins

    @classmethod
    def load(cls) -> "Settings":
        values = environment(PRODUCTION_ENV)
        options = {}
        if origins := values.get("STRATUM_CORS_ORIGINS"):
            options["cors_origins"] = tuple(item.strip() for item in origins.split(","))
        for key in ("token_minutes", "login_attempts", "login_window_seconds", "upload_max_bytes", "upload_max_rows"):
            if (value := values.get("STRATUM_" + key.upper())) is not None:
                options[key] = value
        return cls(
            database=database_settings(values),
            jwt_secret=values.get("STRATUM_JWT_SECRET"),
            **options,
        )
