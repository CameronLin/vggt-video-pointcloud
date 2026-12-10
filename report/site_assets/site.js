// 展示站前端：語言切換、視角頁（切換設定）、比較頁（並排＋視角同步）、載入提示、捲動淡入。資料在 assets/data.js。
window.VGGT = (function () {
  "use strict";
  const G = window.GALLERY;
  const $ = (id) => document.getElementById(id);
  const L = () => document.documentElement.dataset.lang;

  const T = {
    zh: { res: "解析度", ov: "重疊", loop: "回環最佳化", off: "關", on: "開", scene: "視角", pa: "左", pb: "右",
      frames: "影格數", batches: "批數", points: "點數（輸出 PLY）", links: "批間連接數", resMed: "連接殘差中位數", resMax: "連接殘差最大",
      gap: "首尾間距（佔路徑長度）", warns: "警告數", metric: "指標", play: "▶ 同時播放", pause: "⏸ 暫停", rew: "⏮ 回到第 1 張",
      p1: "只換解析度：768 對 688", p2: "只換重疊：2 對 1", p3: "兩個都換：768 / 2 對 688 / 1", cmpwhat: "要比較什麼", delta: "右 − 左",
      other: "其他視角", load: "載入 3D（約 10 MB）" },
    en: { res: "Resolution", ov: "Overlap", loop: "Loop closure", off: "Off", on: "On", scene: "Viewpoint", pa: "Left", pb: "Right",
      frames: "Frames", batches: "Batches", points: "Points (output PLY)", links: "Links between batches", resMed: "Median link residual", resMax: "Max link residual",
      gap: "Start–end gap (% of path)", warns: "Warnings", metric: "Metric", play: "▶ Play both", pause: "⏸ Pause", rew: "⏮ Rewind both",
      p1: "Change resolution only: 768 vs 688", p2: "Change overlap only: 2 vs 1", p3: "Change both: 768 / 2 vs 688 / 1", cmpwhat: "What to compare", delta: "Right − Left",
      other: "Other viewpoints", load: "Load 3D (about 10 MB)" },
  };
  const t = (k) => T[L()][k];
  const nm = (slug) => G.scenes[slug][L()];
  const poster = (slug) => `img/${slug}_cloud.png`;

  function initLang() {
    document.querySelectorAll("[data-lang]").forEach((b) => {
      if (b.dataset.lang === L()) b.classList.add("on");
      b.addEventListener("click", () => {
        if (b.dataset.lang === L()) return;
        try { localStorage.setItem("lang", b.dataset.lang); } catch (e) {}
        location.reload();
      });
    });
  }
  function reveal() {
    const els = document.querySelectorAll(".rv"); if (!("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.12 });
    els.forEach((e) => io.observe(e));
  }

  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  function seg(label, opts, cur, onPick) {
    const w = el("div", "seg"); w.appendChild(el("span", "lab", label));
    opts.forEach((o) => { const b = el("button", o.v === cur ? "on" : "", o.label); b.onclick = () => onPick(o.v); w.appendChild(b); });
    return w;
  }
  const cfgKey = (r, o, l) => `${r}_${o}_${l}`;
  const fmtN = (v) => v.toLocaleString();
  const fmtP = (v) => (v == null ? "–" : v.toFixed(2) + "%");
  const ROWS = [
    ["frames", (c) => c.frames], ["batches", (c) => c.batches], ["points", (c) => c.points, fmtN], ["links", (c) => c.links],
    ["resMed", (c) => c.resMed, fmtP], ["resMax", (c) => c.resMax, fmtP], ["gap", (c) => c.gap, fmtP], ["warns", (c) => c.warns],
  ];
  function setQuery(obj) {
    const q = new URLSearchParams(); Object.keys(obj).forEach((k) => q.set(k, obj[k]));
    history.replaceState(null, "", "?" + q.toString());
  }

  // 3D 畫面的容器：先顯示截圖，載入中有轉圈；手機或省流量模式要點了才載入（每個約 10 MB）
  const SLOW = () => innerWidth < 760 || (navigator.connection && navigator.connection.saveData);
  function setSrc(stage, iframe, src) {
    if (stage.dataset.src === src) return; stage.dataset.src = src;
    // 切換設定時保留舊畫面（只加暗色轉圈），不要退回載入前的截圖
    const go = () => { stage.classList.remove("wait"); stage.classList.add("loading");
      iframe.onload = () => { stage.classList.remove("loading"); stage.classList.add("ready"); }; iframe.src = src; };
    if (SLOW() && !stage.dataset.go) { stage.classList.add("wait"); stage.querySelector(".poster button").onclick = () => { stage.dataset.go = 1; go(); }; }
    else go();
  }
  function stageEl(slug) {
    const s = el("div", "stage s2 ticks", `<div class="poster"><button class="btn p lg">${t("load")}</button></div><div class="spin"></div>`);
    s.style.setProperty("--poster", `url(../${poster(slug)})`); // CSS 變數裡的相對路徑是依 assets/site.css 解析
    const f = el("iframe"); f.title = "3D viewer"; f.setAttribute("allowfullscreen", ""); s.appendChild(f); return { s, f };
  }

  // ---- 視角頁 -----------------------------------------------------------------
  function scenePage() {
    const slug = document.body.dataset.scene, sc = G.scenes[slug], q = new URLSearchParams(location.search);
    const st = { res: +q.get("res") || 768, ov: +q.get("ov") || 2, loop: +q.get("loop") || 0 };
    const stage = $("stage"), view = $("view");
    function render() {
      const c = sc.cfg[cfgKey(st.res, st.ov, st.loop)];
      const bar = $("bar"); bar.innerHTML = "";
      bar.appendChild(seg(t("res"), [{ v: 768, label: "768" }, { v: 688, label: "688" }], st.res, (v) => { st.res = v; render(); }));
      bar.appendChild(seg(t("ov"), [{ v: 2, label: "2" }, { v: 1, label: "1" }], st.ov, (v) => { st.ov = v; render(); }));
      bar.appendChild(seg(t("loop"), [{ v: 0, label: t("off") }, { v: 1, label: t("on") }], st.loop, (v) => { st.loop = v; render(); }));
      const src = c.file + "?lang=" + L();
      setSrc(stage, view, c.file + "?embed=2&lang=" + L()); $("full").href = src; // iframe 用精簡版（隱藏 viewer 自己的標題列） $("cmp").href = "compare.html?scene=" + slug;
      const m = $("metrics"); m.innerHTML = "";
      ROWS.forEach((r) => { const v = r[1](c); m.appendChild(el("tr", "", `<td>${t(r[0])}</td><td>${(r[2] || String)(v)}</td>`)); });
      setQuery(st);
    }
    const sib = $("siblings"); sib.appendChild(el("h2", "", t("other")));
    const row = el("div", "cards small");
    G.order.filter((x) => x !== slug).forEach((x) => {
      const a = el("a", "mini", `<img src="${poster(x)}" alt=""><span>${nm(x)}</span>`); a.href = `scene-${x}.html`; row.appendChild(a);
    });
    sib.appendChild(row);
    render();
  }

  // ---- 比較頁 -----------------------------------------------------------------
  function comparePage() {
    const q = new URLSearchParams(location.search);
    const st = { scene: G.scenes[q.get("scene")] ? q.get("scene") : G.order[0], a: q.get("a") || "768_2", b: q.get("b") || "688_2", loop: +q.get("loop") || 0 };
    const frames = {}; let playing = false;
    const panes = { a: $("pa"), b: $("pb") };
    const ck = (which) => { const [r, o] = st[which].split("_"); return cfgKey(r, o, st.loop); };

    function paneHead(which) {
      const [r, o] = st[which].split("_");
      const h = el("div", "phead"); h.appendChild(el("b", "", t(which === "a" ? "pa" : "pb")));
      const sr = el("select"); ["768", "688"].forEach((v) => sr.appendChild(new Option(t("res") + " " + v, v, false, v === r)));
      const so = el("select"); ["2", "1"].forEach((v) => so.appendChild(new Option(t("ov") + " " + v, v, false, v === o)));
      sr.onchange = () => { st[which] = sr.value + "_" + so.value; render(); };
      so.onchange = () => { st[which] = sr.value + "_" + so.value; render(); };
      h.appendChild(sr); h.appendChild(so); return h;
    }
    function render() {
      const cb = $("cbar"); cb.innerHTML = "";
      cb.appendChild(seg(t("scene"), G.order.map((x) => ({ v: x, label: nm(x) })), st.scene, (v) => { st.scene = v; render(); }));
      cb.appendChild(seg(t("loop"), [{ v: 0, label: t("off") }, { v: 1, label: t("on") }], st.loop, (v) => { st.loop = v; render(); }));
      const pr = $("presets"); pr.innerHTML = ""; pr.appendChild(el("div", "seg", `<span class="lab">${t("cmpwhat")}</span>`));
      [["p1", "768_2", "688_2"], ["p2", "768_2", "768_1"], ["p3", "768_2", "688_1"]].forEach(([k, a, b]) => {
        const bt = el("button", st.a === a && st.b === b ? "btn on" : "btn", t(k)); bt.onclick = () => { st.a = a; st.b = b; render(); }; pr.appendChild(bt);
      });
      const sc = G.scenes[st.scene], cfg = {};
      ["a", "b"].forEach((w) => {
        cfg[w] = sc.cfg[ck(w)];
        const p = panes[w]; p.innerHTML = ""; p.appendChild(paneHead(w));
        const { s, f } = stageEl(st.scene); frames[w] = f; p.appendChild(s);
        setSrc(s, f, cfg[w].file + "?embed=1&lang=" + L());
      });
      $("pp").textContent = t("play"); $("pr").textContent = t("rew"); playing = false;
      const fs = $("fs"); fs.max = sc.frames - 1; fs.value = sc.frames - 1; $("fl").textContent = sc.frames + " / " + sc.frames;
      const m = $("metrics"); m.innerHTML = `<tr><th>${t("metric")}</th><th>${t("pa")}</th><th>${t("pb")}</th><th>${t("delta")}</th></tr>`;
      ROWS.forEach((r) => {
        const va = r[1](cfg.a), vb = r[1](cfg.b), f = r[2] || String;
        let d = "";
        if (va != null && vb != null) {
          if (r[0] === "points") d = ((vb - va) / va * 100 >= 0 ? "+" : "") + ((vb - va) / va * 100).toFixed(1) + "%";
          else if (typeof va === "number" && va !== vb) d = (vb - va >= 0 ? "+" : "") + (Number.isInteger(va) ? (vb - va) : (vb - va).toFixed(2));
        }
        m.appendChild(el("tr", "", `<td>${t(r[0])}</td><td>${f(va)}</td><td>${f(vb)}</td><td>${d}</td>`));
      });
      setQuery(st);
    }
    const send = (w, msg) => { if (frames[w] && frames[w].contentWindow) frames[w].contentWindow.postMessage(Object.assign({ vggt: 1 }, msg), "*"); };
    window.addEventListener("message", (e) => {
      const m = e.data; if (!m || m.vggt !== 1 || !$("sync").checked) return;
      const from = e.source === (frames.a && frames.a.contentWindow) ? "a" : e.source === (frames.b && frames.b.contentWindow) ? "b" : null;
      if (!from) return;
      send(from === "a" ? "b" : "a", m.cam ? { cam: m.cam } : m.frame !== undefined ? { frame: m.frame } : {});
    });
    $("pp").onclick = () => { playing = !playing; ["a", "b"].forEach((w) => send(w, { play: playing })); $("pp").textContent = playing ? t("pause") : t("play"); };
    $("pr").onclick = () => { playing = false; $("pp").textContent = t("play"); $("fs").value = 0; $("fl").textContent = "1 / " + (+$("fs").max + 1); ["a", "b"].forEach((w) => send(w, { rewind: 1 })); };
    $("fs").oninput = () => {
      const f = +$("fs").value; playing = false; $("pp").textContent = t("play");
      $("fl").textContent = (f + 1) + " / " + (+$("fs").max + 1); ["a", "b"].forEach((w) => send(w, { frame: f }));
    };
    render();
  }

  // 標題像打程式碼一樣一個字一個字出現（每個字先隱藏、保留版面，所以打字時文字不會跳行）
  function typeTitle() {
    const h = $("heroTitle"); if (!h) return; // 打字只是文字逐字顯示、約 3 秒，不受「減少動態效果」影響（只有游標閃爍會停）
    h.setAttribute("aria-label", h.textContent);
    (function wrap(node) {
      Array.from(node.childNodes).forEach((n) => {
        if (n.nodeType === 3) { const f = document.createDocumentFragment(); Array.from(n.textContent).forEach((ch) => { const s = document.createElement("span"); s.className = "tw"; s.setAttribute("aria-hidden", "true"); s.style.visibility = "hidden"; s.textContent = ch; f.appendChild(s); }); n.replaceWith(f); }
        else wrap(n);
      });
    })(h);
    const chars = Array.from(h.querySelectorAll(".tw")), caret = document.createElement("i"); caret.className = "caret"; chars[0].before(caret);
    h.style.opacity = 1; let i = 0;
    setTimeout(function step() {
      chars[i].style.visibility = "visible"; i++;
      if (i < chars.length) chars[i].before(caret); else chars[i - 1].after(caret);
      if (i < chars.length) setTimeout(step, /\s/.test(chars[i - 1].textContent) ? 70 : 24 + Math.random() * 34);
    }, 450);
  }
  function home() {
    const run = () => { try { VGGTMini.hero().catch(() => {}); VGGTMini.cards(); } catch (e) {} };
    if (window.THREE && window.VGGTMini) run();
  }

  return { init(page) {
    initLang(); reveal();
    if (page === "scene") scenePage(); else if (page === "compare") comparePage(); else if (page === "home" || page === "og") { home(); if (page === "home") typeTitle(); }
  } };
})();
