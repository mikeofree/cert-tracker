const APP = document.getElementById("app");
const NAV = document.getElementById("nav");
const DEFAULT_VALIDITY_DAYS = 1095; // fallback window (3yr) when earned_date is unknown

let editMode = localStorage.getItem("certtracker_edit_mode") === "1";

function toggleEditMode() {
  editMode = !editMode;
  localStorage.setItem("certtracker_edit_mode", editMode ? "1" : "0");
  router();
}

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

function badgeVisual(cert, size = "default") {
  const color = ringColor(cert.status);
  const pct = cert.status === "none" ? 1 : ringPercent(cert);
  const deg = Math.round(pct * 360);
  const track = `conic-gradient(from 0deg, ${color} 0deg ${deg}deg, var(--border) ${deg}deg 360deg)`;
  const inner = cert.logo_path
    ? `<img src="/uploads/${cert.logo_path}" alt="${cert.name} logo" />`
    : `<span class="initials">${initials(cert.name)}</span>`;
  const sizeClass = size === "large" ? " ring-wrap-lg" : "";
  return `
    <div class="ring-wrap${sizeClass}">
      <div class="ring-track" style="background:${track}"></div>
      <div class="ring-inner">${inner}</div>
    </div>`;
}

// ---------------------------------------------------------------- router

