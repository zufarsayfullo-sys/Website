/* Study planner logic: no page or network code here, so it can be tested alone. */
(function (root) {
    "use strict";

    const SKILLS = {
        L: "Listening", R: "Reading", W: "Writing", S: "Speaking", V: "Vocabulary"
    };
    const ORDER = ["L", "R", "W", "S", "V"];
    const LINKS = { R: "/reading/", S: "/speaking-spin/", V: "/vocabulary/" };
    const PRIORITY = { less: 0.5, normal: 1, more: 1.75 };
    const VOCAB_WEIGHT = 0.6;
    const MAX_DAYS = 366;

    // Suggested activities: [name, share of the skill's time], by stage.
    // a = below 5.5, b = 5.5 to 6.5, c = 7 and above
    const BANK = {
        L: {
            a: [["Short recording: listen, read the script, listen again", 0.5], ["Listening section, then study every mistake", 0.5]],
            b: [["Listening sections, exam style", 0.6], ["Listening review: replay what you missed", 0.4]],
            c: [["Listening Parts 3 and 4, exam style", 0.65], ["Listening review: replay what you missed", 0.35]]
        },
        R: {
            a: [["Reading passage, no time limit", 0.6], ["Find the paraphrases in the passage", 0.4]],
            b: [["Reading passage, timed", 0.55], ["Reading review: find why each answer is right", 0.45]],
            c: [["Hard reading passage (Passage 3), timed", 0.65], ["Reading review: explain each wrong answer", 0.35]]
        },
        W: {
            a: [["Write one or two clear paragraphs", 0.55], ["Correct the grammar in your last writing", 0.45]],
            b: [["Write a Task 1 or Task 2 response", 0.45], ["Rewrite weak paragraphs", 0.4], ["Update your error log", 0.15]],
            c: [["Write a Task 1 or Task 2 response, timed", 0.5], ["Compare with a high-band sample and rewrite", 0.35], ["Update your error log", 0.15]]
        },
        S: {
            a: [["Part 1 questions, recorded", 0.5], ["Shadowing: repeat after a short clip", 0.5]],
            b: [["Part 2 cards, recorded", 0.35], ["Part 3 answers, recorded", 0.35], ["Listen back, mark errors, re-record", 0.3]],
            c: [["Part 3 answers with reasons and examples", 0.4], ["Retell an article without notes, recorded", 0.3], ["Listen back, mark errors, re-record", 0.3]]
        },
        V: {
            a: [["Learn and review vocabulary", 1]],
            b: [["Learn and review vocabulary", 1]],
            c: [["Learn and review vocabulary", 1]]
        }
    };

    const pad = n => (n < 10 ? "0" : "") + n;
    const keyOf = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());

    function parse(key) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || "");
        if (!m) return null;
        const d = new Date(+m[1], +m[2] - 1, +m[3]);
        return keyOf(d) === key ? d : null;
    }

    function shift(key, n) {
        const d = parse(key);
        d.setDate(d.getDate() + n);
        return keyOf(d);
    }

    // Whole days from a to b (UTC, so clock changes cannot affect it)
    function between(a, b) {
        const x = parse(a), y = parse(b);
        return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) -
            Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 864e5);
    }

    const weekday = key => (parse(key).getDay() + 6) % 7; // Monday = 0
    const stage = band => band < 5.5 ? "a" : band < 7 ? "b" : "c";

    // Suggested activities for these levels. Keeps the student's own
    // activities, and their choices for any suggestion that stays the same.
    function suggest(levels, previous) {
        const old = {};
        (previous || []).forEach(a => { old[a.id] = a; });
        const acts = [];
        ORDER.forEach(skill => {
            const st = skill === "V" ? "a" : stage(levels[skill]);
            BANK[skill][st].forEach(([name, share], i) => {
                const id = skill + st + i, was = old[id];
                acts.push({ id, name, skill, share, on: was ? was.on : true, p: was ? was.p : "normal" });
            });
        });
        return acts.concat((previous || []).filter(a => a.own));
    }

    // Bigger gap to the target band = more of the time.
    function weights(plan) {
        const acts = plan.acts.filter(a => a.on);
        const raw = acts.map(a => {
            const skill = a.skill === "V" ? VOCAB_WEIGHT
                : 1 + Math.max(0, plan.target - plan.levels[a.skill]);
            return skill * a.share * PRIORITY[a.p];
        });
        const sum = raw.reduce((x, y) => x + y, 0) || 1;
        return acts.map((act, i) => ({ act, w: raw[i] / sum }));
    }

    // Split minutes between the chosen activities in 5-minute steps, 10 at least.
    function split(minutes, chosen) {
        const total = chosen.reduce((s, c) => s + c.w, 0);
        const out = chosen.map(c => Math.max(10, Math.round(minutes * c.w / total / 5) * 5));
        let diff = minutes - out.reduce((a, b) => a + b, 0);
        while (diff !== 0) {
            const step = diff > 0 ? Math.min(5, diff) : Math.max(-5, diff);
            let best = -1, score = -Infinity;
            out.forEach((v, i) => {
                if (step < 0 && v + step < 10) return;
                const gap = (minutes * chosen[i].w / total - v) * Math.sign(step);
                if (gap > score) { score = gap; best = i; }
            });
            if (best < 0) break;
            out[best] += step;
            diff -= step;
        }
        return out;
    }

    // One entry per day from the start up to and including the test day.
    // Short days get fewer activities; the ones left out come up on later days.
    function schedule(plan) {
        const list = weights(plan), credit = list.map(() => 0), days = [];
        const n = between(plan.start, plan.test);

        function pick(minutes, keep) {
            const count = Math.max(1, Math.min(list.length, Math.floor(minutes / 20)));
            const now = credit.map((c, i) => c + list[i].w * minutes);
            const top = now.map((c, i) => i)
                .sort((a, b) => now[b] - now[a] || a - b)
                .slice(0, count)
                .sort((a, b) => ORDER.indexOf(list[a].act.skill) - ORDER.indexOf(list[b].act.skill) || a - b);
            const mins = split(minutes, top.map(i => list[i]));
            if (keep) {
                now.forEach((c, i) => { credit[i] = c; });
                top.forEach((i, j) => { credit[i] -= mins[j]; });
            }
            return top.map((i, j) => ({
                id: list[i].act.id, name: list[i].act.name, skill: list[i].act.skill, min: mins[j]
            }));
        }

        for (let i = 0; i <= n; i++) {
            const k = shift(plan.start, i), test = i === n;
            const goal = test ? 0 : plan.week[weekday(k)];
            days.push({ k, test, goal, items: goal && list.length ? pick(goal, true) : [] });
        }
        return { days, extra: minutes => list.length ? pick(minutes, false) : [] };
    }

    function check(plan) {
        if (!parse(plan.start)) return "Choose a start date.";
        if (!parse(plan.test)) return "Choose your test date.";
        const n = between(plan.start, plan.test);
        if (n < 1) return "Your test date must be after the start date.";
        if (n > MAX_DAYS) return "Choose a test date within one year of the start date.";
        if (!plan.week.some(m => m > 0)) return "Choose study time for at least one day of the week.";
        if (!plan.acts.some(a => a.on)) return "Keep at least one activity.";
        if (plan.acts.some(a => a.own && !a.name.trim())) return "Give each of your own activities a name.";
        return "";
    }

    // Saved data can be old or damaged; return a safe plan or null.
    function clean(p) {
        try {
            const band = (v, d) => { v = Number(v); return v >= 1 && v <= 9 ? v : d; };
            const plan = {
                start: String(p.start), test: String(p.test), target: band(p.target, 7),
                levels: {}, week: [], acts: []
            };
            ["L", "R", "W", "S"].forEach(s => { plan.levels[s] = band((p.levels || {})[s], 5.5); });
            for (let i = 0; i < 7; i++) {
                plan.week.push(Math.max(0, Math.min(720, Math.round(Number(p.week[i]) || 0))));
            }
            p.acts.forEach(a => {
                if (!SKILLS[a.skill]) return;
                plan.acts.push({
                    id: String(a.id), name: String(a.name).slice(0, 80), skill: a.skill,
                    share: Number(a.share) > 0 ? Number(a.share) : 0.4, on: a.on !== false,
                    p: PRIORITY[a.p] ? a.p : "normal", ...(a.own ? { own: true } : {})
                });
            });
            return check(plan) ? null : plan;
        } catch { return null; }
    }

    const spent = entry => Object.values(entry?.sec || {}).reduce((a, b) => a + b, 0);

    // After a plan change: past days keep what they were, today onwards
    // follows the new plan without losing time already logged.
    function rebase(entry, day) {
        const ids = new Set(day.items.map(i => i.id));
        return {
            goal: day.goal, sec: entry.sec,
            items: day.items.concat((entry.items || []).filter(i => !ids.has(i.id) && entry.sec[i.id] > 0))
        };
    }

    const api = {
        SKILLS, ORDER, LINKS, keyOf, parse, shift, between, weekday, stage,
        suggest, weights, schedule, check, clean, spent, rebase
    };
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    else root.EFPlannerCore = api;
})(typeof window !== "undefined" ? window : globalThis);
