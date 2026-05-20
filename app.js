const STORAGE_KEY = "flower-diary:v2";
const ACCESS_DEVICE_KEY = "flower-diary:device-id:v1";
const ACCESS_POLL_MS = 5000;
const MAX_PHOTO_SIZE = 900;
const PHOTO_QUALITY = 0.76;
const DEMO_USER_CODES = new Set(["MIA-1024", "LIN-2036", "QIAO-7188"]);
const DEMO_PLANT_IDS = new Set(["p-rose", "p-pothos", "p-succulent", "p-mint", "p-hydrangea"]);
const DEMO_ENTRY_IDS = new Set(["e-1", "e-2", "e-3"]);

const plantTypes = [
  { id: "rose", name: "玫瑰", color: "#df6b5a", accent: "#f4c3b9", icon: roseIcon },
  { id: "succulent", name: "多肉", color: "#6dbf6f", accent: "#c8e6c9", icon: succulentIcon },
  { id: "orchid", name: "兰花", color: "#8c6bb1", accent: "#e2d6ef", icon: orchidIcon },
  { id: "pothos", name: "绿萝", color: "#2f7a4f", accent: "#cfe6d7", icon: pothosIcon },
  { id: "sunflower", name: "向日葵", color: "#e7aa31", accent: "#f7dfa0", icon: sunflowerIcon },
  { id: "hydrangea", name: "绣球", color: "#557ea8", accent: "#d7e4ef", icon: hydrangeaIcon },
  { id: "mint", name: "薄荷", color: "#48a999", accent: "#ccece6", icon: mintIcon },
];

const moods = {
  "新芽冒出": "🌱",
  "叶片舒展": "🍃",
  "准备开花": "✦",
  "需要观察": "!",
  "状态稳定": "✓",
};

const state = loadState();
let activeUserId = state.activeUserId;
let activeTimeline = "mine";
let selectedPhoto = "";
let isPhotoProcessing = false;
let userDialogMode = "edit";
let accessPollTimer = null;
let remoteFriendEntries = [];
let remoteEntriesLoading = false;
let remoteEntriesLoadedKey = "";
let remoteEntriesLoadToken = 0;
let serverStateReady = false;
let serverStateLoading = false;

const el = {
  lockScreen: document.querySelector("#lockScreen"),
  entryScreen: document.querySelector("#entryScreen"),
  appShell: document.querySelector("#appShell"),
  accessRequestForm: document.querySelector("#accessRequestForm"),
  visitorNameInput: document.querySelector("#visitorNameInput"),
  requestNoteInput: document.querySelector("#requestNoteInput"),
  requestAccessButton: document.querySelector("#requestAccessButton"),
  requestStatus: document.querySelector("#requestStatus"),
  claimCodeInput: document.querySelector("#claimCodeInput"),
  enterAppButton: document.querySelector("#enterAppButton"),
  myProfile: document.querySelector("#myProfile"),
  friendList: document.querySelector("#friendList"),
  friendCount: document.querySelector("#friendCount"),
  friendForm: document.querySelector("#friendForm"),
  friendCode: document.querySelector("#friendCode"),
  welcomeTitle: document.querySelector("#welcomeTitle"),
  statPlants: document.querySelector("#statPlants"),
  statEntries: document.querySelector("#statEntries"),
  statStreak: document.querySelector("#statStreak"),
  statFriends: document.querySelector("#statFriends"),
  plantSelect: document.querySelector("#plantSelect"),
  entryDate: document.querySelector("#entryDate"),
  moodSelect: document.querySelector("#moodSelect"),
  heightInput: document.querySelector("#heightInput"),
  noteInput: document.querySelector("#noteInput"),
  photoInput: document.querySelector("#photoInput"),
  photoPreview: document.querySelector("#photoPreview"),
  checkinForm: document.querySelector("#checkinForm"),
  plantCards: document.querySelector("#plantCards"),
  timeline: document.querySelector("#timeline"),
  mineTab: document.querySelector("#mineTab"),
  friendsTab: document.querySelector("#friendsTab"),
  plantDialog: document.querySelector("#plantDialog"),
  plantForm: document.querySelector("#plantForm"),
  plantTypeSelect: document.querySelector("#plantTypeSelect"),
  plantNameInput: document.querySelector("#plantNameInput"),
  plantLocationInput: document.querySelector("#plantLocationInput"),
  addPlantButton: document.querySelector("#addPlantButton"),
  savePlantButton: document.querySelector("#savePlantButton"),
  userDialog: document.querySelector("#userDialog"),
  userDialogTitle: document.querySelector("#userDialogTitle"),
  userNameInput: document.querySelector("#userNameInput"),
  userBioInput: document.querySelector("#userBioInput"),
  userBioField: document.querySelector("#userBioInput").closest("label"),
  saveUserButton: document.querySelector("#saveUserButton"),
  exportButton: document.querySelector("#exportButton"),
  resetButton: document.querySelector("#resetButton"),
  toast: document.querySelector("#toast"),
};

init();

function init() {
  el.entryDate.value = today();
  el.plantTypeSelect.innerHTML = plantTypes.map((type) => `<option value="${type.id}">${type.name}</option>`).join("");

  el.addPlantButton.addEventListener("click", () => {
    el.plantNameInput.value = "";
    el.plantLocationInput.value = "";
    el.plantDialog.showModal();
    requestAnimationFrame(() => el.plantNameInput.focus());
  });

  el.savePlantButton.addEventListener("click", savePlant);

  el.accessRequestForm.addEventListener("submit", requestAccess);
  el.enterAppButton.addEventListener("click", showApp);
  el.saveUserButton.addEventListener("click", saveUser);
  el.friendForm.addEventListener("submit", addFriend);
  el.friendList.addEventListener("click", handleFriendListAction);
  el.photoInput.addEventListener("change", handlePhoto);
  el.checkinForm.addEventListener("submit", saveEntry);
  el.plantCards.addEventListener("click", handlePlantCardAction);
  el.mineTab.addEventListener("click", () => setTimeline("mine"));
  el.friendsTab.addEventListener("click", () => setTimeline("friends"));
  el.exportButton.addEventListener("click", exportData);
  el.resetButton.addEventListener("click", resetDemo);
  document.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => closeDialog(button.dataset.closeDialog));
  });

  initAccessGate();
}

