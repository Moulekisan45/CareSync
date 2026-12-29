# Local container demonstration

Docker Engine with Compose v2 is required. Images use Node 22 and an unprivileged Nginx runtime. The API is available through the frontend proxy and SQLite is mounted on a named volume at /data. Only loopback port 8080 is published by default.

From the repository root in PowerShell, generate a fresh secret for this session.

```powershell
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
$env:CARESYNC_MODE = 'development'
$env:CARESYNC_ENABLE_API_DOCS = 'true'
docker compose -p caresync-demo build
docker compose -p caresync-demo run --rm --no-deps -e NODE_ENV=development backend node db/seed.js
docker compose -p caresync-demo up --build
```

The seed command is for a fresh demo volume only. Open http://localhost:8080 and use the synthetic accounts in [the demo guide](DEMO_GUIDE.md). Swagger UI is at http://localhost:8080/api/docs. Check health at http://localhost:8080/api/health. Use a unique Compose project name for an independent demo database.

Stop with `docker compose -p caresync-demo down`. The named volume persists. Do not remove volumes containing needed records. Keep a SQLite-consistent backup as described in [deployment preparation](DEPLOYMENT.md).

For a production-mode configuration rehearsal, use a separate project name, set CARESYNC_MODE to production and CARESYNC_ENABLE_API_DOCS to false, and generate a separate JWT secret. The default Compose configuration is production mode and does not seed accounts. Production OTP, SMS, email and payments remain pending. The container configuration was reviewed and parsed locally. Docker Engine was unavailable, so image builds, container startup, health checks and volume persistence still require execution.

## Integrated care verification

PDF versions reside in the SQLite database on caresync-data under /data. Keep the entire database private and use a consistent SQLite backup. Never expose the volume as static content. CARESYNC_PDF_BYTES can lower the 60 KiB limit. Docker Engine was unavailable for this verification. Container startup, volume permissions and restart persistence remain untested.
