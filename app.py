#!/usr/bin/env python3
"""
CertTracker — single-file, stdlib-only certification expiry tracker.

No third-party packages. Only the Python standard library is used, so there
are no dependency CVEs to track: the only thing to patch is the Python
interpreter / base image itself.

Run directly:      python3 app.py
Run in Docker:      see Dockerfile / docker-compose.yml (bind-mounts this
                    folder into an official python:slim image — no custom
                    image build required for day-to-day patching).
"""

import os
import re
import io
import json
import sqlite3
import mimetypes
import uuid
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("CERTTRACKER_DATA_DIR", os.path.join(BASE_DIR, "data"))
UPLOAD_DIR = os.environ.get("CERTTRACKER_UPLOAD_DIR", os.path.join(BASE_DIR, "uploads"))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DB_PATH = os.path.join(DATA_DIR, "certtracker.db")
PORT = int(os.environ.get("CERTTRACKER_PORT", "8420"))

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(UPLOAD_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = get_db()
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            description TEXT
        );

        CREATE TABLE IF NOT EXISTS certs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            issuer TEXT,
            earned_date TEXT,
            expiry_date TEXT,
            renewal_url TEXT,
            notes TEXT,
            logo_path TEXT,
            pdf_path TEXT,
            group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT
        );

        CREATE TABLE IF NOT EXISTS renewal_guides (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            baseline_credits TEXT,
            notes TEXT,
            sort_order INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS renewal_steps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            guide_id INTEGER NOT NULL REFERENCES renewal_guides(id) ON DELETE CASCADE,
            step_order INTEGER DEFAULT 0,
            text TEXT NOT NULL,
            url TEXT,
            done INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS portal_groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            vendor_name TEXT NOT NULL,
            sort_order INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS portal_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            group_id INTEGER NOT NULL REFERENCES portal_groups(id) ON DELETE CASCADE,
            label TEXT NOT NULL,
            url TEXT NOT NULL,
            link_order INTEGER DEFAULT 0
        );
        """
    )
    conn.commit()

    # Seed default settings
    cur = conn.execute("SELECT COUNT(*) c FROM settings")
    if cur.fetchone()["c"] == 0:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('warning_threshold_days', '90')"
        )
        conn.commit()

    # Seed starter data only on a completely empty database
    cur = conn.execute("SELECT COUNT(*) c FROM certs")
    if cur.fetchone()["c"] == 0:
        conn.execute(
            "INSERT INTO groups (name, description) VALUES (?, ?)",
            (
                "CompTIA CE",
                "A+, Network+ and Security+ renew together under CompTIA's "
                "Continuing Education program — renewing the highest one can "
                "refresh the others if they're within their CE window.",
            ),
        )
        comptia_group_id = conn.execute(
            "SELECT id FROM groups WHERE name = 'CompTIA CE'"
        ).fetchone()["id"]

        starter_certs = [
            ("CompTIA ITF+", "CompTIA", None, None, None, comptia_group_id,
             "IT Fundamentals+ does not expire — no renewal needed."),
            ("CompTIA A+", "CompTIA", None, None, None, comptia_group_id, None),
            ("CompTIA Network+", "CompTIA", None, None, None, comptia_group_id, None),
            ("CompTIA Security+", "CompTIA", None, None, None, comptia_group_id, None),
            ("Cisco CCNA", "Cisco", None, None, None, None, None),
            ("Juniper JNCIA", "Juniper Networks", None, None, None, None, None),
            ("Microsoft AZ-800", "Microsoft", None, None, None, None,
             "Windows Server Hybrid Administrator Associate — part 1 of 2."),
            ("Microsoft AZ-801", "Microsoft", None, None, None, None,
             "Windows Server Hybrid Administrator Associate — part 2 of 2."),
        ]
        conn.executemany(
            """INSERT INTO certs
               (name, issuer, earned_date, expiry_date, renewal_url, group_id, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            starter_certs,
        )
        conn.commit()

    # Seed renewal guides only once, independent of cert data
    cur = conn.execute("SELECT COUNT(*) c FROM renewal_guides")
    if cur.fetchone()["c"] == 0:
        guides = [
            (
                "CompTIA CE — A+ / Network+ / Security+",
                "50 CEUs per cert (3-yr cycle), OR pass current exam, OR pass a higher CompTIA cert to bundle-renew",
                "Passing Security+ renews A+ and Network+ too if they're within their CE window — matches this app's "
                "CompTIA CE renewal group. CE fees are waived if you renew via CertMaster CE, a higher cert, or a fresh exam.",
                [
                    ("Check your expiration dates and CEU progress in your CompTIA Certification account", "https://www.comptia.org/en-us/resources/ce/"),
                    ("Pick a path: earn 50 CEUs, take a CertMaster CE course, pass the latest exam, or pass a higher-level cert (Security+ auto-renews A+ & Network+)", "https://www.comptia.org/en-us/certifications/continuing-education/"),
                    ("If doing CEUs: log qualifying activities (training, conferences, work experience) as you go — don't wait until the end of the cycle", "https://www.comptia.org/en-us/resources/ce/choose/"),
                    ("Pay the CE fee (~$50/yr per cert) unless renewing via CertMaster CE, higher cert, or new exam", ""),
                    ("Submit for approval and confirm the new 3-year expiry date in your account", ""),
                ],
            ),
            (
                "Cisco CCNA",
                "30 CE credits (3-yr cycle), OR pass the current 200-301 exam, OR pass a higher-level (Professional) exam",
                "Advancing to a Professional-level cert renews CCNA automatically and is often the better long-term move than just retaking 200-301.",
                [
                    ("Check certification status and expiry in Cisco's Certification Tracking System (Certmetrics)", "https://www.certmetrics.com/cisco/"),
                    ("Pick a path: retake 200-301, pass a higher-level exam, or earn 30 CE credits", "https://www.cisco.com/site/us/en/learn/training-certifications/certifications/recertification/index.html"),
                    ("Check Rev Up to Recert first — periodic free Learning Path access that often covers the full 30 credits at no cost", "https://learningnetwork.cisco.com/s/topic/0TO6e000002e4QmGAI/rev-up-to-recert-community"),
                    ("Otherwise, earn CE credits via Cisco U. learning paths, instructor-led training, or Cisco Live sessions", "https://www.cisco.com/site/us/en/learn/training-certifications/certifications/continuing-education/index.html"),
                    ("Submit CE claims through the CE Portal and wait for approval (usually 1-2 business days)", ""),
                    ("Confirm the new 3-year expiration shows in Certmetrics", ""),
                ],
            ),
            (
                "Microsoft AZ-800 / AZ-801",
                "Free annual renewal assessment — no CEUs, no fee, renews every 12 months",
                "Microsoft emails a heads-up ~6 months before expiry. AZ-800/AZ-801 retire Sept 30, 2026 in favor of the "
                "combined AZ-802 exam, but renewal stays the same free annual assessment either way.",
                [
                    ("Watch for Microsoft's renewal email, or check your certification status directly on Microsoft Learn", "https://learn.microsoft.com/en-us/credentials/certifications/windows-server-hybrid-administrator/"),
                    ("Review the renewal study guide for what's changed in the last year", ""),
                    ("Take the free, unproctored, open-book online renewal assessment on Microsoft Learn", ""),
                    ("Pass to renew for another 12 months — no fee, no CEUs required", ""),
                ],
            ),
            (
                "Juniper JNCIA",
                "No CE-credit option — must retake an exam within the 3-year cycle",
                "Passing a higher JNCIS-level exam in the same track renews JNCIA automatically and earns the higher credential at the same time — usually the smarter move over just retaking JNCIA.",
                [
                    ("Check your certification status and expiry in CertMetrics", "https://www.juniper.net/us/en/training/certification/recertification.html"),
                    ("Pick a path: retake the current JNCIA exam, or pass a JNCIS-level exam in the same track (also renews JNCIA)", "https://www.juniper.net/us/en/training/certification/recertification-through-exams.html"),
                    ("Alternative: attend an eligible Juniper course — completion can auto-renew active certs within ~5 business days", "https://www.juniper.net/us/en/training/certification/recertification-through-course-attendance.html"),
                    ("Confirm the renewed 3-year expiry date shows in CertMetrics", ""),
                ],
            ),
        ]
        for order, (title, baseline, notes, steps) in enumerate(guides):
            cur2 = conn.execute(
                "INSERT INTO renewal_guides (title, baseline_credits, notes, sort_order) VALUES (?, ?, ?, ?)",
                (title, baseline, notes, order),
            )
            guide_id = cur2.lastrowid
            conn.executemany(
                "INSERT INTO renewal_steps (guide_id, step_order, text, url) VALUES (?, ?, ?, ?)",
                [(guide_id, i, text, url or None) for i, (text, url) in enumerate(steps)],
            )
        conn.commit()

    # Seed portal groups only once, independent of everything else
    cur = conn.execute("SELECT COUNT(*) c FROM portal_groups")
    if cur.fetchone()["c"] == 0:
        portals = [
            ("CompTIA", [("CompTIA Certification Account (CertMetrics)", "https://cp.certmetrics.com/comptia/en/home/dashboard")]),
            ("Cisco", [("Cisco Certification Tracking System (CertMetrics)", "https://cp.certmetrics.com/cisco/en/login")]),
            ("Juniper Networks", [("Juniper CertMetrics Portal", "https://cp.certmetrics.com/juniper/en/login")]),
            ("Microsoft", [("Microsoft Learn — My Credentials", "https://learn.microsoft.com/en-us/users/me/credentials")]),
        ]
        for order, (vendor_name, links) in enumerate(portals):
            cur2 = conn.execute(
                "INSERT INTO portal_groups (vendor_name, sort_order) VALUES (?, ?)",
                (vendor_name, order),
            )
            group_id = cur2.lastrowid
            conn.executemany(
                "INSERT INTO portal_links (group_id, link_order, label, url) VALUES (?, ?, ?, ?)",
                [(group_id, i, label, url) for i, (label, url) in enumerate(links)],
            )
        conn.commit()

    conn.close()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def days_until(date_str):
    if not date_str:
        return None
    try:
        d = datetime.strptime(date_str, "%Y-%m-%d").date()
    except ValueError:
        return None
    return (d - date.today()).days