function initAccessGate() {
  ensureDeviceId();
  checkAccessStatus();

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && el.appShell.hidden) {
      checkAccessStatus(true);
    }
  });
}

async function checkAccessStatus(silent = false) {
  try {
    const deviceId = ensureDeviceId();
    const result = await fetchJson(`/api/access/status?deviceId=${encodeURIComponent(deviceId)}`);

    if (result.status === "approved") {
      applyApprovedProfile(result.request);
      showEntryScreen();
      return;
    }

    if (result.status === "pending") {
      showLockScreen("请求已发送，正在等待管理员同意。页面会自动检查审批结果。");
      startAccessPolling();
      return;
    }

    if (result.status === "denied") {
      showLockScreen("上一次请求未通过。你可以修改说明后重新发送请求。");
      return;
    }

    showLockScreen("发送请求后，管理员同意才可以进入网站。");
  } catch (error) {
    showLockScreen("暂时无法连接审批服务，请确认本地服务正在运行。");
    if (!silent) showToast(error.message || "无法连接审批服务。");
  }
}

function showApp() {
  stopAccessPolling();
  el.lockScreen.hidden = true;
  el.entryScreen.hidden = true;
  el.appShell.hidden = false;
  render();
  hydrateServerState();
}

function showEntryScreen() {
  stopAccessPolling();
  el.lockScreen.hidden = true;
  el.entryScreen.hidden = false;
  el.appShell.hidden = true;
  requestAnimationFrame(() => el.enterAppButton.focus());
}

function showLockScreen(message) {
  el.appShell.hidden = true;
  el.entryScreen.hidden = true;
  el.lockScreen.hidden = false;
  if (message) el.requestStatus.textContent = message;
  requestAnimationFrame(() => el.visitorNameInput.focus());
}

async function requestAccess(event) {
  event.preventDefault();
  const name = el.visitorNameInput.value.trim();

  if (!name) {
    showToast("请先填写你的称呼。");
    return;
  }

  el.requestAccessButton.disabled = true;
  el.requestStatus.textContent = "正在发送请求...";

  try {
    const result = await fetchJson("/api/access/request", {
      method: "POST",
      body: JSON.stringify({
        deviceId: ensureDeviceId(),
        name,
        note: el.requestNoteInput.value.trim(),
        claimCode: el.claimCodeInput.value.trim(),
      }),
    });

    if (result.status === "approved") {
      applyApprovedProfile(result.request);
      showEntryScreen();
      return;
    }

    el.requestStatus.textContent = "请求已发送，等待管理员同意。";
    startAccessPolling();
  } catch (error) {
    el.requestStatus.textContent = error.message || "请求发送失败，请稍后再试。";
  } finally {
    el.requestAccessButton.disabled = false;
  }
}

function startAccessPolling() {
  if (accessPollTimer) return;
  accessPollTimer = window.setInterval(() => checkAccessStatus(true), ACCESS_POLL_MS);
}

function stopAccessPolling() {
  window.clearInterval(accessPollTimer);
  accessPollTimer = null;
}

function ensureDeviceId() {
  let deviceId = localStorage.getItem(ACCESS_DEVICE_KEY);

  if (!deviceId) {
    deviceId = createId("device");
    localStorage.setItem(ACCESS_DEVICE_KEY, deviceId);
  }

  return deviceId;
}

function applyApprovedProfile(profile) {
  if (!profile?.friendCode) return;

  const user = getActiveUser();
  const defaultSeedName = user.name === "小米";

  user.code = profile.friendCode;

  if (profile.name && profile.name !== "管理员设备" && defaultSeedName) {
    user.name = profile.name;
  }

  if (profile.bio) {
    user.bio = profile.bio;
  }

  saveState();
}

async function syncProfileToServer({ silent = true } = {}) {
  const user = getActiveUser();
  if (!user) return false;

  try {
    const result = await fetchJson("/api/profile", {
      method: "POST",
      body: JSON.stringify({
        deviceId: ensureDeviceId(),
        name: user.name,
        bio: user.bio || "",
      }),
    });

    if (result.profile?.code) {
      user.code = result.profile.code;
      if (typeof result.profile.bio === "string") {
        user.bio = result.profile.bio;
      }
      saveState();
    }

    return true;
  } catch (error) {
    console.error(error);
    if (!silent) showToast("昵称已保存到本机，但暂时没有同步给好友。");
    return false;
  }
}

function buildPublicEntries() {
  return getUserEntries(activeUserId)
    .filter((entry) => !DEMO_ENTRY_IDS.has(entry.id))
    .map((entry) => {
      const plant = state.plants.find((item) => item.id === entry.plantId);

      return {
        id: entry.id,
        plantId: entry.plantId,
        plant: {
          name: plant?.name || "未命名植物",
          typeId: plant?.typeId || "rose",
          location: plant?.location || "",
        },
        date: entry.date,
        mood: entry.mood,
        height: entry.height,
        note: entry.note,
        photo: entry.photo,
        createdAt: entry.createdAt,
      };
    });
}

function buildPublicPlants() {
  const realPlantIds = new Set(buildPublicEntries().map((entry) => entry.plantId));

  return getUserPlants(activeUserId)
    .filter((plant) => !DEMO_PLANT_IDS.has(plant.id) || realPlantIds.has(plant.id))
    .map((plant) => ({
      id: plant.id,
      name: plant.name,
      typeId: plant.typeId,
      location: plant.location || "",
      createdAt: plant.createdAt,
    }));
}

