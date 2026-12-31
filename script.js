// 1. Apna deployed Google Apps Script Web App URL yahan dalein (https://script.google.com/macros/s/.../exec)
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyvTnNrna_cnRQlwO5oreXMtMFSjonU7dXULpXe76QNRjNkyPLL3Oi28RoMhDdR8tMXPg/exec";

// 2. Aapki Google Sheet ka link (Share: 'Anyone with the link')
const RAW_SHEET_LINK = "https://docs.google.com/spreadsheets/d/1zHHuXUEvlPkyLUfVfTCg7yIt06YOecfxVFsd2N8egKo/edit?gid=0#gid=0";
const SHEET_URL = RAW_SHEET_LINK.split("/edit").shift() + "/gviz/tq?tqx=out:json";

let groupedChats = {};
let lastTotalCounts = {}; // Sirf naye message par tone bajane ke liye
let activeNumber = "";
let isFirstLoad = true;
const originalTitle = document.title; // Tab notification ke liye

// Contact names save karne ke liye (optional): { "+919876543210": "Rahul" }
const savedContacts = {};

const avatarColors = ["#00a884", "#008069", "#3b82f6", "#8b5cf6", "#ec4899", "#f59e0b", "#ef4444", "#14b8a6"];

function getDisplayName(num) {
  return savedContacts[num] ? `${savedContacts[num]}` : num;
}

function getAvatarColor(num) {
  let sum = 0;
  for (let i = 0; i < num.length; i++) sum += num.charCodeAt(i);
  return avatarColors[sum % avatarColors.length];
}

const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[m]));
}

function formatShortTime(rawTime) {
  if (!rawTime) return "";
  const s = String(rawTime).trim();
  const parts = s.split(" ");
  if (parts.length >= 2 && parts[1].includes(":")) {
    return parts.slice(1).join(" ");
  }
  return s;
}

function extractDatePart(rawTime) {
  if (!rawTime) return "";
  const s = String(rawTime).trim();
  const parts = s.split(" ");
  if (parts.length >= 2 && parts[1].includes(":")) {
    return parts[0];
  }
  return "";
}

function updateTabNotification() {
  let totalUnread = 0;
  Object.keys(groupedChats).forEach(num => {
    totalUnread += groupedChats[num].filter(m => m.type === "received" && m.status !== "READ").length;
  });
  document.title = totalUnread > 0 ? `(${totalUnread}) New Message - ${originalTitle}` : originalTitle;
}

function playTing() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.1, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch (e) {}
}

async function markNumberAsReadInSheet(num) {
  if (!SCRIPT_URL.startsWith("https://script.google.com")) return;
  try {
    await fetch(SCRIPT_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "markRead",
        number: num.replace("+", "")
      })
    });
  } catch (e) {
    console.error("Status update failed:", e);
  }
}

async function loadFromSheet() {
  const st = document.getElementById("status");
  if (st) st.innerText = "Syncing...";

  try {
    const res = await fetch(SHEET_URL + "&t=" + Date.now());
    const text = await res.text();

    if (!text.includes("google.visualization.Query.setResponse")) {
      if (st) st.innerText = "Sheet Private!";
      console.error("Google Sheet ko 'Anyone with the link' par share karein.");
      return;
    }

    const json = JSON.parse(text.substring(47, text.length - 2));
    const rows = json.table.rows || [];
    const newGrouped = {};

    rows.forEach((r, idx) => {
      const cols = r.c || [];
      const rawTime = cols[0] ? (cols[0].f || String(cols[0].v || "")) : "";
      const rawNum = cols[1] ? (cols[1].f || String(cols[1].v || "")) : "";
      const msg = cols[2] ? (cols[2].f || String(cols[2].v || "")) : "";
      const statusCol = cols[3] ? String(cols[3].v || "").trim().toUpperCase() : "";

      if (!rawNum || rawNum.toLowerCase() === "number" || !msg) return;

      const cleanDigits = rawNum.replace(/[^0-9]/g, "");
      if (!cleanDigits) return;

      const num = "+" + cleanDigits;
      if (!newGrouped[num]) newGrouped[num] = [];

      const type = statusCol === "SENT" ? "sent" : "received";
      newGrouped[num].push({
        text: msg,
        type,
        time: rawTime,
        status: statusCol || "NEW",
        rowIdx: idx + 2
      });
    });

    let hasBrandNewMsg = false;

    Object.keys(newGrouped).forEach(num => {
      const receivedMsgs = newGrouped[num].filter(m => m.type === "received");
      const totalReceived = receivedMsgs.length;
      const prevReceived = lastTotalCounts[num] || 0;

      if (!isFirstLoad && totalReceived > prevReceived) {
        hasBrandNewMsg = true;
      }
      lastTotalCounts[num] = totalReceived;

      if (num === activeNumber) {
        const hasUnread = receivedMsgs.some(m => m.status !== "READ");
        if (hasUnread) {
          receivedMsgs.forEach(m => (m.status = "READ"));
          markNumberAsReadInSheet(num);
        }
      }
    });

    groupedChats = newGrouped;

    if (hasBrandNewMsg) playTing();
    isFirstLoad = false;

    updateTabNotification();
    renderSidebar();
    if (activeNumber) {
      updateHeaderStatus(activeNumber);
      renderMessages(activeNumber, false); // Auto-scroll false: user upar ho to disturb na ho
    }

    if (st) st.innerText = "Live (" + Object.keys(groupedChats).length + ")";
  } catch (err) {
    console.error("Fetch Error:", err);
    if (st) st.innerText = "Error";
  }
}