def status_for(days, threshold):
    if days is None:
        return "none"
    if days < 0:
        return "expired"
    if days <= threshold:
        return "warning"
    return "ok"


def get_threshold(conn):
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'warning_threshold_days'"
    ).fetchone()
    try:
        return int(row["value"]) if row else 90
    except (TypeError, ValueError):
        return 90


def cert_to_dict(row, threshold):
    d = dict(row)
    days = days_until(d.get("expiry_date"))
    d["days_until_expiry"] = days
    d["status"] = status_for(days, threshold)
    return d


def row_to_dict(row):
    return dict(row) if row else None


# ---------------------------------------------------------------------------
# Multipart form parsing (stdlib only — cgi module is gone in modern Python)
# ---------------------------------------------------------------------------

def parse_multipart(body, content_type):
    m = re.search(r'boundary="?([^";]+)"?', content_type)
    if not m:
        return {}
    boundary = ("--" + m.group(1)).encode()
    parts = body.split(boundary)
    fields = {}
    for part in parts:
        part = part.strip(b"\r\n")
        if not part or part == b"--":
            continue
        if b"\r\n\r\n" not in part:
            continue
        header_blob, value = part.split(b"\r\n\r\n", 1)
        value = value.rstrip(b"\r\n")
        headers = header_blob.decode(errors="replace")
        name_match = re.search(r'name="([^"]+)"', headers)
        if not name_match:
            continue
        field_name = name_match.group(1)
        filename_match = re.search(r'filename="([^"]*)"', headers)
        if filename_match and filename_match.group(1):
            ctype_match = re.search(r"Content-Type:\s*(.+)", headers, re.IGNORECASE)
            fields[field_name] = {
                "filename": filename_match.group(1),
                "content_type": ctype_match.group(1).strip() if ctype_match else "application/octet-stream",
                "data": value,
            }
        else:
            fields[field_name] = value.decode(errors="replace")
    return fields


