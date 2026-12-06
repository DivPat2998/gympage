// Shared helpers for index.html and admin.html → window.IH
(function () {
  const cfg = window.IRONHOUR_CONFIG || {};
  const configured = /^https:\/\/[^"]+$/.test(cfg.SUPABASE_URL || "") &&
                     !!cfg.SUPABASE_KEY && !/PASTE_/.test(cfg.SUPABASE_KEY);
  const sb = configured && window.supabase
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY)
    : null;

  // Escape anything user-typed before it goes into innerHTML
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const today = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const toDate = iso => new Date(iso + "T00:00:00");
  const fmtDate = iso => toDate(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const fmtDateY = iso => toDate(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const daysAgo = iso => Math.round((toDate(today()) - toDate(iso)) / 864e5);
  const num = v => (v === null || v === undefined || v === "") ? null : Number(v);
  const fmtKg = v => (Math.round(v * 10) / 10).toString();

  const BMI_CATS = [
    { max: 18.5, name: "Underweight", goal: "Bulk", color: "#60a5fa" },
    { max: 25, name: "Healthy", goal: "Lean bulk", color: "#4ade80" },
    { max: 30, name: "Overweight", goal: "Recomp", color: "#fbbf24" },
    { max: Infinity, name: "Obese", goal: "Fat loss", color: "#f87171" }
  ];
  function bmiInfo(heightCm, weightKg) {
    if (!(heightCm > 0 && weightKg > 0)) return null;
    const bmi = weightKg / Math.pow(heightCm / 100, 2);
    return { bmi, ...BMI_CATS.find(c => bmi < c.max) };
  }

  // The coach's program, one working set per exercise
  const SESSIONS = {
    "HIT A": ["Leg extension", "Squat pattern", "Smith bench", "Wide grip machine row", "Preacher curl"],
    "HIT B": ["Ham curl", "Hinge pattern", "Wide grip lat pull", "Machine lateral", "Tricep extension"],
    "HIT C": ["Squat pattern", "Ham curl", "Smith bench", "Wide grip lat pull", "Preacher curl", "Tricep extension"],
    "Home": ["Squats", "Push-ups", "Backpack rows", "Glute bridges", "Plank (seconds)"]
  };

  // Supabase returns at most 1000 rows per request: page through everything
  async function fetchAll(makeQuery) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await makeQuery().range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }

  // Best set per day for one exercise → chart points
  function strengthPoints(rows, exercise) {
    const byDay = new Map();
    rows.filter(r => r.exercise === exercise).forEach(r => {
      const cur = byDay.get(r.logged_on), w = num(r.weight_kg) || 0, reps = num(r.reps) || 0;
      if (!cur || w > cur.w || (w === cur.w && reps > cur.reps)) byDay.set(r.logged_on, { w, reps, session: r.session });
    });
    const days = [...byDay.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1);
    const useReps = days.every(([, v]) => !v.w);           // bodyweight moves: track reps instead
    return {
      unit: useReps ? "reps" : "kg",
      points: days.map(([d, v]) => ({
        d, y: useReps ? v.reps : v.w,
        tip: useReps ? v.session : `${v.reps} reps · ${v.session}`
      }))
    };
  }

  // ---------- Single-series line chart (SVG) with crosshair + tooltip ----------
  function niceStep(raw) {
    const pow = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / pow;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
  }
  function lineChart(el, pts, opts = {}) {
    el.classList.add("chart");
    el._draw = () => draw(el, pts, opts);
    if (!el._ro && window.ResizeObserver) {
      let w = 0;
      el._ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; el._draw && el._draw(); } });
      el._ro.observe(el);
    }
    el._draw();
  }
  function draw(el, pts, opts) {
    if (!pts.length) {
      el.innerHTML = `<div class="chart-empty">${esc(opts.empty || "No entries yet")}</div>`;
      return;
    }
    const unit = opts.unit || "";
    const W = Math.max(260, el.clientWidth || 600), H = opts.height || 220;
    const P = { l: 42, r: 14, t: 14, b: 28 };
    const xs = pts.map(p => toDate(p.d).getTime()), ys = pts.map(p => p.y);
    let x0 = Math.min(...xs), x1 = Math.max(...xs);
    if (x0 === x1) { x0 -= 3 * 864e5; x1 += 3 * 864e5; }
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    const pad = Math.max((y1 - y0) * 0.15, opts.minPad ?? 1);
    y0 -= pad; y1 += pad;
    const step = niceStep((y1 - y0) / 4);
    y0 = Math.floor(y0 / step) * step; y1 = Math.ceil(y1 / step) * step;
    if (opts.zeroFloor && y0 < 0) y0 = 0;
    const X = t => P.l + (t - x0) / (x1 - x0) * (W - P.l - P.r);
    const Y = v => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b);
    const dec = step < 1 ? 1 : 0;

    let grid = "";
    for (let v = y0; v <= y1 + step / 1000; v += step) {
      grid += `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}"/>` +
              `<text class="ylab" x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v.toFixed(dec)}</text>`;
    }
    const n = pts.length, want = Math.min(n, W < 420 ? 3 : 5);
    const idx = [...new Set(Array.from({ length: want }, (_, i) => want === 1 ? 0 : Math.round(i * (n - 1) / (want - 1))))];
    const xl = idx.map((i, k) => {
      const anchor = idx.length > 1 && k === 0 ? "start" : idx.length > 1 && k === idx.length - 1 ? "end" : "middle";
      return `<text class="xlab" x="${X(xs[i])}" y="${H - 8}" text-anchor="${anchor}">${esc(fmtDate(pts[i].d))}</text>`;
    }).join("");
    const path = pts.map((p, i) => `${i ? "L" : "M"}${X(xs[i]).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
    const dots = n <= 60 ? pts.map((p, i) => `<circle class="dot" cx="${X(xs[i])}" cy="${Y(p.y)}" r="4"/>`).join("") : "";

    el.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opts.label || "Progress chart")}">
        ${grid}${xl}
        <line class="xhair" y1="${P.t}" y2="${H - P.b}" x1="-10" x2="-10"/>
        <path class="line" d="${path}"/>
        ${dots}
        <circle class="hot" r="5" cx="-10" cy="-10"/>
        <rect class="hit" x="${P.l}" y="0" width="${W - P.l - P.r}" height="${H}"/>
      </svg>
      <div class="chart-tip" hidden></div>`;

    const svg = el.querySelector("svg"), tip = el.querySelector(".chart-tip");
    const xh = svg.querySelector(".xhair"), hot = svg.querySelector(".hot");
    const show = e => {
      const r = svg.getBoundingClientRect(), mx = (e.clientX - r.left) / r.width * W;
      let i = 0;
      xs.forEach((x, k) => { if (Math.abs(X(x) - mx) < Math.abs(X(xs[i]) - mx)) i = k; });
      const cx = X(xs[i]), cy = Y(pts[i].y);
      xh.setAttribute("x1", cx); xh.setAttribute("x2", cx);
      hot.setAttribute("cx", cx); hot.setAttribute("cy", cy);
      tip.innerHTML = `<span>${esc(fmtDateY(pts[i].d))}</span><b>${esc(fmtKg(pts[i].y))} ${esc(unit)}</b>` +
                      (pts[i].tip ? `<span>${esc(pts[i].tip)}</span>` : "");
      tip.hidden = false;
      const px = cx / W * r.width, py = cy / H * r.height;
      tip.style.left = Math.min(Math.max(px, 70), r.width - 70) + "px";
      tip.style.top = py + "px";
    };
    const hide = () => { tip.hidden = true; xh.setAttribute("x1", -10); xh.setAttribute("x2", -10); hot.setAttribute("cx", -10); };
    const hit = svg.querySelector(".hit");
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide);
  }

  window.IH = { sb, configured, url: cfg.SUPABASE_URL, key: cfg.SUPABASE_KEY, coachFn: cfg.COACH_FUNCTION || "coach-chat", esc, today, fmtDate, fmtDateY, daysAgo, num, fmtKg, bmiInfo, SESSIONS, fetchAll, strengthPoints, lineChart };
})();