function buildFriendCodes() {
  return getFriendUsers(getActiveUser())
    .map((friend) => friend.code)
    .filter((code) => code && !DEMO_USER_CODES.has(code));
}

async function syncEntriesToServer({ silent = true } = {}) {
  return syncFullStateToServer({ replace: serverStateReady, silent });
}

async function syncFullStateToServer({ replace = false, silent = true } = {}) {
  const user = getActiveUser();
  if (!user) return false;

  try {
    const result = await fetchJson("/api/state/sync", {
      method: "POST",
      body: JSON.stringify({
        deviceId: ensureDeviceId(),
        replace,
        profile: {
          name: user.name,
          bio: user.bio || "",
        },
        plants: buildPublicPlants(),
        entries: buildPublicEntries(),
        friendCodes: buildFriendCodes(),
      }),
    });
    applyServerState(result);
    return true;
  } catch (error) {
    console.error(error);
    if (!silent) showToast("已保存到本机，但暂时没有同步到服务器。");
    return false;
  }
}

async function hydrateServerState() {
  if (serverStateLoading) return;
  serverStateLoading = true;

  try {
    await syncFullStateToServer({ replace: false });
    await loadServerState();
    serverStateReady = true;
    render();
  } catch (error) {
    console.error(error);
    showToast("服务器数据暂时加载失败，当前显示本机数据。");
  } finally {
    serverStateLoading = false;
  }
}

async function loadServerState() {
  const result = await fetchJson(`/api/state?deviceId=${encodeURIComponent(ensureDeviceId())}`);
  applyServerState(result);
  saveState();
}

function applyServerState(serverState) {
  if (!serverState?.profile) return;

  const activeUser = getActiveUser();
  activeUser.code = serverState.profile.code || activeUser.code;
  activeUser.name = serverState.profile.name || activeUser.name;
  activeUser.bio = serverState.profile.bio || activeUser.bio || "";

  const serverPlants = (serverState.plants || []).map((plant) => ({
    id: plant.id,
    userId: activeUserId,
    typeId: plant.typeId || "rose",
    name: plant.name || "未命名植物",
    location: plant.location || "",
    createdAt: plant.createdAt || today(),
  }));
  const serverEntries = (serverState.entries || []).map((entry) => ({
    id: entry.id,
    userId: activeUserId,
    plantId: entry.plantId,
    date: entry.date,
    mood: entry.mood,
    height: entry.height,
    note: entry.note,
    photo: entry.photo,
    createdAt: entry.createdAt || new Date().toISOString(),
  }));
  const serverFriendIds = (serverState.friends || []).map((friend) => upsertRemoteFriend(friend).id);

  if (serverPlants.length || serverEntries.length || serverState.friendCodes) {
    state.plants = state.plants.filter((plant) => plant.userId !== activeUserId).concat(serverPlants);
    state.entries = state.entries.filter((entry) => entry.userId !== activeUserId).concat(serverEntries);
    activeUser.friends = Array.from(new Set(serverFriendIds));
    remoteEntriesLoadedKey = "";
  }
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
    throw new Error(payload.error || "请求失败");
  }

  return payload;
}

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  const seeded = seedState();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
  return seeded;
}

function seedState() {
  const users = [
    {
      id: "u-mia",
      name: "小米",
      bio: "南向阳台观察员",
      code: "MIA-1024",
      friends: ["u-lin"],
    },
    {
      id: "u-lin",
      name: "阿林",
      bio: "多肉和香草爱好者",
      code: "LIN-2036",
      friends: ["u-mia"],
    },
    {
      id: "u-qiao",
      name: "乔乔",
      bio: "想等第一朵绣球",
      code: "QIAO-7188",
      friends: [],
    },
  ];

  const plants = [
    {
      id: "p-rose",
      userId: "u-mia",
      typeId: "rose",
      name: "阳台小玫瑰",
      location: "南向阳台",
      createdAt: daysAgo(11),
    },
    {
      id: "p-pothos",
      userId: "u-mia",
      typeId: "pothos",
      name: "书桌绿萝",
      location: "书房窗边",
      createdAt: daysAgo(6),
    },
    {
      id: "p-succulent",
      userId: "u-lin",
      typeId: "succulent",
      name: "小熊掌",
      location: "客厅架子",
      createdAt: daysAgo(20),
    },
    {
      id: "p-mint",
      userId: "u-lin",
      typeId: "mint",
      name: "早餐薄荷",
      location: "厨房窗台",
      createdAt: daysAgo(5),
    },
    {
      id: "p-hydrangea",
      userId: "u-qiao",
      typeId: "hydrangea",
      name: "蓝色绣球",
      location: "露台",
      createdAt: daysAgo(14),
    },
  ];

  const entries = [
    {
      id: "e-1",
      userId: "u-mia",
      plantId: "p-rose",
      date: daysAgo(2),
      mood: "叶片舒展",
      height: "18",
      note: "新叶颜色更深，早上补了一点水，下午光照刚好。",
      photo: "",
      createdAt: new Date().toISOString(),
    },
    {
      id: "e-2",
      userId: "u-mia",
      plantId: "p-pothos",
      date: daysAgo(1),
      mood: "新芽冒出",
      height: "23",
      note: "靠窗一侧长出一片小叶，准备明天转一下盆。",
      photo: "",
      createdAt: new Date().toISOString(),
    },
    {
      id: "e-3",
      userId: "u-lin",
      plantId: "p-succulent",
      date: daysAgo(1),
      mood: "状态稳定",
      height: "7",
      note: "叶片饱满，今天没有浇水，只擦了下灰。",
      photo: "",
      createdAt: new Date().toISOString(),
    },
  ];

  return {
    activeUserId: "u-mia",
    users,
    plants,
    entries,
  };
}

function saveState() {
  state.activeUserId = activeUserId;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error(error);
    showToast("保存失败：浏览器存储空间不足，请删除一些旧照片或导出数据后重置。");
    return false;
  }
}