def save_upload(cert_id, field, subdir):
    folder = os.path.join(UPLOAD_DIR, str(cert_id))
    os.makedirs(folder, exist_ok=True)
    ext = os.path.splitext(field["filename"])[1]
    safe_name = f"{subdir}{ext}"
    full_path = os.path.join(folder, safe_name)
    with open(full_path, "wb") as f:
        f.write(field["data"])
    # path returned is relative to UPLOAD_DIR for serving via /uploads/...
    return f"{cert_id}/{safe_name}"


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    server_version = "CertTracker/1.0"

    def log_message(self, fmt, *args):
        pass  # keep console quiet; rely on default docker logs if needed

    # -- helpers -----------------------------------------------------------
    def send_json(self, payload, status=200):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path, content_type=None):
        if not os.path.isfile(path):
            self.send_json({"error": "not found"}, 404)
            return
        if content_type is None:
            content_type = mimetypes.guess_type(path)[0] or "application/octet-stream"
        with open(path, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", 0))
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode())
        except json.JSONDecodeError:
            return {}

    def read_raw_body(self):
        length = int(self.headers.get("Content-Length", 0))
        return self.rfile.read(length) if length else b""

    # -- routing -------------------------------------------------------
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            return self.send_file(os.path.join(STATIC_DIR, "index.html"), "text/html")
        if path.startswith("/static/"):
            return self.send_file(os.path.join(BASE_DIR, path.lstrip("/")))
        if path.startswith("/uploads/"):
            return self.send_file(os.path.join(BASE_DIR, path.lstrip("/")))

        if path == "/api/certs":
            conn = get_db()
            threshold = get_threshold(conn)
            rows = conn.execute(
                "SELECT * FROM certs ORDER BY (expiry_date IS NULL), expiry_date ASC"
            ).fetchall()
            certs = [cert_to_dict(r, threshold) for r in rows]
            conn.close()
            return self.send_json({"certs": certs, "threshold": threshold})

        m = re.match(r"^/api/certs/(\d+)$", path)
        if m:
            conn = get_db()
            threshold = get_threshold(conn)
            row = conn.execute("SELECT * FROM certs WHERE id = ?", (m.group(1),)).fetchone()
            conn.close()
            if not row:
                return self.send_json({"error": "not found"}, 404)
            return self.send_json(cert_to_dict(row, threshold))

        if path == "/api/groups":
            conn = get_db()
            rows = conn.execute("SELECT * FROM groups").fetchall()
            groups = []
            for g in rows:
                members = conn.execute(
                    "SELECT id, name, expiry_date FROM certs WHERE group_id = ?", (g["id"],)
                ).fetchall()
                gd = dict(g)
                gd["members"] = [dict(mm) for mm in members]
                groups.append(gd)
            conn.close()
            return self.send_json({"groups": groups})

        if path == "/api/settings":
            conn = get_db()
            threshold = get_threshold(conn)
            conn.close()
            return self.send_json({"warning_threshold_days": threshold})

        if path == "/api/guides":
            conn = get_db()
            rows = conn.execute("SELECT * FROM renewal_guides ORDER BY sort_order, id").fetchall()
            guides = []
            for g in rows:
                steps = conn.execute(
                    "SELECT * FROM renewal_steps WHERE guide_id = ? ORDER BY step_order, id",
                    (g["id"],),
                ).fetchall()
                gd = dict(g)
                gd["steps"] = [dict(s) for s in steps]
                guides.append(gd)
            conn.close()
            return self.send_json({"guides": guides})

        if path == "/api/portals":
            conn = get_db()
            rows = conn.execute("SELECT * FROM portal_groups ORDER BY sort_order, id").fetchall()
            portals = []
            for g in rows:
                links = conn.execute(
                    "SELECT * FROM portal_links WHERE group_id = ? ORDER BY link_order, id",
                    (g["id"],),
                ).fetchall()
                gd = dict(g)
                gd["links"] = [dict(l) for l in links]
                portals.append(gd)
            conn.close()
            return self.send_json({"portals": portals})

        self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        content_type = self.headers.get("Content-Type", "")

        if path == "/api/certs":
            body = self.read_json_body()
            conn = get_db()
            cur = conn.execute(
                """INSERT INTO certs
                   (name, issuer, earned_date, expiry_date, renewal_url, notes, group_id)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    body.get("name", "").strip(),
                    body.get("issuer", "").strip() or None,
                    body.get("earned_date") or None,
                    body.get("expiry_date") or None,
                    body.get("renewal_url") or None,
                    body.get("notes") or None,
                    body.get("group_id") or None,
                ),
            )
            conn.commit()
            new_id = cur.lastrowid
            threshold = get_threshold(conn)
            row = conn.execute("SELECT * FROM certs WHERE id = ?", (new_id,)).fetchone()
            conn.close()
            return self.send_json(cert_to_dict(row, threshold), 201)

        if path == "/api/groups":
            body = self.read_json_body()
            conn = get_db()
            cur = conn.execute(
                "INSERT INTO groups (name, description) VALUES (?, ?)",
                (body.get("name", "").strip(), body.get("description") or None),
            )
            conn.commit()
            new_id = cur.lastrowid
            row = conn.execute("SELECT * FROM groups WHERE id = ?", (new_id,)).fetchone()
            conn.close()
            return self.send_json(dict(row), 201)

        if path == "/api/guides":
            body = self.read_json_body()
            conn = get_db()
            max_order = conn.execute("SELECT COALESCE(MAX(sort_order), -1) m FROM renewal_guides").fetchone()["m"]
            cur = conn.execute(
                "INSERT INTO renewal_guides (title, baseline_credits, notes, sort_order) VALUES (?, ?, ?, ?)",
                (body.get("title", "").strip(), body.get("baseline_credits") or None, body.get("notes") or None, max_order + 1),
            )
            conn.commit()
            new_id = cur.lastrowid
            row = conn.execute("SELECT * FROM renewal_guides WHERE id = ?", (new_id,)).fetchone()
            conn.close()
            gd = dict(row)
            gd["steps"] = []
            return self.send_json(gd, 201)

        m = re.match(r"^/api/guides/(\d+)/steps$", path)
        if m:
            guide_id = int(m.group(1))
            body = self.read_json_body()
            conn = get_db()
            max_order = conn.execute(
                "SELECT COALESCE(MAX(step_order), -1) m FROM renewal_steps WHERE guide_id = ?", (guide_id,)
            ).fetchone()["m"]
            cur = conn.execute(
                "INSERT INTO renewal_steps (guide_id, step_order, text, url) VALUES (?, ?, ?, ?)",
                (guide_id, max_order + 1, body.get("text", "").strip(), body.get("url") or None),
            )
            conn.commit()
            new_id = cur.lastrowid
            row = conn.execute("SELECT * FROM renewal_steps WHERE id = ?", (new_id,)).fetchone()
            conn.close()
            return self.send_json(dict(row), 201)

        if path == "/api/portals":
            body = self.read_json_body()
            conn = get_db()
            max_order = conn.execute("SELECT COALESCE(MAX(sort_order), -1) m FROM portal_groups").fetchone()["m"]
            cur = conn.execute(
                "INSERT INTO portal_groups (vendor_name, sort_order) VALUES (?, ?)",
                (body.get("vendor_name", "").strip(), max_order + 1),
            )
            conn.commit()
            new_id = cur.lastrowid
            row = conn.execute("SELECT * FROM portal_groups WHERE id = ?", (new_id,)).fetchone()
            conn.close()
            gd = dict(row)
            gd["links"] = []
            return self.send_json(gd, 201)

        m = re.match(r"^/api/portals/(\d+)/links$", path)
        if m:
            group_id = int(m.group(1))
            body = self.read_json_body()
            conn = get_db()
            max_order = conn.execute(
                "SELECT COALESCE(MAX(link_order), -1) m FROM portal_links WHERE group_id = ?", (group_id,)
            ).fetchone()["m"]
            cur = conn.execute(
                "INSERT INTO portal_links (group_id, link_order, label, url) VALUES (?, ?, ?, ?)",
                (group_id, max_order + 1, body.get("label", "").strip(), body.get("url", "").strip()),
            )
            conn.commit()
            new_id = cur.lastrowid
            row = conn.execute("SELECT * FROM portal_links WHERE id = ?", (new_id,)).fetchone()
            conn.close()
            return self.send_json(dict(row), 201)

        m = re.match(r"^/api/certs/(\d+)/renew$", path)
        if m:
            cert_id = int(m.group(1))
            body = self.read_json_body()
            new_expiry = body.get("expiry_date")
            new_earned = body.get("earned_date") or date.today().isoformat()
            also_renew_group = bool(body.get("cascade_group", True))

            conn = get_db()
            conn.execute(
                "UPDATE certs SET expiry_date = ?, earned_date = ? WHERE id = ?",
                (new_expiry, new_earned, cert_id),
            )
            updated_ids = [cert_id]

            if also_renew_group:
                row = conn.execute("SELECT group_id FROM certs WHERE id = ?", (cert_id,)).fetchone()
                if row and row["group_id"]:
                    siblings = conn.execute(
                        "SELECT id FROM certs WHERE group_id = ? AND id != ?",
                        (row["group_id"], cert_id),
                    ).fetchall()
                    for s in siblings:
                        conn.execute(
                            "UPDATE certs SET expiry_date = ?, earned_date = ? WHERE id = ?",
                            (new_expiry, new_earned, s["id"]),
                        )
                        updated_ids.append(s["id"])

            conn.commit()
            threshold = get_threshold(conn)
            updated = [
                cert_to_dict(conn.execute("SELECT * FROM certs WHERE id = ?", (i,)).fetchone(), threshold)
                for i in updated_ids
            ]
            conn.close()
            return self.send_json({"updated": updated})

        m = re.match(r"^/api/certs/(\d+)/upload$", path)
        if m:
            cert_id = int(m.group(1))
            raw = self.read_raw_body()
            fields = parse_multipart(raw, content_type)
            conn = get_db()
            update_cols = {}
            if "pdf" in fields and isinstance(fields["pdf"], dict):
                update_cols["pdf_path"] = save_upload(cert_id, fields["pdf"], "certificate")
            if "logo" in fields and isinstance(fields["logo"], dict):
                update_cols["logo_path"] = save_upload(cert_id, fields["logo"], "logo")
            if update_cols:
                set_clause = ", ".join(f"{k} = ?" for k in update_cols)
                conn.execute(
                    f"UPDATE certs SET {set_clause} WHERE id = ?",
                    (*update_cols.values(), cert_id),
                )
                conn.commit()
            threshold = get_threshold(conn)
            row = conn.execute("SELECT * FROM certs WHERE id = ?", (cert_id,)).fetchone()
            conn.close()
            if not row:
                return self.send_json({"error": "not found"}, 404)
            return self.send_json(cert_to_dict(row, threshold))

        self.send_json({"error": "not found"}, 404)

    def do_PUT(self):
        parsed = urlparse(self.path)
        path = parsed.path

        m = re.match(r"^/api/certs/(\d+)$", path)
        if m:
            cert_id = int(m.group(1))
            body = self.read_json_body()
            conn = get_db()
            existing = conn.execute("SELECT * FROM certs WHERE id = ?", (cert_id,)).fetchone()
            if not existing:
                conn.close()
                return self.send_json({"error": "not found"}, 404)
            fields = ["name", "issuer", "earned_date", "expiry_date", "renewal_url", "notes", "group_id"]
            values = []
            sets = []
            for f in fields:
                if f in body:
                    sets.append(f"{f} = ?")
                    values.append(body[f] if body[f] != "" else None)
            if sets:
                values.append(cert_id)
                conn.execute(f"UPDATE certs SET {', '.join(sets)} WHERE id = ?", values)
                conn.commit()
            threshold = get_threshold(conn)
            row = conn.execute("SELECT * FROM certs WHERE id = ?", (cert_id,)).fetchone()
            conn.close()
            return self.send_json(cert_to_dict(row, threshold))

        if path == "/api/settings":
            body = self.read_json_body()
            conn = get_db()
            if "warning_threshold_days" in body:
                conn.execute(
                    "UPDATE settings SET value = ? WHERE key = 'warning_threshold_days'",
                    (str(int(body["warning_threshold_days"])),),
                )
                conn.commit()
            threshold = get_threshold(conn)
            conn.close()
            return self.send_json({"warning_threshold_days": threshold})

        m = re.match(r"^/api/guides/(\d+)$", path)
        if m:
            guide_id = int(m.group(1))
            body = self.read_json_body()
            conn = get_db()
            fields = ["title", "baseline_credits", "notes", "sort_order"]
            values, sets = [], []
            for f in fields:
                if f in body:
                    sets.append(f"{f} = ?")
                    values.append(body[f] if body[f] != "" else None)
            if sets:
                values.append(guide_id)
                conn.execute(f"UPDATE renewal_guides SET {', '.join(sets)} WHERE id = ?", values)
                conn.commit()
            row = conn.execute("SELECT * FROM renewal_guides WHERE id = ?", (guide_id,)).fetchone()
            steps = conn.execute(
                "SELECT * FROM renewal_steps WHERE guide_id = ? ORDER BY step_order, id", (guide_id,)
            ).fetchall()
            conn.close()
            if not row:
                return self.send_json({"error": "not found"}, 404)
            gd = dict(row)
            gd["steps"] = [dict(s) for s in steps]
            return self.send_json(gd)

        m = re.match(r"^/api/steps/(\d+)$", path)
        if m:
            step_id = int(m.group(1))
            body = self.read_json_body()
            conn = get_db()
            fields = ["text", "url", "done", "step_order"]
            values, sets = [], []
            for f in fields:
                if f in body:
                    sets.append(f"{f} = ?")
                    val = body[f]
                    if f == "done":
                        val = 1 if val else 0
                    elif val == "":
                        val = None
                    values.append(val)
            if sets:
                values.append(step_id)
                conn.execute(f"UPDATE renewal_steps SET {', '.join(sets)} WHERE id = ?", values)
                conn.commit()
            row = conn.execute("SELECT * FROM renewal_steps WHERE id = ?", (step_id,)).fetchone()
            conn.close()
            if not row:
                return self.send_json({"error": "not found"}, 404)
            return self.send_json(dict(row))

        m = re.match(r"^/api/portals/(\d+)$", path)
        if m:
            group_id = int(m.group(1))
            body = self.read_json_body()
            conn = get_db()
            if "vendor_name" in body:
                conn.execute(
                    "UPDATE portal_groups SET vendor_name = ? WHERE id = ?",
                    (body["vendor_name"].strip(), group_id),
                )
                conn.commit()
            row = conn.execute("SELECT * FROM portal_groups WHERE id = ?", (group_id,)).fetchone()
            links = conn.execute(
                "SELECT * FROM portal_links WHERE group_id = ? ORDER BY link_order, id", (group_id,)
            ).fetchall()
            conn.close()
            if not row:
                return self.send_json({"error": "not found"}, 404)
            gd = dict(row)
            gd["links"] = [dict(l) for l in links]
            return self.send_json(gd)

        m = re.match(r"^/api/portal-links/(\d+)$", path)
        if m:
            link_id = int(m.group(1))
            body = self.read_json_body()
            conn = get_db()
            fields = ["label", "url", "link_order"]
            values, sets = [], []
            for f in fields:
                if f in body:
                    sets.append(f"{f} = ?")
                    values.append(body[f])
            if sets:
                values.append(link_id)
                conn.execute(f"UPDATE portal_links SET {', '.join(sets)} WHERE id = ?", values)
                conn.commit()
            row = conn.execute("SELECT * FROM portal_links WHERE id = ?", (link_id,)).fetchone()
            conn.close()
            if not row:
                return self.send_json({"error": "not found"}, 404)
            return self.send_json(dict(row))

        self.send_json({"error": "not found"}, 404)

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path

        m = re.match(r"^/api/certs/(\d+)$", path)
        if m:
            cert_id = int(m.group(1))
            conn = get_db()
            conn.execute("DELETE FROM certs WHERE id = ?", (cert_id,))
            conn.commit()
            conn.close()
            return self.send_json({"deleted": cert_id})

        m = re.match(r"^/api/groups/(\d+)$", path)
        if m:
            group_id = int(m.group(1))
            conn = get_db()
            conn.execute("UPDATE certs SET group_id = NULL WHERE group_id = ?", (group_id,))
            conn.execute("DELETE FROM groups WHERE id = ?", (group_id,))
            conn.commit()
            conn.close()
            return self.send_json({"deleted": group_id})

        m = re.match(r"^/api/guides/(\d+)$", path)
        if m:
            guide_id = int(m.group(1))
            conn = get_db()
            conn.execute("DELETE FROM renewal_guides WHERE id = ?", (guide_id,))
            conn.commit()
            conn.close()
            return self.send_json({"deleted": guide_id})

        m = re.match(r"^/api/steps/(\d+)$", path)
        if m:
            step_id = int(m.group(1))
            conn = get_db()
            conn.execute("DELETE FROM renewal_steps WHERE id = ?", (step_id,))
            conn.commit()
            conn.close()
            return self.send_json({"deleted": step_id})

        m = re.match(r"^/api/portals/(\d+)$", path)
        if m:
            group_id = int(m.group(1))
            conn = get_db()
            conn.execute("DELETE FROM portal_groups WHERE id = ?", (group_id,))
            conn.commit()
            conn.close()
            return self.send_json({"deleted": group_id})

        m = re.match(r"^/api/portal-links/(\d+)$", path)
        if m:
            link_id = int(m.group(1))
            conn = get_db()
            conn.execute("DELETE FROM portal_links WHERE id = ?", (link_id,))
            conn.commit()
            conn.close()
            return self.send_json({"deleted": link_id})

        self.send_json({"error": "not found"}, 404)


def main():
    init_db()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"CertTracker running on http://0.0.0.0:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
