// Client accounts: auth, saved profile, weight & workout logging, progress charts.
// Runs after the page's inline script, so it can use calcBMI(), unit, sex and diet from there.
(function () {
  const { sb, configured, esc, today, fmtDate, num, fmtKg, SESSIONS, fetchAll, strengthPoints, lineChart } = window.IH;
  const q = id => document.getElementById(id);

  let user = null, started = false, logs = { w: [], k: [] }, authMode = "login";

  // ---------- Toast ----------
  let toastT;
  function toast(msg, bad) {
    const t = q("toast");
    t.textContent = msg;
    t.classList.toggle("bad", !!bad);
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, 3500);
  }
  const notConfigured = "The backend isn't connected yet. Add your Supabase URL and key in config.js (see README).";

  // ---------- Auth dialog ----------
  const dlg = q("authDlg");
  const TITLES = { login: "Log in", signup: "Create your account", forgot: "Reset your password", reset: "Set a new password" };
  const SUBMIT = { login: "Log in", signup: "Sign up", forgot: "Send reset link", reset: "Save new password" };
  function setMode(m) {
    authMode = m;
    q("authTitle").textContent = TITLES[m];
    q("authSubmit").textContent = SUBMIT[m];
    q("authTabs").classList.toggle("hidden", m === "forgot" || m === "reset");
    q("authTabs").querySelectorAll("button").forEach(b => b.classList.toggle("active", b.dataset.mode === m));
    q("nameField").classList.toggle("hidden", m !== "signup");
    q("emailField").classList.toggle("hidden", m === "reset");
    q("passField").classList.toggle("hidden", m === "forgot");
    q("forgotBtn").classList.toggle("hidden", m !== "login");
    q("aPass").autocomplete = (m === "signup" || m === "reset") ? "new-password" : "current-password";
    q("passField").querySelector("label").textContent = m === "reset" ? "New password (min 8 characters)" : m === "signup" ? "Password (min 8 characters)" : "Password";
    q("authMsg").textContent = "";
    q("authMsg").classList.remove("bad");
  }
  function openAuth(m) {
    setMode(m);
    if (!configured) { q("authMsg").textContent = notConfigured; q("authMsg").classList.add("bad"); }
    if (!dlg.open) dlg.showModal();
  }
  const authMsg = (text, bad) => { q("authMsg").textContent = text; q("authMsg").classList.toggle("bad", !!bad); };
  const redirectUrl = () => location.origin + location.pathname;

  q("authClose").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  q("authTabs").querySelectorAll("button").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
  q("forgotBtn").addEventListener("click", () => setMode("forgot"));
  document.querySelectorAll("[data-auth]").forEach(b => b.addEventListener("click", () => openAuth(b.dataset.auth)));
  q("authBtn").addEventListener("click", async () => {
    if (user) { await sb.auth.signOut(); toast("Logged out"); }
    else openAuth("login");
  });

  q("authForm").addEventListener("submit", async e => {
    e.preventDefault();
    if (!sb) return authMsg(notConfigured, true);
    const email = q("aEmail").value.trim(), password = q("aPass").value, name = q("aName").value.trim();
    if (authMode !== "reset" && !/^\S+@\S+\.\S+$/.test(email)) return authMsg("Enter a valid email address.", true);
    if ((authMode !== "forgot") && password.length < 8) return authMsg("Password must be at least 8 characters.", true);
    if (authMode === "signup" && !name) return authMsg("Enter your name so your coach knows who you are.", true);
    const btn = q("authSubmit");
    btn.disabled = true;
    try {
      if (authMode === "login") {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) return authMsg(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message, true);
        dlg.close(); toast("Welcome back!");
      } else if (authMode === "signup") {
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: redirectUrl() } });
        if (error) return authMsg(error.message, true);
        if (data.session) { dlg.close(); toast("Account created. You're logged in."); }
        else authMsg("Almost done: check your inbox and click the confirmation link, then log in.");
      } else if (authMode === "forgot") {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
        if (error) return authMsg(error.message, true);
        authMsg("If that email has an account, a reset link is on its way.");
      } else if (authMode === "reset") {
        const { error } = await sb.auth.updateUser({ password });
        if (error) return authMsg(error.message, true);
        dlg.close(); toast("Password updated");
      }
    } finally { btn.disabled = false; }
  });

  // ---------- Session state ----------
  if (sb) {
    sb.auth.onAuthStateChange((event, session) => {
      // Don't call Supabase inside this callback directly (supabase-js can deadlock); defer it.
      setTimeout(() => {
        if (event === "PASSWORD_RECOVERY") openAuth("reset");
        setUser(session ? session.user : null);
      }, 0);
    });
  } else {
    setUser(null);
    q("lockedText").textContent = notConfigured;
  }

  function setUser(u) {
    if (started && (u && u.id) === (user && user.id)) return;   // token refresh etc.
    started = true;
    user = u;
    q("authBtn").textContent = u ? "Log out" : "Log in";
    q("progressLocked").classList.toggle("hidden", !!u);
    q("progressApp").classList.toggle("hidden", !u);
    q("coachLink").classList.add("hidden");
    if (!u) {
      q("acctTitle").textContent = "Save this profile";
      q("acctText").textContent = "Create a free account to save your profile and track your weight and workouts over time.";
      q("saveProfileBtn").textContent = "Sign up to save";
      logs = { w: [], k: [] };
      return;
    }
    q("saveProfileBtn").textContent = "Save my profile";
    q("acctTitle").textContent = "Signed in as " + (u.user_metadata && u.user_metadata.full_name || u.email);
    q("acctText").textContent = "Loading your saved profile…";
    loadCoach();
    loadProfile();
    loadLogs();
  }

  async function loadCoach() {
    const { data } = await sb.from("coaches").select("user_id").eq("user_id", user.id).maybeSingle();
    q("coachLink").classList.toggle("hidden", !data);
  }

  // ---------- Profile ----------
  function clickBtn(sel) { const b = document.querySelector(sel); if (b && !b.classList.contains("active")) b.click(); }

  async function loadProfile() {
    const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) { q("acctText").textContent = "Couldn't load your profile: " + error.message; return; }
    if (data && data.full_name) q("acctTitle").textContent = "Signed in as " + data.full_name;
    if (!data || !data.height_cm) {
      q("acctText").textContent = "No saved profile yet. Fill in the calculator above and press Save.";
      return;
    }
    clickBtn('#unitToggle [data-unit="metric"]');
    q("cm").value = num(data.height_cm);
    q("kg").value = num(data.weight_kg);
    q("age").value = data.age || "";
    if (data.sex) clickBtn(`#sexToggle [data-sex="${data.sex}"]`);
    if (data.diet) clickBtn(`#prefDiet [data-diet="${data.diet}"]`);
    calcBMI();
    q("acctText").textContent = "Profile loaded · last saved " + new Date(data.updated_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) + ". Your meal plan above is built from it.";
  }

  function readProfileInputs() {
    let cm, kg;
    if (unit === "metric") { cm = parseFloat(q("cm").value); kg = parseFloat(q("kg").value); }
    else {
      cm = ((parseFloat(q("ft").value) || 0) * 12 + (parseFloat(q("in").value) || 0)) * 2.54;
      kg = parseFloat(q("lb").value) * 0.45359237;
    }
    const age = parseInt(q("age").value, 10);
    return {
      height_cm: Math.round(cm * 10) / 10, weight_kg: Math.round(kg * 10) / 10,
      age: age >= 15 && age <= 80 ? age : null, sex, diet
    };
  }

  q("saveProfileBtn").addEventListener("click", async () => {
    if (!user) return openAuth("signup");
    const p = readProfileInputs();
    if (!(p.height_cm >= 50 && p.height_cm <= 260 && p.weight_kg >= 20 && p.weight_kg <= 350)) {
      return toast("Enter a valid height and weight first.", true);
    }
    const btn = q("saveProfileBtn");
    btn.disabled = true;
    try {
      let { data, error } = await sb.from("profiles").update(p).eq("id", user.id).select("id");
      if (!error && !data.length) {      // no row yet (account created before the schema): create it
        ({ error } = await sb.from("profiles").insert({ id: user.id, email: user.email, full_name: user.user_metadata && user.user_metadata.full_name, ...p }));
      }
      if (error) return toast("Couldn't save: " + error.message, true);
      await sb.from("weight_logs").upsert({ logged_on: today(), weight_kg: p.weight_kg }, { onConflict: "user_id,logged_on" });
      q("acctText").textContent = "Profile saved, and today's weight logged. Your coach can see it.";
      toast("Profile saved ✓");
      loadLogs();
    } finally { btn.disabled = false; }
  });

  // ---------- Logs ----------
  async function loadLogs() {
    try {
      // Filter by user_id explicitly: a coach's RLS lets them read every client's rows.
      const [w, k] = await Promise.all([
        fetchAll(() => sb.from("weight_logs").select("id,logged_on,weight_kg").eq("user_id", user.id).order("logged_on")),
        fetchAll(() => sb.from("workout_logs").select("id,logged_on,session,exercise,weight_kg,reps,note").eq("user_id", user.id).order("logged_on").order("id"))
      ]);
      logs = { w, k };
      renderProgress();
    } catch (err) { toast("Couldn't load your logs: " + err.message, true); }
  }

  // Session picker + exercise rows with "last time" hints
  const sessSel = q("kSession");
  sessSel.innerHTML = Object.keys(SESSIONS).map(s => `<option>${esc(s)}</option>`).join("") + `<option value="Custom">Custom</option>`;
  function lastSet(ex) {
    for (let i = logs.k.length - 1; i >= 0; i--) if (logs.k[i].exercise === ex) return logs.k[i];
    return null;
  }
  function renderExRows() {
    const s = sessSel.value, custom = s === "Custom";
    const names = custom ? ["", "", ""] : SESSIONS[s];
    const repsLbl = n => /seconds/.test(n) ? "sec" : "reps";
    q("exRows").innerHTML = names.map((n, i) => {
      const last = !custom && lastSet(n);
      const hint = last ? `Last: ${last.weight_kg != null ? fmtKg(num(last.weight_kg)) + " kg × " : ""}${last.reps ?? "–"} (${fmtDate(last.logged_on)})` : (custom ? "" : "First time: set a baseline");
      return `<div class="ex-row">
        ${custom ? `<input class="ex-name" maxlength="60" placeholder="Exercise ${i + 1}" aria-label="Exercise ${i + 1} name">`
                 : `<div class="ex-name"><b>${esc(n)}</b><small>${esc(hint)}</small></div>`}
        <input class="ex-kg" type="number" inputmode="decimal" step="0.5" min="0" max="1000" placeholder="kg" aria-label="${esc(n || "Exercise " + (i + 1))} weight">
        <input class="ex-reps" type="number" inputmode="numeric" min="0" max="500" placeholder="${repsLbl(n)}" aria-label="${esc(n || "Exercise " + (i + 1))} ${repsLbl(n)}">
      </div>`;
    }).join("");
  }
  sessSel.addEventListener("change", renderExRows);
  // Default session by weekday: Mon A, Wed B, Fri C
  sessSel.value = ({ 1: "HIT A", 3: "HIT B", 5: "HIT C" })[new Date().getDay()] || "HIT A";
  renderExRows();
  q("wDate").value = q("kDate").value = today();
  q("wDate").max = q("kDate").max = today();

  q("weightForm").addEventListener("submit", async e => {
    e.preventDefault();
    if (!user) return openAuth("login");
    const kg = parseFloat(q("wKg").value);
    const { error } = await sb.from("weight_logs").upsert({ logged_on: q("wDate").value, weight_kg: Math.round(kg * 10) / 10 }, { onConflict: "user_id,logged_on" });
    if (error) return toast("Couldn't save: " + error.message, true);
    q("wKg").value = "";
    toast("Weight saved ✓");
    loadLogs();
  });

  q("workoutForm").addEventListener("submit", async e => {
    e.preventDefault();
    if (!user) return openAuth("login");
    const session = sessSel.value, date = q("kDate").value, note = q("kNote").value.trim() || null;
    const rows = [...q("exRows").querySelectorAll(".ex-row")].map(r => {
      const nameEl = r.querySelector(".ex-name");
      const exercise = (nameEl.tagName === "INPUT" ? nameEl.value : nameEl.querySelector("b").textContent).trim();
      const kg = r.querySelector(".ex-kg").value, reps = r.querySelector(".ex-reps").value;
      return { logged_on: date, session, exercise, weight_kg: kg === "" ? null : Number(kg), reps: reps === "" ? null : parseInt(reps, 10), note };
    }).filter(r => r.exercise && (r.weight_kg !== null || r.reps !== null));
    if (!rows.length) return toast("Fill in at least one exercise.", true);
    const { error } = await sb.from("workout_logs").insert(rows);
    if (error) return toast("Couldn't save: " + error.message, true);
    q("kNote").value = "";
    renderExRows();
    toast(`Workout saved ✓ (${rows.length} exercise${rows.length > 1 ? "s" : ""})`);
    loadLogs();
  });

  // ---------- Charts + history ----------
  const exSel = q("exSelect");
  exSel.addEventListener("change", renderStrength);

  function renderProgress() {
    const w = logs.w.map(r => ({ d: r.logged_on, y: num(r.weight_kg) }));
    lineChart(q("wChart"), w, { unit: "kg", label: "Bodyweight over time", empty: "No weigh-ins yet. Log your first one above." });
    if (w.length) {
      const diff = w[w.length - 1].y - w[0].y;
      q("wSummary").textContent = w.length > 1
        ? `${fmtKg(w[0].y)} → ${fmtKg(w[w.length - 1].y)} kg (${diff >= 0 ? "+" : "−"}${fmtKg(Math.abs(diff))})`
        : `${fmtKg(w[0].y)} kg`;
    } else q("wSummary").textContent = "";

    const exs = [...new Set(logs.k.map(r => r.exercise))].sort();
    const prev = exSel.value;
    exSel.innerHTML = exs.length ? exs.map(x => `<option>${esc(x)}</option>`).join("") : `<option value="">No workouts yet</option>`;
    if (exs.includes(prev)) exSel.value = prev;
    renderStrength();
    renderHistory();
    // Refresh the "Last: …" hints, but never wipe a workout the client is halfway through typing
    if ([...q("exRows").querySelectorAll("input")].every(i => !i.value)) renderExRows();
  }

  function renderStrength() {
    const { unit: u, points } = strengthPoints(logs.k, exSel.value);
    lineChart(q("sChart"), points, { unit: u, label: `Best set per session: ${exSel.value}`, empty: "Log a workout to see your strength trend.", zeroFloor: true });
  }

  function renderHistory() {
    const items = logs.w.map(r => ({ d: r.logged_on, type: "Weight", text: `${fmtKg(num(r.weight_kg))} kg`, table: "weight_logs", ids: [r.id] }));
    const groups = new Map();
    logs.k.forEach(r => {
      const key = r.logged_on + "|" + r.session;
      if (!groups.has(key)) groups.set(key, { d: r.logged_on, type: r.session, rows: [], note: r.note, table: "workout_logs", ids: [] });
      const g = groups.get(key);
      g.rows.push(`${r.exercise} ${r.weight_kg != null ? fmtKg(num(r.weight_kg)) + "×" : ""}${r.reps ?? ""}`);
      g.ids.push(r.id);
    });
    groups.forEach(g => items.push({ ...g, text: g.rows.join(" · ") + (g.note ? ` (${g.note})` : "") }));
    items.sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : 0);
    const recent = items.slice(0, 30);
    q("histTbl").innerHTML = recent.length
      ? `<thead><tr><th>Date</th><th>Type</th><th>Details</th><th><span class="sr">Delete</span></th></tr></thead><tbody>` +
        recent.map((it, i) => `<tr><td>${esc(fmtDate(it.d))}</td><td><span class="chip${it.type === "Weight" ? "" : " lime"}">${esc(it.type)}</span></td><td>${esc(it.text)}</td>
          <td><button class="del-btn" type="button" data-i="${i}" aria-label="Delete entry">✕</button></td></tr>`).join("") + "</tbody>"
      : `<tbody><tr><td class="muted">Nothing logged yet.</td></tr></tbody>`;
    q("histTbl").querySelectorAll(".del-btn").forEach(b => b.addEventListener("click", async () => {
      const it = recent[+b.dataset.i];
      if (!confirm(`Delete this ${it.type === "Weight" ? "weigh-in" : "workout"} from ${fmtDate(it.d)}?`)) return;
      const { error } = await sb.from(it.table).delete().in("id", it.ids);
      if (error) return toast("Couldn't delete: " + error.message, true);
      toast("Deleted");
      loadLogs();
    }));
  }
})();
