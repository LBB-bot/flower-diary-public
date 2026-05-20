const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = __dirname;
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "0.0.0.0";
const adminPassword = process.env.FLOWER_ADMIN_PASSWORD || "";
const dataDir = path.resolve(process.env.FLOWER_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || root);
const storePath = path.join(dataDir, ".access-store.json");
const bundledStorePath = path.join(root, ".access-store.json");
const adminSessions = new Map();
const adminSessionMs = 12 * 60 * 60 * 1000;
const maxJsonBodyBytes = 120 * 1024 * 1024;

function ensureStorePath() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (storePath !== bundledStorePath && !fs.existsSync(storePath) && fs.existsSync(bundledStorePath)) {
    fs.copyFileSync(bundledStorePath, storePath);
  }
}

ensureStorePath();

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function loadStore() {
  try {
    const raw = fs.readFileSync(storePath, "utf8").replace(/^\uFEFF/, "");
    const store = JSON.parse(raw);
    return {
      requests: Array.isArray(store.requests) ? store.requests : [],
      approvals: store.approvals && typeof store.approvals === "object" ? store.approvals : {},
      entries: Array.isArray(store.entries) ? store.entries : [],
      plants: Array.isArray(store.plants) ? store.plants : [],
      friends: store.friends && typeof store.friends === "object" ? store.friends : {},
    };
  } catch {
    return { requests: [], approvals: {}, entries: [], plants: [], friends: {} };
  }
}

function saveStore(store) {
  fs.writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";

    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > maxJsonBodyBytes) {
        reject(new Error("Request body is too large"));
        request.destroy();
      }
    });

    request.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
  });
}

function normalizeDeviceId(value) {
  return String(value || "").trim().slice(0, 128);
}

function sanitizeText(value, maxLength = 120) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeFriendCode(value) {
  return String(value || "").trim().toUpperCase().slice(0, 24);
}

