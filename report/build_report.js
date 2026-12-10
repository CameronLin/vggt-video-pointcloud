// 產生 ../VGGT_pipeline_report.html (單一檔案，圖片內嵌；圖表用 inline SVG)。
// 數字全部從 runs/ 裡的 report.json、compare.json、loop.json、cameras*.json 讀取，不手打。
// 例外 (寫死在下面 HAND_COPIED，並註明出處)：各步驟耗時 (見 README，是第一次完整執行的數字)、
//   10 個亂數種子的平面厚度 (tests/plane_noise_check.py 的輸出)。
// 用法：node report/build_report.js
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const rd = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
const img = (f) => "data:image/jpeg;base64," + fs.readFileSync(path.join(__dirname, "img", f)).toString("base64");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n) => Number(n).toLocaleString("en-US");
const f1 = (n) => Number(n).toFixed(1);
const f2 = (n) => Number(n).toFixed(2);
const f3 = (n) => Number(n).toFixed(3);

// ---------------------------------------------------------------- 資料
const V = {
  v1: { id: "IMG_8875", dir: "runs/IMG_8875_final", name: "IMG_8875" },
  v2: { id: "IMG_8877", dir: "runs/IMG_8877", name: "IMG_8877" },
};
for (const v of Object.values(V)) {
  v.rep = rd(v.dir + "/report.json");
  v.repLoop = rd(v.dir + "/report_loop.json");
  v.cmp = rd(v.dir + "/compare.json");
  v.loop = rd(v.dir + "/loop.json");
  v.cam = rd(v.dir + "/cameras.json").map((c) => c.position);
  v.camLoop = rd(v.dir + "/cameras_loop.json").map((c) => c.position);
}
const older = {
  r512: rd("runs/IMG_8875/report.json"),
  r640: rd("runs/IMG_8875_res640/report.json"),
  r768: rd("runs/IMG_8875_res768/report.json"),
  fin: V.v1.rep,
};

// 各步驟耗時 (秒)，來自 README 的表 (第一次完整執行；IMG_8875 的回環與輸出之後為了更新指標重跑過，timings.json 已不是這些數字)
const HAND_COPIED = {
  time: {
    v1: { decode: 163.4, infer: 151.23, stitch: 3.43, loop: 22.8, export: 17.3 + 17.3 },
    v2: { decode: 207.18, infer: 184.67, stitch: 3.93, loop: 23.64, export: 23.74 + 23.65 },
  },
  // tests/plane_noise_check.py 在 runs/IMG_8875_final 上的輸出：10 個亂數種子、前兩大平面厚度 (佔場景範圍 %)
  seedMedian: { none: 0.316, loop: 0.303 },   // 同一支輸出印出的中位數 (用未四捨五入的原始值算，所以和下面三位小數的中位數可能差 0.001)
  seeds: {
    none: [0.371, 0.318, 0.434, 0.365, 0.315, 0.27, 0.273, 0.292, 0.28, 0.422],
    loop: [0.384, 0.255, 0.28, 0.298, 0.248, 0.376, 0.416, 0.266, 0.316, 0.308],
  },
};
const T = HAND_COPIED.time;
const tot = (t) => t.decode + t.infer + t.stitch + t.loop + t.export;
const cmpRow = (v, key) => v.cmp.rows.find((r) => r.metric.startsWith(key));
const pctDrop = (a, b) => Math.round((100 * (a - b)) / a);

// ---------------------------------------------------------------- 圖表工具
const STAGES = [
  ["decode", "解碼影片"],
  ["infer", "VGGT 推論"],
  ["stitch", "串接"],
  ["loop", "回環"],
  ["export", "輸出（有、無回環各一次）"],
];