function render() {
  const user = getActiveUser();
  if (!user) return;

  renderMyProfile(user);
  renderFriends();
  renderStats();
  renderPlantSelect();
  renderPlants();
  renderTimeline();

  el.welcomeTitle.textContent = `${greeting()}，${user.name}`;
}

function renderMyProfile(user) {
  el.myProfile.innerHTML = `
    <div>
      <p class="profile-label">我的好友码</p>
      <p class="profile-code">${escapeHtml(user.code)}</p>
      <p class="chip-meta">${escapeHtml(user.bio || "暂无状态")}</p>
    </div>
    <div class="profile-actions">
      <button class="icon-button" type="button" data-copy-code aria-label="复制好友码" title="复制好友码">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <rect x="2" y="2" width="13" height="13" rx="2" />
        </svg>
      </button>
      <button class="icon-button" type="button" data-edit-profile aria-label="修改昵称" title="修改昵称">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      </button>
    </div>
  `;

  el.myProfile.querySelector("[data-edit-profile]").addEventListener("click", () => openUserDialog("edit"));
  el.myProfile.querySelector("[data-copy-code]").addEventListener("click", copyMyFriendCode);
}

function renderFriends() {
  const user = getActiveUser();
  const friends = getFriendUsers(user);
  el.friendCount.textContent = String(friends.length);
  el.friendList.innerHTML = friends.length
    ? friends
        .map(
          (friend) => `
            <article class="friend-item">
              <span class="avatar">${avatarIcon(friend.name)}</span>
              <span>
                <p class="chip-title">${escapeHtml(friend.name)}</p>
                <p class="chip-meta">${escapeHtml(friend.bio || "好友")}</p>
              </span>
              <button class="icon-button danger-icon" type="button" data-remove-friend="${friend.id}" aria-label="删除好友 ${escapeHtml(friend.name)}" title="删除好友">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6l-1 14H6L5 6" />
                </svg>
              </button>
            </article>
          `,
        )
        .join("")
    : `<div class="empty-state">输入对方主动分享给你的好友码，即可互相关注。</div>`;
}

function renderStats() {
  const plants = getUserPlants(activeUserId);
  const entries = getUserEntries(activeUserId);
  const friends = getFriendUsers(getActiveUser());

  el.statPlants.textContent = String(plants.length);
  el.statEntries.textContent = String(entries.length);
  el.statStreak.textContent = String(calculateStreak(entries));
  el.statFriends.textContent = String(friends.length);
}

function renderPlantSelect() {
  const plants = getUserPlants(activeUserId);
  el.plantSelect.innerHTML = plants
    .map((plant) => {
      const type = getPlantType(plant.typeId);
      return `<option value="${plant.id}">${type.name} · ${escapeHtml(plant.name)}</option>`;
    })
    .join("");

  if (!plants.length) {
    el.plantSelect.innerHTML = `<option value="">先新增一株植物</option>`;
  }
}

function renderPlants() {
  const plants = getUserPlants(activeUserId);
  el.plantCards.innerHTML = plants.length
    ? plants.map(renderPlantCard).join("")
    : `<div class="empty-state">还没有植物。先新增一株，再开始记录。</div>`;
}

function renderPlantCard(plant) {
  const type = getPlantType(plant.typeId);
  const entries = getEntriesForPlant(plant.id);
  const latest = entries[0];
  const height = latest?.height ? `${latest.height} cm` : "未记录高度";
  const latestDate = latest ? formatDate(latest.date) : "暂无打卡";

  return `
    <article class="plant-card">
      <span class="type-icon" style="background:${type.accent}">${type.icon(type.color)}</span>
      <div>
        <p class="card-title">${escapeHtml(plant.name)}</p>
        <p class="card-meta">${type.name} · ${escapeHtml(plant.location || "未设置位置")}</p>
        <div class="metric-row">
          <span class="metric-pill">${entries.length} 条记录</span>
          <span class="metric-pill">${height}</span>
          <span class="metric-pill">${latestDate}</span>
        </div>
      </div>
      <button class="icon-button danger-icon" type="button" data-delete-plant="${plant.id}" aria-label="删除 ${escapeHtml(plant.name)}" title="删除植物">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="M19 6l-1 14H6L5 6" />
        </svg>
      </button>
    </article>
  `;
}

function renderTimeline() {
  el.mineTab.classList.toggle("active", activeTimeline === "mine");
  el.friendsTab.classList.toggle("active", activeTimeline === "friends");
  el.mineTab.setAttribute("aria-selected", activeTimeline === "mine");
  el.friendsTab.setAttribute("aria-selected", activeTimeline === "friends");

  if (activeTimeline === "friends") {
    loadRemoteFriendEntries();
  }

  const entries = activeTimeline === "mine" ? getUserEntries(activeUserId) : remoteFriendEntries;

  const sorted = entries.sort((a, b) => {
    const dateDelta = b.date.localeCompare(a.date);
    return dateDelta || b.createdAt.localeCompare(a.createdAt);
  });

  el.timeline.innerHTML = sorted.length
    ? sorted.map(renderEntryCard).join("")
    : `<div class="empty-state">${getTimelineEmptyText()}</div>`;
}

