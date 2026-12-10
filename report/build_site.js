// 產生 GitHub Pages 展示站：node report/build_site.js [輸出資料夾] [--base=https://…/]
// 讀 runs/ 的成品，複製 24 個 viewer（3 視角 × 解析度 768/688 × overlap 2/1 × 有/無回環），
// 並產生首頁、各視角頁、比較頁。原始 viewer 不會被修改，只改複製出來的檔案：
//   中英文切換、深色主題與漸層背景、3D 裡的影格照片、路徑重演（小車／手持手機）、相機同步（比較頁用）。
// 頁面上不顯示影片檔名（IMG_xxxx），視角名稱是：人視角、X3 地面、X3 桌面。
"use strict";
const fs = require("fs"), path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SA = path.join(__dirname, "site_assets");
const args = process.argv.slice(2);
const BASE = ((args.find((a) => a.startsWith("--base=")) || "").slice(7) || "https://cameronlin.github.io/vggt-pointcloud-viewer/").replace(/\/?$/, "/");
const OUT = path.resolve(args.find((a) => !a.startsWith("--")) || path.join(ROOT, "..", "vggt-demo-site"));
const HERO = "x3-desk"; // 首頁大圖用哪個視角

// ---- 來源對照：哪個資料夾是哪一組設定 --------------------------------------
const SCENES = [
  { slug: "handheld", id: "IMG_8875", main: "runs/IMG_8875_final", ov1: "runs/_exp/ov1/IMG_8875", zh: "人視角", en: "Hand-held", avatar: "phone",
    dzh: "手持拍攝的視角", den: "Shot hand-held" },
  { slug: "x3-floor", id: "IMG_8877", main: "runs/IMG_8877", ov1: "runs/_exp/ov1/IMG_8877", zh: "X3 地面", en: "X3 floor", avatar: "car",
    dzh: "模擬 ROSMaster X3 機器人在地面行駛的視角", den: "Simulates a ROSMaster X3 robot driving on the floor" },
  { slug: "x3-desk", id: "IMG_8873", main: "runs/IMG_8873", ov1: "runs/_exp/ov1/IMG_8873", zh: "X3 桌面", en: "X3 desk", avatar: "car",
    dzh: "模擬 ROSMaster X3 機器人在桌面行駛的視角", den: "Simulates a ROSMaster X3 robot driving on a desk" },
];
const R688 = "runs/_exp/res688";
const dirFor = (s, res, ov) => (res === 768 ? (ov === 2 ? s.main : s.ov1) : path.join(R688, "ov" + ov, s.id));

const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const fail = (m) => { console.error("ERROR: " + m); process.exit(1); };
const mb = (n) => (n / 1048576).toFixed(1);
const rd = (f) => fs.readFileSync(path.join(SA, f), "utf8");
const once = (html, needle, what) => { if (html.split(needle).length !== 2) fail(`${what}: anchor must occur exactly once`); };

// ---- viewer 後處理 ------------------------------------------------------------
const SYNC_ANCHOR = 'controls.addEventListener("change",()=>dirty=true);window.addEventListener("resize",resize);';
const TICK_OLD = "controls.update();if(dirty){renderer.render(scene,camera);dirty=false;}requestAnimationFrame(tick);})(performance.now());";
const TICK_NEW = "XFLYSTEP();controls.update();if(dirty){render2();dirty=false;}requestAnimationFrame(tick);})(performance.now());";
const PSIZE_OLD = "gl_PointSize=on?max(1.6,uSize*uPx/(-mv.z)):0.0;";
const PSIZE_NEW = "gl_PointSize=on?clamp(uSize*uPx/(-mv.z),1.6,max(1.6,uPx*0.012)):0.0;";
const RENDERER_OLD = "new THREE.WebGLRenderer({canvas:cv,antialias:true})";
const RENDERER_NEW = "new THREE.WebGLRenderer({canvas:cv,antialias:true,alpha:true})";
const CLEAR_OLD = "renderer.setClearColor(0x0f1319,1);";
const CLEAR_NEW = "renderer.setClearColor(0x000000,0);"; // 透明；背景由 #stage 的 CSS 漸層提供
const EXTRA = rd("viewer_extra.js");
const TAIL_TAGS = "<script>" + rd("viewer_embed.js") + "</script><script>" + rd("viewer_i18n.js") + "</script>";

