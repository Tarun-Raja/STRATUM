"""Synthetic software tests plus a smoke test of the genuine local model."""

import asyncio
from secrets import token_urlsafe
from threading import Event
from unittest.mock import MagicMock, Mock
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from backend.app import main, model_runtime
from backend.app.config import DatabaseSettings, Settings
from backend.app.db import SCHEMA_REVISION
from backend.app.errors import ApiError
from backend.app.ingestion import source_record_key


@pytest.fixture
def settings():
    return Settings(
        database=DatabaseSettings(
            database_url="postgresql+psycopg://unused@127.0.0.1:5432/unused",
        ),
        jwt_secret=token_urlsafe(48),
        login_attempts=1,
    )


@pytest.fixture
def isolated_app(settings, monkeypatch):
    runtime = Mock(ready=True)
    database = MagicMock()
    monkeypatch.setattr(main, "runtime", runtime)
    monkeypatch.setattr(main, "make_engine", lambda _: database)
    app = main.create_app(settings)
    return app, runtime, database


def test_health_and_readiness(isolated_app):
    app, runtime, database = isolated_app
    connection = database.connect.return_value.__enter__.return_value
    revision = connection.execute.return_value.scalar_one_or_none
    revision.return_value = SCHEMA_REVISION
    with TestClient(app) as client:
        assert client.get("/health/live").json() == {"status": "live"}
        assert client.get("/health/ready").json() == {
            "status": "ready", "database": True, "model": True,
        }
        runtime.load.assert_called_once()

        runtime.ready = False
        response = client.get("/health/ready")
        assert response.status_code == 503
        assert response.json()["error"]["details"] == {"database": True, "model": False}

        runtime.ready = True
        revision.return_value = "unrecognized_revision"
        assert client.get("/health/ready").status_code == 503
        database.connect.side_effect = OperationalError(None, None, RuntimeError("synthetic outage"))
        response = client.get("/health/ready")
        assert response.status_code == 503
        assert response.json()["error"]["details"] == {"database": False, "model": True}
        assert client.get("/health/live").status_code == 200
    database.dispose.assert_called_once()


def test_validation_auth_throttle_and_cors(isolated_app):
    app, _, _ = isolated_app
    with TestClient(app) as client:
        session = Mock()
        session.scalar.return_value = None
        app.state.sessions = MagicMock()
        app.state.sessions.return_value.__enter__.return_value = session
        login_data = {"email": "synthetic@example.com", "password": "synthetic-password"}
        invalid = client.post("/api/v1/auth/register", json={**login_data, "password": "private"})
        assert invalid.status_code == 422
        assert invalid.json()["error"]["code"] == "validation_error"
        assert "private" not in invalid.text

        assert client.get("/api/v1/auth/me").status_code == 401
        assert client.get("/api/v1/auth/me", headers={"Authorization": "Bearer invalid"}).status_code == 401
        response = client.post("/api/v1/auth/login", json=login_data)
        assert response.status_code == 401
        assert response.headers["WWW-Authenticate"] == "Bearer"
        response = client.post("/api/v1/auth/login", json=login_data)
        assert response.status_code == 429
        assert int(response.headers["Retry-After"]) > 0
        session.scalar.assert_called_once()

        for origin, expected in [("http://localhost:5173", 200), ("https://other.example", 400)]:
            response = client.options(
                "/api/v1/auth/login",
                headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
            )
            assert response.status_code == expected


@pytest.mark.parametrize("version", ["1.0.0", "2.0.0"])
def test_model_once_and_expected_version(version, monkeypatch):
    load_manifest = Mock(return_value={"model_version": version})
    construct_engine = Mock(return_value=Mock(model_version=version))
    monkeypatch.setattr(model_runtime, "read_json", load_manifest)
    monkeypatch.setattr(model_runtime, "StratumInferenceEngine", construct_engine)
    runtime = model_runtime.ModelRuntime()
    runtime.load()
    runtime.load()
    load_manifest.assert_called_once_with(model_runtime.BUNDLE_PATH / "manifest.json")
    assert runtime.ready == (version == "1.0.0")
    if runtime.ready:
        construct_engine.assert_called_once_with(model_runtime.BUNDLE_PATH)
    else:
        construct_engine.assert_not_called()


def test_incompatible_model_leaves_runtime_unready(monkeypatch):
    monkeypatch.setattr(model_runtime, "read_json", Mock(return_value={"model_version": "1.0.0"}))
    construct_engine = Mock(side_effect=RuntimeError("synthetic runtime mismatch"))
    monkeypatch.setattr(model_runtime, "StratumInferenceEngine", construct_engine)
    runtime = model_runtime.ModelRuntime()
    runtime.load()
    runtime.load()
    assert not runtime.ready
    construct_engine.assert_called_once()
    with pytest.raises(ApiError, match="Trusted model unavailable"):
        asyncio.run(runtime.predict_one({}))


def test_inference_concurrency():
    started, release = Event(), Event()
    runtime = model_runtime.ModelRuntime()

    def predict(value):
        started.set()
        assert release.wait(5)
        return value

    runtime.engine = Mock()
    runtime.engine.predict_one.side_effect = predict

    async def exercise():
        task = asyncio.create_task(runtime.predict_one("first"))
        try:
            assert await asyncio.to_thread(started.wait, 5)
            with pytest.raises(ApiError, match="Inference capacity"):
                await runtime.predict_one("second")
        finally:
            release.set()
            assert await task == "first"
        assert await runtime.predict_one("third") == "third"

    asyncio.run(exercise())


def test_source_record_keys():
    assert source_record_key(namespace="line:a", wafer_id="b") != source_record_key(
        namespace="line", wafer_id="a:b",
    )
    assert source_record_key(file_sha256="a" * 64, source_row=2) == f"file:{'a' * 64}:2"
    manual = source_record_key()
    assert UUID(manual.removeprefix("manual:")).version == 4
    assert manual != source_record_key()
    with pytest.raises(ValueError):
        source_record_key(file_sha256="a" * 64, source_row=0)


def test_trusted_model_readiness(settings, monkeypatch):
    database = MagicMock()
    connection = database.connect.return_value.__enter__.return_value
    connection.execute.return_value.scalar_one_or_none.return_value = SCHEMA_REVISION
    monkeypatch.setattr(main, "make_engine", lambda _: database)
    with TestClient(main.create_app(settings)) as client:
        assert client.get("/health/ready").json() == {
            "status": "ready", "database": True, "model": True,
        }
    assert model_runtime.runtime.ready
    assert model_runtime.runtime.engine.model_version == "1.0.0"
