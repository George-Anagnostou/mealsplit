# mealsplit server

One Go binary: serves the built app and keeps history and contacts in SQLite.
It uses the pure-Go `modernc.org/sqlite` driver, so no cgo is needed.

```sh
npm run build                                   # builds dist/
cd server && CGO_ENABLED=0 go build -o mealsplit-server .
./mealsplit-server -addr 127.0.0.1:8080 -db /var/lib/mealsplit/mealsplit.db -web ../dist
```

## HTTPS on the tailnet

```sh
tailscale serve --bg 8080
```

The app is then at `https://<x1>.<tailnet>.ts.net`, reachable only from your tailnet.
The server listens on 127.0.0.1 only.

## systemd

`/etc/systemd/system/mealsplit.service`:

```ini
[Unit]
Description=mealsplit
After=network.target

[Service]
User=mealsplit
StateDirectory=mealsplit
WorkingDirectory=/opt/mealsplit
ExecStart=/opt/mealsplit/mealsplit-server -db /var/lib/mealsplit/mealsplit.db -web /opt/mealsplit/dist
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

## API

- `GET /api/health`
- `GET /api/contacts`, `PUT /api/contacts/{id}`, `DELETE /api/contacts/{id}`
- `GET /api/meals`, `GET /api/meals/{id}`, `PUT /api/meals/{id}`, `DELETE /api/meals/{id}`
- `PATCH /api/meals/{id}/people/{personId}` with `{"requested": true}` and/or `{"paid": true, "paidC": 1200}`
- `POST /api/import` with `{"contacts": [...], "meals": [...]}`; adds only what is missing, so it is safe to run twice

Tests: `cd server && go test ./...`
