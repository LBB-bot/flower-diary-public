const ADMIN_TOKEN_KEY = "flower-diary:admin-token:v1";
const ACCESS_DEVICE_KEY = "flower-diary:device-id:v1";

const el = {
  loginPanel: document.querySelector("#adminLoginPanel"),
  adminPanel: document.querySelector("#adminPanel"),
  loginForm: document.querySelector("#adminLoginForm"),
  passwordInput: document.querySelector("#adminPasswordInput"),
  loginHint: document.querySelector("#adminLoginHint"),
  refreshButton: document.querySelector("#refreshRequestsButton"),
  approveThisDeviceButton: document.querySelector("#approveThisDeviceButton"),
  adminStatus: document.querySelector("#adminStatus"),
  pendingCount: document.querySelector("#pendingCount"),
  approvedCount: document.querySelector("#approvedCount"),
  deniedCount: document.querySelector("#deniedCount"),
  requestList: document.querySelector("#requestList"),
  toast: document.querySelector("#toast"),
};

init();

function init() {
  el.loginForm.addEventListener("submit", loginAdmin);
  el.refreshButton.addEventListener("click", loadRequests);
  el.approveThisDeviceButton.addEventListener("click", approveThisDevice);

  if (getAdminToken()) {
    showAdmin();
    loadRequests();
  }
}

async function loginAdmin(event) {
  event.preventDefault();
  el.loginHint.textContent = "正在登录...";

  try {
    const result = await fetchJson("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: el.passwordInput.value }),
    });
    sessionStorage.setItem(ADMIN_TOKEN_KEY, JSON.stringify(result));
    el.passwordInput.value = "";
    showAdmin();
    await loadRequests();
    showToast("已进入管理员界面。");
  } catch (error) {
    el.loginHint.textContent = error.message || "登录失败。";
  }
}

function showAdmin() {
  el.loginPanel.hidden = true;
  el.adminPanel.hidden = false;
}

async function loadRequests() {
  try {
    const result = await fetchJson("/api/admin/requests", {
      headers: getAuthHeaders(),
    });
    renderRequests(result.requests || []);
    el.adminStatus.textContent = `已刷新：${formatDateTime(new Date().toISOString())}`;
  } catch (error) {
    handleAdminError(error);
  }
}

function renderRequests(requests) {
  const pending = requests.filter((request) => request.status === "pending").length;
  const approved = requests.filter((request) => request.status === "approved").length;
  const denied = requests.filter((request) => request.status === "denied").length;

  el.pendingCount.textContent = String(pending);
  el.approvedCount.textContent = String(approved);
  el.deniedCount.textContent = String(denied);

  el.requestList.innerHTML = requests.length
    ? requests.map(renderRequestCard).join("")
    : `<div class="empty-state">还没有收到使用请求。</div>`;

  el.requestList.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => reviewRequest(button.dataset.requestId, button.dataset.action));
  });
}

function renderRequestCard(request) {
  const statusText = {
    pending: "待处理",
    approved: "已同意",
    denied: "已拒绝",
  }[request.status] || request.status;

  return `
    <article class="request-card">
      <div class="request-head">
        <div>
          <p class="request-name">${escapeHtml(request.name || "未命名访客")}</p>
          <p class="request-meta">设备：${escapeHtml(shortDeviceId(request.deviceId))} · 好友码：${escapeHtml(request.friendCode || "生成中")} · ${formatDateTime(request.updatedAt)}</p>
        </div>
        <span class="status-pill ${escapeHtml(request.status)}">${statusText}</span>
      </div>
      <p class="entry-note">${escapeHtml(request.note || "没有填写申请说明。")}</p>
      <p class="request-meta">${escapeHtml(request.userAgent || "未知浏览器")}</p>
      <div class="request-actions">
        <button class="primary-button" type="button" data-request-id="${request.id}" data-action="approve">同意</button>
        <button class="ghost-button danger" type="button" data-request-id="${request.id}" data-action="deny">拒绝</button>
      </div>
    </article>
  `;
}

async function reviewRequest(requestId, action) {
  try {
    await fetchJson(`/api/admin/requests/${requestId}/${action}`, {
      method: "POST",
      headers: getAuthHeaders(),
    });
    await loadRequests();
    showToast(action === "approve" ? "已同意该请求。" : "已拒绝该请求。");
  } catch (error) {
    handleAdminError(error);
  }
}

async function approveThisDevice() {
  try {
    await fetchJson("/api/admin/devices/approve", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify({
        deviceId: ensureDeviceId(),
        name: "管理员设备",
      }),
    });
    await loadRequests();
    showToast("本设备已允许访问主网站。");
  } catch (error) {
    handleAdminError(error);
  }
}

function getAdminToken() {
  const saved = sessionStorage.getItem(ADMIN_TOKEN_KEY);
  if (!saved) return "";

  try {
    const session = JSON.parse(saved);
    if (Number(session.expiresAt) <= Date.now()) {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      return "";
    }
    return session.token || "";
  } catch {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    return "";
  }
}

function getAuthHeaders() {
  return { Authorization: `Bearer ${getAdminToken()}` };
}

function handleAdminError(error) {
  if (String(error.message).includes("管理员登录") || String(error.message).includes("401")) {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    el.adminPanel.hidden = true;
    el.loginPanel.hidden = false;
    el.loginHint.textContent = "请重新输入管理员密码。";
  } else {
    el.adminStatus.textContent = error.message || "操作失败。";
  }
}

function ensureDeviceId() {
  let deviceId = localStorage.getItem(ACCESS_DEVICE_KEY);

  if (!deviceId) {
    deviceId = `device-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(ACCESS_DEVICE_KEY, deviceId);
  }

  return deviceId;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload.error || `请求失败：${response.status}`);
  }

  return payload;
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function shortDeviceId(deviceId) {
  return String(deviceId || "").slice(-10) || "未知设备";
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => el.toast.classList.remove("show"), 2600);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
