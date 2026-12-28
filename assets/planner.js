(() => {
    "use strict";

    const C = window.EFPlannerCore, auth = window.EnglishFlowAuth, db = window.EnglishFlowDB;
    const $ = id => document.getElementById(id);
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const TIMES = [0, 15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 270, 300, 330, 360, 420, 480, 540, 600];
    const MIN_SHARE = 0.8;

    const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const todayKey = () => C.keyOf(new Date());
    const pad = n => (n < 10 ? "0" : "") + n;
    const clock = s => { s = Math.floor(s); return pad(Math.floor(s / 3600)) + ":" + pad(Math.floor(s % 3600 / 60)) + ":" + pad(s % 60); };
    const hours = s => Math.round(s / 360) / 10 + " h";
    const mins = m => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? h + " h" + (r ? " " + r + " min" : "") : r + " min"; };
    const longDate = k => { const d = C.parse(k); return d.getDate() + " " + MONTHS[d.getMonth()]; };
    const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");

    /* ---------- Saved data ----------
       Everything is saved in this browser first. For signed-in students it is
       then copied to their account; "dirty" marks what still has to be copied. */
    let uid = null, ready = false, generation = 0;
    let store = empty(), cal = null, byDay = {};
    let cloud = "off"; // off | ok | missing | error
    let synced = false; // true once this account's saved data has been read
    let active = null, sel = null, view = null, draft = null, version = 0;

    function empty() { return { plan: null, days: {}, dirty: { plan: 0, days: {} } }; }
    const keyFor = id => "ef-planner:" + (id || "guest");

    function read(id) {
        try {
            const raw = JSON.parse(localStorage.getItem(keyFor(id)));
            if (!raw) return empty();
            return {
                plan: raw.plan ? C.clean(raw.plan) : null,
                days: cleanDays(raw.days),
                dirty: { plan: raw.dirty?.plan || 0, days: raw.dirty?.days || {} }
            };
        } catch { return empty(); }
    }

    function cleanDays(days) {
        const out = {};
        for (const [k, e] of Object.entries(days || {})) {
            if (!C.parse(k) || !e || typeof e !== "object") continue;
            const sec = {};
            for (const [id, v] of Object.entries(e.sec || {})) if (Number(v) > 0) sec[id] = Math.min(86400, Number(v));
            out[k] = {
                goal: Number(e.goal) || 0, sec,
                items: (Array.isArray(e.items) ? e.items : []).filter(i => i && C.SKILLS[i.skill])
                    .map(i => ({ id: String(i.id), name: String(i.name), skill: i.skill, min: Number(i.min) || 0 }))
            };
        }
        return out;
    }

    let localOk = true;
    function saveLocal() {
        try { localStorage.setItem(keyFor(uid), JSON.stringify(store)); localOk = true; }
        catch { localOk = false; }
        note();
    }

    function note() {
        const n = $("note");
        if (!ready) { n.textContent = ""; return; }
        if (!uid) {
            n.innerHTML = (localOk ? (store.plan ? "Saved in this browser only. " : "") : "This browser is blocking saved data, so your plan will be lost when you close the page. ") +
                '<button type="button" class="link" id="note-in">Sign in</button> to use your plan on any device.';
            $("note-in").onclick = () => auth?.open?.("signin");
        } else if (cloud === "ok") {
            n.textContent = store.dirty.plan || Object.keys(store.dirty.days).length ? "Saving to your account…" : "Saved to your account.";
        } else {
            n.textContent = localOk ? "Saved in this browser. We couldn’t save to your account, so we’ll try again later."
                : "We couldn’t save your changes. Please check your connection.";
        }
    }

    const run = async q => { const { data, error } = await q; if (error) throw error; return data; };
    const isMissing = e => ["PGRST205", "42P01"].includes(e?.code);

    async function fetchCloud(id) {
        const plan = await run(db.from("ef_planner_plans").select("plan").eq("user_id", id).maybeSingle());
        const days = {};
        for (let from = 0; ; from += 500) {
            const rows = await run(db.from("ef_planner_days").select("day,entry").eq("user_id", id).order("day").range(from, from + 499));
            rows.forEach(r => { days[r.day] = r.entry; });
            if (rows.length < 500) break;
        }
        return { plan: plan ? C.clean(plan.plan) : null, days: cleanDays(days) };
    }

    let pushing = false, pushTimer = 0;
    function pushSoon(ms) { clearTimeout(pushTimer); pushTimer = setTimeout(push, ms); }

    async function push() {
        if (pushing) { pushSoon(1000); return; }
        if (!uid || !synced) return;
        const id = uid, target = store;
        const planMark = target.dirty.plan, dayMarks = { ...target.dirty.days };
        const keys = Object.keys(dayMarks);
        if (!planMark && !keys.length) return;
        pushing = true;
        try {
            const at = new Date().toISOString();
            if (planMark && target.plan) await run(db.from("ef_planner_plans").upsert({ user_id: id, plan: target.plan, updated_at: at }));
            if (keys.length) await run(db.from("ef_planner_days").upsert(keys.map(k =>
                ({ user_id: id, day: k, entry: target.days[k] || { goal: 0, items: [], sec: {} }, updated_at: at }))));
            if (store !== target) return;
            cloud = "ok";
            if (target.dirty.plan === planMark) target.dirty.plan = 0;
            keys.forEach(k => { if (target.dirty.days[k] === dayMarks[k]) delete target.dirty.days[k]; });
            saveLocal();
        } catch (e) {
            console.error(e);
            if (store === target) { cloud = "error"; note(); pushSoon(30000); }
        } finally { pushing = false; }
    }

    const mark = () => Date.now() * 100 + (version++ % 100);
    function touchDay(k, wait) { store.dirty.days[k] = mark(); saveLocal(); if (wait !== null) pushSoon(wait ?? 800); }

    async function load(id) {
        const gen = ++generation;
        if (ready) commit();
        active = null; uid = id; ready = false; draft = null;
        $("loading").hidden = false; $("loading").textContent = "Loading your planner…";
        $("setup").hidden = $("dash").hidden = true; note();
        store = read(id); cloud = "off"; synced = false;

        if (id) {
            try {
                const remote = await fetchCloud(id);
                if (gen !== generation) return;
                store = read(id);
                if (!store.dirty.plan) store.plan = remote.plan || store.plan;
                if (store.plan && !remote.plan) store.dirty.plan = store.dirty.plan || mark();
                for (const [k, e] of Object.entries(remote.days)) if (!store.dirty.days[k]) store.days[k] = e;
                for (const k of Object.keys(store.days)) if (!remote.days[k] && !store.dirty.days[k]) store.dirty.days[k] = mark();
                cloud = "ok"; synced = true;
            } catch (e) {
                if (gen !== generation) return;
                console.error(e);
                cloud = isMissing(e) ? "missing" : "error";
                if (cloud === "error" && !store.plan) {
                    $("loading").innerHTML = 'We couldn’t load your plan. <button type="button" class="link" id="retry">Try again</button>';
                    $("retry").onclick = () => load(id);
                    return;
                }
            }
            // First sign-in: bring along the plan made before signing in.
            if (!store.plan) {
                const guest = read(null);
                if (guest.plan) {
                    store.plan = guest.plan; store.dirty.plan = mark();
                    for (const [k, e] of Object.entries(guest.days)) if (!C.spent(store.days[k])) { store.days[k] = e; store.dirty.days[k] = mark(); }
                    saveLocal();
                    if (localOk) try { localStorage.removeItem(keyFor(null)); } catch { }
                }
            }
        }
        ready = true; $("loading").hidden = true;
        saveLocal(); push();
        if (store.plan) openDash(); else openSetup();
    }

    /* ---------- Plan form ---------- */
    const bands = (from, to) => { const o = []; for (let b = from; b <= to; b += 0.5) o.push(b); return o; };
    const option = (v, text, on) => `<option value="${v}"${on ? " selected" : ""}>${text}</option>`;
    const timeOptions = v => [...new Set([...TIMES, v])].sort((a, b) => a - b).map(m => option(m, m ? mins(m) : "Rest", m === v)).join("");

    function openSetup() {
        const today = todayKey();
        draft = store.plan ? JSON.parse(JSON.stringify(store.plan)) : {
            start: today, test: C.shift(today, 45), target: 7,
            levels: { L: 5.5, R: 5.5, W: 5.5, S: 5.5 }, week: [120, 120, 120, 120, 120, 120, 120], acts: []
        };
        if (!store.plan) draft.acts = C.suggest(draft.levels);
        const editing = !!store.plan, f = $("form").elements;
        $("setup-title").textContent = editing ? "Change your plan" : "Make your study plan";
        $("save-plan").textContent = editing ? "Save changes" : "Create my plan";
        $("cancel").hidden = !editing;
        f.start.value = draft.start; f.test.value = draft.test;
        $("levels").innerHTML = ["L", "R", "W", "S"].map(s =>
            `<label>${C.SKILLS[s]} now<select data-level="${s}">${bands(3, 9).map(b => option(b, b.toFixed(1), b === draft.levels[s])).join("")}</select></label>`).join("") +
            `<label>Target band<select data-level="target">${bands(4, 9).map(b => option(b, b.toFixed(1), b === draft.target)).join("")}</select></label>`;
        drawWeek(); drawActs(); preview();
        $("form-error").textContent = "";
        $("dash").hidden = true; $("setup").hidden = false;
        window.scrollTo(0, 0);
    }

    function drawWeek() {
        const same = draft.week.every(m => m === draft.week[0]);
        $("same").innerHTML = (same ? "" : option("", "Different times", true)) + timeOptions(same ? draft.week[0] : 0).replace(same ? "" : " selected", "");
        $("week").innerHTML = DAYS.map((d, i) => `<label>${d}<select data-week="${i}">${timeOptions(draft.week[i])}</select></label>`).join("");
    }

    function drawActs() {
        const priority = (a, i) => `<select data-act="p" data-i="${i}" aria-label="Time for ${esc(a.name || "your activity")}">${option("less", "Less time", a.p === "less")}${option("normal", "Normal", a.p === "normal")}${option("more", "More time", a.p === "more")}</select>`;
        $("acts").innerHTML = C.ORDER.map(s => {
            const rows = draft.acts.map((a, i) => [a, i]).filter(([a]) => a.skill === s && !a.own);
            return `<h3>${C.SKILLS[s]}</h3>` + rows.map(([a, i]) =>
                `<div class="edit${a.on ? "" : " off"}"><input type="checkbox" id="act${i}" data-act="on" data-i="${i}"${a.on ? " checked" : ""}><label for="act${i}">${esc(a.name)}</label>${priority(a, i)}</div>`).join("");
        }).join("") + (draft.acts.some(a => a.own) ? "<h3>Your own</h3>" : "") + draft.acts.map((a, i) => a.own ?
            `<div class="edit"><input type="checkbox" data-act="on" data-i="${i}" aria-label="Use this activity"${a.on ? " checked" : ""}><div class="ownbox"><input type="text" maxlength="80" data-act="name" data-i="${i}" value="${esc(a.name)}" placeholder="Activity name" aria-label="Activity name"><select data-act="skill" data-i="${i}" aria-label="Skill">${C.ORDER.map(s => option(s, C.SKILLS[s], s === a.skill)).join("")}</select><button type="button" class="btn" data-remove="${i}">Remove</button></div>${priority(a, i)}</div>` : "").join("");
    }

    function preview() {
        const bad = C.check(draft);
        if (bad) { $("preview").innerHTML = `<p>${esc(bad)}</p>`; return; }
        const days = C.schedule(draft).days, total = days.reduce((t, d) => t + d.goal, 0);
        const study = days.filter(d => d.goal).length, by = {};
        days.forEach(d => d.items.forEach(i => { by[i.skill] = (by[i.skill] || 0) + i.min; }));
        const weeks = Math.max(1, (days.length - 1) / 7);
        $("preview").innerHTML = `<p><strong>${plural(study, "study day")}</strong> and <strong>${mins(total)}</strong> of study before your test on ${longDate(draft.test)}.</p><ul>` +
            C.ORDER.filter(s => by[s]).map(s => `<li>${C.SKILLS[s]}<small>about ${mins(Math.max(5, Math.round(by[s] / weeks / 5) * 5))} a week</small></li>`).join("") + "</ul>";
    }

    $("form").addEventListener("input", e => {
        const t = e.target, d = t.dataset;
        if (t.name === "start" || t.name === "test") draft[t.name] = t.value;
        else if (d.level) {
            if (d.level === "target") draft.target = +t.value;
            else { draft.levels[d.level] = +t.value; draft.acts = C.suggest(draft.levels, draft.acts); drawActs(); }
        } else if (t.id === "same") {
            if (t.value === "") return;
            draft.week = draft.week.map(() => +t.value); drawWeek();
        } else if (d.week) { draft.week[+d.week] = +t.value; drawWeek(); $("week").querySelector(`[data-week="${d.week}"]`).focus(); }
        else if (d.act) {
            const a = draft.acts[+d.i];
            a[d.act] = d.act === "on" ? t.checked : t.value;
            if (d.act === "on") t.closest(".edit").classList.toggle("off", !t.checked);
        }
        $("form-error").textContent = "";
        preview();
    });
    $("acts").addEventListener("click", e => {
        const b = e.target.closest("[data-remove]");
        if (b) { draft.acts.splice(+b.dataset.remove, 1); drawActs(); preview(); $("own").focus(); }
    });
    $("own").onclick = () => {
        draft.acts.push({ id: "own-" + Date.now().toString(36), name: "", skill: "L", share: 0.4, on: true, p: "normal", own: true });
        drawActs(); preview();
        [...$("acts").querySelectorAll('[data-act="name"]')].pop().focus();
    };
    $("cancel").onclick = () => openDash();
    $("form").onsubmit = e => {
        e.preventDefault();
        const bad = C.check(draft);
        if (bad) { $("form-error").textContent = bad; return; }
        commit(); active = null;
        store.plan = C.clean(draft); store.dirty.plan = mark();
        const today = todayKey(), days = C.schedule(store.plan).days;
        days.forEach(d => {
            const old = store.days[d.k];
            if (d.k >= today && C.spent(old) > 0) { store.days[d.k] = C.rebase(old, d); store.dirty.days[d.k] = mark(); }
        });
        saveLocal(); pushSoon(0);
        sel = view = null;
        openDash(); window.scrollTo(0, 0);
    };
    $("change").onclick = () => { stop(); openSetup(); };

    /* ---------- Time tracking ---------- */
    function dayInfo(k) {
        const plan = byDay[k], e = store.days[k];
        return e && C.spent(e) > 0 ? { ...plan, goal: e.goal, items: e.items } : plan;
    }
    const running = (k, id) => active && active.k === k && active.id === id ? (Date.now() - active.at) / 1000 : 0;
    const time = (k, id) => (store.days[k]?.sec[id] || 0) + running(k, id);
    const dayTime = k => C.spent(store.days[k]) + (active?.k === k ? running(k, active.id) : 0);

    function entry(k) {
        if (!store.days[k] || !C.spent(store.days[k])) {
            const info = extra[k] || byDay[k];
            store.days[k] = { goal: info.goal, items: info.items, sec: {} };
        }
        return store.days[k];
    }
    const extra = {}; // rest days the student chose to study on

    function commit(wait = null) {
        if (!active) return;
        const now = Date.now(), e = entry(active.k);
        e.sec[active.id] = (e.sec[active.id] || 0) + (now - active.at) / 1000;
        active.at = now;
        touchDay(active.k, wait);
    }
    function stop() { if (active) { commit(0); active = null; } }

    /* ---------- Dashboard ---------- */
    function openDash() {
        draft = null; cal = C.schedule(store.plan); byDay = {};
        for (const k in extra) delete extra[k];
        cal.days.forEach(d => { byDay[d.k] = d; });
        const today = todayKey();
        if (!byDay[sel]) sel = byDay[today] ? today : today > store.plan.test ? store.plan.test : store.plan.start;
        view = sel.slice(0, 7);
        $("setup").hidden = true; $("dash").hidden = false;
        drawDay(); drawAll();
    }

    function drawAll() { drawMonth(); drawChart(); drawTotals(); }

    function level(k) {
        const goal = dayInfo(k).goal * 60, t = dayTime(k);
        return !goal || !t ? "" : t >= goal ? "full" : t >= goal * MIN_SHARE ? "ok" : "part";
    }

    function drawMonth() {
        const [y, m] = view.split("-").map(Number), n = new Date(y, m, 0).getDate();
        const focus = document.activeElement?.closest?.(".cell")?.dataset.k, today = todayKey();
        $("month").textContent = MONTHS[m - 1] + " " + y;
        $("prev").disabled = view <= store.plan.start.slice(0, 7);
        $("next").disabled = view >= store.plan.test.slice(0, 7);
        let h = DAYS.map(d => `<div class="wd">${d.slice(0, 3)}</div>`).join("") + "<div></div>".repeat(C.weekday(view + "-01"));
        for (let i = 1; i <= n; i++) {
            const k = view + "-" + pad(i), d = byDay[k] && dayInfo(k);
            if (!d) { h += `<div class="cell rest" style="opacity:.45"><b>${i}</b></div>`; continue; }
            const t = dayTime(k), lv = level(k), rest = !d.test && !d.goal && !t;
            const text = d.test ? "Test" : t ? ({ full: "★ ", ok: "✓ " }[lv] || "") + hours(t) : rest ? "Rest" : "";
            h += `<button type="button" class="cell ${lv === "part" ? "" : lv}${rest ? " rest" : ""}${d.test ? " test" : ""}${k === today ? " today" : ""}" data-k="${k}" aria-pressed="${k === sel}" aria-label="${longDate(k)}${k === today ? ", today" : ""}: ${d.test ? "test day" : rest ? "rest day" : hours(t) + " of " + mins(d.goal) + " studied"}">` +
                `<span class="fill" style="height:${d.goal ? Math.min(100, t / d.goal / 0.6) : 0}%"></span><b>${i}</b><small>${text}</small></button>`;
        }
        $("cal").innerHTML = h;
        if (focus) $("cal").querySelector(`[data-k="${focus}"]`)?.focus();
    }

    let bars = [];
    function drawChart() {
        const [y, m] = view.split("-").map(Number), n = new Date(y, m, 0).getDate();
        const L = 34, T = 10, W = 640 - L - 6, H = 162;
        bars = [];
        for (let i = 1; i <= n; i++) {
            const k = view + "-" + pad(i), d = byDay[k] && dayInfo(k);
            bars.push({ k, i, inPlan: !!d, h: d ? dayTime(k) / 3600 : 0, goal: d ? d.goal / 60 : 0 });
        }
        const top = Math.max(1, ...bars.map(b => Math.max(b.h, b.goal))), step = top > 8 ? 4 : top > 3 ? 2 : 1;
        const max = Math.ceil(top / step) * step, Y = v => T + H * (1 - v / max), w = W / n;
        let s = "";
        for (let v = 0; v <= max; v += step) s += `<line x1="${L}" x2="${L + W}" y1="${Y(v)}" y2="${Y(v)}" stroke="#dce4ef"/><text x="${L - 7}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
        bars.forEach((b, i) => {
            const x = L + i * w;
            if (b.h > 0) {
                const bw = w * 0.62, bx = x + (w - bw) / 2, by = Y(b.h), r = Math.min(4, (Y(0) - by));
                s += `<path d="M${bx},${Y(0)}V${by + r}Q${bx},${by} ${bx + r},${by}H${bx + bw - r}Q${bx + bw},${by} ${bx + bw},${by + r}V${Y(0)}Z" fill="#2f62ad"/>`;
            }
            if (b.goal) s += `<line x1="${x + 1}" x2="${x + w - 1}" y1="${Y(b.goal)}" y2="${Y(b.goal)}" stroke="#b88b36" stroke-width="2.5"/>`;
            if (b.i === 1 || b.i % 7 === 1) s += `<text x="${x + w / 2}" y="194" text-anchor="middle">${b.i}</text>`;
        });
        $("chart").innerHTML = s;
        $("chart").setAttribute("aria-label", `Hours studied each day in ${MONTHS[m - 1]}, against your daily goal. The calendar above has the same numbers.`);
    }
    function barAt(e) {
        const r = $("chart").getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 640;
        return bars[Math.floor((x - 34) / (600 / bars.length))];
    }
    $("chart").addEventListener("pointermove", e => {
        const b = barAt(e), tip = $("tip");
        tip.hidden = !b?.inPlan;
        if (tip.hidden) return;
        tip.textContent = `${longDate(b.k)}: ${hours(b.h * 3600)}${b.goal ? " of " + mins(b.goal * 60) : ""}`;
        const width = $("chart").clientWidth, half = tip.offsetWidth / 2;
        tip.style.left = Math.max(half, Math.min(width - half, (34 + (b.i - 0.5) * 600 / bars.length) / 640 * width)) + "px";
    });
    $("chart").addEventListener("pointerleave", () => { $("tip").hidden = true; });
    $("chart").addEventListener("click", e => { const b = barAt(e); if (b?.inPlan) choose(b.k); });

    function drawTotals() {
        let total = 0, planned = 0, studied = 0, ok = 0, full = 0, best = 0;
        const by = {}, goalBy = {};
        cal.days.forEach(({ k }) => {
            const d = dayInfo(k), t = dayTime(k), lv = level(k);
            planned += d.goal * 60; total += t; best = Math.max(best, t);
            if (t) studied++;
            if (lv === "ok" || lv === "full") ok++;
            if (lv === "full") full++;
            d.items.forEach(i => { by[i.skill] = (by[i.skill] || 0) + time(k, i.id); goalBy[i.skill] = (goalBy[i.skill] || 0) + i.min * 60; });
        });
        $("total").textContent = hours(total);
        $("total-line").textContent = `of ${hours(planned)} planned, ${hours(Math.max(0, planned - total))} to go`;
        $("total-bar").firstElementChild.style.width = Math.min(100, planned ? total / planned * 100 : 0) + "%";
        $("stats").innerHTML = [["Days studied", studied], ["Days at 80% or more", ok], ["Full-goal days", full], ["Average on days studied", hours(studied ? total / studied : 0)], ["Best day", hours(best)]]
            .map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("");
        $("skills").innerHTML = C.ORDER.filter(s => goalBy[s]).map(s =>
            `<div class="skill"><span>${C.SKILLS[s]}</span><div class="meter"><i style="width:${Math.min(100, by[s] / goalBy[s] * 100)}%"></i></div><span>${hours(by[s])} of ${hours(goalBy[s])}</span></div>`).join("");
        const p = store.plan, left = C.between(todayKey(), p.test);
        $("countdown").textContent = `${longDate(p.start)} to ${longDate(p.test)}. ` +
            (left > 0 ? `Your test is in ${plural(left, "day")}. Target band: ${p.target.toFixed(1)}.` : left === 0 ? "Your test is today. Good luck!" : "Your test date has passed. Change your plan to start again.");
    }

    function drawDay() {
        const d = extra[sel] && !C.spent(store.days[sel]) ? { ...byDay[sel], ...extra[sel] } : dayInfo(sel), today = todayKey(), future = sel > today;
        let h = `<div class="daytop"><h2>${sel === today ? "Today, " : ""}${DAYS[C.weekday(sel)]} ${longDate(sel)}</h2>${d.items.length ? '<div class="clock" id="day-total"></div>' : ""}</div>`;
        if (!d.items.length) {
            h += `<p>${d.test ? "This is your test day. Good luck!" : "Rest day. Nothing planned."}</p>`;
            if (!d.test && !future) h += '<button type="button" class="btn" data-do="study">Study anyway</button>';
        } else {
            h += '<div class="meter" id="day-bar"><i></i></div><p class="sub" id="day-line"></p>';
            C.ORDER.forEach(s => {
                const items = d.items.filter(i => i.skill === s);
                if (!items.length) return;
                h += `<h3>${C.SKILLS[s]}</h3>`;
                items.forEach(i => {
                    const on = active?.k === sel && active.id === i.id, id = esc(i.id), name = esc(i.name);
                    h += `<div class="act${on ? " run" : ""}" data-item="${id}"><div><div class="nm">${name}</div><small>Goal ${mins(i.min)}<span class="dn"></span></small></div>` +
                        (future ? "</div>" : `<div class="tm"></div><div class="meter"><i></i></div><div class="ctl"><button type="button" class="btn primary" data-do="toggle" data-id="${id}" aria-label="${on ? "Pause" : "Start"}: ${name}">${on ? "Pause" : "Start"}</button><button type="button" class="btn" data-do="add" data-m="5" data-id="${id}" aria-label="Add 5 minutes: ${name}">+5 min</button><button type="button" class="btn" data-do="add" data-m="-5" data-id="${id}" aria-label="Remove 5 minutes: ${name}">−5 min</button>${C.LINKS[s] ? `<a href="${C.LINKS[s]}" target="_blank" rel="noopener">Practise here</a>` : ""}</div></div>`);
                });
            });
            if (!future) h += '<button type="button" class="plain" data-do="reset">Clear this day’s time</button>';
        }
        const f = document.activeElement?.closest?.("#day [data-do]"), again = f && `[data-do="${f.dataset.do}"]` + (f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : "");
        $("day").innerHTML = h;
        if (again) $("day").querySelector(again)?.focus();
        $("day")._d = d;
        tick();
    }

    function tick() {
        document.title = (active ? clock(time(active.k, active.id)) + " · " : "") + "Study Planner | English Flow";
        const d = $("day")._d, total = $("day-total");
        if (!d || !total || $("dash").hidden) return;
        const t = dayTime(sel), goal = d.goal * 60, future = sel > todayKey();
        total.textContent = future ? mins(d.goal) : clock(t);
        const bar = $("day-bar"); bar.hidden = future;
        bar.firstElementChild.style.width = Math.min(100, t / goal * 100) + "%"; bar.classList.toggle("done", t >= goal);
        const left = mins(Math.max(1, Math.ceil((goal - t) / 60)));
        $("day-line").textContent = future ? "Planned for this day. You can log time when the day comes."
            : t >= goal ? "Full goal reached. Well done!" : t >= goal * MIN_SHARE ? `80% done. ${left} left to reach your full goal.` : `${left} left to reach your ${mins(d.goal)} goal.`;
        if (future) return;
        d.items.forEach(i => {
            const row = $("day").querySelector(`[data-item="${CSS.escape(i.id)}"]`), s = time(sel, i.id), done = i.min > 0 && s >= i.min * 60;
            row.querySelector(".tm").textContent = clock(s);
            row.querySelector(".meter i").style.width = Math.min(100, i.min ? s / i.min / 0.6 : 100) + "%";
            row.querySelector(".meter").classList.toggle("done", done);
            row.querySelector(".dn").textContent = done ? " · ✓ Done" : "";
        });
    }

    function choose(k) { sel = k; view = k.slice(0, 7); drawDay(); drawAll(); }

    $("cal").addEventListener("click", e => {
        const c = e.target.closest("button.cell");
        if (c) { choose(c.dataset.k); $("day").scrollIntoView({ block: "nearest" }); }
    });
    const turn = n => { const [y, m] = view.split("-").map(Number); view = C.keyOf(new Date(y, m - 1 + n, 1)).slice(0, 7); drawMonth(); drawChart(); };
    $("prev").onclick = () => turn(-1);
    $("next").onclick = () => turn(1);

    $("day").addEventListener("click", e => {
        const b = e.target.closest("[data-do]");
        if (!b) return;
        const { do: what, id } = b.dataset;
        if (what === "toggle") {
            const same = active?.k === sel && active.id === id;
            stop();
            if (!same) active = { k: sel, id, at: Date.now() };
        } else if (what === "add") {
            commit();
            const en = entry(sel), v = Math.max(0, (en.sec[id] || 0) + b.dataset.m * 60);
            if (v) en.sec[id] = v; else delete en.sec[id];
            touchDay(sel);
        } else if (what === "study") {
            const goal = 60;
            extra[sel] = { goal, items: cal.extra(goal) };
        } else if (what === "reset") {
            if (!confirm("Clear all the time you logged on this day?")) return;
            if (active?.k === sel) active = null;
            delete store.days[sel];
            touchDay(sel);
        }
        drawDay(); drawAll();
    });

    /* ---------- Page events ---------- */
    let lastPush = Date.now(), lastDay = todayKey();
    setInterval(tick, 500);
    setInterval(() => {
        if (!ready) return;
        if (active) {
            const due = Date.now() - lastPush > 60000;
            commit(due ? 0 : null);
            if (due) lastPush = Date.now();
        }
        const now = todayKey();
        if (!store.plan || $("dash").hidden) { lastDay = now; return; }
        if (now !== lastDay) { if (sel === lastDay && !active && byDay[now]) choose(now); else drawDay(); lastDay = now; drawAll(); }
        else if (active) drawAll();
    }, 10000);
    window.addEventListener("pagehide", () => commit(0));
    window.addEventListener("pageshow", e => { if (e.persisted && active) { active = null; drawDay(); drawAll(); } });
    document.addEventListener("visibilitychange", () => { if (document.hidden && ready) { commit(); push(); } });
    // Another tab changed the plan or logged time.
    window.addEventListener("storage", e => {
        if (!ready || e.key !== keyFor(uid) || !e.newValue) return;
        const planBefore = JSON.stringify(store.plan);
        store = read(uid);
        if ($("dash").hidden) { if (store.plan && !planBefore.startsWith("{")) openDash(); return; }
        if (!store.plan) return;
        if (JSON.stringify(store.plan) !== planBefore) { active = null; openDash(); }
        else { drawDay(); drawAll(); }
    });

    let seen; // undefined until the first answer about who is signed in
    function session(s) {
        const id = s?.user?.id || null;
        if (id === seen) return;
        seen = id; load(id);
    }
    if (!auth) session(null);
    else {
        auth.onAuthChange((event, s) => setTimeout(() => session(s), 0));
        auth.getSession().then(session).catch(e => { console.error(e); session(null); });
    }
})();
