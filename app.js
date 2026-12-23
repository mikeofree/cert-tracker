const APP = document.getElementById("app");
const NAV = document.getElementById("nav");
const DEFAULT_VALIDITY_DAYS = 1095; // fallback window (3yr) when earned_date is unknown

// ---------------------------------------------------------------- helpers

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body && !(options.body instanceof FormData)
      ? { "Content-Type": "application/json" }
      : undefined,
    ...options,
    body: options.body && !(options.body instanceof FormData)
      ? JSON.stringify(options.body)
      : options.body,
  });
  if (!res.ok && res.status !== 201) {
    throw new Error(`Request failed: ${res.status}`);
  }
  return res.json();
}

function fmtDate(d) {
  if (!d) return "—";
  const dt = new Date(d + "T00:00:00");
  return dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function statusLabel(cert) {
  if (cert.status === "none") return "No expiry";
  if (cert.status === "expired") return `Expired ${Math.abs(cert.days_until_expiry)}d ago`;
  if (cert.status === "warning") return `Due in ${cert.days_until_expiry}d`;
  return `Valid · ${cert.days_until_expiry}d left`;
}

function ringPercent(cert) {
  if (cert.days_until_expiry === null || cert.days_until_expiry === undefined) return 0;
  let total = DEFAULT_VALIDITY_DAYS;
  if (cert.earned_date && cert.expiry_date) {
    const earned = new Date(cert.earned_date + "T00:00:00");
    const expiry = new Date(cert.expiry_date + "T00:00:00");
    const diff = (expiry - earned) / 86400000;
    if (diff > 0) total = diff;
  }
  const pct = Math.max(0, Math.min(1, cert.days_until_expiry / total));
  return pct;
}

function ringColor(status) {
  return { ok: "var(--ok)", warning: "var(--warn)", expired: "var(--danger)", none: "var(--none)" }[status] || "var(--none)";
}

function initials(name) {
  return name
    .replace(/[^A-Za-z0-9 ]/g, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

function badgeVisual(cert) {
  const color = ringColor(cert.status);
  const pct = cert.status === "none" ? 1 : ringPercent(cert);
  const deg = Math.round(pct * 360);
  const track = `conic-gradient(from 0deg, ${color} 0deg ${deg}deg, var(--border) ${deg}deg 360deg)`;
  const inner = cert.logo_path
    ? `<img src="/uploads/${cert.logo_path}" alt="${cert.name} logo" />`
    : `<span class="initials">${initials(cert.name)}</span>`;
  return `
    <div class="ring-wrap">
      <div class="ring-track" style="background:${track}"></div>
      <div class="ring-inner">${inner}</div>
    </div>`;
}

// ---------------------------------------------------------------- router

const routes = {
  "/dashboard": renderDashboard,
  "/certs/new": renderCertForm,
  "/settings": renderSettings,
};

function currentPath() {
  return (location.hash || "#/dashboard").slice(1);
}

async function router() {
  const path = currentPath();
  updateNav(path);

  const detailMatch = path.match(/^\/certs\/(\d+)$/);
  const editMatch = path.match(/^\/certs\/(\d+)\/edit$/);

  APP.classList.remove("app");
  void APP.offsetWidth; // restart fade animation
  APP.classList.add("app");

  if (routes[path]) return routes[path]();
  if (editMatch) return renderCertForm(editMatch[1]);
  if (detailMatch) return renderCertDetail(detailMatch[1]);
  return renderDashboard();
}

function updateNav(path) {
  [...NAV.querySelectorAll("a")].forEach((a) => {
    a.classList.toggle("active", path.startsWith(a.dataset.route));
  });
}

window.addEventListener("hashchange", router);
window.addEventListener("DOMContentLoaded", router);

// ---------------------------------------------------------------- dashboard

async function renderDashboard() {
  APP.innerHTML = `<div class="page-header">
      <div>
        <h1 class="page-title">Your certifications</h1>
        <p class="page-sub">Sorted by soonest expiry first.</p>
      </div>
      <a class="btn" href="#/certs/new">+ Add certification</a>
    </div>
    <div class="badge-grid" id="grid"></div>`;

  const { certs } = await api("/api/certs");
  const grid = document.getElementById("grid");

  if (certs.length === 0) {
    grid.innerHTML = `<div class="empty-state">Nothing tracked yet. Add your first certification to get started.</div>`;
    return;
  }

  grid.innerHTML = certs
    .map(
      (c) => `
    <div class="badge-card" onclick="location.hash='#/certs/${c.id}'">
      ${badgeVisual(c)}
      <div class="badge-name">${c.name}</div>
      <div class="badge-issuer">${c.issuer || ""}</div>
      <div class="badge-status status-${c.status}">${statusLabel(c)}</div>
    </div>`
    )
    .join("");
}

// ---------------------------------------------------------------- detail

async function renderCertDetail(id) {
  const cert = await api(`/api/certs/${id}`);
  const { groups } = await api("/api/groups");
  const group = cert.group_id ? groups.find((g) => g.id === cert.group_id) : null;
  const siblings = group ? group.members.filter((m) => m.id !== cert.id) : [];

  APP.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">${cert.name}</h1>
        <p class="page-sub">${cert.issuer || ""}</p>
      </div>
      <a class="btn secondary" href="#/dashboard">← Back</a>
    </div>
    <div class="detail-layout">
      <div class="detail-badge">${badgeVisual(cert)}</div>
      <div class="detail-info">
        <dl>
          <dt>Status</dt><dd class="status-${cert.status}">${statusLabel(cert)}</dd>
          <dt>Earned</dt><dd>${fmtDate(cert.earned_date)}</dd>
          <dt>Expires</dt><dd>${fmtDate(cert.expiry_date)}</dd>
          <dt>Renewal link</dt><dd>${cert.renewal_url ? `<a href="${cert.renewal_url}" target="_blank" rel="noopener">${cert.renewal_url}</a>` : "—"}</dd>
          <dt>Notes</dt><dd>${cert.notes || "—"}</dd>
          <dt>Certificate PDF</dt><dd>${cert.pdf_path ? `<a href="/uploads/${cert.pdf_path}" target="_blank">Download PDF</a>` : "Not uploaded"}</dd>
        </dl>

        ${group ? `<div class="group-note"><strong>${group.name}</strong> — renews together with: ${siblings.map((s) => s.name).join(", ") || "no other certs in this group yet"}. Marking this cert renewed will auto-update those too.</div>` : ""}

        <div class="detail-actions">
          <button class="btn" onclick="openRenewForm(${cert.id})">Mark as renewed</button>
          <a class="btn secondary" href="#/certs/${cert.id}/edit">Edit details</a>
          <button class="btn secondary" onclick="document.getElementById('pdf-input').click()">Upload certificate PDF</button>
          <button class="btn secondary" onclick="document.getElementById('logo-input').click()">Upload logo</button>
          <button class="btn danger" onclick="deleteCert(${cert.id})">Delete</button>
        </div>

        <div id="renew-panel"></div>

        <input type="file" id="pdf-input" accept="application/pdf,.pdf" style="display:none" onchange="handleUpload(${cert.id}, 'pdf', this)" />
        <input type="file" id="logo-input" accept="image/*" style="display:none" onchange="handleUpload(${cert.id}, 'logo', this)" />
      </div>
    </div>`;
}

function openRenewForm(id) {
  const panel = document.getElementById("renew-panel");
  const today = new Date().toISOString().slice(0, 10);
  panel.innerHTML = `
    <div class="form-card" style="margin-top:16px;max-width:400px;">
      <div class="field">
        <label>New earned date</label>
        <input type="date" id="renew-earned" value="${today}" />
      </div>
      <div class="field">
        <label>New expiry date</label>
        <input type="date" id="renew-expiry" />
      </div>
      <div class="form-actions">
        <button class="btn" onclick="submitRenew(${id})">Save renewal</button>
        <button class="btn secondary" onclick="document.getElementById('renew-panel').innerHTML=''">Cancel</button>
      </div>
    </div>`;
}

async function submitRenew(id) {
  const earned = document.getElementById("renew-earned").value;
  const expiry = document.getElementById("renew-expiry").value;
  if (!expiry) { alert("Pick a new expiry date."); return; }
  const result = await api(`/api/certs/${id}/renew`, {
    method: "POST",
    body: { earned_date: earned, expiry_date: expiry, cascade_group: true },
  });
  const names = result.updated.map((c) => c.name).join(", ");
  location.hash = `#/certs/${id}`;
  router().then(() => {
    if (result.updated.length > 1) {
      alert(`Renewed and updated: ${names}`);
    }
  });
}

async function handleUpload(id, kind, input) {
  const file = input.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append(kind, file);
  await fetch(`/api/certs/${id}/upload`, { method: "POST", body: fd });
  router();
}

async function deleteCert(id) {
  if (!confirm("Delete this certification? This cannot be undone.")) return;
  await api(`/api/certs/${id}`, { method: "DELETE" });
  location.hash = "#/dashboard";
}

// ---------------------------------------------------------------- add/edit form

async function renderCertForm(existingId) {
  const isEdit = !!existingId;
  const cert = isEdit ? await api(`/api/certs/${existingId}`) : {};
  const { groups } = await api("/api/groups");

  APP.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">${isEdit ? "Edit certification" : "Add a certification"}</h1>
      </div>
      <a class="btn secondary" href="#/dashboard">← Back</a>
    </div>
    <div class="form-card">
      <div class="field">
        <label>Name</label>
        <input type="text" id="f-name" value="${cert.name || ""}" placeholder="e.g. CompTIA Security+" />
      </div>
      <div class="field">
        <label>Issuer</label>
        <input type="text" id="f-issuer" value="${cert.issuer || ""}" placeholder="e.g. CompTIA" />
      </div>
      <div class="field field-row">
        <div>
          <label>Earned date</label>
          <input type="date" id="f-earned" value="${cert.earned_date || ""}" />
        </div>
        <div>
          <label>Expiry date</label>
          <input type="date" id="f-expiry" value="${cert.expiry_date || ""}" />
        </div>
      </div>
      <div class="field">
        <label>Renewal link</label>
        <input type="url" id="f-url" value="${cert.renewal_url || ""}" placeholder="https://..." />
      </div>
      <div class="field">
        <label>Renewal group (renews together with)</label>
        <select id="f-group">
          <option value="">No group</option>
          ${groups.map((g) => `<option value="${g.id}" ${cert.group_id === g.id ? "selected" : ""}>${g.name}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label>Notes</label>
        <textarea id="f-notes">${cert.notes || ""}</textarea>
      </div>
      ${!isEdit ? `<div class="field"><div class="file-drop">PDF and logo uploads are available after you save — you'll land on the detail page next.</div></div>` : ""}
      <div class="form-actions">
        <button class="btn" onclick="submitCertForm(${existingId || "null"})">Save</button>
        <a class="btn secondary" href="#/dashboard">Cancel</a>
      </div>
    </div>`;
}

async function submitCertForm(existingId) {
  const payload = {
    name: document.getElementById("f-name").value.trim(),
    issuer: document.getElementById("f-issuer").value.trim(),
    earned_date: document.getElementById("f-earned").value,
    expiry_date: document.getElementById("f-expiry").value,
    renewal_url: document.getElementById("f-url").value.trim(),
    group_id: document.getElementById("f-group").value || null,
    notes: document.getElementById("f-notes").value.trim(),
  };
  if (!payload.name) { alert("Name is required."); return; }

  let cert;
  if (existingId) {
    cert = await api(`/api/certs/${existingId}`, { method: "PUT", body: payload });
  } else {
    cert = await api("/api/certs", { method: "POST", body: payload });
  }
  location.hash = `#/certs/${cert.id}`;
}

// ---------------------------------------------------------------- settings

async function renderSettings() {
  const settings = await api("/api/settings");
  const { groups } = await api("/api/groups");

  APP.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Settings</h1></div>
    </div>

    <div class="settings-section">
      <h3>Warning threshold</h3>
      <p class="page-sub" style="margin-bottom:10px;">Certs show as "due soon" once they're within this many days of expiring.</p>
      <div class="field" style="max-width:200px;">
        <input type="number" id="threshold-input" value="${settings.warning_threshold_days}" min="1" />
      </div>
      <button class="btn" onclick="saveThreshold()">Save threshold</button>
    </div>

    <div class="settings-section">
      <h3>Renewal groups</h3>
      <p class="page-sub" style="margin-bottom:10px;">Certs in the same group renew together — updating one updates the expiry on all of them.</p>
      <div class="group-list" id="group-list">
        ${groups
          .map(
            (g) => `
          <div class="group-item">
            <div class="g-name">${g.name}</div>
            <div class="g-desc">${g.description || ""}</div>
            <div class="g-members">${g.members.map((m) => m.name).join(" · ") || "No certs assigned yet"}</div>
          </div>`
          )
          .join("")}
      </div>
      <div class="form-card" style="margin-top:16px;max-width:420px;">
        <div class="field">
          <label>New group name</label>
          <input type="text" id="new-group-name" placeholder="e.g. Microsoft Associate" />
        </div>
        <div class="field">
          <label>Description</label>
          <input type="text" id="new-group-desc" placeholder="Optional" />
        </div>
        <button class="btn" onclick="createGroup()">Add group</button>
      </div>
    </div>`;
}

async function saveThreshold() {
  const value = document.getElementById("threshold-input").value;
  await api("/api/settings", { method: "PUT", body: { warning_threshold_days: Number(value) } });
  renderSettings();
}

async function createGroup() {
  const name = document.getElementById("new-group-name").value.trim();
  const description = document.getElementById("new-group-desc").value.trim();
  if (!name) { alert("Group name is required."); return; }
  await api("/api/groups", { method: "POST", body: { name, description } });
  renderSettings();
}
