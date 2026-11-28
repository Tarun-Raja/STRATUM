# STRATUM backend

Run the PowerShell commands from the repository root. The application uses Python 3.14.3 and the existing trusted `ml/artifacts/1.0.0/` bundle.

```powershell
py -3.14 --version
py -3.14 -m venv .venv-app
.\.venv-app\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv-app\Scripts\python.exe -m pip check
```

## Local application configuration

If `.env` is absent, copy `.env.example` to `.env`. Open `.env` in a local editor.
Keep the URL for `stratum_app` on `127.0.0.1:5432/stratum` and replace the
`STRATUM_DATABASE_PASSWORD` placeholder with the saved application password.
With single-quoted dotenv values, write a literal backslash as `\\` and a
literal single quote as `\'`. Dollar signs are literal.

Save the file, then generate the JWT key directly into `.env`:

```powershell
.\.venv-app\Scripts\python.exe -c "from pathlib import Path; from secrets import token_urlsafe; p = Path('.env'); s = p.read_text(encoding='utf-8-sig'); placeholder = '<generate-locally>'; assert s.count(placeholder) == 1, 'Expected one JWT placeholder'; p.write_text(s.replace(placeholder, token_urlsafe(48)), encoding='utf-8')"
.\.venv-app\Scripts\python.exe -m alembic -c backend/alembic.ini upgrade head
.\.venv-app\Scripts\python.exe -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

`GET /health/live` checks the process. `GET /health/ready` checks the schema
revision and model availability. Restart the process after correcting a model
startup failure. The model loads once per process and allows one in-flight
inference call. Login throttling is per peer and resets on restart.

## Dedicated PostgreSQL tests

In a local editor, create `.env.test` at the repository root with these two
lines. Replace the password placeholder with the saved **test** password.

```dotenv
STRATUM_TEST_DATABASE_URL=postgresql+psycopg://stratum_test_app@127.0.0.1:5432/stratum_test
STRATUM_TEST_DATABASE_PASSWORD='<test database password>'
```

`.env` and `.env.test` are Git-ignored. Use the dedicated role for each
database. The migration needs permission to create objects in the public
schema. Environment variables take precedence over the corresponding local file.

```powershell
.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs
```

The PostgreSQL tests verify the connected database and role before attempting
schema changes. They require an empty `users` table for the migration
round trip, leave the test schema at head, and remove their synthetic rows.
The PostgreSQL tests skip when the test URL is absent.