function niceTicks(max, n) {
  const step0 = max / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const out = [];
  for (let v = 0; v <= max + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

// 兩支影片的耗時堆疊橫條
function timingChart() {
  const W = 760, left = 92, right = 64, top = 8, rowH = 38, gap = 14;
  const maxT = 500, sx = (s) => left + ((W - left - right) * s) / maxT;
  const rows = [["IMG_8875", T.v1], ["IMG_8877", T.v2]];
  const H = top + rows.length * (rowH + gap) + 30;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="兩支影片各步驟耗時的堆疊橫條圖">`;
  for (const t of niceTicks(maxT, 5)) {
    s += `<line x1="${sx(t)}" x2="${sx(t)}" y1="${top}" y2="${H - 24}" class="grid"/><text x="${sx(t)}" y="${H - 8}" class="tick" text-anchor="middle">${t}</text>`;
  }
  rows.forEach(([name, t], i) => {
    const y = top + i * (rowH + gap);
    s += `<text x="${left - 12}" y="${y + rowH / 2 + 4}" class="rowlab" text-anchor="end">${name}</text>`;
    let acc = 0;
    for (const [k, label] of STAGES) {
      const w = (sx(t[k]) - sx(0)), x = sx(acc);
      const wide = w > 90;
      s += `<rect x="${x}" y="${y}" width="${Math.max(w - 2, 1)}" height="${rowH}" rx="3" class="seg st-${k}" data-tip="${esc(name + "｜" + label + "：" + f1(t[k]) + " 秒（" + ((100 * t[k]) / tot(t)).toFixed(1) + "%）")}"/>`;
      if (wide) s += `<text x="${x + (w - 2) / 2}" y="${y + rowH / 2 + 4}" class="seglab" text-anchor="middle">${f1(t[k])}</text>`;
      acc += t[k];
    }
    s += `<text x="${sx(acc) + 8}" y="${y + rowH / 2 + 4}" class="total">${Math.round(acc)} 秒</text>`;
  });
  return s + "</svg>";
}

// 每個連接的殘差 (長條)
function linkChart(v) {
  const links = v.rep.links, W = 460, H = 180, left = 40, right = 6, top = 12, bot = 26;
  const maxV = 2, sy = (x) => top + (H - top - bot) * (1 - x / maxV);
  const bw = (W - left - right) / links.length;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${v.name} 各連接的殘差長條圖">`;
  for (const t of [0, 0.5, 1, 1.5, 2]) s += `<line x1="${left}" x2="${W - right}" y1="${sy(t)}" y2="${sy(t)}" class="grid"/><text x="${left - 8}" y="${sy(t) + 4}" class="tick" text-anchor="end">${t}%</text>`;
  links.forEach((l, i) => {
    const x = left + i * bw + bw * 0.14, w = bw * 0.72, y = sy(l.residual_pct);
    s += `<rect x="${x}" y="${y}" width="${w}" height="${sy(0) - y}" rx="3" class="bar st-stitch" data-tip="${esc(v.name + "｜連接 " + l.link + "（第 " + l.from_batch + " 批 → 第 " + l.to_batch + " 批）：殘差 " + f2(l.residual_pct) + "%，尺度 " + f2(l.scale) + "，旋轉 " + f1(l.rotation_deg) + "°")}"/>`;
    if (i % (links.length > 16 ? 2 : 1) === 0) s += `<text x="${x + w / 2}" y="${H - 10}" class="tick" text-anchor="middle">${l.link}</text>`;
  });
  return s + "</svg>";
}

// 回環前後的並排長條 (兩支影片 × 兩個版本)
function pairBars(title, unit, a1, a2, b1, b2, fmt) {
  const W = 360, H = 210, left = 40, right = 8, top = 22, bot = 40;
  const maxV = Math.max(a1, a2, b1, b2) * 1.18, sy = (x) => top + (H - top - bot) * (1 - x / maxV);
  const groups = [["IMG_8875", a1, a2], ["IMG_8877", b1, b2]];
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(title)}">`;
  for (const t of niceTicks(maxV, 4)) s += `<line x1="${left}" x2="${W - right}" y1="${sy(t)}" y2="${sy(t)}" class="grid"/><text x="${left - 6}" y="${sy(t) + 4}" class="tick" text-anchor="end">${t}</text>`;
  const gw = (W - left - right) / 2;
  groups.forEach(([name, n, l], i) => {
    const cx = left + gw * (i + 0.5), bw = 44;
    [[n, "var-none", "無回環", -bw - 3], [l, "var-loop", "有回環", 3]].forEach(([val, cls, lab, dx]) => {
      const y = sy(val);
      s += `<rect x="${cx + dx}" y="${y}" width="${bw}" height="${sy(0) - y}" rx="4" class="bar ${cls}" data-tip="${esc(name + "｜" + lab + "：" + fmt(val) + unit)}"/>`;
      s += `<text x="${cx + dx + bw / 2}" y="${y - 6}" class="val" text-anchor="middle">${fmt(val)}</text>`;
    });
    s += `<text x="${cx}" y="${H - 18}" class="rowlab" text-anchor="middle">${name}</text>`;
  });
  return s + "</svg>";
}

// 俯視軌跡 (x–z)，兩種版本疊在一起；bbox 可以指定成放大區域
function trajSvg(v, bbox, clipId, opts = {}) {
  const W = 340, H = 250, pad = 14;
  const xs = (p) => p[0], zs = (p) => p[2];
  const all = v.cam.concat(v.camLoop);
  const b = bbox || { x0: Math.min(...all.map(xs)), x1: Math.max(...all.map(xs)), z0: Math.min(...all.map(zs)), z1: Math.max(...all.map(zs)) };
  const sc = Math.min((W - 2 * pad) / (b.x1 - b.x0), (H - 2 * pad) / (b.z1 - b.z0));
  const ox = (W - sc * (b.x1 - b.x0)) / 2, oz = (H - sc * (b.z1 - b.z0)) / 2;
  const X = (p) => (ox + sc * (p[0] - b.x0)).toFixed(2), Z = (p) => (oz + sc * (p[2] - b.z0)).toFixed(2);
  const line = (pts) => pts.map((p) => X(p) + "," + Z(p)).join(" ");
  const mark = (p, shape, cls) => shape === "c"
    ? `<circle cx="${X(p)}" cy="${Z(p)}" r="${opts.r || 4.5}" class="mk ${cls}"/>`
    : `<rect x="${(+X(p) - (opts.r || 4.5)).toFixed(2)}" y="${(+Z(p) - (opts.r || 4.5)).toFixed(2)}" width="${2 * (opts.r || 4.5)}" height="${2 * (opts.r || 4.5)}" class="mk ${cls}"/>`;
  const n = v.cam.length;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart traj" role="img" aria-label="${esc(v.name + " 相機軌跡俯視圖" + (opts.zoom ? "（起終點放大）" : ""))}"><defs><clipPath id="${clipId}"><rect x="0" y="0" width="${W}" height="${H}" rx="8"/></clipPath></defs><g clip-path="url(#${clipId})">`;
  s += `<rect x="0" y="0" width="${W}" height="${H}" class="plot"/>`;
  s += `<polyline points="${line(v.cam)}" class="path var-none-s"/>`;
  s += `<polyline points="${line(v.camLoop)}" class="path var-loop-s"/>`;
  s += mark(v.cam[0], "c", "mk-start") + mark(v.cam[n - 1], "s", "var-none") + mark(v.camLoop[n - 1], "s", "var-loop");
  s += `</g>`;
  return s + "</svg>";
}
function zoomBox(v) {
  const n = v.cam.length, pts = [v.cam[0], v.cam[n - 1], v.camLoop[n - 1], v.camLoop[0]];
  const cx = pts.reduce((a, p) => a + p[0], 0) / 4, cz = pts.reduce((a, p) => a + p[2], 0) / 4;
  const span = Math.max(...pts.map((p) => Math.abs(p[0] - cx)), ...pts.map((p) => Math.abs(p[2] - cz))) * 2.3 + 0.03;
  const asp = 340 / 250;
  return { x0: cx - span * asp, x1: cx + span * asp, z0: cz - span, z1: cz + span };
}

// 10 個亂數種子的平面厚度：兩列點圖
function stripChart() {
  const W = 740, H = 150, left = 92, right = 24, top = 14, bot = 32, lo = 0.2, hi = 0.46;
  const sx = (x) => left + ((W - left - right) * (x - lo)) / (hi - lo);
  const rows = [["無回環", HAND_COPIED.seeds.none, "var-none", HAND_COPIED.seedMedian.none], ["有回環", HAND_COPIED.seeds.loop, "var-loop", HAND_COPIED.seedMedian.loop]];
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="平面厚度在 10 個亂數種子下的分布">`;
  for (const t of [0.2, 0.25, 0.3, 0.35, 0.4, 0.45]) s += `<line x1="${sx(t)}" x2="${sx(t)}" y1="${top}" y2="${H - bot}" class="grid"/><text x="${sx(t)}" y="${H - 12}" class="tick" text-anchor="middle">${t.toFixed(2)}</text>`;
  s += `<text x="${W - right}" y="${H - 12}" class="tick" text-anchor="end">%</text>`;
  rows.forEach(([lab, vals, cls, m], i) => {
    const y = top + 24 + i * 52;
    s += `<text x="${left - 12}" y="${y + 4}" class="rowlab" text-anchor="end">${lab}</text><line x1="${left}" x2="${W - right}" y1="${y}" y2="${y}" class="axisline"/>`;
    vals.forEach((x, j) => (s += `<circle cx="${sx(x)}" cy="${y + ((j % 3) - 1) * 7}" r="6" class="dot ${cls}" data-tip="${esc(lab + "｜種子 " + j + "：" + x.toFixed(3) + "%")}"/>`));
    s += `<line x1="${sx(m)}" x2="${sx(m)}" y1="${y - 20}" y2="${y + 20}" class="median"/><text x="${sx(m)}" y="${y - 24}" class="tick" text-anchor="middle">中位數 ${m}</text>`;
  });
  return s + "</svg>";
}

// 密度調整：各版本點數的橫條
function densityChart() {
  const rows = [
    ["512 · 每批 6 張", older.r512.summary.points_final, false],
    ["640 · 每批 5 張", older.r640.summary.points_final, false],
    ["768 · 每批 4 張", older.r768.summary.points_final, false],
    ["768 · 每批 4 張，體素 0.001（預設）", older.fin.summary.points_final, true],
  ];
  const W = 760, left = 250, right = 90, top = 6, rowH = 30, gap = 10, maxV = 1400000;
  const H = top + rows.length * (rowH + gap) + 4, sx = (v) => ((W - left - right) * v) / maxV;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="各版本最終點數">`;
  rows.forEach(([lab, v, hl], i) => {
    const y = top + i * (rowH + gap);
    s += `<text x="${left - 12}" y="${y + rowH / 2 + 4}" class="rowlab" text-anchor="end">${lab}</text><rect x="${left}" y="${y}" width="${Math.max(sx(v), 2)}" height="${rowH}" rx="4" class="bar ${hl ? "hl" : "neutral"}" data-tip="${esc(lab + "：" + num(v) + " 點")}"/><text x="${left + sx(v) + 8}" y="${y + rowH / 2 + 4}" class="val-r">${num(v)}</text>`;
  });
  return s + "</svg>";
}

// 共用影格示意：影格 0..9，每批 4 張、重疊 2 張
function sharedFrameDiagram() {
  const W = 760, left = 110, cell = 56, nF = 10, rowH = 30, top = 28;
  const batches = [[0, 3], [2, 5], [4, 7], [6, 9]];
  const H = top + batches.length * (rowH + 12) + 40;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="共用影格示意：相鄰兩批各有兩張相同的影格">`;
  for (let f = 0; f < nF; f++) s += `<text x="${left + f * cell + cell / 2}" y="16" class="tick" text-anchor="middle">影格 ${f}</text>`;
  batches.forEach(([a, b], i) => {
    const y = top + i * (rowH + 12);
    s += `<text x="${left - 12}" y="${y + rowH / 2 + 4}" class="rowlab" text-anchor="end">第 ${i + 1} 批</text>`;
    s += `<rect x="${left + a * cell + 2}" y="${y}" width="${(b - a + 1) * cell - 4}" height="${rowH}" rx="6" class="batch"/>`;
    if (i < batches.length - 1) s += `<rect x="${left + batches[i + 1][0] * cell + 2}" y="${y}" width="${2 * cell - 4}" height="${rowH}" rx="6" class="shared"/>`;
    if (i > 0) s += `<rect x="${left + a * cell + 2}" y="${y}" width="${2 * cell - 4}" height="${rowH}" rx="6" class="shared"/>`;
  });
  s += `<text x="${left}" y="${H - 8}" class="tick">標色的框：同一批照片出現在相鄰兩批 → 這幾張在兩個座標系裡各有一份 3D 點 → 用它們算出兩批的轉換</text>`;
  return s + "</svg>";
}

// ---------------------------------------------------------------- 衍生數字
const s1 = V.v1.rep.summary, s2 = V.v2.rep.summary;
const wall = (v) => [cmpRow(v, "起點與終點點雲：最近距離").stitch, cmpRow(v, "起點與終點點雲：最近距離").stitch_loop];
const gapPath = (v) => [cmpRow(v, "軌跡首尾距離 / 路徑長").stitch, cmpRow(v, "軌跡首尾距離 / 路徑長").stitch_loop];
const cover = (v) => [cmpRow(v, "起點與終點點雲：重疊").stitch, cmpRow(v, "起點與終點點雲：重疊").stitch_loop];
const plane = (v) => [cmpRow(v, "前兩大平面").stitch, cmpRow(v, "前兩大平面").stitch_loop];
const gapStep = (v) => [cmpRow(v, "軌跡首尾距離 / 相機步長").stitch, cmpRow(v, "軌跡首尾距離 / 相機步長").stitch_loop];
const med = (a) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const voxelFrac = (r) => (r.fusion.voxel_size / r.fusion.scene_extent);
const endGap = (cam) => Math.hypot(cam.at(-1)[0] - cam[0][0], cam.at(-1)[1] - cam[0][1], cam.at(-1)[2] - cam[0][2]);
const maxShiftPct = (v) => Math.max(...v.cam.map((p, i) => Math.hypot(p[0] - v.camLoop[i][0], p[1] - v.camLoop[i][1], p[2] - v.camLoop[i][2]))) / v.rep.fusion.scene_extent * 100;
const lv = (v) => ({ before: v.cmp.loop_edge_before, after: v.cmp.loop_edge_after, opt: v.cmp.optimise });

const decodeShare1 = (100 * T.v1.decode) / tot(T.v1), decodeShare2 = (100 * T.v2.decode) / tot(T.v2);
const dsShare1 = (100 * (T.v1.decode + T.v1.infer)) / tot(T.v1), dsShare2 = (100 * (T.v2.decode + T.v2.infer)) / tot(T.v2);

// 資料檢查：這些在文字裡寫成固定敘述，數字若變動要馬上知道
function assert(cond, msg) { if (!cond) throw new Error("資料與報告敘述不符：" + msg); }
assert(V.v1.loop.status === "ok" && V.v2.loop.status === "ok", "回環狀態");
assert(V.v1.rep.summary.warnings.length === 0 && V.v2.rep.summary.warnings.length === 0, "串接警告");
assert(cover(V.v2)[1] < cover(V.v2)[0], "IMG_8877 重疊比例應下降");
assert(plane(V.v1)[1] < plane(V.v1)[0] && plane(V.v2)[1] > plane(V.v2)[0], "平面厚度方向 (一升一降)");
assert(Math.abs(med(HAND_COPIED.seeds.none) - HAND_COPIED.seedMedian.none) < 0.002 && Math.abs(med(HAND_COPIED.seeds.loop) - HAND_COPIED.seedMedian.loop) < 0.002, "種子中位數");

// ---------------------------------------------------------------- 頁面
const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VGGT-Ω 影片 → 點雲 Pipeline 成果報告</title>
<style>
:root {
  color-scheme: light;
  --bg: #f6f5f2; --surface: #ffffff; --ink: #191919; --ink2: #5c5c5c; --line: #e3e1dc; --soft: #efeeea;
  --accent: #1757ac; --accent-bg: #e8f0fb; --warn-bg: #fff5e0; --warn-line: #e5a100; --ok: #0a7a1b;
  --var-none: #257de0; --var-loop: #f47230;
  --st-decode: #00b894; --st-infer: #f2a600; --st-stitch: #ee7fac; --st-loop: #6a4ce2; --st-export: #008a17;
  --neutral: #b9b6ae;
  --seglab: #101010;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --bg: #101010; --surface: #191919; --ink: #efefef; --ink2: #9c9c9c; --line: #2e2e2e; --soft: #222;
    --accent: #6aabf1; --accent-bg: #16263a; --warn-bg: #2a2412; --warn-line: #d28e05; --ok: #0aac23;
    --var-none: #338ced; --var-loop: #e76624;
    --st-decode: #00a888; --st-infer: #d28e05; --st-stitch: #e24d8b; --st-loop: #9887ef; --st-export: #0aac23;
    --neutral: #55524b;
    --seglab: #101010;
  }
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; background: var(--bg); color: var(--ink); line-height: 1.75; font-size: 16px;
  font-family: "Segoe UI", "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", system-ui, sans-serif; }
a { color: var(--accent); }
code, .mono { font-family: "Cascadia Mono", Consolas, "SFMono-Regular", monospace; font-size: .88em; }
code { background: var(--soft); padding: .1em .4em; border-radius: 4px; }
.wrap { max-width: 980px; margin: 0 auto; padding: 0 24px; }

header.hero { padding: 64px 0 36px; border-bottom: 1px solid var(--line); background: var(--surface); }
.eyebrow { color: var(--ink2); font-size: .88rem; letter-spacing: .06em; margin: 0 0 10px; }
h1 { font-size: clamp(1.8rem, 4.2vw, 2.6rem); line-height: 1.25; margin: 0 0 14px; letter-spacing: -.01em; }
.lead { font-size: 1.12rem; color: var(--ink2); max-width: 46em; margin: 0; }
.meta { display: flex; flex-wrap: wrap; gap: 8px 28px; margin: 22px 0 0; color: var(--ink2); font-size: .9rem; }
.meta b { color: var(--ink); font-weight: 600; }

nav.toc { position: sticky; top: 0; z-index: 10; background: color-mix(in srgb, var(--surface) 92%, transparent); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); }
nav.toc .wrap { display: flex; gap: 4px 18px; overflow-x: auto; padding-top: 10px; padding-bottom: 10px; white-space: nowrap; }
nav.toc a { color: var(--ink2); text-decoration: none; font-size: .88rem; padding: 2px 0; border-bottom: 2px solid transparent; }
nav.toc a:hover, nav.toc a.on { color: var(--ink); border-bottom-color: var(--accent); }

section { padding: 52px 0 8px; }
section > .wrap > h2 { font-size: 1.55rem; margin: 0 0 6px; line-height: 1.3; }
.sec-lead { color: var(--ink2); margin: 0 0 24px; max-width: 46em; }
h3 { font-size: 1.1rem; margin: 34px 0 10px; }
p { margin: 0 0 14px; max-width: 46em; }
ul, ol { margin: 0 0 14px; padding-left: 1.3em; max-width: 46em; }
li { margin: 4px 0; }

.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin: 26px 0 8px; }
.kpi { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
.kpi .big { font-size: 1.9rem; font-weight: 700; line-height: 1.2; letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
.kpi .big small { font-size: .95rem; font-weight: 500; color: var(--ink2); margin-left: 3px; }
.kpi .lab { color: var(--ink2); font-size: .88rem; margin-top: 4px; }

.card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 20px 22px; margin: 16px 0; }
.card h3:first-child, .card h4:first-child { margin-top: 0; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.grid2 > * { min-width: 0; }
.grid2.top { align-items: start; }
.scroll { overflow-x: auto; }
.scroll .chart { min-width: 620px; }
@media (max-width: 760px) { .grid2 { grid-template-columns: 1fr; } }

.callout { border-left: 4px solid var(--accent); background: var(--accent-bg); padding: 14px 18px; border-radius: 0 10px 10px 0; margin: 18px 0; max-width: 52em; }
.callout.warn { border-left-color: var(--warn-line); background: var(--warn-bg); }
.callout .tag { font-weight: 700; display: block; margin-bottom: 2px; }
.callout p:last-child, .callout ul:last-child { margin-bottom: 0; }

table { border-collapse: collapse; width: 100%; font-size: .93rem; font-variant-numeric: tabular-nums; }
.tbl table { min-width: 560px; }
.tbl { overflow-x: auto; margin: 14px 0; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
th, td { padding: 9px 14px; text-align: left; border-bottom: 1px solid var(--line); vertical-align: top; }
tr:last-child td { border-bottom: 0; }
th { background: var(--soft); font-weight: 600; font-size: .86rem; color: var(--ink2); white-space: nowrap; }
td.n, th.n { text-align: right; white-space: nowrap; }
td.sub { color: var(--ink2); font-size: .85rem; }
.good { color: var(--ok); font-weight: 600; }
.bad { color: #c2410c; font-weight: 600; }
@media (prefers-color-scheme: dark) { .bad { color: #f18a59; } }

figure { margin: 18px 0; }
figcaption { color: var(--ink2); font-size: .86rem; margin-top: 8px; max-width: 52em; }
.chart { width: 100%; height: auto; display: block; overflow: visible; }
.chart .grid { stroke: var(--line); stroke-width: 1; }
.chart .axisline { stroke: var(--line); stroke-width: 1.5; }
.chart .tick { fill: var(--ink2); font-size: 11.5px; }
.chart .rowlab { fill: var(--ink); font-size: 13px; }
.chart .total, .chart .val-r, .chart .val { fill: var(--ink); font-size: 12.5px; font-variant-numeric: tabular-nums; }
.chart .val { font-weight: 600; }
.chart .seglab { fill: var(--seglab); font-size: 12.5px; font-weight: 600; }
.chart .seg { stroke: var(--surface); stroke-width: 0; }
.chart .seg:hover, .chart .bar:hover, .chart .dot:hover { filter: brightness(1.08); }
.st-decode { fill: var(--st-decode); } .st-infer { fill: var(--st-infer); } .st-stitch { fill: var(--st-stitch); }
.st-loop { fill: var(--st-loop); } .st-export { fill: var(--st-export); }
.var-none { fill: var(--var-none); } .var-loop { fill: var(--var-loop); }
.var-none-s { stroke: var(--var-none); } .var-loop-s { stroke: var(--var-loop); }
.bar.neutral { fill: var(--neutral); } .bar.hl { fill: var(--accent); }
.dot { stroke: var(--surface); stroke-width: 2; fill-opacity: .92; }
.median { stroke: var(--ink); stroke-width: 2; }
.traj .plot { fill: var(--soft); }
.traj .path { fill: none; stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.traj .mk { stroke: var(--surface); stroke-width: 2; }
.traj .mk-start { fill: var(--ink); }
.batch { fill: var(--soft); stroke: var(--line); stroke-width: 1; }
.shared { fill: color-mix(in srgb, var(--st-infer) 38%, transparent); stroke: var(--st-infer); stroke-width: 1.5; }

.legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: .86rem; color: var(--ink2); margin: 0 0 10px; }
.legend i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
.legend i.sq { border-radius: 2px; } .legend i.ci { border-radius: 50%; }

.flow { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin: 18px 0; counter-reset: s; }
.step { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 14px 14px 12px; position: relative; }
.step .no { font-size: .75rem; color: var(--ink2); letter-spacing: .06em; }
.step b { display: block; font-size: 1.02rem; margin: 2px 0 6px; }
.step span { font-size: .84rem; color: var(--ink2); display: block; line-height: 1.5; }
.step .out { margin-top: 8px; font-size: .78rem; }
.step.opt { border-style: dashed; }
.step:not(:last-child)::after { content: "→"; position: absolute; right: -11px; top: 50%; transform: translateY(-50%); color: var(--ink2); background: var(--bg); width: 12px; text-align: center; z-index: 1; }
@media (max-width: 860px) { .flow { grid-template-columns: 1fr 1fr; } .step::after { display: none; } }
@media (max-width: 520px) { .flow { grid-template-columns: 1fr; } }

.photos { display: flex; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
.photos img { border-radius: 8px; border: 1px solid var(--line); max-width: 100%; height: auto; display: block; }
.shot { width: 100%; border-radius: 8px; border: 1px solid var(--line); display: block; }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
@media (max-width: 700px) { .pair { grid-template-columns: 1fr; } }
.pair figcaption b.n { color: var(--var-none); } .pair figcaption b.l { color: var(--var-loop); }
.btn { display: inline-block; padding: 7px 14px; border: 1px solid var(--line); border-radius: 8px; text-decoration: none; font-size: .88rem; background: var(--surface); margin: 4px 8px 4px 0; }
.btn:hover { border-color: var(--accent); }
details { margin: 8px 0 0; font-size: .9rem; }
summary { cursor: pointer; color: var(--ink2); }
details .tbl { margin-top: 8px; }

#tip { position: fixed; pointer-events: none; z-index: 50; background: var(--ink); color: var(--bg); padding: 6px 10px; border-radius: 6px; font-size: .82rem; line-height: 1.4; max-width: 320px; opacity: 0; transition: opacity .08s; }
pre.cmd { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 14px 18px; overflow-x: auto; font-size: .85rem; line-height: 1.7; }
pre.cmd code { background: none; padding: 0; }
footer { margin: 60px 0 0; padding: 28px 0 60px; border-top: 1px solid var(--line); color: var(--ink2); font-size: .88rem; }

@media print {
  nav.toc { display: none; } body { background: #fff; } section { break-inside: avoid-page; padding-top: 28px; }
  .card, figure, .callout { break-inside: avoid; }
}
</style>
</head>
<body>

<header class="hero"><div class="wrap">
  <p class="eyebrow">VGGT-Ω · Jetson Orin NX · 2026-12-04</p>
  <h1>影片到點雲：共用影格串接 pipeline 成果報告</h1>
  <p class="lead">把自己拍的影片丟進去，在 Jetson Orin NX（8 GB）上用 VGGT-Omega 重建 3D 點雲。整個流程不使用 ground truth 或任何資料集的參考資訊。這份報告記錄做了什麼、兩支影片的結果與耗時、回環最佳化的效果，以及還沒解決的問題。</p>
  <div class="meta"><span><b>輸入</b> 4K／60 fps／HEVC 手機影片</span><span><b>輸出</b> <code>map.ply</code>（最終）、<code>.pt</code>（中間檔）</span><span><b>平台</b> Jetson Orin NX 8 GB</span></div>
</div></header>

<nav class="toc"><div class="wrap">
  <a href="#summary">摘要</a><a href="#flow">流程</a><a href="#stitch">串接方法</a><a href="#density">密度調整</a><a href="#results">兩支影片</a><a href="#loop">回環最佳化</a><a href="#verify">驗證</a><a href="#limits">問題與限制</a><a href="#files">檔案與重現</a>
</div></nav>

<main>

<section id="summary"><div class="wrap">
  <h2>摘要</h2>
  <p class="sec-lead">結論先說：流程已經跑通，兩支自拍影片都能產出可用的點雲。回環最佳化讓首尾接縫更一致，但改善有限，也沒有獨立證據顯示整張地圖變準。</p>
  <div class="kpis">
    <div class="kpi"><div class="big">0<small>筆</small></div><div class="lab">使用的 ground truth／資料集參考資料</div></div>
    <div class="kpi"><div class="big">${(older.fin.summary.points_final / 1e6).toFixed(2)}<small>／</small>${(V.v2.rep.summary.points_final / 1e6).toFixed(2)}<small>百萬點</small></div><div class="lab">IMG_8875／IMG_8877 最終點雲（無回環版）</div></div>
    <div class="kpi"><div class="big">${Math.round(tot(T.v1))}<small>／</small>${Math.round(tot(T.v2))}<small>秒</small></div><div class="lab">整個流程合計（含回環與兩版輸出）</div></div>
    <div class="kpi"><div class="big">${f2(s1.residual_pct_median)}<small>／</small>${f2(s2.residual_pct_median)}<small>%</small></div><div class="lab">串接連接殘差中位數（最大 ${f2(s1.residual_pct_max)}／${f2(s2.residual_pct_max)}%）</div></div>
  </div>
  <h3>重點</h3>
  <ul>
    <li><b>做出獨立的最終 pipeline。</b>影片 → VGGT-Omega → 共用影格串接 → 點雲，和先前的測試程式完全分開；最終成品是 <code>.ply</code>，<code>.pt</code> 只是推論的中間檔。</li>
    <li><b>兩支影片都在 Jetson 上跑通。</b>預設設定（768 解析度、每批 4 張）下點數分別為 ${num(s1.points_final)} 與 ${num(s2.points_final)}，連接殘差都在 2% 以下，沒有觸發任何警告（門檻 10%）。</li>
    <li><b>最大的單項耗時是解碼 4K 影片，不是 AI 推論。</b>解碼佔全程 ${decodeShare1.toFixed(0)}%／${decodeShare2.toFixed(0)}%，推論佔 ${((100 * T.v1.infer) / tot(T.v1)).toFixed(0)}%／${((100 * T.v2.infer) / tot(T.v2)).toFixed(0)}%。</li>
    <li><b>回環最佳化有效但溫和。</b>起點與終點的牆面距離縮小 ${pctDrop(...wall(V.v1))}%／${pctDrop(...wall(V.v2))}%；但較獨立的平面厚度指標雜訊太大，看不出差別，IMG_8877 的起終點重疊比例還下降了（原因不明）。</li>
    <li><b>座標不是公尺。</b>單位是 VGGT 的任意單位，需要公尺時要另外量一段實際距離來換算。</li>
  </ul>
</div></section>

<section id="flow"><div class="wrap">
  <h2>流程</h2>
  <p class="sec-lead">五個步驟，每步都把結果存到磁碟，所以中斷後可以續跑，也可以只重做其中一步。</p>
  <div class="flow">
    <div class="step"><span class="no">① FRAMES</span><b>抽影格</b><span>每隔 1 秒取一張，切成每批 4 張、相鄰批重疊 2 張。</span><span class="out"><code>frames/</code> <code>plan.json</code></span></div>
    <div class="step"><span class="no">② INFER</span><b>逐批推論</b><span>VGGT-Omega 一批一批跑，模型只載入一次；有記憶體保護。</span><span class="out"><code>batches/*/predictions.pt</code>（中間檔）</span></div>
    <div class="step"><span class="no">③ STITCH</span><b>共用影格串接</b><span>相鄰兩批的共用影格 → 像素級 3D 對應 → 穩健求轉換 → 逐批累乘。</span><span class="out"><code>stitch.json</code></span></div>
    <div class="step opt"><span class="no">③b LOOP（選用）</span><b>回環最佳化</b><span>找出走回起點的影格，再補一批，再整體最佳化。</span><span class="out"><code>loop.json</code></span></div>
    <div class="step"><span class="no">④ EXPORT</span><b>輸出成品</b><span>轉到同一座標系、保留信心前 50%、體素降取樣、去離群點。</span><span class="out"><code>map.ply</code> <code>viewer.html</code></span></div>
  </div>
  <div class="tbl"><table>
    <tr><th>成品</th><th>內容</th></tr>
    <tr><td><code>map.ply</code></td><td>最終點雲（座標、RGB、信心值），CloudCompare、MeshLab、Open3D 都能開</td></tr>
    <tr><td><code>viewer.html</code></td><td>互動 3D 檢視器，單一檔案，可播放相機動畫（為了流暢只顯示約 47 萬點）</td></tr>
    <tr><td><code>trajectory.txt</code>、<code>cameras.json</code></td><td>相機軌跡（TUM 格式）與每張影格的相機位置、旋轉、內參</td></tr>
    <tr><td><code>report.json</code></td><td>參數、各步驟耗時、每個連接的品質指標、警告</td></tr>
    <tr><td><code>*_loop.*</code>、<code>loop.json</code>、<code>compare.json</code></td><td>加 <code>--loop</code> 後多出來：有回環的版本、回環紀錄、有無回環的指標比較。無回環版本照常保留，兩版並存</td></tr>
  </table></div>
</div></section>

<section id="stitch"><div class="wrap">
  <h2>共用影格串接是怎麼做的</h2>
  <p class="sec-lead">VGGT 一次放不下整段影片，所以分批推論。每一批的座標系都是自己的，要靠「同一張照片出現在兩批」把它們接起來。</p>
  <figure><div class="scroll">${sharedFrameDiagram()}</div><figcaption>示意：每批 4 張、相鄰批重疊 2 張。實際跑的影片為 ${V.v1.rep.frames} 張／${V.v1.rep.batches} 批與 ${V.v2.rep.frames} 張／${V.v2.rep.batches} 批。</figcaption></figure>
  <ol>
    <li>同一張照片在兩批裡各有一張深度圖，每個像素在兩個座標系裡各算出一個 3D 點，這就是像素對像素的對應（每個連接約 15 萬個像素通過濾除，最多取 30,000 個）。</li>
    <li>用穩健版的 Umeyama 演算法，求出把第 k+1 批轉到第 k 批座標系的 Sim(3)（旋轉、平移加縮放，共 7 個自由度）：反覆 6 輪，每輪只保留最吻合的 80%。</li>
    <li>把所有連接的轉換逐批累乘，全部換算回第 1 批的座標系，再把各批的點雲融合。</li>
  </ol>
  <div class="callout"><span class="tag">不使用真值</span><p>整個過程只用 VGGT 自己的輸出（深度、信心、相機外參）。先前驗證過：把資料集真值換成真的、移除、或換成雜訊，串接的累乘結果逐位元相同，所以結果不依賴真值。</p></div>
  <h3>串接品質：每個連接的殘差</h3>
  <p>殘差是兩批對齊後，共用影格的對應點還差多少，以點雲分散範圍的百分比表示。越低越好，超過 10% 程式會發出警告（這個門檻是初步設定，尚未用資料驗證）。</p>
  <div class="grid2">
    <figure><div class="legend"><span>IMG_8875，${V.v1.rep.links.length} 個連接，中位數 ${f2(s1.residual_pct_median)}%</span></div>${linkChart(V.v1)}</figure>
    <figure><div class="legend"><span>IMG_8877，${V.v2.rep.links.length} 個連接，中位數 ${f2(s2.residual_pct_median)}%</span></div>${linkChart(V.v2)}</figure>
  </div>
  <p style="color:var(--ink2);font-size:.88rem">橫軸是連接編號，縱軸固定為 0–2%，兩張圖尺度相同；滑鼠移上去可看每個連接的尺度與旋轉。</p>
  <details><summary>資料表（兩支影片所有連接）</summary><div class="tbl"><table>
    <tr><th>影片</th><th class="n">連接</th><th>批次</th><th class="n">殘差 %</th><th class="n">尺度</th><th class="n">旋轉 °</th></tr>
    ${[V.v1, V.v2].map((v) => v.rep.links.map((l) => `<tr><td>${v.name}</td><td class="n">${l.link}</td><td>第 ${l.from_batch} 批 → 第 ${l.to_batch} 批</td><td class="n">${f2(l.residual_pct)}</td><td class="n">${f3(l.scale)}</td><td class="n">${f1(l.rotation_deg)}</td></tr>`).join("")).join("")}
  </table></div></details>
</div></section>

<section id="density"><div class="wrap">
  <h2>密度調整：第一版太稀，怎麼改</h2>
  <p class="sec-lead">第一版（512 解析度）只有 7.6 萬點，加上影片畫質不高，看起來稀疏。我在同一支影片（IMG_8875）上逐步提高解析度並縮小體素，最後訂為新的預設值。</p>
  <figure><div class="scroll">${densityChart()}</div><figcaption>最終點雲點數。顏色強調的是目前的預設值。</figcaption></figure>
  <div class="tbl"><table>
    <tr><th>版本</th><th class="n">批數</th><th class="n">推論時間</th><th class="n">體素（佔範圍）</th><th class="n">最終點數</th><th class="n">連接殘差 中位／最大</th></tr>
    ${[["512 · 每批 6 張（第一版）", older.r512, 58.06], ["640 · 每批 5 張", older.r640, 88.78], ["768 · 每批 4 張", older.r768, 151.45], ["768 · 每批 4 張，體素 0.001（預設）", older.fin, 151.23]]
      .map(([n, r, t]) => `<tr><td>${n}</td><td class="n">${r.batches}</td><td class="n">${f1(t)} 秒</td><td class="n">${voxelFrac(r).toFixed(4)}</td><td class="n">${num(r.summary.points_final)}</td><td class="n">${f2(r.summary.residual_pct_median)}% ／ ${f2(r.summary.residual_pct_max)}%</td></tr>`).join("")}
  </table></div>
  <ul>
    <li>點數從 ${num(older.r512.summary.points_final)} 增加到 ${num(older.fin.summary.points_final)}（約 ${(older.fin.summary.points_final / older.r512.summary.points_final).toFixed(0)} 倍），推論時間約 2.6 倍。</li>
    <li>連接殘差中位數同時從 ${f2(older.r512.summary.residual_pct_median)}% 降到 ${f2(older.fin.summary.residual_pct_median)}%。但解析度、每批張數、連接數是一起改的，不能把改善單獨歸功於解析度。</li>
    <li>解析度高於權重名稱標示的 512，這次畫面和殘差都比較好，但只在兩支影片測過。</li>
  </ul>
</div></section>

<section id="results"><div class="wrap">
  <h2>兩支影片的結果與執行時間</h2>
  <p class="sec-lead">預設設定（768 解析度、每批 4 張、保留信心前 50%、體素 0.001），加 <code>--loop</code> 跑完整流程。</p>
  <div class="grid2 top">
    <div class="card"><h3>IMG_8875　會議室，繞桌一圈</h3>
      <div class="photos"><img src="${img("v1_f00.jpg")}" alt="IMG_8875 第 0 張影格" style="width:48%"><img src="${img("v1_f17.jpg")}" alt="IMG_8875 第 17 張影格" style="width:48%"></div>
      <p style="margin-top:12px;color:var(--ink2);font-size:.9rem">4K 直拍 HEVC，約 34 秒，${V.v1.rep.frames} 張影格、${V.v1.rep.batches} 批。左：起點；右：中段。</p></div>
    <div class="card"><h3>IMG_8877　白板房，鏡頭位置低</h3>
      <div class="photos"><img src="${img("v2_f10.jpg")}" alt="IMG_8877 第 10 張影格" style="width:100%"><img src="${img("v2_f30.jpg")}" alt="IMG_8877 第 30 張影格" style="width:100%"></div>
      <p style="margin-top:12px;color:var(--ink2);font-size:.9rem">4K 橫拍 HEVC，約 42 秒，${V.v2.rep.frames} 張影格、${V.v2.rep.batches} 批。牆面很素，鏡頭貼近地面。</p></div>
  </div>
  <h3>耗時</h3>
  <div class="legend">${STAGES.map(([k, l]) => `<span><i class="sq" style="background:var(--st-${k})"></i>${l}</span>`).join("")}</div>
  <figure><div class="scroll">${timingChart()}</div><figcaption>橫軸與色塊內的數字單位都是秒。解碼與推論以外的步驟太窄放不下標籤，滑鼠移上去看數字，或看下表。</figcaption></figure>
  <div class="tbl"><table>
    <tr><th>步驟</th><th class="n">IMG_8875</th><th class="n">IMG_8877</th><th>說明</th></tr>
    <tr><td>解碼 4K 影片</td><td class="n">${f1(T.v1.decode)} 秒</td><td class="n">${f1(T.v2.decode)} 秒</td><td class="sub">CPU 解碼約每秒 12 張；OpenCV 沒有 GStreamer，不能用硬體解碼</td></tr>
    <tr><td>VGGT 推論</td><td class="n">${f1(T.v1.infer)} 秒</td><td class="n">${f1(T.v2.infer)} 秒</td><td class="sub">每批約 8 秒，GPU 峰值約 3.5 GB</td></tr>
    <tr><td>串接</td><td class="n">${f1(T.v1.stitch)} 秒</td><td class="n">${f1(T.v2.stitch)} 秒</td><td class="sub">只有 CPU 運算</td></tr>
    <tr><td>回環</td><td class="n">${f1(T.v1.loop)} 秒</td><td class="n">${f1(T.v2.loop)} 秒</td><td class="sub">載入模型約 7–8 秒，補跑一批約 9–10 秒，其餘是最佳化</td></tr>
    <tr><td>輸出（無回環＋有回環）</td><td class="n">${f1(T.v1.export)} 秒</td><td class="n">${f1(T.v2.export)} 秒</td><td class="sub">兩版各約 ${f1(T.v1.export / 2)}／${f1(T.v2.export / 2)} 秒，含品質指標</td></tr>
    <tr><td><b>合計</b></td><td class="n"><b>${f1(tot(T.v1))} 秒</b></td><td class="n"><b>${f1(tot(T.v2))} 秒</b></td><td class="sub">不做回環、只出一版的話，各少約 ${f1(T.v1.loop + T.v1.export / 2)}／${f1(T.v2.loop + T.v2.export / 2)} 秒</td></tr>
  </table></div>
  <p style="color:var(--ink2);font-size:.88rem">IMG_8875 的回環與輸出耗時取自第一次完整執行。之後為了更新指標重跑過，所以目前資料夾裡的 <code>timings.json</code> 數字不同（回環沿用已有批次，只要 2.4 秒）。IMG_8877 的第一次執行在回環步驟因記憶體不足被保護機制結束，詳見<a href="#limits">問題與限制</a>；表中解碼、推論、串接取自該次，回環與輸出取自重跑。</p>
  <h3>品質與成品</h3>
  <div class="tbl"><table>
    <tr><th></th><th class="n">IMG_8875</th><th class="n">IMG_8877</th></tr>
    <tr><td>影格／批次／連接數</td><td class="n">${V.v1.rep.frames}／${V.v1.rep.batches}／${V.v1.rep.links.length}</td><td class="n">${V.v2.rep.frames}／${V.v2.rep.batches}／${V.v2.rep.links.length}</td></tr>
    <tr><td>最終點數（無回環／有回環）</td><td class="n">${num(V.v1.rep.summary.points_final)}／${num(V.v1.repLoop.summary.points_final)}</td><td class="n">${num(V.v2.rep.summary.points_final)}／${num(V.v2.repLoop.summary.points_final)}</td></tr>
    <tr><td>場景範圍（VGGT 單位）</td><td class="n">${f2(V.v1.rep.fusion.scene_extent)}</td><td class="n">${f2(V.v2.rep.fusion.scene_extent)}</td></tr>
    <tr><td>連接殘差 中位數／最大</td><td class="n">${f2(s1.residual_pct_median)}%／${f2(s1.residual_pct_max)}%</td><td class="n">${f2(s2.residual_pct_median)}%／${f2(s2.residual_pct_max)}%</td></tr>
    <tr><td>共用影格的相機差距（佔相機步長，中位數）</td><td class="n">${f3(s1.camera_gap_over_step_median)}</td><td class="n">${f3(s2.camera_gap_over_step_median)}</td></tr>
    <tr><td>警告</td><td class="n">無</td><td class="n">無</td></tr>
  </table></div>
  <h3>點雲檢視器</h3>
  <p>每支影片有兩個互動檢視器（無回環、有回環），在瀏覽器裡可以旋轉、縮放、播放相機動畫。報告放在專案資料夾時，下面的連結可以直接開：</p>
  <p>
    <a class="btn" href="runs/IMG_8875_final/viewer.html">IMG_8875 無回環</a><a class="btn" href="runs/IMG_8875_final/viewer_loop.html">IMG_8875 有回環</a>
    <a class="btn" href="runs/IMG_8877/viewer.html">IMG_8877 無回環</a><a class="btn" href="runs/IMG_8877/viewer_loop.html">IMG_8877 有回環</a>
  </p>
</div></section>

<section id="loop"><div class="wrap">
  <h2>回環最佳化：做了什麼、效果如何</h2>
  <p class="sec-lead">只靠相鄰連接，誤差會沿著路徑一路累積。兩支影片拍攝時都有走回起點，所以可以多加一條「首尾相連」的約束。</p>
  <h3>做法</h3>
  <ol>
    <li><b>找回環。</b>從串接好的地圖，找時間上相隔夠遠、但相機位置很近（2.5 個平均步長內）、視線方向相近（60° 內）的影格對。</li>
    <li><b>建立回環連接。</b>把這兩處附近的影格另外跑一批 VGGT。它和原本的首、尾兩批各有共用影格，用同樣的共用影格法算出轉換。殘差超過 15% 就放棄。</li>
    <li><b>位姿圖最佳化。</b>所有相鄰連接加上這條回環連接，用 Levenberg-Marquardt 一起調整。各連接的信任程度是事先固定的數值，沒有用任何資料調過。</li>
  </ol>
  <div class="tbl"><table>
    <tr><th></th><th>IMG_8875</th><th>IMG_8877</th></tr>
    <tr><td>回環候選</td><td>影格 ${V.v1.loop.candidate.i} ↔ ${V.v1.loop.candidate.j}，相機只差 ${f2(V.v1.loop.candidate.dist_steps)} 步，視線差 ${f1(V.v1.loop.candidate.angle_deg)}°</td><td>影格 ${V.v2.loop.candidate.i} ↔ ${V.v2.loop.candidate.j}，相機只差 ${f2(V.v2.loop.candidate.dist_steps)} 步，視線差 ${f1(V.v2.loop.candidate.angle_deg)}°</td></tr>
    <tr><td>回環連接殘差</td><td>${f2(V.v1.loop.edge.residual_a_pct)}% ／ ${f2(V.v1.loop.edge.residual_b_pct)}%</td><td>${f2(V.v2.loop.edge.residual_a_pct)}% ／ ${f2(V.v2.loop.edge.residual_b_pct)}%</td></tr>
    <tr><td>回環連接發現的漂移<br><span class="sub">旋轉／尺度／平移（倍典型連接）</span></td><td>${f2(lv(V.v1).before.rotation_deg)}° ／ ${f2(lv(V.v1).before.scale_pct)}% ／ ${f2(lv(V.v1).before.translation_over_typical_link)}<br><span class="sub">最佳化後 ${f2(lv(V.v1).after.rotation_deg)}° ／ ${f2(lv(V.v1).after.scale_pct)}% ／ ${f2(lv(V.v1).after.translation_over_typical_link)}</span></td><td>${f2(lv(V.v2).before.rotation_deg)}° ／ ${f2(lv(V.v2).before.scale_pct)}% ／ ${f2(lv(V.v2).before.translation_over_typical_link)}<br><span class="sub">最佳化後 ${f2(lv(V.v2).after.rotation_deg)}° ／ ${f2(lv(V.v2).after.scale_pct)}% ／ ${f2(lv(V.v2).after.translation_over_typical_link)}</span></td></tr>
    <tr><td>最佳化成本</td><td>${f1(lv(V.v1).opt.cost_before)} → ${f1(lv(V.v1).opt.cost_after)}</td><td>${f1(lv(V.v2).opt.cost_before)} → ${f1(lv(V.v2).opt.cost_after)}</td></tr>
  </table></div>
  <p>回環照設計運作：找到的是合理的回環（相機幾乎重合），回環連接的殘差都在 1% 以下，最佳化後兩處的衝突量降到接近零。</p>

  <h3>有回環與無回環的比較</h3>
  <p>下面的指標都不使用真值。前兩項會直接受回環連接影響，所以改善是預期中的結果，不能當成「整張地圖變準」的證據。</p>
  <div class="legend"><span><i class="sq" style="background:var(--var-none)"></i>無回環</span><span><i class="sq" style="background:var(--var-loop)"></i>有回環</span></div>
  <div class="grid2">
    <figure><b style="font-size:.92rem">起點與終點的牆面最近距離（佔場景範圍 %，越低越好）</b>${pairBars("起終點牆面最近距離", "%", ...wall(V.v1), ...wall(V.v2), f2)}</figure>
    <figure><b style="font-size:.92rem">軌跡首尾距離（佔路徑長 %，越低越好）</b>${pairBars("軌跡首尾距離", "%", ...gapPath(V.v1), ...gapPath(V.v2), f2)}</figure>
  </div>
  <div class="tbl"><table>
    <tr><th>指標</th><th class="n">IMG_8875 無回環</th><th class="n">IMG_8875 有回環</th><th class="n">IMG_8877 無回環</th><th class="n">IMG_8877 有回環</th></tr>
    <tr><td>軌跡首尾距離／路徑長（%）</td><td class="n">${f2(gapPath(V.v1)[0])}</td><td class="n good">${f2(gapPath(V.v1)[1])}</td><td class="n">${f2(gapPath(V.v2)[0])}</td><td class="n good">${f2(gapPath(V.v2)[1])}</td></tr>
    <tr><td>軌跡首尾距離／相機步長（步）</td><td class="n">${f2(gapStep(V.v1)[0])}</td><td class="n good">${f2(gapStep(V.v1)[1])}</td><td class="n">${f2(gapStep(V.v2)[0])}</td><td class="n good">${f2(gapStep(V.v2)[1])}</td></tr>
    <tr><td>起終點牆面最近距離／場景範圍（%）</td><td class="n">${f2(wall(V.v1)[0])}</td><td class="n good">${f2(wall(V.v1)[1])}</td><td class="n">${f2(wall(V.v2)[0])}</td><td class="n good">${f2(wall(V.v2)[1])}</td></tr>
    <tr><td>起終點點雲重疊比例（越高越好）</td><td class="n">${(100 * cover(V.v1)[0]).toFixed(0)}%</td><td class="n">${(100 * cover(V.v1)[1]).toFixed(0)}%</td><td class="n">${(100 * cover(V.v2)[0]).toFixed(0)}%</td><td class="n bad">${(100 * cover(V.v2)[1]).toFixed(0)}%</td></tr>
    <tr><td>前兩大平面厚度／場景範圍（%，雜訊大）</td><td class="n">${f2(plane(V.v1)[0])}</td><td class="n">${f2(plane(V.v1)[1])}</td><td class="n">${f2(plane(V.v2)[0])}</td><td class="n bad">${f2(plane(V.v2)[1])}</td></tr>
  </table></div>

  <h3>軌跡：差別很小</h3>
  <p>俯視圖（x–z）。藍線是無回環，橘線是有回環；圓點是起點，方塊是終點。兩條線幾乎重疊，回環最佳化移動的相機位置，最多只有場景範圍的 ${maxShiftPct(V.v1).toFixed(1)}%／${maxShiftPct(V.v2).toFixed(1)}%。每張全程圖旁邊（手機上在它下面）是起終點附近的放大。</p>
  <div class="legend"><span><i class="sq" style="background:var(--var-none)"></i>無回環</span><span><i class="sq" style="background:var(--var-loop)"></i>有回環</span><span><i class="ci" style="background:var(--ink)"></i>起點</span><span><i class="sq" style="background:var(--ink2)"></i>終點（各色對應各版本）</span></div>
  <div class="grid2">
    <figure>${trajSvg(V.v1, null, "c1")}<figcaption>IMG_8875 全程</figcaption></figure>
    <figure>${trajSvg(V.v1, zoomBox(V.v1), "c2", { zoom: true, r: 6 })}<figcaption>IMG_8875 起終點附近，終點距起點：${f3(endGap(V.v1.cam))} → ${f3(endGap(V.v1.camLoop))}（VGGT 單位）</figcaption></figure>
    <figure>${trajSvg(V.v2, null, "c3")}<figcaption>IMG_8877 全程</figcaption></figure>
    <figure>${trajSvg(V.v2, zoomBox(V.v2), "c4", { zoom: true, r: 6 })}<figcaption>IMG_8877 起終點附近，終點距起點：${f3(endGap(V.v2.cam))} → ${f3(endGap(V.v2.camLoop))}（VGGT 單位）</figcaption></figure>
  </div>

  <h3>點雲畫面：同一視角並排</h3>
  <p>顏色代表「這塊點雲來自哪一批」，不是物體本身的顏色，這樣批與批的接縫看得出來。兩張圖是檢視器同一個視角、放大後的截圖；兩版的差別很細微，建議直接開檢視器看。</p>
  <div class="pair">
    <figure><img class="shot" src="${img("v1_a_noloop_close.jpg")}" alt="IMG_8875 無回環"><figcaption><b class="n">IMG_8875 無回環</b></figcaption></figure>
    <figure><img class="shot" src="${img("v1_b_loop_close.jpg")}" alt="IMG_8875 有回環"><figcaption><b class="l">IMG_8875 有回環</b></figcaption></figure>
    <figure><img class="shot" src="${img("v2_a_noloop_close.jpg")}" alt="IMG_8877 無回環"><figcaption><b class="n">IMG_8877 無回環</b></figcaption></figure>
    <figure><img class="shot" src="${img("v2_b_loop_close.jpg")}" alt="IMG_8877 有回環"><figcaption><b class="l">IMG_8877 有回環</b></figcaption></figure>
  </div>

  <h3>為什麼平面厚度不能當證據</h3>
  <p>平面厚度（地板、天花板這類大平面的厚度）是比較獨立的指標，不直接受回環連接影響。但它用隨機抽樣，同一份點雲換亂數種子，結果就會變動。下圖是 IMG_8875 同一份點雲用 10 個不同種子重算的結果：</p>
  <figure><div class="scroll">${stripChart()}</div><figcaption>每個圓點是一個亂數種子。粗線是中位數：無回環 ${HAND_COPIED.seedMedian.none}%、有回環 ${HAND_COPIED.seedMedian.loop}%。兩組範圍幾乎完全重疊（0.25–0.43%），所以那一列「變好」或「變差」都不是證據。資料來自 <code>tests/plane_noise_check.py</code>，只量了 IMG_8875。</figcaption></figure>

  <div class="callout warn"><span class="tag">怎麼解讀（誠實的說明）</span>
    <ul>
      <li>回環連接運作正常，起點與終點附近的牆面對得更齊（最近距離降 ${pctDrop(...wall(V.v1))}%／${pctDrop(...wall(V.v2))}%）。</li>
      <li><b>但這不能證明整張地圖變準。</b>能直接受回環連接影響的指標都改善了；較獨立的指標雜訊太大，看不出差別。</li>
      <li>IMG_8877 的起終點重疊比例從 ${(100 * cover(V.v2)[0]).toFixed(0)}% 降到 ${(100 * cover(V.v2)[1]).toFixed(0)}%。這個下降可以穩定重現（不是抽樣雜訊），<b>原因我還不清楚</b>；兩版畫面看起來非常相似。</li>
      <li>只有一條回環連接，只在兩支影片測過。整體來說，回環讓首尾接縫更一致，改善溫和；建議兩個版本都看，不要只看數字。</li>
    </ul>
  </div>
</div></section>

<section id="verify"><div class="wrap">
  <h2>驗證</h2>
  <p class="sec-lead">新的 pipeline 是重寫的，所以先確認它的結果和舊程式一致，再放心用在自己的影片上。</p>
  <div class="tbl"><table>
    <tr><th>測試</th><th>做法</th><th>結果</th></tr>
    <tr><td>A　串接</td><td>沿用舊的推論結果（TUM AVI，46 張，11 批），只跑新的串接，比對舊程式算出的累積尺度</td><td class="good">完全一致（只驗證串接這一步）</td></tr>
    <tr><td>B　整個流程</td><td>從影格開始整個重跑（含推論），再和舊的 <code>predictions.pt</code> 逐項比較</td><td class="good">深度與相機外參差異為 0，尺度一致；11 批共 95 秒（舊做法約 264 秒）</td></tr>
    <tr><td>C　回環記憶體修改</td><td>修改回環步驟的記憶體用法後，對 IMG_8875 重跑回環</td><td class="good">候選與各批轉換完全相同</td></tr>
    <tr><td>不使用真值</td><td>把資料集真值換成真的、移除、換成雜訊，比對串接的累乘結果</td><td class="good">逐位元相同</td></tr>
  </table></div>
  <p style="color:var(--ink2);font-size:.88rem">測試 A、B 固定使用 512 解析度、每批 6 張，不受預設值影響，兩項都沒有讀 ground truth。這些測試證明「新程式和舊程式算得一樣」，不證明點雲和真實場景一樣準。</p>
</div></section>

<section id="limits"><div class="wrap">
  <h2>遇到的問題與限制</h2>
  <div class="card">
    <h3>記憶體很緊，曾經被保護機制中止</h3>
    <p>Jetson 只有 8 GB，CPU 和 GPU 共用，推論時可用記憶體最低只剩約 650–900 MB。IMG_8877 第一次執行到回環步驟時，可用記憶體掉到 431 MB，被保護機制（門檻 450 MB）結束。<b>沒有當機，已完成的批次與串接結果都保留。</b>原因是回環步驟先把所有批次的深度和影像讀進記憶體；已改成只讀相機外參（記憶體對映），再跑就正常了（最低 829 MB）。並確認這個修改不影響 IMG_8875 的結果（測試 C）。跑的時候請不要同時做其他吃記憶體的事。</p>
  </div>
  <div class="card">
    <h3>目前的限制</h3>
    <ul>
      <li><b>解碼是最大的單項耗時。</b>Jetson 用 CPU 解碼 4K HEVC，約每秒 12 張；OpenCV 的建置沒有 GStreamer，不能用硬體解碼。</li>
      <li><b>沒有公尺尺度，也沒有 ATE。</b>沒有真值，所以品質只能靠內部指標；它們能抓出明顯錯誤，但不等於絕對準確度。</li>
      <li><b>只在兩支影片測過。</b>快速移動、模糊或缺乏紋理的場景可能出問題，要看 <code>report.json</code> 的警告。</li>
      <li>警告門檻（連接殘差 10%、尺度 0.5–2）是初步設定，尚未用資料驗證。<code>--sharp-window</code>（挑清楚的影格）尚未驗證。</li>
      <li>回環最佳化只加一條回環連接；沒有走回原處的影片不會有回環候選，程式會自動略過。</li>
      <li>系統根目錄快滿了，所有輸出都放在資料碟 <code>/mnt/vggt-data/</code>。</li>
    </ul>
  </div>
  <h3>建議的下一步</h3>
  <ul>
    <li>用一段實際量過的距離（例如桌長、門寬）換算公尺，並量點雲上的同一段距離，得到第一個獨立的準確度數字。</li>
    <li>回環可以試多條連接（路徑中途也有經過同一個地方時）。</li>
    <li>找出 IMG_8877 起終點重疊比例下降的原因（例如看兩版終點附近的點雲分布）。</li>
    <li>解碼改用硬體加速（重新編譯有 GStreamer／NVDEC 的 OpenCV），可以省下最大的一塊時間。</li>
    <li>再多測幾支不同場景的影片，包含沒有走回起點的。</li>
  </ul>
</div></section>

<section id="files"><div class="wrap">
  <h2>檔案與重現</h2>
  <div class="tbl"><table>
    <tr><th>位置</th><th>內容</th></tr>
    <tr><td><code>vggt-pipeline-20261203\\</code>（本機）<br><code>/mnt/vggt-data/projects/vggt-pipeline/</code>（Jetson）</td><td>專案資料夾。影片在 Jetson 的 <code>input/</code>，完整輸出在 <code>runs/</code></td></tr>
    <tr><td><code>vggt_pipeline.py</code></td><td>主程式（中文註解，含各步驟）</td></tr>
    <tr><td><code>run_on_jetson.sh</code></td><td>設定 CUDA 與 Python 路徑後執行；<code>--script</code> 可改跑 <code>tests/</code> 裡的腳本</td></tr>
    <tr><td><code>runs/IMG_8875_final/</code>、<code>runs/IMG_8877/</code></td><td>兩支影片的成品（有、無回環兩版）；本機副本不含 <code>predictions.pt</code></td></tr>
    <tr><td><code>runs/IMG_8875/</code>、<code>_res640/</code>、<code>_res768/</code></td><td>密度調整時的舊版本</td></tr>
    <tr><td><code>tests/</code></td><td><code>regress_old_predictions.py</code>（與舊結果比對）、<code>plane_noise_check.py</code>（指標雜訊）</td></tr>
    <tr><td><code>README.md</code></td><td>完整使用說明與參數</td></tr>
    <tr><td><code>report/build_report.js</code></td><td>產生這份報告（數字從 <code>runs/</code> 的 JSON 讀取）</td></tr>
  </table></div>
  <h3>在 Jetson 上重跑</h3>
<pre class="cmd"><code>cd /mnt/vggt-data/projects/vggt-pipeline
./run_on_jetson.sh --video input/IMG_8875.MOV --out runs/IMG_8875_final            # 只做串接
./run_on_jetson.sh --video input/IMG_8877.MOV --out runs/IMG_8877 --loop           # 另外做回環，輸出兩版
./run_on_jetson.sh --out runs/IMG_8875_final --steps loop,export --loop            # 已經串接好，補做回環
./run_on_jetson.sh --out runs/IMG_8875_final --steps export --voxel 0.0015         # 只重新輸出點雲（約 20 秒）</code></pre>
</div></section>

</main>

<footer><div class="wrap">VGGT-Ω 影片 → 點雲 pipeline 成果報告 · 2026-12-04 · 所有數字來自 Jetson Orin NX 上的實測，耗時以秒計。</div></footer>

<div id="tip"></div>
<script>
(function () {
  var tip = document.getElementById("tip");
  function show(e) {
    var t = e.target.closest("[data-tip]");
    if (!t) { tip.style.opacity = 0; return; }
    tip.textContent = t.getAttribute("data-tip");
    tip.style.opacity = 1;
    var x = e.clientX + 14, y = e.clientY + 16;
    if (x + 330 > window.innerWidth) x = e.clientX - 330;
    tip.style.left = Math.max(8, x) + "px"; tip.style.top = y + "px";
  }
  document.addEventListener("mousemove", show);
  document.addEventListener("mouseleave", function () { tip.style.opacity = 0; });
  var links = [].slice.call(document.querySelectorAll("nav.toc a"));
  var secs = links.map(function (a) { return document.querySelector(a.getAttribute("href")); });
  function spy() {
    var y = window.scrollY + 90, cur = 0;
    secs.forEach(function (s, i) { if (s && s.offsetTop <= y) cur = i; });
    links.forEach(function (a, i) { a.classList.toggle("on", i === cur); });
  }
  window.addEventListener("scroll", spy, { passive: true }); spy();
})();
</script>
</body>
</html>
`;

const out = path.join(ROOT, "VGGT_pipeline_report.html");
fs.writeFileSync(out, html);
console.log("wrote", out, (html.length / 1024).toFixed(0) + " KB");