function renderEntryCard(entry) {
  const plant = state.plants.find((item) => item.id === entry.plantId) || {
    name: entry.plantName || "未命名植物",
    typeId: entry.plantTypeId || "rose",
    location: entry.plantLocation || "",
  };
  const owner = state.users.find((item) => item.id === entry.userId);
  const type = getPlantType(plant?.typeId);
  const ownerName = entry.ownerName || owner?.name || "未知用户";
  const photo = entry.photo
    ? `<img class="entry-photo" src="${entry.photo}" alt="${escapeHtml(plant?.name || "植物")} 的照片" />`
    : `<div class="entry-placeholder">${type.icon(type.color)}</div>`;

  return `
    <article class="entry-card">
      ${photo}
      <div class="entry-body">
        <p class="entry-title">${escapeHtml(plant?.name || "未命名植物")}</p>
        <p class="entry-meta">${escapeHtml(ownerName)} · ${type.name} · ${formatDate(entry.date)}</p>
        <div class="entry-tags">
          <span class="tag">${escapeHtml(moods[entry.mood] || "")} ${escapeHtml(entry.mood)}</span>
          ${entry.height ? `<span class="tag">${escapeHtml(entry.height)} cm</span>` : ""}
          ${plant?.location ? `<span class="tag">${escapeHtml(plant.location)}</span>` : ""}
        </div>
        <p class="entry-note">${escapeHtml(entry.note || "这一天没有留下文字，只保存了照片。")}</p>
      </div>
    </article>
  `;
}

function getTimelineEmptyText() {
  if (activeTimeline === "mine") return "今天还没有记录。上传一张照片开始打卡。";
  if (!getFriendCodes().length) return "还没有好友。输入好友码添加后，就能看见对方的动态。";
  if (remoteEntriesLoading) return "正在加载好友动态...";
  return "好友还没有可见记录。对方打开一次网站后，旧打卡会自动同步过来。";
}

function getFriendCodes() {
  return getFriendUsers(getActiveUser())
    .map((friend) => friend.code)
    .filter((code) => code && !DEMO_USER_CODES.has(code));
}

function getFriendEntriesKey() {
  return getFriendCodes()
    .map((code) => code.toUpperCase())
    .sort()
    .join(",");
}

async function loadRemoteFriendEntries({ force = false } = {}) {
  const key = getFriendEntriesKey();

  if (!key) {
    remoteFriendEntries = [];
    remoteEntriesLoadedKey = "";
    return;
  }

  if (remoteEntriesLoading || (!force && remoteEntriesLoadedKey === key)) return;

  const token = ++remoteEntriesLoadToken;
  remoteEntriesLoading = true;

  if (activeTimeline === "friends" && !remoteFriendEntries.length) {
    el.timeline.innerHTML = `<div class="empty-state">正在加载好友动态...</div>`;
  }

  try {
    const result = await fetchJson(`/api/entries?codes=${encodeURIComponent(key)}`);
    if (token !== remoteEntriesLoadToken) return;

    remoteFriendEntries = (result.entries || []).map(normalizeRemoteEntry);
    remoteEntriesLoadedKey = key;
  } catch (error) {
    console.error(error);
    if (activeTimeline === "friends") showToast("好友动态暂时加载失败。");
  } finally {
    if (token === remoteEntriesLoadToken) {
      remoteEntriesLoading = false;
      if (activeTimeline === "friends") renderTimeline();
    }
  }
}

function normalizeRemoteEntry(entry) {
  const ownerCode = String(entry.ownerCode || "").toUpperCase();
  const friend = getFriendUsers(getActiveUser()).find((item) => String(item.code || "").toUpperCase() === ownerCode);

  return {
    ...entry,
    id: `remote-${entry.deviceId}-${entry.id}`,
    userId: friend?.id || `remote-${entry.deviceId}`,
    plantId: `remote-${entry.deviceId}-${entry.plantId}`,
    remote: true,
  };
}

function savePlant() {
  const name = el.plantNameInput.value.trim();
  if (!name) {
    showToast("请先给植物起个昵称。");
    return;
  }

  state.plants.push({
    id: createId("p"),
    userId: activeUserId,
    typeId: el.plantTypeSelect.value,
    name,
    location: el.plantLocationInput.value.trim(),
    createdAt: today(),
  });

  if (!saveState()) return;
  el.plantDialog.close();
  render();
  syncFullStateToServer({ replace: serverStateReady });
  showToast("植物已加入你的花花日记。");
}

function handlePlantCardAction(event) {
  const deleteButton = event.target.closest("[data-delete-plant]");
  if (!deleteButton) return;

  deletePlant(deleteButton.dataset.deletePlant);
}

function deletePlant(plantId) {
  const plant = state.plants.find((item) => item.id === plantId && item.userId === activeUserId);
  if (!plant) return;

  const entryCount = state.entries.filter((entry) => entry.plantId === plantId).length;
  const message = entryCount
    ? `确定删除“${plant.name}”吗？它的 ${entryCount} 条打卡记录也会一起删除。`
    : `确定删除“${plant.name}”吗？`;

  if (!confirm(message)) return;

  const nextPlants = state.plants.filter((item) => item.id !== plantId);
  const nextEntries = state.entries.filter((entry) => entry.plantId !== plantId);
  const previousPlants = state.plants;
  const previousEntries = state.entries;

  state.plants = nextPlants;
  state.entries = nextEntries;

  if (!saveState()) {
    state.plants = previousPlants;
    state.entries = previousEntries;
    return;
  }

  render();
  syncEntriesToServer();
  showToast("植物已删除。");
}

function openUserDialog(mode) {
  const user = getActiveUser();
  userDialogMode = mode;
  el.userDialogTitle.textContent = mode === "edit" ? "修改资料" : "新增用户";
  el.saveUserButton.textContent = mode === "edit" ? "保存资料" : "保存用户";
  el.userBioField.hidden = false;
  el.userNameInput.value = mode === "edit" ? user.name : "";
  el.userBioInput.value = mode === "edit" ? user.bio || "" : "";
  el.userDialog.showModal();
  requestAnimationFrame(() => el.userNameInput.focus());
}

