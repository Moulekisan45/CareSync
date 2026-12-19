# Deployment preparation

Use Node.js 22.14.0 or a supported Node release with `node:sqlite`. Build with `npm.cmd ci --prefix frontend` and `npm.cmd run build --prefix frontend`. Install backend dependencies with `npm.cmd ci --prefix backend`. Express serves `frontend/dist` when present and serves `GET /api/health` for readiness checks.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Use `production` for a deployment rehearsal. Use `development` for synthetic demo adapters. |
| `PORT` | API and built frontend, default 5000. |
| `CARESYNC_DB_PATH` | Absolute file path on persistent local storage. Put the database and its sidecars outside the source tree. |
| `JWT_SECRET` | Required in production. Supply an independently generated secret of at least 32 bytes. |
| `CARESYNC_CORS_ORIGINS` | Comma-separated allowed origins for split frontend/API deployments. Production defaults to same origin. |
| `HOSPITAL_TIMEZONE` | Defaults to `Asia/Kolkata`. Use IST for this demo. |
| `PAYMENT_WEBHOOK_SECRET` | Optional local sandbox signing configuration. Online payment mocks are disabled in production. |
| `CARESYNC_ENABLE_API_DOCS` | Set false to disable local Swagger UI and specification in development and testing. Always disabled in production. |
| `OTP_PROVIDER` | The mock is available in development and testing. Production OTP is pending. |

For a production rehearsal, use a separate database and generated JWT secret. Run from the repository root on a trusted local network. The standard start command listens on the configured port. Check the API at http://localhost:5000/api/health and the built frontend at http://localhost:5000/.

```powershell
npm.cmd run build --prefix frontend
$env:NODE_ENV = 'production'
$env:PORT = '5000'
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
$env:CARESYNC_DB_PATH = Join-Path ([IO.Path]::GetTempPath()) ('caresync-prod-check-' + [guid]::NewGuid().ToString('N') + '.db')
npm.cmd start --prefix backend
```

Use HTTPS at the ingress with explicit proxy configuration before a public rollout. Use a single writer instance with a persistent disk. Prefer a SQLite-consistent online backup, or stop all processes, checkpoint WAL and copy the database in a controlled maintenance window. For a SQLite-native snapshot with the service running, use `VACUUM INTO` from a separate SQLite connection with a new backup pathname. Protect the snapshot like the original database. The release test restores a copy to another file, initializes the application against it and checks that the committed WAL snapshot, foreign keys and integrity are preserved. Test deployment-specific restoration with a disposable target before migrating or restoring a real installation. Keep data, backups and secrets out of Git. In-app notifications are available. Real OTP, SMS, email and payment providers remain pending.

For local container configuration, see [Docker Compose](CONTAINERS.md). Docker execution remains unverified on the current machine.
