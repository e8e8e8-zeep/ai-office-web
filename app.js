(function () {
  const SESSION_TOKEN_KEY = "ai_office_session_token";
  const SESSION_USER_KEY = "ai_office_session_user";
  const ROOM_MODE_KEY = "ai_office_room_mode";
  const ROOM_TURNS_KEY = "ai_office_room_turns";

  const cfg = window.AI_OFFICE_CONFIG || {};
  const BASE_URL = (cfg.RELAY_BASE_URL || "").replace(/\/+$/, "");

  const loginScreen = document.getElementById("login-screen");
  const appShell = document.getElementById("app-shell");
  const loginError = document.getElementById("login-error");
  const userEmailEl = document.getElementById("user-email");

  const tabDirective = document.getElementById("tab-directive");
  const tabRoom = document.getElementById("tab-room");
  const panelDirective = document.getElementById("panel-directive");
  const panelRoom = document.getElementById("panel-room");

  const directiveInput = document.getElementById("directive-input");
  const directiveSendBtn = document.getElementById("directive-send-btn");
  const directiveStatus = document.getElementById("directive-status");
  const directiveList = document.getElementById("directive-list");

  const chatFeed = document.getElementById("chat-feed");
  const roomStatus = document.getElementById("room-status");
  const roomInput = document.getElementById("room-input");
  const roomSendBtn = document.getElementById("room-send-btn");
  const roomClearBtn = document.getElementById("room-clear-btn");
  const roomRestoreBtn = document.getElementById("room-restore-btn");
  const turnPillsWrap = document.getElementById("turn-pills");
  const composerHint = document.getElementById("composer-hint");

  let directiveSource = "web";
  let roomMode = sessionStorage.getItem(ROOM_MODE_KEY) || "single";
  let roomTurns = Number(sessionStorage.getItem(ROOM_TURNS_KEY) || "4");
  if (![4, 6, 8].includes(roomTurns)) roomTurns = 4;

  let hiddenBeforeIso = null;
  let directiveTimer = null;
  let roomTimer = null;

  function getToken() {
    return sessionStorage.getItem(SESSION_TOKEN_KEY) || "";
  }

  function logout(msg) {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_USER_KEY);
    clearInterval(directiveTimer);
    clearInterval(roomTimer);
    appShell.hidden = true;
    loginScreen.hidden = false;
    if (msg) {
      loginError.textContent = msg;
      loginError.hidden = false;
    }
  }

  async function api(path, options) {
    const token = getToken();
    const res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options && options.headers ? options.headers : {}),
      },
    });
    if (res.status === 401) {
      logout("세션이 만료되었습니다. 다시 로그인해 주세요.");
      throw new Error("unauthorized");
    }
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText || `HTTP ${res.status}`);
    }
    return res.json();
  }

  function stripMeetingHeader(text) {
    return (text || "").replace(/^\[자동 회의 \d+\/\d+\]\s*주제:\s*/m, "").trim();
  }

  function syncComposerUI() {
    document.querySelectorAll("#mode-toggle .mode-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === roomMode);
    });
    document.querySelectorAll("#turn-pills .pill").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.turns) === roomTurns);
    });
    if (roomMode === "meeting") {
      turnPillsWrap.hidden = false;
      composerHint.textContent = `뮤즈와 피클이 총 ${roomTurns}턴 동안 번갈아 자동 회의를 진행합니다.`;
      roomInput.placeholder = `${roomTurns}턴 자동 회의 주제를 입력하세요.`;
    } else {
      turnPillsWrap.hidden = true;
      composerHint.textContent = "뮤즈에게 1회 질문으로 전달됩니다.";
      roomInput.placeholder = "1회 질문을 입력하세요.";
    }
    sessionStorage.setItem(ROOM_MODE_KEY, roomMode);
    sessionStorage.setItem(ROOM_TURNS_KEY, String(roomTurns));
  }

  function createMsgRow(role, name, text, badgeText) {
    const row = document.createElement("div");
    row.className = `msg-row ${role}`;

    const avatar = document.createElement("div");
    avatar.className = `avatar ${role}`;
    avatar.textContent = role === "user" ? "나" : role === "pickle" ? "ㅎ" : "M";

    const col = document.createElement("div");
    col.className = "msg-col";

    const nameEl = document.createElement("div");
    nameEl.className = "msg-name";
    nameEl.textContent = name;
    if (badgeText) {
      const badge = document.createElement("span");
      badge.className = "turn-badge";
      badge.textContent = badgeText;
      nameEl.appendChild(badge);
    }

    const bubble = document.createElement("div");
    bubble.className = `bubble ${role}`;
    bubble.textContent = text;

    col.appendChild(nameEl);
    col.appendChild(bubble);

    if (role === "user") {
      row.appendChild(col);
      row.appendChild(avatar);
    } else {
      row.appendChild(avatar);
      row.appendChild(col);
    }
    return row;
  }

  function renderFeed(items) {
    chatFeed.innerHTML = "";
    const visible = hiddenBeforeIso
      ? items.filter((it) => (it.created_at || "") > hiddenBeforeIso)
      : items;

    let hasPending = false;
    visible.forEach((it) => {
      if (it.status === "pending") hasPending = true;
      const isMeeting = Boolean(it.meeting_id);
      const turnIdx = it.turn_index || 1;
      const maxTurns = it.max_turns || 1;
      const badge = isMeeting ? `회의 ${turnIdx}/${maxTurns}` : "";

      if (turnIdx === 1) {
        const cleanText = isMeeting ? stripMeetingHeader(it.message) : it.message;
        chatFeed.appendChild(createMsgRow("user", "나", cleanText, badge));
      } else {
        const divider = document.createElement("div");
        divider.className = "relay-divider";
        const targetLabel = it.source === "pickle" ? "피클AI에게 전달 중" : "메타 뮤즈에게 전달 중";
        divider.textContent = `🤝 회의 ${turnIdx}/${maxTurns} · ${targetLabel}`;
        chatFeed.appendChild(divider);
      }

      if (it.status === "done" && it.reply) {
        const speakerRole = it.source === "pickle" ? "pickle" : "muse";
        const speakerName = it.source === "pickle" ? "피클 AI" : "메타 뮤즈";
        chatFeed.appendChild(createMsgRow(speakerRole, speakerName, it.reply, badge));
      }
    });

    roomStatus.textContent = hasPending ? "다음 답변을 기다려요" : "28초마다 피드 동기화";
    chatFeed.scrollTop = chatFeed.scrollHeight;
  }

  async function loadReplies() {
    try {
      const data = await api("/api/muse-chat/replies");
      const items = data.items || [];
      directiveList.innerHTML = "";
      const unacked = [];

      items.forEach((it) => {
        if (!it.acked) unacked.push(it.id);
        const card = document.createElement("div");
        card.className = "directive-item";

        const meta = document.createElement("div");
        meta.className = "directive-meta";
        const who = it.source === "pickle" ? "피클 AI" : "메타 뮤즈";
        meta.textContent = `${who} · ${new Date(it.replied_at || it.created_at).toLocaleString("ko-KR")}`;

        const q = document.createElement("div");
        q.className = "directive-q";
        q.textContent = stripMeetingHeader(it.message);

        const a = document.createElement("div");
        a.className = "directive-a";
        a.textContent = it.reply || "";

        card.appendChild(meta);
        card.appendChild(q);
        card.appendChild(a);
        directiveList.appendChild(card);
      });

      if (unacked.length > 0) {
        await api("/api/muse-chat/ack", {
          method: "POST",
          body: JSON.stringify({ ids: unacked }),
        });
      }
      directiveStatus.textContent = `업데이트: ${new Date().toLocaleTimeString("ko-KR")}`;
    } catch (_err) {
      // handled in api()
    }
  }

  async function loadFeed() {
    try {
      const data = await api("/api/agent-chat/feed");
      renderFeed(data.items || []);
    } catch (_err) {
      // handled in api()
    }
  }

  function startApp(user) {
    loginScreen.hidden = true;
    appShell.hidden = false;
    userEmailEl.textContent = user && user.email ? user.email : "";
    syncComposerUI();
    loadReplies();
    loadFeed();
    clearInterval(directiveTimer);
    clearInterval(roomTimer);
    directiveTimer = setInterval(loadReplies, 25000);
    roomTimer = setInterval(loadFeed, 28000);
  }

  function initGoogle() {
    if (!window.google || !google.accounts || !google.accounts.id) {
      setTimeout(initGoogle, 250);
      return;
    }
    google.accounts.id.initialize({
      client_id: cfg.GOOGLE_CLIENT_ID,
      callback: async (response) => {
        loginError.hidden = true;
        try {
          const res = await fetch(`${BASE_URL}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id_token: response.credential }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.detail || "로그인 실패");
          }
          sessionStorage.setItem(SESSION_TOKEN_KEY, data.session_token);
          sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(data.user));
          startApp(data.user);
        } catch (err) {
          loginError.textContent = err.message || "로그인에 실패했습니다.";
          loginError.hidden = false;
        }
      },
    });
    google.accounts.id.renderButton(document.getElementById("google-btn-wrap"), {
      theme: "outline",
      size: "large",
      width: 280,
    });
  }

  // Event bindings
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      tabDirective.classList.toggle("active", tab === "directive");
      tabRoom.classList.toggle("active", tab === "room");
      panelDirective.hidden = tab !== "directive";
      panelRoom.hidden = tab !== "room";
    });
  });

  document.querySelectorAll("#directive-target-group .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      directiveSource = btn.dataset.source;
      document.querySelectorAll("#directive-target-group .pill").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
    });
  });

  directiveSendBtn.addEventListener("click", async () => {
    const text = directiveInput.value.trim();
    if (!text) return;
    directiveSendBtn.disabled = true;
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({ message: text, source: directiveSource, meeting_turns: 1 }),
      });
      directiveInput.value = "";
      directiveStatus.textContent = "지시 전송 완료 · 답변 대기 중";
    } finally {
      directiveSendBtn.disabled = false;
    }
  });

  document.querySelectorAll("#mode-toggle .mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      roomMode = btn.dataset.mode;
      syncComposerUI();
    });
  });

  document.querySelectorAll("#turn-pills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      roomTurns = Number(btn.dataset.turns);
      syncComposerUI();
    });
  });

  roomSendBtn.addEventListener("click", async () => {
    const text = roomInput.value.trim();
    if (!text) return;
    roomSendBtn.disabled = true;
    const turns = roomMode === "meeting" ? roomTurns : 1;
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({ message: text, source: "agent-room", meeting_turns: turns }),
      });
      roomInput.value = "";
      await loadFeed();
    } finally {
      roomSendBtn.disabled = false;
    }
  });

  roomClearBtn.addEventListener("click", () => {
    hiddenBeforeIso = new Date().toISOString();
    roomClearBtn.hidden = true;
    roomRestoreBtn.hidden = false;
    loadFeed();
  });

  roomRestoreBtn.addEventListener("click", () => {
    hiddenBeforeIso = null;
    roomRestoreBtn.hidden = true;
    roomClearBtn.hidden = false;
    loadFeed();
  });

  document.getElementById("refresh-btn").addEventListener("click", () => {
    loadReplies();
    loadFeed();
  });

  document.getElementById("logout-btn").addEventListener("click", () => logout());

  const savedToken = getToken();
  const savedUserRaw = sessionStorage.getItem(SESSION_USER_KEY);
  if (savedToken && savedUserRaw) {
    try {
      startApp(JSON.parse(savedUserRaw));
    } catch (_e) {
      logout();
    }
  }
  initGoogle();
})();