async function saveUser() {
  const name = el.userNameInput.value.trim();
  if (!name) {
    showToast("请输入用户昵称。");
    return;
  }

  if (userDialogMode === "edit") {
    const user = getActiveUser();
    user.name = name;
    user.bio = el.userBioInput.value.trim();
    if (!saveState()) return;
    el.userDialog.close();
    render();
    const synced = await syncProfileToServer();
    if (synced) syncEntriesToServer();
    showToast(synced ? "资料已更新，好友刷新后可以看到。" : "资料已保存到本机，暂时没有同步给好友。");
    return;
  }

  const user = {
    id: createId("u"),
    name,
    bio: el.userBioInput.value.trim(),
    code: createFriendCode(name),
    friends: [],
  };

  state.users.push(user);
  activeUserId = user.id;
  if (!saveState()) return;
  el.userDialog.close();
  render();
  showToast(`已创建用户，好友码是 ${user.code}。`);
}

async function copyMyFriendCode() {
  const code = getActiveUser().code;

  try {
    await navigator.clipboard.writeText(code);
    showToast(`好友码 ${code} 已复制。`);
  } catch {
    showToast(`你的好友码是 ${code}。`);
  }
}

function closeDialog(dialogId) {
  const dialog = document.querySelector(`#${dialogId}`);
  dialog?.close();

  if (dialogId === "userDialog") {
    userDialogMode = "create";
    el.userNameInput.value = "";
    el.userBioInput.value = "";
    el.userBioField.hidden = false;
  }

  if (dialogId === "plantDialog") {
    el.plantNameInput.value = "";
    el.plantLocationInput.value = "";
  }
}

async function addFriend(event) {
  event.preventDefault();
  const code = el.friendCode.value.trim().toUpperCase();
  const current = getActiveUser();

  if (!code) return;

  if (code === current.code.toUpperCase()) {
    showToast("不能添加自己。");
    return;
  }

  let target = state.users.find((user) => user.code.toUpperCase() === code);

  if (!target) {
    try {
      const result = await fetchJson(`/api/friends/lookup?code=${encodeURIComponent(code)}`);
      target = upsertRemoteFriend(result.friend);
    } catch {
      showToast("没有找到这个好友码。");
      return;
    }
  }

  if (current.friends.includes(target.id)) {
    showToast("已经是好友了。");
    return;
  }

  current.friends.push(target.id);
  target.friends = Array.from(new Set([...(target.friends || []), current.id]));
  el.friendCode.value = "";
  if (!saveState()) return;
  remoteEntriesLoadedKey = "";
  render();
  syncFullStateToServer({ replace: serverStateReady });
  refreshFriendProfiles();
  loadRemoteFriendEntries({ force: true });
  showToast(`已和 ${target.name} 成为好友。`);
}

function handleFriendListAction(event) {
  const removeButton = event.target.closest("[data-remove-friend]");
  if (!removeButton) return;

  removeFriend(removeButton.dataset.removeFriend);
}

function removeFriend(friendId) {
  const current = getActiveUser();
  const friend = state.users.find((user) => user.id === friendId);
  if (!current || !friend || !current.friends.includes(friendId)) return;

  if (!confirm(`确定删除好友“${friend.name}”吗？这不会删除你们已经保存的打卡和照片。`)) return;

  current.friends = current.friends.filter((id) => id !== friendId);
  if (Array.isArray(friend.friends)) {
    friend.friends = friend.friends.filter((id) => id !== current.id);
  }

  if (!saveState()) return;

  remoteFriendEntries = remoteFriendEntries.filter(
    (entry) => String(entry.ownerCode || "").toUpperCase() !== String(friend.code || "").toUpperCase(),
  );
  remoteEntriesLoadedKey = "";
  render();
  syncFullStateToServer({ replace: serverStateReady });
  showToast(`已删除好友 ${friend.name}。`);
}

function upsertRemoteFriend(friend) {
  const remoteId = friend.id || `remote-${friend.code}`;
  let existing = state.users.find((user) => user.id === remoteId || user.code === friend.code);

  if (!existing) {
    existing = {
      id: remoteId,
      name: friend.name || "新好友",
      bio: friend.bio || "已通过访问审批",
      code: friend.code,
      friends: [],
    };
    state.users.push(existing);
  } else {
    existing.name = friend.name || existing.name;
    existing.bio = friend.bio || existing.bio;
    existing.code = friend.code || existing.code;
  }

  return existing;
}

async function refreshFriendProfiles() {
  const codes = getFriendCodes();
  if (!codes.length) return;

  const results = await Promise.allSettled(
    codes.map((code) => fetchJson(`/api/friends/lookup?code=${encodeURIComponent(code)}`)),
  );
  let changed = false;

  results.forEach((result) => {
    if (result.status !== "fulfilled" || !result.value.friend) return;
    const profile = result.value.friend;
    const before = JSON.stringify(state.users.find((user) => user.id === profile.id || user.code === profile.code));
    upsertRemoteFriend(profile);
    const after = JSON.stringify(state.users.find((user) => user.id === profile.id || user.code === profile.code));
    changed = changed || before !== after;
  });

  if (changed && saveState()) {
    remoteEntriesLoadedKey = "";
    render();
  }
}

async function handlePhoto(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    resetPhotoPreview();
    showToast("请选择图片文件。");
    return;
  }

  selectedPhoto = "";
  isPhotoProcessing = true;
  el.photoPreview.innerHTML = `<span>正在处理照片...</span>`;

  try {
    selectedPhoto = await compressPhoto(file);
    el.photoPreview.innerHTML = `<img src="${selectedPhoto}" alt="待保存的植物照片预览" />`;
  } catch (error) {
    console.error(error);
    resetPhotoPreview();
    showToast("照片处理失败，请换一张图片再试。");
  } finally {
    isPhotoProcessing = false;
  }
}