function patchViewer(html, file, zhName, avatar) {
  for (const [needle, what] of [[SYNC_ANCHOR, "sync"], [TICK_OLD, "tick"], [RENDERER_OLD, "renderer"], [CLEAR_OLD, "clear color"], ["</body>", "body"]]) once(html, needle, what + " in " + file);
  html = html.replace(RENDERER_OLD, () => RENDERER_NEW).replace(CLEAR_OLD, () => CLEAR_NEW);
  // 標題：把影片檔名換成視角名稱（頁面上不顯示檔名）
  const tm = html.match(/"title": "(IMG_\d+)([^"]*)"/g);
  if (!tm || tm.length !== 1) fail("title key not found exactly once in " + file);
  html = html.replace(/"title": "IMG_\d+([^"]*)"/, (m, rest) => `"title": "${zhName}${rest}"`);
  // 點大小設上限：路徑重演時鏡頭離點雲很近，近處的點不能變成巨大圓盤（一般視角的點只有 1–3 px，不受影響）
  once(html, PSIZE_OLD, "point size in " + file);
  html = html.replace(PSIZE_OLD, () => PSIZE_NEW);
  // 一開始就用深色底，避免 viewer 載入時（深色樣式在檔案最後才生效）閃一下白色
  once(html, "<head>", "head in " + file);
  html = html.replace("<head>", () => '<head><meta name="color-scheme" content="dark"><style>html,body{background:#100e0c}</style>');
  html = html.replace(SYNC_ANCHOR, () => SYNC_ANCHOR + `const XAVATAR=${JSON.stringify(avatar)};` + EXTRA).replace(TICK_OLD, () => TICK_NEW);
  return html.replace("</body>", () => TAIL_TAGS + "</body>");
}

function parseViewer(html, file) {
  const i = html.indexOf("const DATA=") + 11, j = html.indexOf(";</script>", i);
  if (i < 11 || j < 0) fail("DATA not found in " + file);
  return JSON.parse(html.slice(i, j));
}