function updateHeaderStatus(num) {
  const msgs = groupedChats[num] || [];
  const received = msgs.filter(m => m.type === "received");
  const lastRec = received[received.length - 1];
  const subEl = document.getElementById("sub-status");
  if (subEl) {
    subEl.innerText = lastRec ? `Last msg: ${lastRec.time}` : "WhatsApp Contact";
  }
}

function renderSidebar() {
  const listEl = document.getElementById("list");
  if (!listEl) return;

  const query = (document.getElementById("searchInp")?.value || "").toLowerCase();
  listEl.innerHTML = "";

  const sortedNumbers = Object.keys(groupedChats).sort((a, b) => {
    const lastA = groupedChats[a][groupedChats[a].length - 1];
    const lastB = groupedChats[b][groupedChats[b].length - 1];
    return lastB.rowIdx - lastA.rowIdx;
  });

  sortedNumbers.forEach(num => {
    const displayName = getDisplayName(num);
    if (!num.toLowerCase().includes(query) && !displayName.toLowerCase().includes(query)) return;

    const msgs = groupedChats[num];
    const lastMsg = msgs[msgs.length - 1];
    const unreadCount = msgs.filter(m => m.type === "received" && m.status !== "READ").length;

    const item = document.createElement("div");
    item.className = `item ${num === activeNumber ? "active" : ""} ${unreadCount > 0 ? "unread" : ""}`;
    item.onclick = () => selectChat(num);

    const shortTime = formatShortTime(lastMsg.time);
    const avColor = getAvatarColor(num);

    item.innerHTML = `
      <div class="avatar" style="background:${avColor}; color:#fff;">${displayName.slice(-2).toUpperCase()}</div>
      <div class="info">
        <div class="top">
          <span>${escapeHtml(displayName)}</span>
          <span class="time">${escapeHtml(shortTime)}</span>
        </div>
        <div class="bottom">
          <span class="last">${escapeHtml(lastMsg.text)}</span>
          ${unreadCount > 0 ? `<span class="unread-badge">${unreadCount}</span>` : ""}
        </div>
      </div>
    `;
    listEl.appendChild(item);
  });
}

function selectChat(num) {
  activeNumber = num;
  const displayName = getDisplayName(num);

  const numEl = document.getElementById("num");
  if (numEl) numEl.innerText = displayName;

  const av = document.getElementById("av");
  if (av) {
    av.innerText = displayName.slice(-2).toUpperCase();
    av.style.background = getAvatarColor(num);
    av.style.color = "#fff";
  }

  if (groupedChats[num]) {
    const unreadMsgs = groupedChats[num].filter(m => m.type === "received" && m.status !== "READ");
    if (unreadMsgs.length > 0) {
      unreadMsgs.forEach(m => (m.status = "READ"));
      markNumberAsReadInSheet(num);
    }
  }

  const app = document.getElementById("app");
  if (app) app.classList.add("chat-open");

  updateTabNotification();
  updateHeaderStatus(num);
  renderSidebar();
  renderMessages(num, true); // Chat kholne par hamesha neeche scroll ho
}

// closeChat() ko selectChat() ke bahar sahi jagah rakha hai
function closeChat() {
  const app = document.getElementById("app");
  if (app) {
    app.classList.remove("chat-open");
  }
  activeNumber = "";
  renderSidebar();
}

function renderMessages(num, forceScroll = false) {
  const msgsEl = document.getElementById("msgs");
  if (!msgsEl) return;

  // Check karein ki refresh se pehle user neeche tha ya upar
  const isNearBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 100;

  msgsEl.innerHTML = "";
  const allMsgs = groupedChats[num] || [];
  let lastDate = "";

  allMsgs.forEach(m => {
    const currentDate = extractDatePart(m.time);
    if (currentDate && currentDate !== lastDate) {
      lastDate = currentDate;
      const dateDiv = document.createElement("div");
      dateDiv.style.cssText = "align-self:center; background:#e2e8f0; color:#475569; font-size:11px; padding:4px 10px; border-radius:12px; margin:8px 0; font-weight:500;";
      dateDiv.innerText = currentDate;
      msgsEl.appendChild(dateDiv);
    }

    const div = document.createElement("div");
    div.className = `msg ${m.type}`;
    const timeStr = formatShortTime(m.time);
    div.innerHTML = `
      ${escapeHtml(m.text)}
      <span class="ts">${escapeHtml(timeStr)} ${m.type === "sent" ? '<span class="tick">✓✓</span>' : ""}</span>
    `;
    msgsEl.appendChild(div);
  });

  if (forceScroll || isNearBottom) {
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }
}

async function send() {
  const inp = document.getElementById("inp");
  const text = inp.value.trim();
  if (!text || !activeNumber) return;

  if (!groupedChats[activeNumber]) groupedChats[activeNumber] = [];
  const nextRow = Math.max(2, ...Object.values(groupedChats).flat().map(m => m.rowIdx || 2)) + 1;

  groupedChats[activeNumber].push({
    text,
    type: "sent",
    time: now(),
    status: "SENT",
    rowIdx: nextRow
  });

  inp.value = "";
  renderSidebar();
  renderMessages(activeNumber, true); // Send karte hi neeche scroll ho

  if (SCRIPT_URL.startsWith("https://script.google.com")) {
    try {
      await fetch(SCRIPT_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send",
          number: activeNumber.replace("+", ""),
          message: text
        })
      });
    } catch (e) {
      console.error("Failed to send via Apps Script:", e);
    }
  }
}

// Enter key dabane par message send karne ke liye
const msgInput = document.getElementById("inp");
if (msgInput) {
  msgInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
}

loadFromSheet();
setInterval(loadFromSheet, 5000);