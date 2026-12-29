# Self-host Mealsplit

One process serves the frontend and a single SQLite database. Use a separate
instance, origin, system account and database per owner. Everyone with access
to an instance sees the same records.

## Run on your computer

Install Node 22 (22.12 or newer), npm and the Go version in `server/go.mod`.
From the repository root:

```sh
set -e
umask 077
npm ci --ignore-scripts
npm run build
(cd server && CGO_ENABLED=0 go build -trimpath -o ../mealsplit-server .)
mkdir -p "$HOME/.local/share/mealsplit"
./mealsplit-server -web ./dist -db "$HOME/.local/share/mealsplit/mealsplit.db"
```

Open http://127.0.0.1:8080/ and set your name under People. Local mode accepts
loopback addresses only. Other local processes can access the API. Use a
trusted computer and keep the database outside the web directory.

## Private access from your devices (Linux)

Use Tailscale Serve with HTTPS enabled and a tailnet policy limiting access
to your devices. Only the root-owned Serve proxy should be able to connect:
the server trusts its identity headers. Never expose the socket through a
generic proxy or Funnel. Reserve the entire browser origin for trusted code.

Create a non-login `mealsplit` system account. Run `npm run release` on
the build machine. Copy the resulting bundle's `mealsplit-server` and `dist/`
to `/opt/mealsplit/releases/initial/` as `mealsplit-server` and `web/`.
Make these root-owned, readable but unwritable by the service account. Link
`/opt/mealsplit/current` to `/opt/mealsplit/releases/initial`.
Create `/etc/mealsplit.env` (root, mode 0600), replacing both examples:

```ini
MEALSPLIT_OWNER=owner@example.org
MEALSPLIT_HOST=machine.example.ts.net
```

`/etc/systemd/system/mealsplit.socket`:

```ini
[Socket]
ListenStream=/run/mealsplit.sock
SocketUser=root
SocketMode=0600
RemoveOnStop=yes

[Install]
WantedBy=sockets.target
```

`/etc/systemd/system/mealsplit.service`:

```ini
[Unit]
Requires=mealsplit.socket
After=mealsplit.socket

[Service]
User=mealsplit
StateDirectory=mealsplit
StateDirectoryMode=0700
EnvironmentFile=/etc/mealsplit.env
ExecStart=/opt/mealsplit/current/mealsplit-server -private -db /var/lib/mealsplit/mealsplit.db -web /opt/mealsplit/current/web
UMask=0077
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateDevices=yes
PrivateNetwork=yes
RestrictAddressFamilies=AF_UNIX
CapabilityBoundingSet=
Restart=on-failure
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now mealsplit.socket
sudo tailscale serve --bg --https=443 --set-path=/meals/ unix:/run/mealsplit.sock
```

Visit `https://<host>/meals/` from an owner device. Keep the trailing slash.
Check `GET /meals/api/health` for `{"ok":true}`. Check another identity is
denied. Tagged clients may lack a user login. For updates, back up first,
replace the binary and frontend together, restart `mealsplit.service` and
check health again. Keep the previous build for rollback.

## Remote releases and moving hosts

`npm run release` builds a Linux bundle with a commit marker and SHA-256
manifest. Set `MEALSPLIT_ARCH=arm64` or `amd64` to target another CPU.
Only the build machine needs Go, Node and a clean checkout.

For SSH updates, install `scripts/activate.sh` once as root-owned
`/usr/local/sbin/mealsplit-activate` (0755). Put the full base URL in
`/etc/mealsplit-url` and configure `mealsplit-backup.service` as a oneshot
that takes a verified snapshot before each update. The Linux host needs
systemd, GNU coreutils, flock, curl and SSH. Make sure the host itself can
fetch the authenticated health endpoint. Use a trusted administrator with
interactive sudo; the installer accepts executable releases.

```sh
npm run release -- my-ssh-alias
ssh -t my-ssh-alias sudo /usr/local/sbin/mealsplit-activate rollback
```

The second command is for rollback only. The installer checks the upload,
switches `current`, restarts and compares health, HTML and the release marker.
Failed verification switches the code back. Remove old staging directories
and releases periodically, keeping `current` and `previous`. The legacy
`npm run deploy` command only handles static sites.

To move, provision a fresh host, stop writes, copy a verified SQLite snapshot,
configure the new identity and URL, start the same release and check history
before retiring the old instance. Browser drafts and profile settings stay
with the old origin, so finish pending work before switching hostnames.

## Storage model

`contacts` is the editable address book. Each `meals` row represents a single
event with a stable ID, date, save time and bill snapshot. History is a view
of those events. `meal_people` has one share and payment state per event and
guest. Only deleting the event cascades into its payment records. Contact IDs
remain historical references even after deleting a contact. Amounts use
integer cents. Schema upgrades use SQLite `user_version` inside a transaction.

## Data and recovery

Your profile and draft stay in browser storage. Contacts are cached there too.
Saved meals, contacts and payment status live in SQLite. Pending contact
and meal changes retry on reload or reconnect when browser storage works.
Use one editing tab at a time; simultaneous updates to the same record can
overwrite each other. Refresh history before editing on a different device.
Payment changes and meal deletion require a connection.

Use SQLite's `.backup` command for a consistent live backup. Run
`PRAGMA integrity_check;` on the copy and keep a protected copy off the host.
To restore, stop the socket and service, move the old database and its
sidecars aside together, install the verified database with mode 0600 owned
by the service account, then start the socket and check health.

History → Export downloads the displayed server records as `{contacts, meals}`.
The API accepts this format at `POST /api/import` (4 MiB request limit,
existing IDs skipped). Browser-only exports have a different format. Treat
both exports as private; neither replaces regular database backups.