function getAuthToken(request) {
  const header = request.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

function isAdminAuthenticated(request) {
  const token = getAuthToken(request);
  const session = adminSessions.get(token);

  if (!session) return false;

  if (session.expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return false;
  }

  return true;
}

function requireAdmin(request, response) {
  if (isAdminAuthenticated(request)) return true;
  sendJson(response, 401, { error: "需要管理员登录" });
  return false;
}

function getRequestStatus(store, deviceId) {
  if (store.approvals[deviceId]?.status === "approved") return "approved";
  if (store.approvals[deviceId]?.status === "denied") return "denied";

  const latestRequest = [...store.requests].reverse().find((request) => request.deviceId === deviceId);
  return latestRequest?.status || "none";
}

function compactNamePrefix(name, deviceId = "") {
  const cleaned = String(name || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (cleaned) return cleaned.slice(0, 3).padEnd(3, "X");

  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const hash = crypto.createHash("sha256").update(String(deviceId)).digest();
  return [0, 1, 2].map((index) => alphabet[hash[index] % alphabet.length]).join("");
}

function generateFriendCode(name, deviceId, store) {
  const prefix = compactNamePrefix(name, deviceId);
  const usedCodes = new Set(store.requests.map((request) => request.friendCode).filter(Boolean));
  let counter = 0;

  while (counter < 1000) {
    const hash = crypto
      .createHash("sha256")
      .update(`${deviceId}:${name}:${counter}`)
      .digest("hex");
    const suffix = String(parseInt(hash.slice(0, 8), 16) % 10000).padStart(4, "0");
    const friendCode = `${prefix}-${suffix}`;

    if (!usedCodes.has(friendCode)) return friendCode;
    counter += 1;
  }

  return `${prefix}-${crypto.randomInt(1000, 9999)}`;
}

function ensureFriendCode(accessRequest, store) {
  if (!accessRequest) return null;

  if (!accessRequest.friendCode) {
    accessRequest.friendCode = generateFriendCode(accessRequest.name, accessRequest.deviceId, store);
    accessRequest.updatedAt = new Date().toISOString();
    saveStore(store);
  }

  return accessRequest.friendCode;
}

function findLatestRequest(store, deviceId) {
  return [...store.requests].reverse().find((item) => item.deviceId === deviceId) || null;
}

function findApprovedRequestByCode(store, code) {
  const normalizedCode = normalizeFriendCode(code);
  if (!normalizedCode) return null;
  return (
    store.requests.find(
      (item) => item.status === "approved" && normalizeFriendCode(item.friendCode) === normalizedCode,
    ) || null
  );
}

function publicProfileFromRequest(accessRequest) {
  if (!accessRequest) return null;
  return {
    id: `remote-${accessRequest.deviceId}`,
    name: accessRequest.name,
    bio: accessRequest.bio || "已通过访问审批",
    code: accessRequest.friendCode,
    deviceId: accessRequest.deviceId,
  };
}

function sanitizeEntry(entry, ownerRequest) {
  const plant = entry.plant || {};
  return {
    id: sanitizeText(entry.id, 120),
    deviceId: ownerRequest.deviceId,
    ownerName: ownerRequest.name,
    ownerCode: ownerRequest.friendCode,
    plantId: sanitizeText(entry.plantId, 120),
    plantName: sanitizeText(plant.name || entry.plantName, 80),
    plantTypeId: sanitizeText(plant.typeId || entry.plantTypeId, 40),
    plantLocation: sanitizeText(plant.location || entry.plantLocation, 80),
    date: sanitizeText(entry.date, 20),
    mood: sanitizeText(entry.mood, 40),
    height: sanitizeText(entry.height, 20),
    note: sanitizeText(entry.note, 1000),
    photo: String(entry.photo || ""),
    createdAt: sanitizeText(entry.createdAt, 40) || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function sanitizePlant(plant, ownerRequest) {
  return {
    id: sanitizeText(plant.id, 120),
    deviceId: ownerRequest.deviceId,
    ownerCode: ownerRequest.friendCode,
    name: sanitizeText(plant.name, 80),
    typeId: sanitizeText(plant.typeId, 40) || "rose",
    location: sanitizeText(plant.location, 80),
    createdAt: sanitizeText(plant.createdAt, 40) || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function sanitizeFriendCodes(codes, ownerCode, store) {
  const approvedCodes = new Set(
    store.requests
      .filter((request) => request.status === "approved" && request.friendCode)
      .map((request) => normalizeFriendCode(request.friendCode)),
  );

  return Array.from(
    new Set(
      (Array.isArray(codes) ? codes : [])
        .map(normalizeFriendCode)
        .filter((code) => code && code !== normalizeFriendCode(ownerCode) && approvedCodes.has(code)),
    ),
  );
}

function entriesToPlants(entries, ownerCode) {
  const plants = new Map();

  entries
    .filter((entry) => normalizeFriendCode(entry.ownerCode) === normalizeFriendCode(ownerCode))
    .forEach((entry) => {
      if (!entry.plantId || plants.has(entry.plantId)) return;
      plants.set(entry.plantId, {
        id: entry.plantId,
        ownerCode,
        name: entry.plantName || "未命名植物",
        typeId: entry.plantTypeId || "rose",
        location: entry.plantLocation || "",
        createdAt: entry.createdAt || entry.date || new Date().toISOString(),
        updatedAt: entry.updatedAt || new Date().toISOString(),
      });
    });

  return Array.from(plants.values());
}

function stateForRequest(store, ownerRequest) {
  ensureFriendCode(ownerRequest, store);
  const ownerCode = ownerRequest.friendCode;
  const friendCodes = store.friends[ownerCode] || [];
  const plants = store.plants.filter((plant) => normalizeFriendCode(plant.ownerCode) === normalizeFriendCode(ownerCode));
  const entries = store.entries.filter((entry) => normalizeFriendCode(entry.ownerCode) === normalizeFriendCode(ownerCode));
  const synthesizedPlants = plants.length ? plants : entriesToPlants(entries, ownerCode);

  return {
    profile: publicProfileFromRequest(ownerRequest),
    plants: synthesizedPlants,
    entries,
    friendCodes,
    friends: friendCodes
      .map((code) => findApprovedRequestByCode(store, code))
      .filter(Boolean)
      .map(publicProfileFromRequest),
  };
}

async function handleApi(request, response, url) {
  try {
    if (request.method === "POST" && url.pathname === "/api/admin/login") {
      const body = await readJsonBody(request);

      if (!adminPassword) {
        sendJson(response, 500, { error: "管理员密码尚未配置，请先设置 FLOWER_ADMIN_PASSWORD 环境变量" });
        return;
      }

      if (body.password !== adminPassword) {
        sendJson(response, 401, { error: "管理员密码不正确" });
        return;
      }

      const token = crypto.randomBytes(32).toString("hex");
      const expiresAt = Date.now() + adminSessionMs;
      adminSessions.set(token, { expiresAt });
      sendJson(response, 200, { token, expiresAt });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/admin/session") {
      sendJson(response, isAdminAuthenticated(request) ? 200 : 401, {
        authenticated: isAdminAuthenticated(request),
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/admin/requests") {
      if (!requireAdmin(request, response)) return;
      const store = loadStore();
      const requests = [...store.requests].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      requests.forEach((accessRequest) => ensureFriendCode(accessRequest, store));
      sendJson(response, 200, { requests });
      return;
    }

    const adminActionMatch = url.pathname.match(/^\/api\/admin\/requests\/([^/]+)\/(approve|deny)$/);
    if (request.method === "POST" && adminActionMatch) {
      if (!requireAdmin(request, response)) return;
      const [, requestId, action] = adminActionMatch;
      const store = loadStore();
      const accessRequest = store.requests.find((item) => item.id === requestId);

      if (!accessRequest) {
        sendJson(response, 404, { error: "没有找到这个请求" });
        return;
      }

      const status = action === "approve" ? "approved" : "denied";
      const now = new Date().toISOString();
      ensureFriendCode(accessRequest, store);
      accessRequest.status = status;
      accessRequest.updatedAt = now;
      accessRequest.reviewedAt = now;
      store.approvals[accessRequest.deviceId] = {
        status,
        requestId,
        updatedAt: now,
      };
      saveStore(store);
      sendJson(response, 200, { request: accessRequest });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/devices/approve") {
      if (!requireAdmin(request, response)) return;
      const body = await readJsonBody(request);
      const deviceId = normalizeDeviceId(body.deviceId);

      if (!deviceId) {
        sendJson(response, 400, { error: "缺少设备编号" });
        return;
      }

      const store = loadStore();
      const now = new Date().toISOString();
      let accessRequest = [...store.requests].reverse().find((item) => item.deviceId === deviceId);

      if (!accessRequest) {
        accessRequest = {
          id: crypto.randomBytes(10).toString("hex"),
          deviceId,
          name: sanitizeText(body.name, 40) || "管理员设备",
          note: "管理员手动允许本设备访问主网站",
          status: "approved",
          friendCode: generateFriendCode(body.name || "管理员设备", deviceId, store),
          createdAt: now,
          updatedAt: now,
          reviewedAt: now,
          userAgent: sanitizeText(request.headers["user-agent"], 220),
        };
        store.requests.push(accessRequest);
      } else {
        ensureFriendCode(accessRequest, store);
        accessRequest.status = "approved";
        accessRequest.updatedAt = now;
        accessRequest.reviewedAt = now;
      }

      store.approvals[deviceId] = {
        status: "approved",
        requestId: accessRequest.id,
        updatedAt: now,
      };
      saveStore(store);
      sendJson(response, 200, { request: accessRequest });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/access/status") {
      const deviceId = normalizeDeviceId(url.searchParams.get("deviceId"));

      if (!deviceId) {
        sendJson(response, 400, { error: "缺少设备编号" });
        return;
      }

      const store = loadStore();
      const latestRequest = findLatestRequest(store, deviceId);
      ensureFriendCode(latestRequest, store);
      sendJson(response, 200, {
        status: getRequestStatus(store, deviceId),
        request: latestRequest,
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/profile") {
      const body = await readJsonBody(request);
      const deviceId = normalizeDeviceId(body.deviceId);

      if (!deviceId) {
        sendJson(response, 400, { error: "缺少设备编号" });
        return;
      }

      const store = loadStore();
      const accessRequest = findLatestRequest(store, deviceId);

      if (!accessRequest || getRequestStatus(store, deviceId) !== "approved") {
        sendJson(response, 403, { error: "设备尚未通过审批" });
        return;
      }

      ensureFriendCode(accessRequest, store);
      const ownerCode = accessRequest.friendCode;
      const nextName = sanitizeText(body.name, 40) || accessRequest.name;
      const nextBio = sanitizeText(body.bio, 80);
      const now = new Date().toISOString();
      store.requests.forEach((requestItem) => {
        if (normalizeFriendCode(requestItem.friendCode) === normalizeFriendCode(ownerCode)) {
          requestItem.name = nextName;
          requestItem.bio = nextBio;
          requestItem.updatedAt = now;
        }
      });
      store.entries.forEach((entry) => {
        if (normalizeFriendCode(entry.ownerCode) === normalizeFriendCode(ownerCode)) {
          entry.ownerName = nextName;
          entry.ownerCode = ownerCode;
          entry.updatedAt = now;
        }
      });
      saveStore(store);
      sendJson(response, 200, { profile: publicProfileFromRequest(accessRequest) });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/state") {
      const deviceId = normalizeDeviceId(url.searchParams.get("deviceId"));

      if (!deviceId) {
        sendJson(response, 400, { error: "缺少设备编号" });
        return;
      }

      const store = loadStore();
      const ownerRequest = findLatestRequest(store, deviceId);

      if (!ownerRequest || getRequestStatus(store, deviceId) !== "approved") {
        sendJson(response, 403, { error: "设备尚未通过审批" });
        return;
      }

      sendJson(response, 200, stateForRequest(store, ownerRequest));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/state/sync") {
      const body = await readJsonBody(request);
      const deviceId = normalizeDeviceId(body.deviceId);

      if (!deviceId) {
        sendJson(response, 400, { error: "缺少设备编号" });
        return;
      }

      const store = loadStore();
      const ownerRequest = findLatestRequest(store, deviceId);

      if (!ownerRequest || getRequestStatus(store, deviceId) !== "approved") {
        sendJson(response, 403, { error: "设备尚未通过审批" });
        return;
      }

      ensureFriendCode(ownerRequest, store);
      const ownerCode = ownerRequest.friendCode;
      const now = new Date().toISOString();
      const profile = body.profile || {};

      if (profile.name || profile.bio !== undefined) {
        const nextName = sanitizeText(profile.name, 40) || ownerRequest.name;
        const nextBio = sanitizeText(profile.bio, 80);
        store.requests.forEach((accessRequest) => {
          if (normalizeFriendCode(accessRequest.friendCode) === normalizeFriendCode(ownerCode)) {
            accessRequest.name = nextName;
            accessRequest.bio = nextBio;
            accessRequest.updatedAt = now;
          }
        });
        store.entries.forEach((entry) => {
          if (normalizeFriendCode(entry.ownerCode) === normalizeFriendCode(ownerCode)) {
            entry.ownerName = nextName;
            entry.updatedAt = now;
          }
        });
      }

      const replace = body.replace === true;
      const plants = (Array.isArray(body.plants) ? body.plants : [])
        .map((plant) => sanitizePlant(plant, ownerRequest))
        .filter((plant) => plant.id && plant.name);
      const entries = (Array.isArray(body.entries) ? body.entries : [])
        .map((entry) => sanitizeEntry(entry, ownerRequest))
        .filter((entry) => entry.id && entry.plantId && entry.date);
      const friendCodes = sanitizeFriendCodes(body.friendCodes, ownerCode, store);

      if (replace) {
        store.plants = [
          ...store.plants.filter((plant) => normalizeFriendCode(plant.ownerCode) !== normalizeFriendCode(ownerCode)),
          ...plants,
        ];
        store.entries = [
          ...store.entries.filter((entry) => normalizeFriendCode(entry.ownerCode) !== normalizeFriendCode(ownerCode)),
          ...entries,
        ];
        store.friends[ownerCode] = friendCodes;
      } else {
        const plantKeys = new Set(plants.map((plant) => `${normalizeFriendCode(plant.ownerCode)}:${plant.id}`));
        const entryKeys = new Set(entries.map((entry) => `${normalizeFriendCode(entry.ownerCode)}:${entry.id}`));
        store.plants = [
          ...store.plants.filter((plant) => !plantKeys.has(`${normalizeFriendCode(plant.ownerCode)}:${plant.id}`)),
          ...plants,
        ];
        store.entries = [
          ...store.entries.filter((entry) => !entryKeys.has(`${normalizeFriendCode(entry.ownerCode)}:${entry.id}`)),
          ...entries,
        ];
        store.friends[ownerCode] = Array.from(new Set([...(store.friends[ownerCode] || []), ...friendCodes]));
      }

      saveStore(store);
      sendJson(response, 200, stateForRequest(store, ownerRequest));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/access/request") {
      const body = await readJsonBody(request);
      const deviceId = normalizeDeviceId(body.deviceId);

      if (!deviceId) {
        sendJson(response, 400, { error: "缺少设备编号" });
        return;
      }

      const store = loadStore();
      const now = new Date().toISOString();
      const existingPending = store.requests.find((item) => item.deviceId === deviceId && item.status === "pending");
      const claimCode = normalizeFriendCode(body.claimCode);
      const claimedRequest = claimCode ? findApprovedRequestByCode(store, claimCode) : null;

      if (claimCode && !claimedRequest) {
        sendJson(response, 404, { error: "没有找到这个旧好友码" });
        return;
      }

      if (store.approvals[deviceId]?.status === "approved") {
        const latestRequest = findLatestRequest(store, deviceId);
        ensureFriendCode(latestRequest, store);
        sendJson(response, 200, { status: "approved", request: latestRequest });
        return;
      }

      if (existingPending) {
        existingPending.name = sanitizeText(body.name, 40) || existingPending.name;
        existingPending.note = sanitizeText(body.note, 240);
        if (claimedRequest?.friendCode) {
          existingPending.friendCode = claimedRequest.friendCode;
          existingPending.bio = claimedRequest.bio || existingPending.bio;
        }
        existingPending.updatedAt = now;
        saveStore(store);
        sendJson(response, 200, { status: "pending", request: existingPending });
        return;
      }

      const accessRequest = {
        id: crypto.randomBytes(10).toString("hex"),
        deviceId,
        name: sanitizeText(body.name, 40) || claimedRequest?.name || "未命名访客",
        note: sanitizeText(body.note, 240),
        status: "pending",
        friendCode: claimedRequest?.friendCode || generateFriendCode(body.name, deviceId, store),
        bio: claimedRequest?.bio || "",
        createdAt: now,
        updatedAt: now,
        userAgent: sanitizeText(request.headers["user-agent"], 220),
      };

      store.requests.push(accessRequest);
      store.approvals[deviceId] = {
        status: "pending",
        requestId: accessRequest.id,
        updatedAt: now,
      };
      saveStore(store);
      sendJson(response, 200, { status: "pending", request: accessRequest });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/friends/lookup") {
      const code = String(url.searchParams.get("code") || "").trim().toUpperCase();

      if (!code) {
        sendJson(response, 400, { error: "缺少好友码" });
        return;
      }

      const store = loadStore();
      store.requests.forEach((accessRequest) => ensureFriendCode(accessRequest, store));
      const friend = store.requests.find(
        (item) => item.status === "approved" && String(item.friendCode || "").toUpperCase() === code,
      );

      if (!friend) {
        sendJson(response, 404, { error: "没有找到这个好友码" });
        return;
      }

      sendJson(response, 200, {
        friend: publicProfileFromRequest(friend),
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/entries/sync") {
      const body = await readJsonBody(request);
      const deviceId = normalizeDeviceId(body.deviceId);

      if (!deviceId) {
        sendJson(response, 400, { error: "缺少设备编号" });
        return;
      }

      const store = loadStore();
      const ownerRequest = findLatestRequest(store, deviceId);

      if (!ownerRequest || getRequestStatus(store, deviceId) !== "approved") {
        sendJson(response, 403, { error: "设备尚未通过审批" });
        return;
      }

      ensureFriendCode(ownerRequest, store);
      const entries = Array.isArray(body.entries) ? body.entries : [];
      const sanitizedEntries = entries
        .map((entry) => sanitizeEntry(entry, ownerRequest))
        .filter((entry) => entry.id && entry.plantId && entry.date);

      store.entries = [
        ...store.entries.filter((entry) => entry.deviceId !== deviceId),
        ...sanitizedEntries,
      ];
      saveStore(store);
      sendJson(response, 200, { synced: sanitizedEntries.length });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/entries") {
      const codes = String(url.searchParams.get("codes") || "")
        .split(",")
        .map((code) => code.trim().toUpperCase())
        .filter(Boolean);

      if (!codes.length) {
        sendJson(response, 200, { entries: [] });
        return;
      }

      const codeSet = new Set(codes);
      const store = loadStore();
      const entries = store.entries
        .filter((entry) => codeSet.has(String(entry.ownerCode || "").toUpperCase()))
        .sort((a, b) => {
          const dateDelta = String(b.date).localeCompare(String(a.date));
          return dateDelta || String(b.createdAt).localeCompare(String(a.createdAt));
        });

      sendJson(response, 200, { entries });
      return;
    }

    sendJson(response, 404, { error: "API not found" });
  } catch (error) {
    sendJson(response, 500, { error: error.message || "Server error" });
  }
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${port}`);

  if (url.pathname.startsWith("/api/")) {
    handleApi(request, response, url);
    return;
  }

  const requestedPath = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));

  if (requestedPath.startsWith(".") || requestedPath === "server.js") {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  const filePath = path.resolve(root, requestedPath);

  if (!filePath.startsWith(root)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(data);
  });
});

server.listen(port, host, () => {
  console.log(`花花日记已启动：http://127.0.0.1:${port}`);
  console.log(`管理员页面：http://127.0.0.1:${port}/admin.html`);
});
