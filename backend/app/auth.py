"""Registration and bearer-token authentication."""

import math
import secrets
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from argon2.low_level import Type
from fastapi import APIRouter, Depends, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import Settings
from .db import get_session
from .errors import ApiError
from .models import User

router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])
bearer = HTTPBearer(auto_error=False)
SessionDependency = Annotated[Session, Depends(get_session)]
ISSUER = "stratum"
AUDIENCE = "stratum-api"


class LoginInput(BaseModel):
    email: EmailStr
    password: Annotated[SecretStr, Field(min_length=1, max_length=128)]


class RegisterInput(LoginInput):
    password: Annotated[SecretStr, Field(min_length=12, max_length=128)]


class Registration(BaseModel):
    id: UUID


class UserView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: EmailStr
    active: bool
    created_at: datetime


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class LoginThrottle:
    """Count login attempts per peer in a bounded, process-local fixed window."""

    def __init__(self, limit: int, seconds: int):
        self.limit = limit
        self.seconds = seconds
        self.entries: OrderedDict[str, tuple[float, int]] = OrderedDict()
        self.lock = Lock()

    def check(self, peer: str) -> None:
        with self.lock:
            now = monotonic()
            while self.entries:
                first_peer, (expires, _) = next(iter(self.entries.items()))
                if expires > now:
                    break
                del self.entries[first_peer]
            expires, count = self.entries.get(peer, (now + self.seconds, 0))
            at_capacity = count == 0 and len(self.entries) >= 4096
            if count >= self.limit or at_capacity:
                retry_at = next(iter(self.entries.values()))[0] if at_capacity else expires
                raise ApiError(
                    429, "login_throttled", "Too many login attempts",
                    headers={"Retry-After": str(max(1, math.ceil(retry_at - now)))},
                )
            self.entries[peer] = (expires, count + 1)


def unauthorized(message: str) -> ApiError:
    return ApiError(401, "unauthorized", message, headers={"WWW-Authenticate": "Bearer"})


class Auth:
    def __init__(self, settings: Settings):
        self.hasher = PasswordHasher(type=Type.ID)
        self.dummy_hash = self.hasher.hash(secrets.token_urlsafe(32))
        self.secret = settings.jwt_secret.get_secret_value()
        self.ttl = timedelta(minutes=settings.token_minutes)
        self.throttle = LoginThrottle(settings.login_attempts, settings.login_window_seconds)

    def issue(self, user_id: UUID) -> Token:
        now = datetime.now(timezone.utc)
        token = jwt.encode(
            {"sub": str(user_id), "iat": now, "exp": now + self.ttl, "iss": ISSUER, "aud": AUDIENCE},
            self.secret, algorithm="HS256",
        )
        return Token(access_token=token, expires_in=int(self.ttl.total_seconds()))

    def subject(self, token: str) -> UUID:
        try:
            claims = jwt.decode(
                token, self.secret, algorithms=["HS256"], audience=AUDIENCE, issuer=ISSUER,
                options={"require": ["sub", "iat", "exp", "iss", "aud"]},
            )
            return UUID(claims["sub"])
        except (jwt.InvalidTokenError, ValueError):
            raise unauthorized("Invalid or expired token") from None


def get_current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> User:
    if credentials is None:
        raise unauthorized("Bearer authentication required")
    user_id = request.app.state.auth.subject(credentials.credentials)
    # Release the lookup connection before a route opens its owner transaction.
    with request.app.state.sessions() as session:
        user = session.get(User, user_id)
        if user is None or not user.active:
            raise unauthorized("Invalid or expired token")
        return user


@router.post("/register", status_code=201)
def register(body: RegisterInput, request: Request, session: SessionDependency) -> Registration:
    auth: Auth = request.app.state.auth
    user = User(email=body.email.casefold(), password_hash=auth.hasher.hash(body.password.get_secret_value()))
    session.add(user)
    try:
        session.flush()
        result = Registration(id=user.id)
        session.commit()
    except IntegrityError as error:
        session.rollback()
        if getattr(getattr(error.orig, "diag", None), "constraint_name", None) == "uq_users_email":
            raise ApiError(409, "email_conflict", "Email already registered") from None
        raise
    return result


@router.post("/login")
def login(body: LoginInput, request: Request, response: Response, session: SessionDependency) -> Token:
    auth: Auth = request.app.state.auth
    auth.throttle.check(request.client.host if request.client else "unknown")
    user = session.scalar(select(User).where(User.email == body.email.casefold()))
    try:
        auth.hasher.verify(user.password_hash if user else auth.dummy_hash, body.password.get_secret_value())
    except (VerificationError, InvalidHashError):
        raise unauthorized("Invalid credentials") from None
    if user is None or not user.active:
        raise unauthorized("Invalid credentials")
    response.headers["Cache-Control"] = "no-store"
    return auth.issue(user.id)


@router.get("/me")
def me(user: Annotated[User, Depends(get_current_user)]) -> UserView:
    return UserView.model_validate(user)