const routes = {
  "/dashboard": renderDashboard,
  "/renewal": renderRenewal,
  "/portals": renderPortals,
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
      <div class="detail-badge">${badgeVisual(cert, "large")}</div>
      <div class="detail-info">
        <dl>
          <dt>Status</dt><dd class="status-${cert.status}">${statusLabel(cert)}</dd>
          <dt>Earned</dt><dd>${fmtDate(cert.earned_date)}</dd>
          <dt>Expires</dt><dd>${fmtDate(cert.expiry_date)}</dd>
          <dt>Renewal link</dt><dd>${cert.renewal_url ? `<a href="${cert.renewal_url}" target="_blank" rel="noopener">${cert.renewal_url}</a>` : "—"}</dd>
          <dt>Notes</dt><dd>${cert.notes || "—"}</dd>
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
    </div>

    <div class="pdf-section">
      <h3>Certificate</h3>
      ${
        cert.pdf_path
          ? `<div class="pdf-viewer-wrap">
               <iframe class="pdf-viewer" src="/uploads/${cert.pdf_path}" title="${cert.name} certificate PDF"></iframe>
               <a class="btn secondary" style="margin-top:10px;" href="/uploads/${cert.pdf_path}" target="_blank" rel="noopener">Open in new tab ↗</a>
             </div>`
          : `<div class="empty-state">No certificate PDF uploaded yet.</div>`
      }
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

// ---------------------------------------------------------------- renewal guides

function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function renderRenewal() {
  APP.innerHTML = `
    <div class="page-toolbar">
      <button class="gear-btn ${editMode ? "active" : ""}" onclick="toggleEditMode()" title="Toggle edit mode">⚙</button>
    </div>
    <div class="page-header">
      <div>
        <h1 class="page-title">Renewal guides</h1>
        <p class="page-sub">Your own steps, baseline credits, and links for keeping each track current.</p>
      </div>
    </div>
    <div id="guides-list"></div>
    ${
      editMode
        ? `
    <div class="form-card" style="max-width:560px;">
      <h3 style="margin-top:0;font-size:15px;">Add a new renewal guide</h3>
      <div class="field">
        <label>Title</label>
        <input type="text" id="new-guide-title" placeholder="e.g. AWS Solutions Architect" />
      </div>
      <div class="field">
        <label>Baseline credits / requirement</label>
        <input type="text" id="new-guide-credits" placeholder="e.g. 40 CE units per 3-yr cycle" />
      </div>
      <div class="field">
        <label>Notes</label>
        <textarea id="new-guide-notes" placeholder="Optional context"></textarea>
      </div>
      <button class="btn" onclick="createGuide()">Add guide</button>
    </div>`
        : ""
    }`;
  await loadGuides();
}

async function loadGuides() {
  const { guides } = await api("/api/guides");
  const list = document.getElementById("guides-list");
  if (guides.length === 0) {
    list.innerHTML = `<div class="empty-state">No renewal guides yet — add one below.</div>`;
    return;
  }
  list.innerHTML = guides.map((g) => guideCardHtml(g)).join("");
}

function guideCardHtml(g) {
  const total = g.steps.length;
  const doneCount = g.steps.filter((s) => s.done).length;
  return `
    <div class="guide-card" id="guide-${g.id}">
      <div class="guide-header">
        <h3 class="guide-title">${escapeHtml(g.title)}</h3>
        <span class="guide-progress">${doneCount}/${total} done</span>
      </div>
      ${g.baseline_credits ? `<div class="guide-credits-pill">${escapeHtml(g.baseline_credits)}</div>` : ""}
      ${g.notes ? `<p class="guide-notes">${escapeHtml(g.notes)}</p>` : ""}

      <div class="step-list">
        ${g.steps
          .map(
            (s) => `
          <div class="step-item ${s.done ? "done" : ""}">
            <input type="checkbox" class="step-checkbox" ${s.done ? "checked" : ""} onchange="toggleStep(${s.id}, ${g.id}, this.checked)" />
            <div class="step-body">
              <div class="step-text">${escapeHtml(s.text)}</div>
              ${s.url ? `<a class="step-link" href="${s.url}" target="_blank" rel="noopener">${escapeHtml(s.url)} ↗</a>` : ""}
            </div>
            ${editMode ? `<button class="step-remove" title="Remove step" onclick="removeStep(${s.id}, ${g.id})">✕</button>` : ""}
          </div>`
          )
          .join("")}
      </div>

      ${
        editMode
          ? `
      <div class="add-step-row">
        <input type="text" class="step-text-input" id="new-step-text-${g.id}" placeholder="Add your own step..." />
        <input type="url" class="step-url-input" id="new-step-url-${g.id}" placeholder="Optional link" />
        <button class="btn secondary" onclick="addStep(${g.id})">+ Add step</button>
      </div>

      <div class="guide-actions">
        <button class="btn secondary" onclick="toggleGuideEdit(${g.id})">Edit guide</button>
        <button class="btn danger" onclick="deleteGuide(${g.id})">Delete guide</button>
      </div>
      <div id="guide-edit-${g.id}"></div>`
          : ""
      }
    </div>`;
}

async function toggleStep(stepId, guideId, checked) {
  await api(`/api/steps/${stepId}`, { method: "PUT", body: { done: checked } });
  loadGuides();
}

async function removeStep(stepId, guideId) {
  await api(`/api/steps/${stepId}`, { method: "DELETE" });
  loadGuides();
}

async function addStep(guideId) {
  const textEl = document.getElementById(`new-step-text-${guideId}`);
  const urlEl = document.getElementById(`new-step-url-${guideId}`);
  const text = textEl.value.trim();
  if (!text) return;
  await api(`/api/guides/${guideId}/steps`, { method: "POST", body: { text, url: urlEl.value.trim() } });
  loadGuides();
}

async function toggleGuideEdit(guideId) {
  const { guides } = await api("/api/guides");
  const g = guides.find((x) => x.id === guideId);
  const panel = document.getElementById(`guide-edit-${guideId}`);
  if (panel.innerHTML) { panel.innerHTML = ""; return; }
  panel.innerHTML = `
    <div class="guide-edit-form">
      <input type="text" id="edit-title-${guideId}" value="${escapeHtml(g.title)}" placeholder="Title" />
      <input type="text" id="edit-credits-${guideId}" value="${escapeHtml(g.baseline_credits || "")}" placeholder="Baseline credits" />
      <textarea id="edit-notes-${guideId}" placeholder="Notes">${escapeHtml(g.notes || "")}</textarea>
      <div class="form-actions" style="margin-top:0;">
        <button class="btn" onclick="saveGuideEdit(${guideId})">Save</button>
        <button class="btn secondary" onclick="document.getElementById('guide-edit-${guideId}').innerHTML=''">Cancel</button>
      </div>
    </div>`;
}

async function saveGuideEdit(guideId) {
  const title = document.getElementById(`edit-title-${guideId}`).value.trim();
  const baseline_credits = document.getElementById(`edit-credits-${guideId}`).value.trim();
  const notes = document.getElementById(`edit-notes-${guideId}`).value.trim();
  await api(`/api/guides/${guideId}`, { method: "PUT", body: { title, baseline_credits, notes } });
  loadGuides();
}

async function deleteGuide(guideId) {
  if (!confirm("Delete this renewal guide and all its steps?")) return;
  await api(`/api/guides/${guideId}`, { method: "DELETE" });
  loadGuides();
}

async function createGuide() {
  const title = document.getElementById("new-guide-title").value.trim();
  const baseline_credits = document.getElementById("new-guide-credits").value.trim();
  const notes = document.getElementById("new-guide-notes").value.trim();
  if (!title) { alert("Title is required."); return; }
  await api("/api/guides", { method: "POST", body: { title, baseline_credits, notes } });
  document.getElementById("new-guide-title").value = "";
  document.getElementById("new-guide-credits").value = "";
  document.getElementById("new-guide-notes").value = "";
  loadGuides();
}

// ---------------------------------------------------------------- certification portals

async function renderPortals() {
  APP.innerHTML = `
    <div class="page-toolbar">
      <button class="gear-btn ${editMode ? "active" : ""}" onclick="toggleEditMode()" title="Toggle edit mode">⚙</button>
    </div>
    <div class="page-header">
      <div>
        <h1 class="page-title">Certification portals</h1>
        <p class="page-sub">Quick links to each vendor's tracking site — grouped so all your CompTIA, Cisco, etc. links live in one place.</p>
      </div>
    </div>
    <div id="portals-list"></div>
    ${
      editMode
        ? `
    <div class="form-card" style="max-width:480px;">
      <h3 style="margin-top:0;font-size:15px;">Add a new vendor</h3>
      <div class="field">
        <label>Vendor name</label>
        <input type="text" id="new-portal-vendor" placeholder="e.g. AWS" />
      </div>
      <button class="btn" onclick="createPortal()">Add vendor</button>
    </div>`
        : ""
    }`;
  await loadPortals();
}

async function loadPortals() {
  const { portals } = await api("/api/portals");
  const list = document.getElementById("portals-list");
  if (portals.length === 0) {
    list.innerHTML = `<div class="empty-state">No vendors yet — add one below.</div>`;
    return;
  }
  list.innerHTML = portals.map((g) => portalCardHtml(g)).join("");
}

function portalCardHtml(g) {
  return `
    <div class="portal-card" id="portal-${g.id}">
      <div class="portal-header">
        <h3 class="portal-vendor-name">${escapeHtml(g.vendor_name)}</h3>
      </div>

      <div class="portal-link-list">
        ${g.links
          .map(
            (l) => `
          <div class="portal-link-item">
            <div>
              <a href="${l.url}" target="_blank" rel="noopener">${escapeHtml(l.label)} ↗</a>
              <span class="portal-link-url">${escapeHtml(l.url)}</span>
            </div>
            ${editMode ? `<button class="step-remove" title="Remove link" onclick="removePortalLink(${l.id}, ${g.id})">✕</button>` : ""}
          </div>`
          )
          .join("") || `<div class="empty-state" style="padding:12px 0;">No links yet.</div>`}
      </div>

      ${
        editMode
          ? `
      <div class="add-link-row">
        <input type="text" class="link-label-input" id="new-link-label-${g.id}" placeholder="Label, e.g. Certification Account" />
        <input type="url" class="link-url-input" id="new-link-url-${g.id}" placeholder="https://..." />
        <button class="btn secondary" onclick="addPortalLink(${g.id})">+ Add link</button>
      </div>

      <div class="portal-actions">
        <button class="btn secondary" onclick="togglePortalEdit(${g.id})">Rename vendor</button>
        <button class="btn danger" onclick="deletePortal(${g.id})">Delete vendor</button>
      </div>
      <div id="portal-edit-${g.id}"></div>`
          : ""
      }
    </div>`;
}

async function removePortalLink(linkId, groupId) {
  await api(`/api/portal-links/${linkId}`, { method: "DELETE" });
  loadPortals();
}

async function addPortalLink(groupId) {
  const labelEl = document.getElementById(`new-link-label-${groupId}`);
  const urlEl = document.getElementById(`new-link-url-${groupId}`);
  const label = labelEl.value.trim();
  const url = urlEl.value.trim();
  if (!label || !url) { alert("Both a label and a URL are needed."); return; }
  await api(`/api/portals/${groupId}/links`, { method: "POST", body: { label, url } });
  loadPortals();
}

async function togglePortalEdit(groupId) {
  const { portals } = await api("/api/portals");
  const g = portals.find((x) => x.id === groupId);
  const panel = document.getElementById(`portal-edit-${groupId}`);
  if (panel.innerHTML) { panel.innerHTML = ""; return; }
  panel.innerHTML = `
    <div class="guide-edit-form">
      <input type="text" id="edit-vendor-${groupId}" value="${escapeHtml(g.vendor_name)}" placeholder="Vendor name" />
      <div class="form-actions" style="margin-top:0;">
        <button class="btn" onclick="savePortalEdit(${groupId})">Save</button>
        <button class="btn secondary" onclick="document.getElementById('portal-edit-${groupId}').innerHTML=''">Cancel</button>
      </div>
    </div>`;
}

async function savePortalEdit(groupId) {
  const vendor_name = document.getElementById(`edit-vendor-${groupId}`).value.trim();
  if (!vendor_name) { alert("Vendor name is required."); return; }
  await api(`/api/portals/${groupId}`, { method: "PUT", body: { vendor_name } });
  loadPortals();
}

async function deletePortal(groupId) {
  if (!confirm("Delete this vendor and all its links?")) return;
  await api(`/api/portals/${groupId}`, { method: "DELETE" });
  loadPortals();
}

async function createPortal() {
  const vendor_name = document.getElementById("new-portal-vendor").value.trim();
  if (!vendor_name) { alert("Vendor name is required."); return; }
  await api("/api/portals", { method: "POST", body: { vendor_name } });
  document.getElementById("new-portal-vendor").value = "";
  loadPortals();
}
