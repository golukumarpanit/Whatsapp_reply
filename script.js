// 1. Apna deployed Google Apps Script Web App URL yahan dalein (https://script.google.com/macros/s/.../exec)
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyvTnNrna_cnRQlwO5oreXMtMFSjonU7dXULpXe76QNRjNkyPLL3Oi28RoMhDdR8tMXPg/exec";

// 2. Aapki Google Sheet ka link (Share: 'Anyone with the link')
const RAW_SHEET_LINK = "https://docs.google.com/spreadsheets/d/1zHHuXUEvlPkyLUfVfTCg7yIt06YOecfxVFsd2N8egKo/edit?gid=0#gid=0";
const SHEET_URL = RAW_SHEET_LINK.split("/edit").shift() + "/gviz/tq?tqx=out:json";

let groupedChats = {};
let lastTotalCounts = {}; // Sirf naye message par tone bajane ke liye
let activeNumber = "";
let isFirstLoad = true;

const avatarColors = ["#00a884", "#008069", "#3b82f6", "#8b5cf6", "#ec4899", "#f59e0b", "#ef4444", "#14b8a6"];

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

      // Tone sirf tab bajega jab sach mein naya incoming message aaye
      if (!isFirstLoad && totalReceived > prevReceived) {
        hasBrandNewMsg = true;
      }
      lastTotalCounts[num] = totalReceived;

      // Agar chat abhi khuli hai aur koi NEW message hai to READ + Blue Tick bhejein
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

    renderSidebar();
    if (activeNumber) {
      updateHeaderStatus(activeNumber);
      renderMessages(activeNumber);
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

  // Newest message wala number hamesha TOP par (rowIdx descending)
  const sortedNumbers = Object.keys(groupedChats).sort((a, b) => {
    const lastA = groupedChats[a][groupedChats[a].length - 1];
    const lastB = groupedChats[b][groupedChats[b].length - 1];
    return lastB.rowIdx - lastA.rowIdx;
  });

  sortedNumbers.forEach(num => {
    if (!num.toLowerCase().includes(query)) return;

    const msgs = groupedChats[num];
    const lastMsg = msgs[msgs.length - 1];

    // Cross-device unread count: seedha Sheet Column D se
    const unreadCount = msgs.filter(m => m.type === "received" && m.status !== "READ").length;

    const item = document.createElement("div");
    item.className = `item ${num === activeNumber ? "active" : ""} ${unreadCount > 0 ? "unread" : ""}`;
    item.onclick = () => selectChat(num);

    const shortTime = formatShortTime(lastMsg.time);
    const avColor = getAvatarColor(num);

    item.innerHTML = `
      <div class="avatar" style="background:${avColor}; color:#fff;">${num.slice(-2)}</div>
      <div class="info">
        <div class="top">
          <span>${num}</span>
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
  const numEl = document.getElementById("num");
  if (numEl) numEl.innerText = num;

  const av = document.getElementById("av");
  if (av) {
    av.innerText = num.slice(-2);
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

  // selectChat(num) ke andar ye 1 line add karein:
document.getElementById("app").classList.add("chat-open");

// Aur ye naya function add karein:
function closeChat() {
  document.getElementById("app").classList.remove("chat-open");
  activeNumber = "";
  renderSidebar();
}

  updateHeaderStatus(num);
  renderSidebar();
  renderMessages(num);
}

function renderMessages(num) {
  const msgsEl = document.getElementById("msgs");
  if (!msgsEl) return;
  msgsEl.innerHTML = "";

  const allMsgs = groupedChats[num] || [];

  allMsgs.forEach(m => {
    const div = document.createElement("div");
    div.className = `msg ${m.type}`;
    const timeStr = formatShortTime(m.time);
    div.innerHTML = `
      ${escapeHtml(m.text)}
      <span class="ts">${escapeHtml(timeStr)} ${m.type === "sent" ? '<span class="tick">✓✓</span>' : ""}</span>
    `;
    msgsEl.appendChild(div);
  });

  msgsEl.scrollTop = msgsEl.scrollHeight;
}

async function send() {
  const inp = document.getElementById("inp");
  const text = inp.value.trim();
  if (!text || !activeNumber) return;

  if (!groupedChats[activeNumber]) groupedChats[activeNumber] = [];
  const nextRow = Math.max(2, ...Object.values(groupedChats).flat().map(m => m.rowIdx || 2)) + 1;

  // Turant screen par dikhane ke liye
  groupedChats[activeNumber].push({
    text,
    type: "sent",
    time: now(),
    status: "SENT",
    rowIdx: nextRow
  });

  inp.value = "";
  renderSidebar();
  renderMessages(activeNumber);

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

loadFromSheet();
setInterval(loadFromSheet, 5000);