function saveEntry(event) {
  event.preventDefault();

  if (!el.plantSelect.value) {
    showToast("请先新增一株植物。");
    return;
  }

  if (isPhotoProcessing) {
    showToast("照片还在处理中，请稍等一下再保存。");
    return;
  }

  const entry = {
    id: createId("e"),
    userId: activeUserId,
    plantId: el.plantSelect.value,
    date: el.entryDate.value,
    mood: el.moodSelect.value,
    height: el.heightInput.value,
    note: el.noteInput.value.trim(),
    photo: selectedPhoto,
    createdAt: new Date().toISOString(),
  };

  state.entries.push(entry);

  if (!saveState()) {
    state.entries = state.entries.filter((item) => item.id !== entry.id);
    return;
  }

  selectedPhoto = "";
  el.checkinForm.reset();
  el.entryDate.value = today();
  resetPhotoPreview();
  activeTimeline = "mine";
  render();
  syncEntriesToServer({ silent: false });
  showToast("今日打卡已保存。");
}

function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onerror = () => reject(new Error("无法读取图片"));
    reader.onload = () => {
      const rawDataUrl = String(reader.result);

      if (file.type === "image/svg+xml") {
        resolve(rawDataUrl);
        return;
      }

      const image = new Image();

      image.onerror = () => reject(new Error("无法解析图片"));
      image.onload = () => {
        const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
        const scale = Math.min(1, MAX_PHOTO_SIZE / longestSide);
        const width = Math.max(1, Math.round(image.naturalWidth * scale));
        const height = Math.max(1, Math.round(image.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");

        canvas.width = width;
        canvas.height = height;
        context.fillStyle = "#fffdf7";
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);

        const compressedDataUrl = canvas.toDataURL("image/jpeg", PHOTO_QUALITY);
        resolve(compressedDataUrl.length < rawDataUrl.length ? compressedDataUrl : rawDataUrl);
      };

      image.src = rawDataUrl;
    };

    reader.readAsDataURL(file);
  });
}

function setTimeline(next) {
  activeTimeline = next;
  renderTimeline();
  if (next === "friends") {
    refreshFriendProfiles();
    loadRemoteFriendEntries({ force: true });
  }
}

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `flower-diary-${today()}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast("数据已导出为 JSON。");
}

function resetDemo() {
  if (!confirm("确定要重置演示数据吗？本浏览器中的照片和记录都会被清空。")) return;
  const fresh = seedState();
  Object.assign(state, fresh);
  activeUserId = state.activeUserId;
  activeTimeline = "mine";
  selectedPhoto = "";
  resetPhotoPreview();
  if (!saveState()) return;
  render();
  showToast("演示数据已重置。");
}

function resetPhotoPreview() {
  el.photoPreview.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="8.5" cy="10" r="1.5" />
      <path d="M21 15l-5-5L5 21" />
    </svg>
    <span>上传今天的照片</span>
  `;
  el.photoInput.value = "";
}

function getActiveUser() {
  return state.users.find((user) => user.id === activeUserId) || state.users[0];
}

function getFriendUsers(user) {
  return (user.friends || [])
    .map((id) => state.users.find((item) => item.id === id))
    .filter(Boolean);
}

function getUserPlants(userId) {
  return state.plants.filter((plant) => plant.userId === userId);
}

function getUserEntries(userId) {
  return state.entries.filter((entry) => entry.userId === userId);
}

