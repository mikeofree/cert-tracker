# CertTracker

A small, self-hosted dashboard for tracking certification expiry dates,
renewal links, and renewal groups (e.g. CompTIA's Continuing Education
bundle). Built with **zero third-party dependencies** — Python standard
library only — so there's nothing to patch except the base image/interpreter.

## Run it (Docker, recommended)

```bash
docker compose up -d
```

Then open `http://<this-machine's-LAN-IP>:8420` from any device on your
network.

This does **not** build a custom image. `docker-compose.yml` bind-mounts
`app.py` and `static/` straight into the official `python:3.13-slim` image
and just runs the script. To patch, pull a newer base tag and restart —
no rebuild step:

```bash
docker compose pull
docker compose up -d
```

Your data (`data/certtracker.db`) and uploads (`uploads/`) live in local
folders next to the compose file, so they survive image updates.

## Run it (no Docker at all)

```bash
python3 app.py
```

Same script, same behavior — just runs directly on the host. Useful if you'd
rather patch via your OS's normal update cycle (apt/dnf) instead of Docker.

## Notes

- **LAN-only, low-security-friction by design.** There's no authentication —
  don't expose port 8420 beyond your local network.
- **Seeded certs:** ITF+, A+, Network+, Security+ (grouped as "CompTIA CE"),
  CCNA, JNCIA, AZ-800, AZ-801 — with names/issuers filled in but dates left
  blank for you to add.
- **Renewal groups:** editable from the Settings page. Renewing any cert in
  a group immediately updates the expiry date on every other cert in that
  group.
- **Uploads:** each cert can have a certificate PDF and a logo image,
  stored under `uploads/<cert_id>/`.
