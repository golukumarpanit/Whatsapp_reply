// 1. अपना deployed Google Apps Script Web App URL यहाँ डालें (https://google.com...)
const SCRIPT_URL = "https://docs.google.com/spreadsheets/d/1zHHuXUEvlPkyLUfVfTCg7yIt06YOecfxVFsd2N8egKo/edit?gid=0#gid=0";

// 2. आपकी Google Sheet का लिंक (Ensure Sheet is shared as 'Anyone with the link')
const RAW_SHEET_LINK = "https://docs.google.com/spreadsheets/d/1zHHuXUEvlPkyLUfVfTCg7yIt06YOecfxVFsd2N8egKo/edit?gid=0#gid=0";
const SHEET_URL = RAW_SHEET_LINK.split("/edit").shift() + "/gviz/tq?tqx=out:json";

let groupedChats = {};
let sentHistory = JSON.parse(localStorage.getItem("wa_sent")) || {};
let seenCounts = JSON.parse(localStorage.getItem("wa_seen")) || {};
let activeNumber = "";
let isFirstLoad = true;

const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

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

// शीट में 'NEW' स्टेटस को 'READ' करने का फंक्शन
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
  const st = document.getElementById('status');
  st.innerText = "Syncing...";
  try {
    const res = await fetch(SHEET_URL);
    const text = await res.text();
    
    // अगर शीट पब्लिक नहीं है तो Google Login HTML आता है
    if (!text.includes("google.visualization.Query.setResponse")) {
      st.innerText = "Sheet Private!";
      console.error("Google Sheet ko 'Anyone with the link' par share karein.");
      return;
    }

    const json = JSON.parse(text.substring(47, text.length - 2));
    const rows = json.table.rows;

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
      newGrouped[num].push({ text: msg, type: 'received', time: rawTime, status: statusCol, rowIdx: idx + 2 });
    });

    let hasNewIncoming = false;
    Object.keys(newGrouped).forEach(num => {
      const total = newGrouped[num].length;
      if (seenCounts[num] === undefined) {
        const readMsgs = newGrouped[num].filter(m => m.status === "READ").length;
        seenCounts[num] = readMsgs;
      }

      if (num === activeNumber) {
        const hasUnreadInSheet = newGrouped[num].some(m => m.status === "NEW");
        if (total > seenCounts[num] || hasUnreadInSheet) {
          seenCounts[num] = total;
          newGrouped[num].forEach(m => m.status = "READ");
          hasNewIncoming = true;
          markNumberAsReadInSheet(num);
        }
      } else if (total > seenCounts[num]) {
        hasNewIncoming = true;
      }
    });

    localStorage.setItem("wa_seen", JSON.stringify(seenCounts));
    groupedChats = newGrouped;

    if (hasNewIncoming && !isFirstLoad) playTing();
    isFirstLoad = false;

    renderSidebar();
    if (activeNumber) renderMessages(activeNumber);
    st.innerText = "Live (" + Object.keys(groupedChats).length + ")";
  } catch (err) {
    console.error("Fetch Error:", err);
    st.innerText = "Error";
  }
}

function renderSidebar() {
  const listEl = document.getElementById('list');
  const query = document.getElementById('searchInp').value.toLowerCase();
  listEl.innerHTML = "";

  Object.keys(groupedChats).forEach(num => {
    if (!num.toLowerCase().includes(query)) return;

    const msgs = groupedChats[num];
    const lastMsg = msgs[msgs.length - 1];
    const unreadCount = Math.max(0, msgs.length - (seenCounts[num] || 0));

    const item = document.createElement('div');
    item.className = `item ${num === activeNumber ? 'active' : ''} ${unreadCount > 0 ? 'unread' : ''}`;
    item.onclick = () => selectChat(num);

    const shortTime = lastMsg.time.includes(' ') ? lastMsg.time.split(' ')[1] : lastMsg.time;

    item.innerHTML = `
      <div class="avatar">${num.slice(-2)}</div>
      <div class="info">
        <div class="top">
          <span>${num}</span>
          <span class="time">${shortTime}</span>
        </div>
        <div class="bottom">
          <span class="last">${lastMsg.text}</span>
          ${unreadCount > 0 ? `<span class="unread-badge">${unreadCount}</span>` : ''}
        </div>
      </div>
    `;
    listEl.appendChild(item);
  });
}

function selectChat(num) {
  activeNumber = num;
  document.getElementById('num').innerText = num;
  document.getElementById('av').innerText = num.slice(-2);
  document.getElementById('sub-status').innerText = "WhatsApp Contact";

  if (groupedChats[num]) {
    const hasUnreadInSheet = groupedChats[num].some(m => m.status === "NEW");
    groupedChats[num].forEach(m => m.status = "READ");
    seenCounts[num] = groupedChats[num].length;
    localStorage.setItem("wa_seen", JSON.stringify(seenCounts));

    if (hasUnreadInSheet) {
      markNumberAsReadInSheet(num);
    }
  }

  renderSidebar();
  renderMessages(num);
}

function renderMessages(num) {
  const msgsEl = document.getElementById('msgs');
  msgsEl.innerHTML = "";

  const received = groupedChats[num] || [];
  const sent = sentHistory[num] || [];
  const allMsgs = [...received, ...sent];

  allMsgs.forEach(m => {
    const div = document.createElement('div');
    div.className = `msg ${m.type}`;
    const timeStr = m.time.includes(' ') ? m.time.split(' ')[1] : m.time;
    div.innerHTML = `
      ${m.text}
      <span class="ts">${timeStr} ${m.type === 'sent' ? '<span class="tick">✓✓</span>' : ''}</span>
    `;
    msgsEl.appendChild(div);
  });

  msgsEl.scrollTop = msgsEl.scrollHeight;
}

async function send() {
  const inp = document.getElementById('inp');
  const text = inp.value.trim();
  if (!text || !activeNumber) return;

  if (!sentHistory[activeNumber]) sentHistory[activeNumber] = [];
  sentHistory[activeNumber].push({ text, type: 'sent', time: now() });
  localStorage.setItem("wa_sent", JSON.stringify(sentHistory));

  inp.value = "";
  renderMessages(activeNumber);

  if (SCRIPT_URL.startsWith("https://script.google.com")) {
    try {
      await fetch(SCRIPT_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