function getEntriesForPlant(plantId) {
  return state.entries
    .filter((entry) => entry.plantId === plantId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

function getPlantType(typeId) {
  return plantTypes.find((type) => type.id === typeId) || plantTypes[0];
}

function calculateStreak(entries) {
  const dates = new Set(entries.map((entry) => entry.date));
  let count = 0;
  const cursor = new Date(`${today()}T00:00:00`);

  while (dates.has(toDateInput(cursor))) {
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return count;
}

function today() {
  return toDateInput(new Date());
}

function daysAgo(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toDateInput(date);
}

function toDateInput(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(value) {
  const date = new Date(`${value}T00:00:00`);
  return new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(date);
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 6) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function createId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createFriendCode(name) {
  const letters = Array.from(name)
    .map((char) => char.codePointAt(0).toString(36).slice(-1))
    .join("")
    .slice(0, 4)
    .toUpperCase()
    .padEnd(3, "U");
  return `${letters}-${Math.floor(1000 + Math.random() * 9000)}`;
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

function avatarIcon(name) {
  const initial = escapeHtml(Array.from(name || "花")[0]);
  return `
    <svg viewBox="0 0 42 42" role="img" aria-label="${initial}">
      <rect width="42" height="42" rx="8" fill="#2f7a4f" />
      <circle cx="31" cy="12" r="7" fill="#f7c35f" />
      <text x="21" y="27" text-anchor="middle" font-size="17" font-weight="800" fill="#fff">${initial}</text>
    </svg>
  `;
}

function roseIcon(color = "#df6b5a") {
  return `
    <svg viewBox="0 0 64 64" role="img" aria-label="玫瑰图标">
      <path d="M32 58V31" stroke="#24533e" stroke-width="4" stroke-linecap="round"/>
      <path d="M32 43c-7 0-12-3-16-9 8-1 13 1 16 9Z" fill="#6dbf6f"/>
      <path d="M32 48c7-1 12-5 15-12-8 0-13 4-15 12Z" fill="#84c989"/>
      <path d="M32 8c9 0 17 7 17 16S41 41 32 41 15 33 15 24 23 8 32 8Z" fill="${color}"/>
      <path d="M32 14c6 4 8 9 5 16-6-2-10-6-12-12 3-3 5-4 7-4Z" fill="#f4c3b9"/>
      <path d="M20 24c4 2 8 2 12 0 0 6-3 10-9 12-4-3-5-7-3-12Z" fill="#c94d45"/>
      <path d="M44 23c-3 4-7 6-12 7 1-6 4-10 9-13 2 1 3 3 3 6Z" fill="#e78375"/>
    </svg>
  `;
}

function succulentIcon(color = "#6dbf6f") {
  return `
    <svg viewBox="0 0 64 64" role="img" aria-label="多肉图标">
      <ellipse cx="32" cy="20" rx="8" ry="15" fill="${color}"/>
      <ellipse cx="22" cy="29" rx="8" ry="15" fill="#84c989" transform="rotate(-42 22 29)"/>
      <ellipse cx="42" cy="29" rx="8" ry="15" fill="#84c989" transform="rotate(42 42 29)"/>
      <ellipse cx="24" cy="42" rx="8" ry="14" fill="#4f9f6c" transform="rotate(-72 24 42)"/>
      <ellipse cx="40" cy="42" rx="8" ry="14" fill="#4f9f6c" transform="rotate(72 40 42)"/>
      <circle cx="32" cy="35" r="8" fill="#c8e6c9"/>
      <path d="M19 53h26l-3 7H22l-3-7Z" fill="#d18f68"/>
    </svg>
  `;
}

function orchidIcon(color = "#8c6bb1") {
  return `
    <svg viewBox="0 0 64 64" role="img" aria-label="兰花图标">
      <path d="M32 58V31" stroke="#24533e" stroke-width="4" stroke-linecap="round"/>
      <ellipse cx="32" cy="21" rx="9" ry="15" fill="#e2d6ef"/>
      <ellipse cx="21" cy="31" rx="8" ry="14" fill="${color}" transform="rotate(-35 21 31)"/>
      <ellipse cx="43" cy="31" rx="8" ry="14" fill="${color}" transform="rotate(35 43 31)"/>
      <ellipse cx="32" cy="37" rx="10" ry="12" fill="#b392d0"/>
      <circle cx="32" cy="32" r="5" fill="#f7c35f"/>
      <path d="M25 49c-5-2-8-6-10-12 7 0 11 4 10 12Z" fill="#6dbf6f"/>
      <path d="M39 49c5-2 8-6 10-12-7 0-11 4-10 12Z" fill="#84c989"/>
    </svg>
  `;
}

function pothosIcon(color = "#2f7a4f") {
  return `
    <svg viewBox="0 0 64 64" role="img" aria-label="绿萝图标">
      <path d="M32 57V19" stroke="#24533e" stroke-width="4" stroke-linecap="round"/>
      <path d="M31 21C19 9 8 12 8 25c0 12 14 16 23 4v-8Z" fill="${color}"/>
      <path d="M33 28c12-13 23-9 23 4 0 12-13 16-23 4v-8Z" fill="#6dbf6f"/>
      <path d="M31 39c-10-9-20-6-20 5 0 10 12 13 20 4v-9Z" fill="#84c989"/>
      <path d="M33 45c9-10 18-7 18 3 0 9-10 12-18 4v-7Z" fill="#4f9f6c"/>
      <path d="M17 24c4 1 8 2 14 5M44 34c-4 0-7 1-11 4" stroke="#d8efcf" stroke-width="2" stroke-linecap="round"/>
    </svg>
  `;
}

function sunflowerIcon(color = "#e7aa31") {
  return `
    <svg viewBox="0 0 64 64" role="img" aria-label="向日葵图标">
      <path d="M32 58V36" stroke="#24533e" stroke-width="4" stroke-linecap="round"/>
      <path d="M32 47c-6 0-10-3-13-8 7-1 11 1 13 8Z" fill="#6dbf6f"/>
      <g fill="${color}">
        <ellipse cx="32" cy="13" rx="5" ry="10"/>
        <ellipse cx="32" cy="43" rx="5" ry="10"/>
        <ellipse cx="17" cy="28" rx="10" ry="5"/>
        <ellipse cx="47" cy="28" rx="10" ry="5"/>
        <ellipse cx="21" cy="17" rx="5" ry="10" transform="rotate(-45 21 17)"/>
        <ellipse cx="43" cy="39" rx="5" ry="10" transform="rotate(-45 43 39)"/>
        <ellipse cx="43" cy="17" rx="5" ry="10" transform="rotate(45 43 17)"/>
        <ellipse cx="21" cy="39" rx="5" ry="10" transform="rotate(45 21 39)"/>
      </g>
      <circle cx="32" cy="28" r="12" fill="#6b4a28"/>
      <circle cx="32" cy="28" r="5" fill="#9a6a36"/>
    </svg>
  `;
}

function hydrangeaIcon(color = "#557ea8") {
  return `
    <svg viewBox="0 0 64 64" role="img" aria-label="绣球图标">
      <path d="M32 58V39" stroke="#24533e" stroke-width="4" stroke-linecap="round"/>
      <path d="M32 48c-6-1-10-4-13-10 7 0 11 3 13 10Z" fill="#6dbf6f"/>
      <g fill="${color}">
        <circle cx="24" cy="18" r="8"/>
        <circle cx="36" cy="17" r="8"/>
        <circle cx="44" cy="28" r="8"/>
        <circle cx="32" cy="32" r="9"/>
        <circle cx="20" cy="30" r="8"/>
      </g>
      <g fill="#d7e4ef">
        <circle cx="25" cy="17" r="3"/>
        <circle cx="37" cy="17" r="3"/>
        <circle cx="44" cy="28" r="3"/>
        <circle cx="31" cy="32" r="3"/>
        <circle cx="20" cy="30" r="3"/>
      </g>
    </svg>
  `;
}

function mintIcon(color = "#48a999") {
  return `
    <svg viewBox="0 0 64 64" role="img" aria-label="薄荷图标">
      <path d="M32 58V18" stroke="#24533e" stroke-width="4" stroke-linecap="round"/>
      <path d="M31 23C19 12 9 15 10 27c1 9 12 13 21 3v-7Z" fill="${color}"/>
      <path d="M33 29c12-11 21-7 20 5-1 9-12 12-20 3v-8Z" fill="#6cc7b8"/>
      <path d="M31 40c-10-8-18-5-17 5 1 8 11 10 17 3v-8Z" fill="#8bd8cb"/>
      <path d="M20 25c4 0 7 1 11 4M44 34c-4 0-7 1-11 4M22 45c3 0 6 1 9 3" stroke="#e6fffa" stroke-width="2" stroke-linecap="round"/>
    </svg>
  `;
}