// 亂數（固定種子，重建結果一致）
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const toAB = (b64, Type) => { const b = Buffer.from(b64, "base64"); return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

// 輕量點雲（首頁大圖、卡片用）：隨機取 n 個點，格式 = 16 位元組檔頭 + float32 xyz + uint8 rgb + uint16 影格編號
function writeMini(D, n, file, seed) {
  n = Math.min(D.npts, n) & ~1; // 取偶數，讓 uint16 區段對齊
  const pos = toAB(D.pos, Float32Array), col = toAB(D.col, Uint8Array), fid = toAB(D.fid, Uint16Array);
  const idx = Uint32Array.from({ length: D.npts }, (_, i) => i), r = rng(seed);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
  const sel = idx.slice(0, n).sort(); // 依原順序，記憶體存取較順
  const out = Buffer.alloc(16 + 17 * n); out.writeUInt32LE(n, 0); out.writeUInt32LE(0x4d494e49, 4);
  const o = 16, oc = 16 + 12 * n, of = 16 + 15 * n;
  sel.forEach((k, i) => {
    for (let c = 0; c < 3; c++) { out.writeFloatLE(pos[3 * k + c], o + 12 * i + 4 * c); out[oc + 3 * i + c] = col[3 * k + c]; }
    out.writeUInt16LE(fid[k], of + 2 * i);
  });
  fs.writeFileSync(file, out); return n;
}

// ---- 清掉上一次產生的檔案（只清自己產生的；輸出資料夾必須是空的或是之前的展示站）-----------
if (fs.existsSync(OUT) && fs.readdirSync(OUT).length && !fs.existsSync(path.join(OUT, ".nojekyll"))) fail("output folder exists and is not a gallery build: " + OUT);
for (const d of ["v", "assets"]) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
if (fs.existsSync(OUT)) for (const f of fs.readdirSync(OUT)) if (/\.html$/.test(f)) fs.rmSync(path.join(OUT, f));
if (fs.existsSync(path.join(OUT, "img"))) for (const f of fs.readdirSync(path.join(OUT, "img"))) if (/^IMG_|^s\d\.jpg$/.test(f)) fs.rmSync(path.join(OUT, "img", f));

// ---- 蒐集資料 + 複製 viewer ---------------------------------------------------
for (const d of ["v", "img", "assets"]) fs.mkdirSync(path.join(OUT, d), { recursive: true });

const G = { base: BASE, hero: HERO, order: SCENES.map((s) => s.slug), scenes: {} };
let totalBytes = 0;
for (const s of SCENES) {
  const sc = (G.scenes[s.slug] = { slug: s.slug, zh: s.zh, en: s.en, dzh: s.dzh, den: s.den, cfg: {} });
  for (const res of [768, 688]) for (const ov of [2, 1]) for (const loop of [0, 1]) {
    const d = path.join(ROOT, dirFor(s, res, ov));
    const vf = path.join(d, loop ? "viewer_loop.html" : "viewer.html");
    const rf = path.join(d, loop ? "report_loop.json" : "report.json");
    if (!fs.existsSync(vf) || !fs.existsSync(rf)) fail("missing " + vf + " or " + rf);
    const rep = readJSON(rf);
    if (rep.params.res !== res || rep.params.overlap !== ov) fail(`settings mismatch in ${rf}: ${JSON.stringify(rep.params)}`);
    const raw = fs.readFileSync(vf, "utf8");
    const D = parseViewer(raw, vf);
    if (D.params.res !== res || D.params.overlap !== ov) fail("viewer settings mismatch: " + vf);
    if (!D.title.startsWith(s.id) || /回環/.test(D.title) !== !!loop) fail("viewer title/variant mismatch: " + vf + " -> " + D.title);
    const name = `${s.slug}_r${res}_o${ov}${loop ? "_loop" : ""}.html`;
    const out = patchViewer(raw, vf, s.zh, s.avatar);
    fs.writeFileSync(path.join(OUT, "v", name), out, "utf8");
    totalBytes += Buffer.byteLength(out);
    const sm = rep.summary, c = sm.consistency || {};
    sc.cfg[`${res}_${ov}_${loop}`] = {
      file: "v/" + name, frames: D.n, batches: D.nb, points: sm.points_final,
      links: sm.links, resMed: sm.residual_pct_median, resMax: sm.residual_pct_max,
      gap: c.loop_gap_over_path_pct, warns: (sm.warnings || []).length + D.links.reduce((a, l) => a + l.warn.length, 0),
    };
    if (res === 768 && ov === 2 && !loop) {
      const inp = rep.input;
      Object.assign(sc, { frames: D.n, dur: inp.duration_sec, fps: inp.fps, w: inp.decoded_width, h: inp.decoded_height });
      // 輕量點雲 + 相機路徑（首頁用）
      const card = writeMini(D, 36000, path.join(OUT, "assets", `mini_${s.slug}_card.bin`), 7);
      sc.mini = { nf: D.n, pc: D.view.pc, pr: D.view.pr, up: D.up, path: D.cams.map((c) => c.pos.map((v) => +v.toFixed(5))), card: { file: `assets/mini_${s.slug}_card.bin`, n: card } };
      if (s.slug === HERO) {
        const hero = writeMini(D, 260000, path.join(OUT, "assets", `mini_${s.slug}_hero.bin`), 11);
        sc.mini.hero = { file: `assets/mini_${s.slug}_hero.bin`, n: hero, thumbs: `assets/hero_${s.slug}.json` };
        fs.writeFileSync(path.join(OUT, "assets", `hero_${s.slug}.json`), JSON.stringify(D.thumbs));
        // 流程示意用的前 8 張影格
        for (let k = 0; k < 8; k++) fs.writeFileSync(path.join(OUT, "img", `s${k}.jpg`), Buffer.from(D.thumbs[k].replace(/^data:image\/jpeg;base64,/, ""), "base64"));
      }
    }
  }
  console.log(`${s.slug}: 8 viewers ok`);
}
fs.writeFileSync(path.join(OUT, "assets", "data.js"), "window.GALLERY=" + JSON.stringify(G) + ";\n", "utf8");
for (const f of ["site.js", "site.css", "mini.js"]) fs.copyFileSync(path.join(SA, f), path.join(OUT, "assets", f));
for (const f of ["three.min.js", "OrbitControls.js"]) fs.copyFileSync(path.join(ROOT, "assets", f), path.join(OUT, "assets", f));
fs.writeFileSync(path.join(OUT, ".nojekyll"), "");

// ---- 頁面 -----------------------------------------------------------------------
const bi = (zh, en) => `<span class="zh">${zh}</span><span class="en">${en}</span>`;
const sceneName = (s) => bi(s.zh, s.en);
const FAV = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#100e0c"/><path d="M16 3v26M3 16h26" stroke="#ece5d8" stroke-width="1.5" opacity=".55"/><circle cx="16" cy="16" r="9" fill="none" stroke="#ece5d8" stroke-width="1.5"/><rect x="12.5" y="12.5" width="7" height="7" fill="#ff5a1f"/></svg>');
const NAV = (cur) => `<header class="top"><a class="brand" href="index.html"><span class="logo"><i></i></span>VGGT-Ω <small>${bi("3D 點雲展示", "3D Point Cloud Gallery")}</small></a>
<nav><a href="index.html"${cur === "home" ? ' class="on"' : ""}>${bi("作品", "Gallery")}</a><a href="compare.html"${cur === "cmp" ? ' class="on"' : ""}>${bi("參數對照", "Compare parameters")}</a>
<span class="lang"><button data-lang="zh">中文</button><button data-lang="en">EN</button></span></nav></header>`;
const HEAD = (title, desc, img, page) => `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="${desc}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${BASE}${img}"><meta property="og:url" content="${BASE}${page}"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#100e0c"><link rel="icon" href="${FAV}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300..700;1,9..144,300..700&family=IBM+Plex+Mono:wght@400;500;600&family=Noto+Serif+TC:wght@500;700&display=swap">
<link rel="stylesheet" href="assets/site.css">
<script>(function(){var l=null;try{l=localStorage.getItem("lang");}catch(e){}if(!l)l=/^zh/i.test(navigator.language||"")?"zh":"en";document.documentElement.dataset.lang=l;document.documentElement.lang=l==="en"?"en":"zh-Hant";document.documentElement.classList.add("jt");})();</script>
<noscript><style>.rv{opacity:1!important;transform:none!important}.tr b{width:calc(var(--v)*100%)!important}</style></noscript></head>`;
const DESC = "VGGT-Ω 3D point clouds reconstructed from video · 從影片重建的 3D 點雲：人視角、X3 地面、X3 桌面";
const FOOT = `<footer class="foot"><p>${bi(
  "三支影片都沒有使用 ground truth，座標單位是 VGGT 的任意單位（不是公尺），品質只能用內部指標檢查。",
  "All three videos were processed without ground truth. Coordinates are in VGGT's arbitrary units (not meters); quality can only be checked with internal metrics.")}</p>
<p>${bi("本展示使用 Meta FAIR 的 <a href=\"https://github.com/facebookresearch/vggt-omega\" target=\"_blank\" rel=\"noopener\">VGGT-Omega</a>（FAIR Noncommercial Research License），僅作非商業的研究與教育展示。",
  "Built with <a href=\"https://github.com/facebookresearch/vggt-omega\" target=\"_blank\" rel=\"noopener\">VGGT-Omega</a> by Meta FAIR (FAIR Noncommercial Research License). This gallery is a non-commercial research and educational demonstration.")}</p></footer>`;
const TAIL = (page, extra = "") => `${FOOT}<script src="assets/data.js"></script>${extra}<script src="assets/site.js"></script><script>VGGT.init("${page}")</script></body></html>`;
const MINI_LIBS = '<script src="assets/three.min.js"></script><script src="assets/OrbitControls.js"></script><script src="assets/mini.js"></script>';
const metaLine = (sc) => `${sc.frames} ${bi("張影格", "frames")} · ${sc.dur.toFixed(1)} s · ${sc.w}×${sc.h} · ${sc.fps.toFixed(0)} fps`;
const cloudImg = (slug) => `img/${slug}_cloud.png`;

// 首頁
// 規格表：數值列畫長條，三個視角用同一個比例尺（最大值 = 100%，從 0 起算），最大者用橘色標出
const SPEC = { frames: (sc) => sc.frames, dur: (sc) => sc.dur, pts: (sc) => sc.cfg["768_2_0"].points, res: (sc) => sc.cfg["768_2_0"].resMed };
const SPECMAX = {}; for (const k in SPEC) SPECMAX[k] = Math.max(...SCENES.map((s) => SPEC[k](G.scenes[s.slug])));
const spec = (sc, rows) => `<dl class="spec">${rows.map(([k, v, key]) => {
  if (!key) return `<div class="nb"><dt>${k}</dt><dd>${v}</dd></div>`;
  const f = SPEC[key](sc) / SPECMAX[key];
  return `<div${f === 1 ? " class=\"mx\"" : ""} style="--v:${f.toFixed(3)}"><dt>${k}</dt><dd class="tr" aria-hidden="true"><b></b></dd><dd class="v">${v}</dd></div>`;
}).join("")}</dl>`;
const cards = SCENES.map((s, i) => { const sc = G.scenes[s.slug]; const c = sc.cfg["768_2_0"]; return `
<article class="card rv" data-mini="${s.slug}"><header class="ch"><span class="no">${String(i + 1).padStart(2, "0")}</span><div><h3>${sceneName(s)}</h3><p class="d">${bi(s.dzh, s.den)}</p></div></header>
<a class="cv ticks" href="scene-${s.slug}.html" aria-label="${s.en}"><img class="poster" src="${cloudImg(s.slug)}" alt="${s.en}" loading="lazy"><canvas></canvas><span class="hint">${bi("游標移入可旋轉", "Hover to rotate")}</span></a>
${spec(sc, [[bi("影格", "Frames"), sc.frames, "frames"], [bi("長度", "Duration"), sc.dur.toFixed(1) + " s", "dur"], [bi("點數", "Points"), c.points.toLocaleString(), "pts"],
  [bi("連接殘差中位數", "Median residual"), c.resMed.toFixed(2) + "%", "res"], [bi("畫面", "Video"), `${sc.w}×${sc.h} · ${sc.fps.toFixed(0)} fps`]])}
<p class="act"><a class="btn p" href="scene-${s.slug}.html">${bi("看 3D 點雲 →", "View 3D →")}</a><a class="btn" href="compare.html?scene=${s.slug}">${bi("對照參數", "Compare parameters")}</a></p></article>`; }).join("");

// 流程示意：用真實影格。每批 4 張、相鄰批共用 2 張（overlap 2）
const timg = (ks) => ks.map((k) => `<img src="img/s${k}.jpg" alt="" loading="lazy">`).join("");
const thumbs8 = timg([0, 1, 2, 3, 4, 5, 6, 7]);
const story = `<div class="story">
<div class="st rv"><span class="n">01</span><h4>${bi("抽影格", "Sample frames")}</h4><div class="strip">${timg([0, 1, 2, 3])}</div><p>${bi("每秒取一張", "One frame per second")}</p></div>
<div class="st rv"><span class="n">02</span><h4>${bi("分批推論", "Batch inference")}</h4><div class="strip s8">${thumbs8}<i style="grid-column:1/5" class="b1"></i><i style="grid-column:3/7" class="b2"></i><i style="grid-column:5/9" class="b3"></i></div><p>${bi("每批 4 張，相鄰兩批共用 2 張", "4 frames per batch; neighbors share 2 frames")}</p></div>
<div class="st rv"><span class="n">03</span><h4>${bi("共用影格串接", "Stitch via shared frames")}</h4><div class="simbox"><svg class="simfig" viewBox="0 0 260 150" role="img" aria-hidden="true">
<text class="tag" x="8" y="14">Sim(3)</text>
<polyline class="pa" points="18,112 58,84 104,74 150,52"/>
<g class="pb"><polyline points="104,74 150,52 196,64 240,38"/><circle cx="104" cy="74" r="3.6"/><circle cx="150" cy="52" r="3.6"/><circle cx="196" cy="64" r="3.6"/><circle cx="240" cy="38" r="3.6"/><text x="232" y="56"><tspan class="zh">B</tspan><tspan class="en">B</tspan></text></g>
<g class="da"><circle cx="18" cy="112" r="3.6"/><circle cx="58" cy="84" r="3.6"/><circle cx="104" cy="74" r="3.6"/><circle cx="150" cy="52" r="3.6"/></g>
<circle class="ring" cx="104" cy="74" r="9"/><circle class="ring" cx="150" cy="52" r="9"/>
<text x="10" y="132">A</text>
<text class="zh" x="64" y="36">共用 2 張影格</text><text class="en" x="64" y="36">2 shared frames</text><path class="ld" d="M127 40 V54"/>
</svg><div class="eq">p′ = <b>s</b>·<b>R</b>·p + <b>t</b></div>
<div class="eqk"><span><b>s</b> ${bi("縮放", "scale")}</span><span><b>R</b> ${bi("旋轉", "rotate")}</span><span><b>t</b> ${bi("平移", "shift")}</span></div></div>
<p>${bi("每一批都有自己的座標系。靠相鄰兩批共用的影格，算出縮放 s、旋轉 R、平移 t（合稱 Sim(3)），把後一批對齊前一批，接成同一條軌跡。<br><b>例：</b>批次 B 比 A 小一半、轉了 40°、位置也偏掉；Sim(3) 把它放大、轉回來、移回去，直到共用的 2 張影格與 A 重合。",
 "Each batch has its own coordinate frame. Using the frames two neighboring batches share, we solve for scale s, rotation R and shift t (together Sim(3)) to align the later batch to the earlier one and join them into one trajectory.<br><b>Example:</b> batch B is half the size of A, rotated by 40° and displaced; Sim(3) scales it up, rotates it back and moves it until the 2 shared frames coincide with A's.")}</p></div>
<div class="st rv"><span class="n">04</span><h4>${bi("3D 點雲", "3D point cloud")}</h4><img class="res" src="${cloudImg(HERO)}" alt="" loading="lazy"><p>${bi("可選回環最佳化，修正走回起點時的累積誤差", "Optional loop closure fixes drift when the camera returns to its start")}</p></div></div>`;

const hs = G.scenes[HERO];
fs.writeFileSync(path.join(OUT, "index.html"), `${HEAD("VGGT-Based Visual SLAM System Integration for Edge Devices · 3D Point Cloud Gallery", DESC, "img/og.png", "index.html")}
<body>${NAV("home")}<main class="wide">
<section class="hero2" id="hero"><canvas id="heroCv"></canvas><div class="hero-shade"></div>
<div class="hero-txt"><p class="eyebrow">VGGT-Ω · NVIDIA Jetson Orin NX</p>
<h1 id="heroTitle">VGGT-Based <em>Visual SLAM</em> System Integration for Edge Devices</h1>
<p class="lead">${bi("專題成果展示：模擬三種拍攝會議室的不同視角，將影片以 VGGT-Omega 重建並生成 3D 點雲，整體流程於 NVIDIA Jetson Orin NX 上執行完成。",
  "Project results: three simulated viewpoints for filming a meeting room. The videos are reconstructed into 3D point clouds with VGGT-Omega, and the entire pipeline runs on an NVIDIA Jetson Orin NX.")}</p>
<p class="cta"><a class="btn p lg" href="#videos">${bi("看三個視角 ↓", "Explore the three views ↓")}</a><a class="btn lg" href="compare.html">${bi("對照不同參數", "Compare parameters")}</a></p></div>
<div class="hero-pip" id="heroPip"><img alt=""><span id="heroCap"></span><i class="bar"><b id="heroBar"></b></i></div>
<div class="hero-hud" id="heroHud"></div>
<div class="hero-hint">${bi("拖曳旋轉 · 影格照片同步顯示", "Drag to rotate · source frames shown live")}</div></section>
<div class="inner">
<section class="sec" id="videos"><div class="sec-h rv"><span class="sn">§ 01</span><h2>${bi("三個視角", "Three viewpoints")}</h2></div><div class="cards">${cards}</div>
<p class="tip legend">${bi("長條以三個視角中的最大值為 100%（從 0 起算），橘色標出最大者；連接殘差越小越好。", "Bars use the largest of the three viewpoints as 100% (from zero); orange marks the largest. For link residual, smaller is better.")}</p></section>
<section class="sec"><div class="sec-h rv"><span class="sn">§ 02</span><h2>${bi("處理流程", "Processing pipeline")}</h2></div>${story}</section>
<section class="sec split"><div class="sec-h rv"><span class="sn">§ 03</span><h2>${bi("每個視角有 8 種結果", "8 results per viewpoint")}</h2>
<p>${bi("同一個視角用不同參數各跑一次，可以在視角頁切換，也可以到「參數對照」左右並排、視角同步。",
        "Each viewpoint was processed with different parameters. Switch between them on its page, or open Compare parameters to see two sets side by side with synchronized cameras.")}</p></div>
<dl class="terms sec-b rv">
<div><dt><span class="big">768<i>/</i>688</span><span class="lab">${bi("解析度", "Resolution")}</span></dt><dd>${bi("輸入模型的影像最長邊（像素）。688 等同 VGGT-Omega 官方預設的 512 模式（16:9 影片為 688×384）。", "Longest image side fed to the model, in pixels. 688 equals the official VGGT-Omega 512 mode (688×384 for 16:9 video).")}</dd></div>
<div><dt><span class="big">2<i>/</i>1</span><span class="lab">${bi("重疊", "Overlap")}</span></dt><dd>${bi("相鄰兩批共用幾張影格。每批 4 張；重疊 1 張批次較少、推論較快，但串接時少一張影格的約束。", "Frames shared by adjacent batches (4 frames per batch). Overlap 1 needs fewer batches and runs faster, but stitching has one fewer constraint frame.")}</dd></div>
<div><dt><span class="big">${bi("關", "off")}<i>/</i>${bi("開", "on")}</span><span class="lab">${bi("回環最佳化", "Loop closure")}</span></dt><dd>${bi("找出走回曾經去過之處的影格，另跑一批把兩端接起來，再做位姿圖最佳化。", "Detects frames where the camera returns to an earlier place, runs an extra batch to join both ends, then optimizes the pose graph.")}</dd></div></dl></section>
</div></main>${TAIL("home", MINI_LIBS)}`, "utf8");

// 視角頁
for (const s of SCENES) {
  const sc = G.scenes[s.slug];
  fs.writeFileSync(path.join(OUT, `scene-${s.slug}.html`), `${HEAD(s.en + " · VGGT-Ω 3D", s.den + " — " + DESC, cloudImg(s.slug), `scene-${s.slug}.html`)}
<body data-scene="${s.slug}">${NAV("")}<main class="inner scn">
<section class="sh"><div class="trow"><h1>${sceneName(s)}</h1><p class="d">${bi(s.dzh, s.den)} <span class="meta">· ${metaLine(sc)}</span></p></div>
<div class="bar" id="bar"></div>
<div class="stage ticks" id="stage" style="--poster:url(../${cloudImg(s.slug)})"><div class="poster"><button class="btn p lg" id="load">${bi("載入 3D（約 10 MB）", "Load 3D (about 10 MB)")}</button></div><div class="spin"></div><iframe id="view" title="3D viewer" allowfullscreen></iframe></div>
<p class="tip">${bi("可使用右側的「路徑重演」：仿 ROSMASTER X3 的小車（人視角則是一雙手握著手機）沿估計的軌跡行進，鏡頭跟隨，點雲隨影格逐步建立。", "Use “Path replay” in the side panel: a ROSMASTER X3-style car (a pair of hands holding a phone for the hand-held view) moves along the estimated path with the camera following, while the cloud builds up frame by frame.")}
 · <a id="full" target="_blank" rel="noopener">${bi("全螢幕開啟 ↗", "Open full page ↗")}</a> · <a id="cmp">${bi("對照這個視角的不同參數 →", "Compare parameters for this viewpoint →")}</a></p></section>
<section><h2>${bi("此設定的數據", "Metrics for this setting")}</h2><table class="m" id="metrics"></table>
<p class="tip">${bi("殘差 = 共用影格的對應點在串接後的誤差中位數，佔點雲範圍的比例。首尾間距 = 起點與終點的最近距離，佔路徑長度的比例（走回起點時，越小越好）。",
  "Residual = median error of shared-frame correspondences after stitching, as % of the point-cloud extent. Start–end gap = distance between start and end as % of path length (smaller is better when the camera returns to its start).")}</p></section>
<section id="siblings"></section></main>${TAIL("scene")}`, "utf8");
}

// 比較頁
fs.writeFileSync(path.join(OUT, "compare.html"), `${HEAD("參數對照 · Compare parameters · VGGT-Ω", DESC, "img/og.png", "compare.html")}
<body>${NAV("cmp")}<main class="inner scn">
<section class="sh"><div class="trow"><h1>${bi("參數對照", "Compare parameters")}</h1><p class="d">${bi("同一個視角，用兩組不同參數（解析度、重疊、回環最佳化）重建，左右並排看差異", "One viewpoint reconstructed with two different parameter sets (resolution, overlap, loop closure), side by side")}</p></div>
<details class="gloss"><summary>${bi("這三個參數是什麼？", "What do these three parameters mean?")}</summary><dl>
<div><dt>${bi("解析度　768／688", "Resolution　768 / 688")}</dt><dd>${bi("輸入模型的影像最長邊（像素）。數字越大，細節越多，但越耗時、越吃記憶體。", "Longest image side fed to the model, in pixels. Larger means more detail, but slower and more memory.")}</dd></div>
<div><dt>${bi("重疊　2／1", "Overlap　2 / 1")}</dt><dd>${bi("相鄰兩批推論共用幾張影格。共用越多，接合越穩，但批次越多、越慢。", "Frames shared by adjacent batches. More sharing joins batches more reliably, but needs more batches and runs slower.")}</dd></div>
<div><dt>${bi("回環最佳化　關／開", "Loop closure　off / on")}</dt><dd>${bi("鏡頭走回曾經到過的地方時，額外修正一路累積下來的誤差。", "When the camera returns to a place it has been, this corrects the drift accumulated along the way.")}</dd></div></dl></details>
<div class="bar" id="cbar"></div>
<div class="bar" id="presets"></div>
<div class="two"><div class="pane" id="pa"></div><div class="pane" id="pb"></div></div>
<div class="bar"><button class="btn p" id="pp">▶</button><button class="btn" id="pr">⏮</button>
<label class="sw"><input type="checkbox" id="sync" checked> ${bi("同步視角", "Sync cameras")}</label>
<label class="sw">${bi("影格", "Frame")} <input type="range" id="fs" min="0" max="1" value="1"> <span id="fl"></span></label></div>
<p class="tip">${bi("勾選「同步視角」後，拖曳其中一邊，另一邊會跟著轉（兩邊座標只是大致對齊，細看會有些偏差）。", "With Sync cameras on, orbiting one pane moves the other (the two coordinate frames are only roughly aligned, so expect small offsets).")}<br>${bi("亮色框是目前影格的相機視錐，框內是那一張影格的照片；彩色線是估計的相機軌跡（橙 → 紅表示時間先後）。拖曳影格滑桿可以看點雲隨影格累積。", "The framed picture is the current frame at its camera frustum; the colored line is the estimated camera path (orange → red shows time). Drag the frame slider to watch the cloud accumulate.")}</p></section>
<section><h2>${bi("數據對照", "Metrics side by side")}</h2><table class="m" id="metrics"></table></section>
<section><h2>${bi("結果解讀", "Interpreting the results")}</h2><ul class="defs">
<li>${bi("<b>沒有 ground truth。</b>下面只能說兩組參數「差多少」，不能說誰比較準。", "<b>There is no ground truth.</b> We can only say how much two parameter sets differ, not which is more accurate.")}</li>
<li>${bi("<b>768 → 688：</b>推論耗時約少 20%、點數約少 9%–13%、GPU 峰值 3,494 → 3,314 MB（Jetson Orin NX 實測）。串接指標沒有一致的好壞。",
         "<b>768 → 688:</b> about 20% less inference time, 9%–13% fewer points, GPU peak 3,494 → 3,314 MB (measured on Jetson Orin NX). Stitching metrics show no consistent better or worse.")}</li>
<li>${bi("<b>重疊 2 → 1：</b>批次少 25%–33%，推論約快 26%–30%；品質沒有明顯變好或變差，但略不穩（尺度範圍變寬、最大殘差在部分視角變大）。",
         "<b>Overlap 2 → 1:</b> 25%–33% fewer batches and about 26%–30% faster inference. Quality is not clearly better or worse but slightly less stable (wider scale range, larger max residual on some viewpoints).")}</li>
<li>${bi("<b>差異在哪：</b>兩組參數的點雲，絕大部分點的最近鄰距離中位數只比取樣雜訊下限多一點點；真正的差異在尾端，約 0.1%–0.8% 的點距離超過場景範圍的 1%。",
         "<b>Where they differ:</b> for most points, the median nearest-neighbor distance between two parameter sets is barely above the sampling noise floor. The real differences are in the tail: about 0.1%–0.8% of points are farther than 1% of the scene extent.")}</li></ul></section>
</main>${TAIL("compare")}`, "utf8");

// 分享預覽圖用的頁面（截圖後存成 img/og.png；不在導覽列）
fs.writeFileSync(path.join(OUT, "og.html"), `${HEAD("OG", DESC, "img/og.png", "og.html")}
<body class="og"><section class="hero2" id="hero"><canvas id="heroCv"></canvas><div class="hero-shade"></div>
<div class="hero-txt"><p class="eyebrow">VGGT-Ω · NVIDIA Jetson Orin NX</p><h1>VGGT-Based <em>Visual SLAM</em> System Integration for Edge Devices</h1><p class="lead">3D 點雲重建成果 · 3D point cloud reconstruction results</p></div></section>
<script src="assets/data.js"></script>${MINI_LIBS}<script src="assets/site.js"></script><script>VGGT.init("og")</script></body></html>`, "utf8");

// 檢查：輸出裡不能出現影片檔名
const leak = [];
for (const f of fs.readdirSync(OUT, { recursive: true })) {
  const p = path.join(OUT, f);
  if (!fs.statSync(p).isFile() || !/\.(html|js|json|css|md)$/.test(f)) continue;
  if (/IMG_\d{4}/.test(fs.readFileSync(p, "utf8"))) leak.push(f);
}
if (leak.length) fail("video file names leaked into: " + leak.join(", "));

fs.writeFileSync(path.join(OUT, "README.md"), `# VGGT-Ω 3D point cloud gallery

Interactive 3D point clouds reconstructed from three viewpoints of one meeting room (hand-held, X3 floor, X3 desk) with VGGT-Omega (NVIDIA Jetson Orin NX).
Generated by \`report/build_site.js\` in the pipeline project; do not edit the files here by hand.

- \`index.html\` — gallery
- \`scene-*.html\` — one viewpoint; switch resolution (768 / 688), overlap (2 / 1) and loop closure
- \`compare.html\` — two parameter sets side by side with synchronized cameras
- \`v/\` — the 24 single-file viewers (each embeds three.js, the points and 208 px frame thumbnails)

No ground truth is used. Coordinates are VGGT's arbitrary units, not meters.
Built with VGGT-Omega by Meta FAIR (FAIR Noncommercial Research License); non-commercial research and educational demonstration only.
`, "utf8");

console.log(`\nviewers: 24 files, ${mb(totalBytes)} MB -> ${OUT}`);
