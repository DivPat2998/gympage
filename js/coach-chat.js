// AI coach chat widget. Talks to the coach-chat Supabase Edge Function, which
// holds the Anthropic key and reads the client's own profile + logs.
(function () {
  const { sb, configured, url, key, coachFn, esc } = window.IH;
  const q = id => document.getElementById(id);
  const fab = q("chatFab"), panel = q("chatPanel"), log = q("chatLog"), form = q("chatForm"), input = q("chatInput"), send = q("chatSend");
  const SUGGESTIONS = [
    "Review my last week of training",
    "What should I eat before my workout?",
    "How do I beat my Smith bench number?",
    "Give me 3 high-protein Indian dinners"
  ];
  let user = null, history = [], busy = false;
  const storeKey = () => "ih-chat-" + (user ? user.id : "anon");

  // ---------- open / close ----------
  function setOpen(open) {
    panel.hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    fab.classList.toggle("open", open);
    if (open) { render(); setTimeout(() => input.focus(), 50); }
  }
  fab.addEventListener("click", () => setOpen(panel.hidden));
  q("chatClose").addEventListener("click", () => { setOpen(false); fab.focus(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden) setOpen(false); });
  q("chatClear").addEventListener("click", () => {
    history = []; sessionStorage.removeItem(storeKey()); render();
  });

  // ---------- tiny, safe markdown: escape first, then **bold**, "- " lists, paragraphs ----------
  function md(text) {
    const blocks = esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").split(/\n{2,}/);
    return blocks.map(b => {
      const lines = b.split("\n");
      if (lines.every(l => /^\s*[-•*]\s+/.test(l) || !l.trim())) {
        return "<ul>" + lines.filter(l => l.trim()).map(l => "<li>" + l.replace(/^\s*[-•*]\s+/, "") + "</li>").join("") + "</ul>";
      }
      return "<p>" + lines.map(l => /^\s*[-•*]\s+/.test(l) ? "• " + l.replace(/^\s*[-•*]\s+/, "") : l).join("<br>") + "</p>";
    }).join("");
  }

  function bubble(role, html, extra = "") {
    const div = document.createElement("div");
    div.className = `msg ${role} ${extra}`.trim();
    div.innerHTML = html;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  function render() {
    log.innerHTML = "";
    const locked = !user;
    form.classList.toggle("hidden", locked);
    q("chatSuggest").classList.toggle("hidden", locked || history.length > 0);
    q("chatClear").classList.toggle("hidden", locked || !history.length);
    if (!configured) {
      bubble("bot", "<p>The AI coach needs the backend connected first (see README).</p>");
      return;
    }
    if (locked) {
      const d = bubble("bot", `<p>Hi! I'm your AI coach. I use your saved profile, weigh-ins and workouts to give you personal suggestions on training and Indian meals.</p>
        <p><button class="btn btn-primary chat-login" type="button">Log in to chat</button></p>`);
      d.querySelector(".chat-login").addEventListener("click", () => document.querySelector('[data-auth="login"]').click());
      return;
    }
    if (!history.length) {
      bubble("bot", `<p>Hi${user.user_metadata && user.user_metadata.full_name ? " " + esc(user.user_metadata.full_name.split(" ")[0]) : ""}! Ask me anything about your HIT sessions, progress or meals. I can see your saved profile and logs.</p>`);
    }
    history.forEach(m => bubble(m.role === "user" ? "me" : "bot", m.role === "user" ? "<p>" + esc(m.content).replace(/\n/g, "<br>") + "</p>" : md(m.content)));
  }

  q("chatSuggest").innerHTML = SUGGESTIONS.map(s => `<button type="button" class="chip-btn">${esc(s)}</button>`).join("");
  q("chatSuggest").querySelectorAll("button").forEach(b => b.addEventListener("click", () => ask(b.textContent)));

  // ---------- sending ----------
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
  });
  input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 120) + "px"; });
  form.addEventListener("submit", e => { e.preventDefault(); ask(input.value); });

  async function ask(text) {
    text = (text || "").trim();
    if (!text || busy || !user) return;
    busy = true; send.disabled = true;
    input.value = ""; input.style.height = "auto";
    history.push({ role: "user", content: text.slice(0, 1500) });
    q("chatSuggest").classList.add("hidden");
    bubble("me", "<p>" + esc(text).replace(/\n/g, "<br>") + "</p>");
    const out = bubble("bot", '<span class="typing"><i></i><i></i><i></i></span>', "pending");
    let reply = "", notice = "", error = "";
    try {
      const { data } = await sb.auth.getSession();
      if (!data.session) throw new Error("Please log in again.");
      const res = await fetch(`${url}/functions/v1/${encodeURIComponent(coachFn)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ messages: history.slice(-20) })
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || (res.status === 404 ? "The AI coach function isn't deployed yet (see README)." : `The AI coach couldn't answer (error ${res.status}).`));
      }
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.t) { reply += ev.t; out.classList.remove("pending"); out.innerHTML = md(reply); log.scrollTop = log.scrollHeight; }
          if (ev.notice) notice = ev.notice;
          if (ev.error) error = ev.error;
          if (typeof ev.remaining === "number") q("chatQuota").textContent = `${ev.remaining} message${ev.remaining === 1 ? "" : "s"} left today`;
        }
      }
    } catch (err) {
      error = err.message || "Something went wrong.";
    }
    out.classList.remove("pending");
    if (reply) history.push({ role: "assistant", content: reply + (notice ? "\n\n" + notice : "") });
    else history.pop();                 // keep the conversation valid: drop the unanswered question
    out.innerHTML = (reply ? md(reply) : "") + (notice ? `<p class="muted">${esc(notice)}</p>` : "") + (error ? `<p class="chat-err">${esc(error)}</p>` : "");
    if (!reply && !error && !notice) out.innerHTML = '<p class="chat-err">No reply. Please try again.</p>';
    sessionStorage.setItem(storeKey(), JSON.stringify(history.slice(-40)));
    q("chatClear").classList.toggle("hidden", !history.length);
    log.scrollTop = log.scrollHeight;
    busy = false; send.disabled = false;
    input.focus();
  }

  // ---------- follow login state ----------
  function setUser(u) {
    if ((u && u.id) === (user && user.id) && log.childElementCount) return;
    if (user && !u) sessionStorage.removeItem(storeKey());   // logged out: don't leave the chat readable
    user = u;
    try { history = JSON.parse(sessionStorage.getItem(storeKey()) || "[]"); } catch { history = []; }
    q("chatQuota").textContent = "";
    render();
  }
  if (sb) sb.auth.onAuthStateChange((_e, session) => setTimeout(() => setUser(session ? session.user : null), 0));
  else setUser(null);
})();
