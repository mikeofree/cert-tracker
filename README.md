# CertTracker

Self-hosted certification expiry tracker with a web UI. Add your certs, see what's due, renew on time.

Built with the Python standard library only. No authentication, so keep it on your local network.

## Features

- Color-coded countdown ring for each certification
- Renewal groups: renewing one cert updates the whole group
- Certificate PDF and logo uploads
- Renewal guide checklists for each track
- Vendor portal links (CompTIA, Cisco, Juniper, Microsoft)
- Preloaded with ITF+, A+, Network+, Security+, CCNA, JNCIA, AZ-800 and AZ-801

## Quick start

```yaml
# docker-compose.yml
services:
  certtracker:
    image: python:3.13-slim
    container_name: certtracker
    user: "1000:1000"   # must be able to write to data and uploads
    working_dir: /app
    command: ["python3", "app.py"]
    volumes:
      - /path/to/cert-tracker/app.py:/app/app.py:ro
      - /path/to/cert-tracker/static:/app/static:ro
      - /path/to/cert-tracker/data:/app/data
      - /path/to/cert-tracker/uploads:/app/uploads
    ports:
      - "8420:8420"
    restart: unless-stopped
```

```bash
mkdir -p data uploads
docker compose up -d
```

Open `http://<host>:8420`.

Use absolute paths for the volumes, especially in Portainer.

## Folder layout

```
cert-tracker/
├── app.py
├── static/
├── data/       # database
└── uploads/    # certificate PDFs and logos
```

## Configuration

| Variable | Default | Description |
|---|---|---|
| `CERTTRACKER_DATA_DIR` | `./data` | Database folder |
| `CERTTRACKER_UPLOAD_DIR` | `./uploads` | Uploaded files |
| `CERTTRACKER_PORT` | `8420` | Web UI port |

## Notes

- To update Python, run `docker compose pull && docker compose up -d`.
- To update the app, replace the files and run `docker compose restart`.
- Back up `data/` and `uploads/` before updating.
