# CertTracker

A self-hosted dashboard for tracking certification expiry dates, renewal links and renewal groups. Built with the Python standard library only.

> **Warning:** There is no authentication. Don't expose port 8420 beyond your local network.

## Features

- Expiry tracking with renewal links
- Renewal groups: renewing one cert updates the expiry date for the whole group
- Certificate PDF and logo uploads for each cert

## Quick start

**Docker (recommended):**

```bash
docker compose up -d
```

**Without Docker:**

```bash
python3 app.py
```

Then open `http://<host-lan-ip>:8420`.

## Updating

No image build is required.

```bash
docker compose pull
docker compose up -d
```

## Data

| Location | Contents |
|---|---|
| `data/certtracker.db` | Database |
| `uploads/<cert_id>/` | Certificate PDFs and logos |

Both folders persist through image updates.

## Default certifications

ITF+, A+, Network+, Security+ (grouped as CompTIA CE), CCNA, JNCIA, AZ-800 and AZ-801. Dates are blank for you to fill in. Groups can be edited on the Settings page.
