// 產生 ../VGGT_pipeline_flowchart.html：垂直程式流程圖，每個流程右側是該步驟的技術說明。
// 實測數字從 runs/ 的 JSON 讀取；原始碼行號從 vggt_pipeline.py 掃描 (程式改動後重新執行就會更新)。
// 例外 (手動貼入，與成果報告 build_report.js 相同)：各步驟耗時，來自 README 的第一次完整執行。
// 用法：node report/build_flowchart.js
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const rd = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n) => Number(n).toLocaleString("en-US");
const f1 = (n) => Number(n).toFixed(1), f2 = (n) => Number(n).toFixed(2), f3 = (n) => Number(n).toFixed(3);

// ---------------------------------------------------------------- 原始碼行號
const SRC = fs.readFileSync(path.join(ROOT, "vggt_pipeline.py"), "utf8").split("\n");
const srcLines = SRC.length;
function lineOf(pattern) {
  const re = new RegExp(pattern);
  const i = SRC.findIndex((l) => re.test(l));
  if (i < 0) throw new Error("原始碼裡找不到：" + pattern);
  return i + 1;
}
// refs: [[顯示名稱, 正規表示式], ...]
const refsHtml = (refs) =>
  refs.map(([label, pat]) => `<span class="ref">vggt_pipeline.py:${lineOf(pat)} <b>${esc(label)}</b></span>`).join("");

// ---------------------------------------------------------------- 實測資料
const V1 = { rep: rd("runs/IMG_8875_final/report.json"), loop: rd("runs/IMG_8875_final/loop.json"), cmp: rd("runs/IMG_8875_final/compare.json") };
const V2 = { rep: rd("runs/IMG_8877/report.json"), loop: rd("runs/IMG_8877/loop.json"), cmp: rd("runs/IMG_8877/compare.json") };
const T = {
  v1: { decode: 163.4, infer: 151.23, stitch: 3.43, loop: 22.8, export: 17.3 },
  v2: { decode: 207.18, infer: 184.67, stitch: 3.93, loop: 23.64, export: 23.7 },
};
const total = (t) => t.decode + t.infer + t.stitch + t.loop + t.export * 2;
const scaleRange = (v) => { const s = v.rep.links.map((l) => l.scale); return [Math.min(...s), Math.max(...s)]; };
const l1 = V1.rep.links[0];
const cons1 = V1.rep.summary.consistency;
const fu1 = V1.rep.fusion;
const L1 = V1.loop, L2 = V2.loop;
const cand = (L) => `影格 ${L.candidate.i} ↔ ${L.candidate.j}，相差 ${f2(L.candidate.dist_steps)} 步、視線差 ${f1(L.candidate.angle_deg)}°`;
const edge = (L) => `第 ${L.edge.a + 1} 批 ↔ 第 ${L.edge.b + 1} 批，殘差 ${f2(L.edge.residual_a_pct)}% / ${f2(L.edge.residual_b_pct)}%`;
const drift = (L) => `${f2(L.edge_error_before.rotation_deg)}° / ${f2(L.edge_error_before.scale_pct)}% / ${f2(L.edge_error_before.translation_over_typical_link)} → ${f2(L.edge_error_after.rotation_deg)}° / ${f2(L.edge_error_after.scale_pct)}% / ${f2(L.edge_error_after.translation_over_typical_link)}`;

// 資料與文字敘述對不上時直接中止，避免流程圖寫了和實測不符的數字
function assert(c, m) { if (!c) throw new Error("資料與敘述不符：" + m); }
assert(V1.rep.params.res === 768 && V1.rep.params.batch === 4 && V1.rep.params.overlap === 2, "預設參數 768/4/2");
assert(l1.shared_frames.length === 2 && l1.samples === 30000, "第 1 個連接的共用影格與抽樣數");
assert(V1.rep.frames === 35 && V1.rep.batches === 17 && V2.rep.frames === 43 && V2.rep.batches === 21, "影格與批數");
assert(L1.status === "ok" && L2.status === "ok", "回環狀態");
for (const [n, b, ov, size] of [[35, 17, 2, 4], [43, 21, 2, 4]]) assert(Math.ceil((n - ov) / (size - ov)) === b, "批數公式");

// ---------------------------------------------------------------- 小圖：批次與共用影格
function batchVisual() {
  const n = 10, size = 4, overlap = 2, stride = size - overlap, batches = [];
  for (let s = 0; ; s += stride) { batches.push([s, Math.min(s + size, n) - 1]); if (s + size >= n) break; }
  let h = `<div class="bt"><div class="bt-h">${Array.from({ length: n }, (_, i) => `<span>${i}</span>`).join("")}</div>`;
  batches.forEach(([a, b], k) => {
    h += `<div class="bt-r"><i>批 ${k + 1}</i>`;
    for (let c = 0; c < n; c++) {
      const inB = c >= a && c <= b;
      const shared = inB && ((k > 0 && c <= batches[k - 1][1]) || (k < batches.length - 1 && c >= batches[k + 1][0]));
      h += `<span class="${inB ? (shared ? "sh" : "in") : ""}"></span>`;
    }
    h += `</div>`;
  });
  return h + `<div class="bt-n">範例：10 張影格、每批 4 張、重疊 2 張。標色的格子 = 共用影格 (同時出現在相鄰兩批)</div></div>`;
}

// ---------------------------------------------------------------- 小圖：位姿圖
function graphVisual() {
  const W = 420, H = 150, n = 8, x0 = 30, dx = (W - 60) / (n - 1), y = 105;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="gv" role="img" aria-label="位姿圖：每批一個節點，相鄰批之間有連接，首尾之間多一條回環連接">`;
  for (let i = 0; i < n - 1; i++) s += `<line x1="${x0 + i * dx}" y1="${y}" x2="${x0 + (i + 1) * dx}" y2="${y}" class="ge"/>`;
  s += `<path d="M ${x0} ${y} C ${x0 + 40} ${y - 100}, ${x0 + (n - 1) * dx - 40} ${y - 100}, ${x0 + (n - 1) * dx} ${y}" class="gl"/>`;
  s += `<text x="${W / 2}" y="${y - 40}" text-anchor="middle" class="gt gtl">回環連接 M_ab (σ 放寬 1.5 倍)</text>`;
  s += `<text x="${W / 2}" y="${y + 36}" text-anchor="middle" class="gt">相鄰連接 M_k (每條一個，σ 較小)</text>`;
  for (let i = 0; i < n; i++) {
    const cx = x0 + i * dx;
    s += `<circle cx="${cx}" cy="${y}" r="11" class="gn${i === 0 ? " fix" : ""}"/><text x="${cx}" y="${y + 4}" text-anchor="middle" class="gnt">${i === n - 1 ? "N" : i + 1}</text>`;
  }
  s += `<text x="${x0}" y="${y + 26}" text-anchor="middle" class="gt">固定</text>`;
  return s + `</svg>`;
}

// ---------------------------------------------------------------- 流程內容
// kind: start | node | dec | end | band；step 決定顏色
const S_ = { frames: "frames", infer: "infer", stitch: "stitch", loop: "loop", export: "export", misc: "misc" };
const rows = [];
const add = (r) => rows.push(r);

add({
  kind: "start", step: "misc", title: "輸入：影片 (.MOV) 或影格資料夾",
  lead: "輸入是一支手機拍的影片 (實測：4K、60 fps、HEVC)，或是一個已經抽好影格的資料夾 (測試用)。",
  points: [
    "在 Jetson 上用 <code>./run_on_jetson.sh</code> 啟動。它先設定 CUDA 函式庫與 Python 的搜尋路徑，再呼叫 <code>vggt_pipeline.py</code>。",
    "整個流程<b>不使用 ground truth 或任何資料集的參考資訊</b>。唯一讀取的外部資源是 VGGT-Omega 的程式碼與權重 (唯讀)。",
  ],
  math: "./run_on_jetson.sh --video input/IMG_8877.MOV --out runs/IMG_8877 --loop",
});

add({
  kind: "node", step: "misc", fn: "main()", title: "解析參數，決定要跑哪些步驟",
  lead: "把整個流程串起來：解析命令列、決定步驟順序、每個步驟計時，並把耗時寫進 <code>timings.json</code>。",
  params: [
    ["--steps", "frames,infer,stitch,export", "要執行的步驟。可以只跑其中一步，已完成的結果會直接沿用"],
    ["--loop", "關", "加上後，在 stitch 之後自動插入 loop 步驟，並輸出有、無回環兩個版本"],
    ["--video | --frames-dir", "擇一", "輸入影片，或輸入已抽好影格的資料夾"],
    ["--res", "16 的倍數", "VGGT 以 16×16 像素為一個 patch，所以解析度必須是 16 的倍數"],
  ],
  points: [
    "每個步驟都把結果存到 <code>--out</code> 資料夾，下一步從磁碟讀。所以中斷後可以續跑，也可以只重做某一步 (例如 <code>--steps export --voxel 0.0015</code>)。",
    "沒有執行 frames 時，改讀既有的 <code>plan.json</code>。如果 <code>--res / --batch / --overlap</code> 和 plan.json 不同，<code>apply_overrides()</code> 會重新切批次，只有「影格與解析度都相同」的舊批次才會沿用。",
    "結束碼：0 = 成功；3 = <code>MemoryGuard</code> 因記憶體不足中止。",
  ],
  refs: [["main()", "^def main\\("], ["parse_args()", "^def parse_args\\("], ["apply_overrides()", "^def apply_overrides\\("]],
});

add({ kind: "band", step: "frames", num: "1", name: "frames", title: "抽影格與規劃批次", desc: "把影片變成一串影格，再切成 VGGT 一次放得下的批次。", time: `耗時 ${f1(T.v1.decode)} 秒 / ${f1(T.v2.decode)} 秒，幾乎全是 4K HEVC 的 CPU 解碼` });

add({
  kind: "node", step: "frames", fn: "extract_frames()", title: "解碼影片，每隔 1 秒取一張",
  file: "frames/f00000.png …",
  lead: "一張一張往下解碼，只在靠近目標時間時才取出影格，每隔固定時間存一張。",
  params: [
    ["--stride-sec", "1.0", "相鄰影格的時間間隔 (秒)"],
    ["--start-sec / --end-sec", "0 / 影片結尾", "只處理影片的一段"],
    ["--max-frames", "不限", "最多取幾張影格"],
    ["--sharp-window", "0", "大於 0 時，在目標時間前後這麼多秒內挑最清楚的一張 (尚未驗證)"],
    ["--frame-long-side", "1024", "存檔前縮到最長邊 1024 像素；VGGT 之後還會再縮到 --res"],
  ],
  math: `target_k = start_sec + k × stride_sec            (k = 0, 1, 2, …)
win      = max(sharp_window, 0.55 / fps)         候選視窗，至少半個影格間隔，所以一定有候選
候選     : |t − target_k| ≤ win
score    = −|t − target_k|                       (sharp_window = 0：離目標時間最近者勝)
score    = var( Laplacian(gray) )                (sharp_window > 0：越清楚越好)
縮圖     : scale = 1024 / max(h, w)，INTER_AREA，不放大`,
  points: [
    "用 <code>cv2.VideoCapture</code> (FFmpeg) 開啟。<code>CAP_PROP_ORIENTATION_AUTO</code> 讓手機直拍的影片自動轉正。",
    "用 <code>grab()</code> 只解碼、不做色彩轉換；只有候選影格才 <code>retrieve()</code>。解碼是最花時間的部分，色彩轉換可以省。",
    "時間 t = 影格時間戳記 − 第一張的時間戳記；時間戳記異常 (不遞增) 時改用「前一張 + 1/fps」。",
    "一張都解不出來 (iPhone 的 HEVC 常見) 會報錯，並提示先轉成 H.264。",
  ],
  real: `IMG_8875：4K 直拍 HEVC，約 34 秒，取得 ${V1.rep.frames} 張。Jetson 用 CPU 解碼約每秒 12 張，耗時 ${f1(T.v1.decode)} 秒。`,
  refs: [["extract_frames()", "^def extract_frames\\("], ["_sharpness()", "^def _sharpness\\("], ["_resize_long()", "^def _resize_long\\("]],
});

add({
  kind: "node", step: "frames", fn: "plan_batches()", title: "切成批次，相鄰批重疊 2 張",
  file: "plan.json",
  lead: "把 N 張影格切成每批 <code>size</code> 張、相鄰兩批重疊 <code>overlap</code> 張。重疊的那幾張就是之後串接用的「共用影格」。",
  visual: batchVisual(),
  params: [
    ["--batch", "4", "每批張數。解析度越高，每批放得下的張數越少 (512 解析度最多約 6 張)"],
    ["--overlap", "2", "相鄰兩批共用的張數，必須 ≥ 1 且 < --batch"],
    ["--res", "768", "VGGT 輸入解析度 (最長邊)"],
    ["--seed", "0", "之後抽樣用的亂數種子，記在 plan 裡"],
  ],
  math: `stride = size − overlap = 2                  每批起點的間隔
第 k 批 = [2k, 2k+1, 2k+2, 2k+3]              最後一批可能較短，但至少有 overlap + 1 張
批數   = ⌈ (N − overlap) / stride ⌉`,
  points: [
    "<code>plan.json</code> 是整個流程的藍圖：<code>source</code> (輸入來源)、<code>frames</code> (影格清單)、<code>batches</code> (每批包含哪些影格序號)、<code>params</code> (參數)。",
  ],
  real: `${V1.rep.frames} 張影格 → ${V1.rep.batches} 批 (IMG_8875)；${V2.rep.frames} 張 → ${V2.rep.batches} 批 (IMG_8877)。`,
  refs: [["plan_batches()", "^def plan_batches\\("], ["frames_stage()", "^def frames_stage\\("]],
});

add({ kind: "band", step: "infer", num: "2", name: "infer", title: "VGGT-Omega 逐批推論", desc: "對每一批影像預測深度、信心與相機。模型只載入一次，已算過的批次直接沿用。", time: `耗時 ${f1(T.v1.infer)} 秒 / ${f1(T.v2.infer)} 秒` });

add({
  kind: "dec", step: "infer", fn: "cached()", title: "這一批已經算過？", repeat: "↻ 對每一批",
  lead: "檢查 <code>batches/bNNN/</code> 裡的結果能不能沿用，所以中斷後重跑，只會補上沒做完的批次。",
  points: [
    "沿用條件 (全部成立)：<code>predictions.pt</code> 與 <code>batch.json</code> 都存在；batch.json 記的影格序號 = 目前這批；解析度相同；沒有加 <code>--force</code>。",
    "全部批次都已算過時，整個 infer 步驟直接結束，連模型都不載入。",
  ],
  branch: [["是", "跳過這一批。"], ["否", "加入待跑清單 (todo)，往下載入模型並推論。"]],
  refs: [["infer_stage() · cached()", "^def infer_stage\\("]],
});

add({
  kind: "node", step: "infer", fn: "Vggt.__init__()", title: "載入 VGGT-Omega (整個流程只一次)",
  lead: "把 1B 參數的模型塞進只有 8 GB 的 Jetson：用「空殼 + 記憶體對映」載入，主幹用 BF16，輸出頭用 FP32。",
  params: [
    ["權重檔", "vggt_omega_1b_512.pt", "放在 --vggt-root 底下 (唯讀)"],
    ["--verify-weights", "關", "載入前核對 SHA-256，確認檔案沒壞 (多花約 10 秒)"],
    ["aggregator (主幹)", "BF16", "佔絕大部分的參數與運算，用 BF16 省記憶體與時間"],
    ["camera_head、dense_head", "FP32", "兩個輸出頭較小，用 FP32 維持精度"],
  ],
  points: [
    "先檢查 <code>torch.cuda.is_available()</code> 與 <code>is_bf16_supported()</code>，不符就直接報錯。",
    "<code>with torch.device(\"meta\")</code> 建立空殼，不佔記憶體；<code>torch.load(…, mmap=True, weights_only=True)</code> 把權重檔對映進來，不一次讀入。",
    "<code>load_state_dict(strict=True, assign=True)</code>：直接把權重張量當成參數 (不複製)，名稱必須完全對得上。記憶體裡只有一份權重。",
  ],
  real: "載入約 7–8 秒；載入後 GPU 已用約 2.6 GB。",
  refs: [["Vggt.__init__()", "^class Vggt"], ["Vggt.close()", "    def close\\("]],
});

add({
  kind: "node", step: "infer", fn: "MemoryGuard", title: "推論前後的記憶體保護", repeat: "↻ 對每一批",
  lead: "Jetson 的 CPU 與 GPU 共用同一份 8 GB，記憶體不夠時整台機器會卡死，所以推論前後都有檢查。",
  params: [
    ["MIN_MEM_AVAILABLE_MB", "600 MB", "每批開始前，可用記憶體低於此值就中止，已完成的批次保留"],
    ["MemoryGuard min_avail", "450 MB", "推論期間，可用記憶體低於此值就直接結束程式"],
    ["MemoryGuard max_swap_delta", "300 MB", "swap 比開始時多用超過此值也結束"],
    ["檢查間隔", "0.2 秒", "背景執行緒讀 /proc/meminfo 的 MemAvailable、SwapTotal、SwapFree"],
  ],
  points: [
    "觸發時用 <code>os._exit(3)</code> 立刻終止 (不做清理，因為正常的結束流程本身也可能卡死)；結束碼 3。已完成的批次不受影響，之後可續跑。",
    "<code>with MemoryGuard() as guard:</code> 結束後，<code>guard.low</code> = 期間見過的最低可用記憶體，記進 batch.json。",
  ],
  real: "推論期間可用記憶體最低約 650–900 MB。IMG_8877 的回環步驟曾掉到 431 MB 被中止，原因是先把所有批次的深度與影像讀進記憶體，已改成只讀相機外參。",
  refs: [["MemoryGuard", "^class MemoryGuard"], ["meminfo_mb()", "^def meminfo_mb\\("]],
});

add({
  kind: "node", step: "infer", fn: "Vggt.predict()", title: "一批影像 → 深度、信心、相機", repeat: "↻ 對每一批",
  file: "batches/b000/predictions.pt",
  lead: "把一批影像 (4 張) 丟進 VGGT，得到每張影像每個像素的深度與信心，以及每張影像的相機外參與內參。",
  params: [
    ["image_resolution", "= --res (768)", "影像縮到最長邊 768，<code>patch_size=16</code>，所以邊長是 16 的倍數 (例如 768×432)"],
    ["depth", "(N, H, W)", "每個像素的深度，單位是 VGGT 的任意單位"],
    ["depth_conf", "(N, H, W)", "每個像素的信心，越大越可信"],
    ["extrinsic", "(N, 3, 4)", "外參 [R | t]，世界 → 相機"],
    ["intrinsic", "(N, 3, 3)", "內參，含焦距與主點"],
  ],
  points: [
    "流程：<code>load_and_preprocess_images</code> → aggregator (BF16 autocast) 得到各層 tokens → tokens 轉 float32 → <code>camera_head</code> 得姿態編碼 pose_enc、<code>dense_head</code> 得深度與信心 → <code>encoding_to_camera</code> 把 pose_enc 換成外參與內參。",
    "外參與深度都在「這一批自己的座標系」裡：原點大約在該批第 1 張影像的相機，<b>尺度由 VGGT 每批各自決定</b>。所以各批之間要靠串接才會對齊。",
    "結果全部搬回 CPU，GPU 上的中間結果立刻釋放，下一批才有空間。同時寫 <code>batch.json</code>：影格序號、時間、解析度、耗時、GPU 峰值、可用記憶體最低值。",
  ],
  real: `每批 (4 張) 約 8 秒，GPU 峰值約 3.5 GB。IMG_8875 的 ${V1.rep.batches} 批共 ${f1(T.v1.infer)} 秒。`,
  refs: [["Vggt.predict()", "    def predict\\("], ["infer_stage()", "^def infer_stage\\("]],
});

add({ kind: "band", step: "stitch", num: "3", name: "stitch", title: "共用影格串接", desc: "把各批各自獨立的座標系，一批接一批對齊到第 1 批。這是整個專案的核心，全程只用 VGGT 自己的輸出，不用任何真值。", time: `耗時 ${f1(T.v1.stitch)} 秒 / ${f1(T.v2.stitch)} 秒` });

add({
  kind: "node", step: "stitch", fn: "world_points()", title: "像素 → 該批座標系的 3D 點",
  lead: "把一張影像的每個像素，用深度與相機參數還原成該批座標系裡的一個 3D 點。",
  math: `pix     = [u, v, 1]ᵀ                  u = 欄、v = 列，逐列展開，順序固定
x_cam   = K⁻¹ · pix × depth            相機座標
x_batch = Rᵀ · (x_cam − t)             外參 x_cam = R·x_batch + t 的反運算
相機中心 = −Rᵀ · t                      相機座標原點在批次座標系的位置`,
  points: [
    "像素順序固定 (逐列由左到右)，所以「同一張影像在兩批裡的第 k 個像素」就是同一個像素、同一個實體點。<b>這就是共用影格法不需要特徵匹配的原因。</b>",
    "<code>load_batch()</code> 讀回一批：<code>D</code> 深度、<code>CF</code> 信心、<code>E</code> 外參、<code>K</code> 內參、<code>IM</code> 影像 (0～1)。",
  ],
  real: "一張 768×432 的影像有 331,776 個像素，就有 331,776 個 3D 點。",
  refs: [["world_points()", "^def world_points\\("], ["load_batch_dir()", "^def load_batch_dir\\("], ["camera_center()", "^def camera_center\\("]],
});

add({
  kind: "node", step: "stitch", fn: "link()", title: "共用影格 → 一一對應的點對", repeat: "↻ 每一對相鄰批",
  lead: "對兩批的每一張共用影格，在兩個座標系裡各取一組 3D 點，只留下「兩邊都可信」的像素，組成一一對應的點對。",
  params: [
    ["共用影格", "2 張 / 連接", "= overlap，兩批都包含的影格"],
    ["信心濾除", "≥ 該影像的中位數", "兩批都要通過，也就是各自的前 50%"],
    ["SAMPLES_PER_FRAME", "15,000", "每張影格最多隨機抽這麼多像素"],
    ["可用像素下限", "100", "少於這個數字就報錯，不硬接"],
    ["亂數種子", "0", "固定，所以結果可以重現"],
  ],
  math: `m  = finite(pa) ∧ finite(pb)
   ∧ conf_A ≥ median(conf_A)  ∧  conf_B ≥ median(conf_B)
   ∧ depth_A > 0  ∧  depth_B > 0
ii = 隨機抽 ≤ 15,000 個 m 為真的索引          A、B 用同一組 ii
XA = pa[ii]，XB = pb[ii]                      XA[k] 與 XB[k] 是同一個像素`,
  points: [
    "兩張共用影格的點接在一起，最多 30,000 對。",
    "兩批對同一張影像的預測各有誤差，所以 XA 與 XB 只是「差一個相似變換，再加上小誤差」，並不是完全相同。",
  ],
  real: `IMG_8875 第 1 個連接：共用影格 ${l1.shared_frames.join("、")}，分別有 ${num(l1.pixels_passed_filter[0])} 與 ${num(l1.pixels_passed_filter[1])} 個像素通過 (各 331,776 個)，抽樣 ${num(l1.samples)} 對。`,
  refs: [["link()", "^def link\\("]],
});

add({
  kind: "node", step: "stitch", fn: "umeyama()", title: "已知對應點 → 閉式解 s, R, t",
  lead: "已知兩組一一對應的點 X、Y，一次算出最小平方誤差的相似變換 <code>Y ≈ s·R·X + t</code>。這是封閉解，不用迭代。",
  math: `mx, my = mean(X), mean(Y)；  Xc = X − mx，Yc = Y − my
U, Σ, Vᵀ = SVD( Ycᵀ · Xc / N )                3×3 交叉協方差矩陣
D = diag(1, 1, sign(det(U·Vᵀ)))               det < 0 時修正鏡射
R = U · D · Vᵀ
s = trace(Σ · D) / mean(|Xc|²)
t = my − s · R · mx`,
  points: [
    "<code>D</code> 保證 R 是真正的旋轉 (行列式 +1)，不是鏡射 (左右手相反)。",
    "Sim(3) 有 7 個自由度：旋轉 3 + 平移 3 + 縮放 1。<b>一定要有縮放</b>，因為 VGGT 每批的尺度各自決定。",
  ],
  real: `實測連接的尺度範圍：IMG_8875 ${f2(scaleRange(V1)[0])}–${f2(scaleRange(V1)[1])}，IMG_8877 ${f2(scaleRange(V2)[0])}–${f2(scaleRange(V2)[1])}。`,
  refs: [["umeyama()", "^def umeyama\\("]],
});

add({
  kind: "node", step: "stitch", fn: "sim3_robust()", title: "反覆剔除離群點，重新擬合",
  lead: "VGGT 的深度在邊緣、反光、遠處常常估錯，這些離群點會把解拉歪。所以反覆擬合，每一輪都丟掉誤差最大的 20%。",
  params: [
    ["ROBUST_ITERS", "6", "擬合的輪數"],
    ["ROBUST_KEEP", "0.8", "每輪保留誤差最小的比例"],
  ],
  math: `idx = 全部的點
重複 6 次：
    (s, R, t) = umeyama(X[idx], Y[idx])
    r   = | s·R·X + t − Y |                    對「所有」點算誤差
    idx = { r ≤ quantile(r, 0.8) }             只留最吻合的 80%
最後再用 idx 擬合一次
residual = median(r) / median( |Y − mean(Y)| )   殘差 ÷ 點雲的分散程度`,
  points: [
    "殘差用「所有」點算 (不只留下的 80%)，所以不會因為丟掉離群點而變得好看。",
    "除以分散程度，所以不受場景大小與 VGGT 任意單位影響，可以跨批、跨影片比較。",
  ],
  real: `IMG_8875 的 ${V1.rep.links.length} 個連接：殘差中位數 ${f2(V1.rep.summary.residual_pct_median)}%、最大 ${f2(V1.rep.summary.residual_pct_max)}%。IMG_8877 的 ${V2.rep.links.length} 個連接：${f2(V2.rep.summary.residual_pct_median)}%、${f2(V2.rep.summary.residual_pct_max)}%。`,
  refs: [["sim3_robust()", "^def sim3_robust\\("]],
});

add({
  kind: "dec", step: "stitch", fn: "stitch_stage()", title: "殘差與尺度合理？", repeat: "↻ 每一對相鄰批",
  lead: "每個連接都做兩項檢查。不通過<b>只會記下警告，不會中止</b>，警告寫進 <code>stitch.json</code> 與 <code>report.json</code>。",
  params: [
    ["WARN_RESIDUAL_PCT", "10 %", "相對殘差超過就警告"],
    ["WARN_SCALE_RANGE", "0.5 – 2.0", "相鄰兩批的尺度超出這個範圍就警告 (可能串接失敗)"],
  ],
  points: [
    "另有一項獨立的檢查：串接後，同一張共用影格的相機中心在兩批各算一次，距離除以相機平均步長 (<code>camera_gap</code>)。",
    "這兩個門檻是初步設定，尚未用資料驗證。兩支影片都沒有觸發。",
  ],
  branch: [["是", "正常，往下。"], ["否", "在這個連接的 warnings 記下「殘差偏高」或「批間尺度變化大」，仍然往下。"]],
  real: `共用影格的相機差距 (佔相機步長，中位數)：IMG_8875 ${f3(V1.rep.summary.camera_gap_over_step_median)}，IMG_8877 ${f3(V2.rep.summary.camera_gap_over_step_median)}。`,
  refs: [["stitch_stage()", "^def stitch_stage\\("]],
});

add({
  kind: "node", step: "stitch", fn: "stitch_stage()", title: "逐批累乘，全部換到第 1 批座標系", repeat: "↻ 每一對相鄰批",
  file: "stitch.json",
  lead: "每個連接得到「這一批 → 前一批」的 Sim(3) 之後，從第 1 批開始逐批累乘，把所有批次換算到第 1 批的座標系。",
  math: `S[0] = (1, I, 0)                              單位轉換
S[i] = S[i−1] ∘ M_i                           先用 M_i 換到前一批，再用 S[i−1] 換到第 1 批
合成： (sa, Ra, ta) ∘ (sb, Rb, tb) = (sa·sb,  Ra·Rb,  sa·Ra·tb + ta)
反轉： (s, R, t)⁻¹ = (1/s,  Rᵀ,  −Rᵀ·t / s)`,
  points: [
    "每個連接的轉換都有一點誤差，累乘 16～20 次，誤差會一路累積，<b>越後面的批次漂移越大</b>。這就是回環最佳化想解決的問題。",
    "一次只載入兩批 (前一批與目前這批)，節省記憶體。<code>stitch.json</code> 存每批的 Sim(3) 與每個連接的品質，之後 loop 與 export 都會讀它。",
  ],
  real: `IMG_8875 第 1 個連接：尺度 ${f3(l1.scale)}、旋轉 ${f2(l1.rotation_deg)}°、殘差 ${f2(l1.residual_pct)}%。`,
  refs: [["s3_comp()", "^def s3_comp\\("], ["s3_inv()", "^def s3_inv\\("], ["s3_apply()", "^def s3_apply\\("]],
});

add({ kind: "band", step: "loop", num: "3b", name: "loop", title: "回環最佳化 (選用，--loop)", desc: "拍攝時如果走回曾經去過的地方，就能多一條「首尾相連」的約束，把累積的誤差分攤到整條路徑。", time: `耗時 ${f1(T.v1.loop)} 秒 / ${f1(T.v2.loop)} 秒 (含載入模型與補跑一批)` });

add({
  kind: "dec", step: "loop", fn: "main() · loop_stage()", title: "有 --loop，且至少 3 批？",
  lead: "2 批只有一個連接，沒有「繞一圈」可言，所以至少要 3 批。",
  branch: [["是", "進入回環最佳化。"], ["否", "略過這個步驟，直接輸出 (只有一個版本)。"]],
  refs: [["main()", "^def main\\("], ["loop_stage()", "^def loop_stage\\("]],
});

add({
  kind: "node", step: "loop", fn: "owner_map() · camera_poses()", title: "算出每張影格的相機位置與朝向",
  lead: "要先知道每張影格的相機在串接座標系裡的位置與朝向，才能判斷哪兩張影格是在同一個地方拍的。",
  math: `owner[f] = argmin_b ( |f 在該批的位置 − 該批中央|, 批號 )     平手取編號小的
center    = S_b 套用到 (−Rᵀ·t)                    (s·R_S·c + t_S)
朝向      = R_S · Rᵀ                              S_b 的旋轉 × (世界←相機的旋轉)`,
  points: [
    "每張影格歸「位置最靠近該批中央」的那一批，因為批次中央的預測通常最可靠；這也讓共用影格不會被重複計算。",
    "<b>只讀 predictions.pt 裡的外參</b> (記憶體對映)，不把深度和影像讀進記憶體。Jetson 的可用記憶體很緊，後面還要載入模型。",
  ],
  refs: [["owner_map()", "^def owner_map\\("], ["camera_poses()", "^def camera_poses\\("]],
});

add({
  kind: "node", step: "loop", fn: "find_loop_candidates()", title: "找走回原處的影格對",
  lead: "在所有影格對 (i, j) 裡，找「時間相隔很久、相機位置卻很接近、視線方向也相近」的一對，就是走回了原處。",
  params: [
    ["--loop-min-gap", "max(6, N ÷ 3)", "j − i 至少要相隔這麼多張"],
    ["LOOP_MAX_ANGLE_DEG", "60°", "兩台相機的視線方向最多差幾度"],
    ["LOOP_MAX_DIST_STEPS", "2.5 步", "相機最多相距幾個「相機平均步長」(下一個判斷用)"],
  ],
  math: `step  = median( |P[k+1] − P[k]| )              相鄰影格相機距離的中位數
angle = arccos( z_i · z_j )                    z = 相機視線方向 (單位向量)
d     = |P_i − P_j| / step
score = d + angle / 30                         越小越好 (相差 1 步與相差 30° 視為同樣代價)`,
  points: [
    "距離以「相機平均步長」為單位，門檻就不受場景大小影響。",
    "兩端屬於同一批的候選會被去掉：它們本來就接在一起，不算回環。",
  ],
  real: `IMG_8875：${cand(L1)}。IMG_8877：${cand(L2)}。`,
  refs: [["find_loop_candidates()", "^def find_loop_candidates\\("]],
});

add({
  kind: "dec", step: "loop", fn: "loop_stage()", title: "最佳候選 ≤ 2.5 步？",
  lead: "最好的那一對，相機距離也必須在門檻內，才算真的走回了原處。",
  branch: [["是", "往下：補跑回環批次。"], ["否", "沒有走回原處。狀態記為 <code>no_candidate</code>，寫入 loop.json，不做回環。"]],
  refs: [["loop_stage()", "^def loop_stage\\("]],
});

add({
  kind: "node", step: "loop", fn: "side_window() · Vggt.predict()", title: "兩端各取 2 張，另外跑一批",
  file: "loop/predictions.pt",
  lead: "回環兩端各取附近的 2 張影格，合起來另外跑一批 VGGT。它和原本的兩批各有共用影格，所以又能用共用影格法接起來。",
  params: [
    ["每端張數", "max(2, batch ÷ 2) = 2", "回環批次最多 4 張"],
  ],
  points: [
    "<code>side_window()</code> 嘗試所有「包含該影格的連續 2 張」視窗，挑「最多張落在同一個既有批次」的那個，這樣才接得回去。",
    "如果同樣的回環批次已經算過 (影格與解析度相同) 就沿用；否則載入模型跑一次，跑完卸載模型。",
  ],
  real: `回環批次的影格：IMG_8875 ${JSON.stringify(L1.loop_frames)}，IMG_8877 ${JSON.stringify(L2.loop_frames)}。載入模型約 7–8 秒、補跑一批約 9–10 秒。`,
  refs: [["side_window()", "^def side_window\\("], ["loop_stage()", "^def loop_stage\\("]],
});

add({
  kind: "node", step: "loop", fn: "link() × 2", title: "回環批次 ↔ 第 a、b 批，得到回環連接",
  lead: "回環批次 L 分別和第 a 批、第 b 批各做一次 <code>link()</code>，再把兩個轉換組合起來，就得到「第 b 批 → 第 a 批」的直接連接，它完全不經過中間那一長串相鄰連接。",
  math: `S_aL = link(批次 a, L, 共用影格)              L → a
S_bL = link(批次 b, L, 共用影格)              L → b
M_ab = S_aL ∘ S_bL⁻¹                           b → L → a`,
  points: [
    "a、b = 回環兩端各自「最常落在哪一批」。若 a = b 就放棄：沒有繞一圈的資訊。",
    "亂數種子用 seed + 1，不和串接步驟用同一個序列。",
  ],
  real: `IMG_8875：${edge(L1)}。IMG_8877：${edge(L2)}。`,
  refs: [["loop_stage()", "^def loop_stage\\("]],
});

add({
  kind: "dec", step: "loop", fn: "loop_stage()", title: "回環連接殘差 ≤ 15%？",
  params: [["LOOP_MAX_RESIDUAL_PCT", "15 %", "比一般連接的警告門檻 (10%) 寬鬆"]],
  lead: "先確認回環兩端對應到不同的批次 (若 a = b，沒有繞一圈的資訊，直接放棄)。再看回環連接的殘差：太大很可能是找錯了回環 (例如兩處長得很像，但其實不同)。",
  branch: [["是", "往下：位姿圖最佳化。"], ["否", "狀態記為 <code>rejected</code>，不輸出回環版本。放棄，比把原本的地圖拉壞好。"]],
  refs: [["loop_stage()", "^def loop_stage\\("]],
});

add({
  kind: "node", step: "loop", fn: "optimise_graph()", title: "位姿圖最佳化 (Levenberg–Marquardt)",
  file: "loop.json",
  lead: "把所有相鄰連接，加上這一條回環連接，放進同一個最佳化問題，一起調整每一批的 Sim(3)，讓所有量測盡量吻合。",
  visual: graphVisual(),
  params: [
    ["變數", "每批 7 個數", "旋轉向量 3 + log(尺度) 1 + 平移 3；第 1 批固定不動"],
    ["SIGMA_SEQ", "(0.02, 0.02, 0.03 × 典型平移)", "相鄰連接的容許誤差：旋轉 (rad)、log 尺度、平移"],
    ["SIGMA_LOOP", "(0.03, 0.03, 0.045 × 典型平移)", "回環連接，放寬為 1.5 倍"],
    ["迭代", "最多 60 輪", "每輪最多試 8 次阻尼"],
    ["λ (阻尼)", "初始 1e-3；成功 ×0.3；失敗 ×10", "Levenberg–Marquardt 的阻尼係數"],
  ],
  math: `邊 (i, j, M, σ)：M = 量到的「第 j 批 → 第 i 批」
E = M⁻¹ ∘ ( S[i]⁻¹ ∘ S[j] )                    完全吻合時 E = 單位轉換
r = [ rotvec(E_R)/σ_rot ,  log(E_s)/σ_scale ,  E_t/σ_trans ]
cost = Σ |r|²                                  所有邊的殘差平方和
J = 數值微分 (步長 1e-6)；H = JᵀJ，g = Jᵀr
(H + λ·diag(H)) · Δ = −g                       成本下降就接受並縮小 λ，否則加大 λ 再試`,
  points: [
    "σ 越小代表越信任那條連接，最佳化時就越不願意改動它。<b>這些數值是事先固定的，沒有用任何資料調過。</b>",
    "「典型平移」= 所有相鄰連接的平移長度的中位數。",
    "<code>edge_error()</code> 量「回環連接」與「目前串接結果」的矛盾有多大：旋轉 (度)、尺度 (%)、平移 (以典型連接平移量為單位)。",
  ],
  real: `IMG_8875：成本 ${f1(L1.optimise.cost_before)} → ${f1(L1.optimise.cost_after)}；矛盾 (旋轉 / 尺度 / 平移) ${drift(L1)}。IMG_8877：成本 ${f1(L2.optimise.cost_before)} → ${f1(L2.optimise.cost_after)}；${drift(L2)}。`,
  refs: [["optimise_graph()", "^def optimise_graph\\("], ["edge_error()", "^def edge_error\\("], ["rotvec() · rotmat()", "^def rotvec\\("]],
});

add({ kind: "band", step: "export", num: "4", name: "export", title: "融合點雲並輸出成品", desc: "把每一批的像素轉成 3D 點、換到同一座標系、去掉雜訊與重複，輸出點雲與檢視器。有回環時會輸出兩個版本。", time: `耗時 每個版本約 ${f1(T.v1.export)} 秒 / ${f1(T.v2.export)} 秒` });

add({
  kind: "node", step: "export", fn: "read_transforms()", title: "選擇轉換，決定座標翻轉", repeat: "↻ 每個版本",
  lead: "先決定用哪一組轉換 (有、無回環)，以及要不要把座標軸翻轉。",
  params: [
    ["variant", "\"\" 或 \"_loop\"", "\"\" 讀 stitch.json (無回環)；\"_loop\" 讀 loop.json (最佳化後)。輸出檔名會加上 variant"],
    ["--no-flip", "關", "預設會翻轉座標軸"],
  ],
  math: `V = diag(1, −1, −1)         繞 x 軸轉 180°：OpenCV 的 y 向下 → y 向上`,
  points: [
    "連接殘差等品質數字一律取自 stitch.json，兩個版本一樣。",
    "座標以第 1 批為基準，單位是 VGGT 的任意單位，<b>不是公尺</b>。",
  ],
  refs: [["export_stage()", "^def export_stage\\("], ["read_transforms()", "^def read_transforms\\("]],
});

add({
  kind: "node", step: "export", fn: "export_stage() · 第一輪", title: "相機位姿，並決定信心門檻", repeat: "↻ 每個版本",
  lead: "第一輪先把每張影格的相機位姿算出來，並從所有影格收集信心值的樣本，決定「保留多少比例的點」的門檻。",
  params: [["--keep", "50", "保留深度信心最高的前 50% 的點"]],
  math: `C     = V · ( s·R·center + t )                 相機中心換到第 1 批座標系，再翻轉
R_cw  = V · R_S · Rᵀ                           相機 → 世界 的旋轉
樣本  = 每張影格有效像素的信心，每 4 個取 1 個
thr   = percentile(樣本, 100 − keep)            keep = 50 → 中位數`,
  points: [
    "為什麼要兩輪：門檻要根據「所有影格」的信心分布決定，不能每張影格各算各的，所以先收集樣本、算出門檻，第二輪才真正挑點。",
    "一次只載入一批 (深度與影像很佔記憶體)。",
  ],
  refs: [["export_stage()", "^def export_stage\\("]],
});

add({
  kind: "node", step: "export", fn: "export_stage() · 第二輪", title: "像素 → 3D → 套轉換 → 合併", repeat: "↻ 每個版本",
  lead: "第二輪才真正挑點：每張影格只由「負責它的那一批」輸出一次。像素轉成 3D 點，信心夠高的才留下，套上轉換、合併。",
  math: `pts = world_points(b, i)
ok  = finite(pts) ∧ depth > 0 ∧ finite(conf) ∧ conf ≥ thr
P   = ( s·R·pts[ok] + t ) · Vᵀ                   float32
顏色 = image (3,H,W) → (H×W, 3) × 255 → uint8
FID = 每個點來自哪一張影格 (uint16)               之後分批上色、算指標用`,
  points: [
    "只用「負責的批次」(<code>owner_map</code>) 輸出，所以共用影格不會讓同一面牆重複出現兩次。",
  ],
  real: `IMG_8875 信心篩選後有 ${num(fu1.points_after_confidence)} 個點。`,
  refs: [["export_stage()", "^def export_stage\\("], ["world_points()", "^def world_points\\("]],
});

add({
  kind: "node", step: "export", fn: "voxel_best()", title: "去離群點，體素降取樣", repeat: "↻ 每個版本",
  lead: "去掉飛得很遠的離群點，再用體素降取樣：每個小方格只留信心最高的那個點，讓點雲均勻、大小可控。",
  params: [
    ["--crop-margin", "0.5", "核心範圍往外擴的倍數；負數 = 不去除離群點"],
    ["--voxel", "0.001", "體素邊長 = 0.001 × 場景範圍；越小越密"],
  ],
  math: `核心範圍：lo, hi = percentile(P, 0.5 與 99.5)       抽樣約 40 萬點估計
保留    : lo − pad ≤ P ≤ hi + pad，  pad = (hi − lo) × 0.5
extent  = | percentile(P, 99) − percentile(P, 1) |       場景範圍 (對角線長度)
size    = voxel × extent
key     = (ix · m1 + iy) · m2 + iz                       每個點所在體素的編號
lexsort(−conf, key) → 每個 key 的第一個點 = 該體素裡信心最高的`,
  points: [
    "場景範圍用 1%–99% 百分位算，幾個離群點不會讓範圍膨脹；之後的指標也都以它為單位。",
  ],
  real: `IMG_8875：場景範圍 ${f2(fu1.scene_extent)}，體素邊長 ${f3(fu1.voxel_size)}，${num(fu1.points_after_confidence)} → ${num(fu1.points_final)} 個點。`,
  refs: [["voxel_best()", "^def voxel_best\\("]],
});

add({
  kind: "node", step: "export", fn: "write_ply() · build_viewer()", title: "輸出 PLY、軌跡、檢視器", repeat: "↻ 每個版本",
  file: "map.ply · viewer.html …",
  lead: "寫出成品：PLY 點雲、相機軌跡、每張影格的相機資料，以及可以直接用瀏覽器打開的單一 HTML 檢視器。",
  params: [
    ["map.ply", "二進位 little-endian", "每點：x y z (float32)、red green blue (uint8)、confidence (float32)"],
    ["trajectory.txt", "TUM 格式", "時間 tx ty tz qx qy qz qw (相機 → 世界，四元數 w ≥ 0)"],
    ["cameras.json", "JSON", "每張影格的位置、旋轉、焦距與主點、所屬批次"],
    ["--viewer-max-points", "500,000", "網頁最多顯示的點數；超過就用更大的體素再降取樣 (.ply 不受影響)"],
  ],
  points: [
    "檢視器降取樣：先依 <code>size × √(點數 ÷ 上限)</code> 估一個體素大小，仍然太多就每次 ×1.1。",
    "縮圖：每張影格最長邊 208 像素、JPEG 品質 70，轉成 base64。位置 (float32)、顏色 (uint8)、影格編號 (uint16) 也先轉成二進位再 base64，比 JSON 數字陣列小很多，所以整個檢視器是<b>單一 HTML 檔</b>。",
    "檢視器範本 <code>viewer_template.html.in</code> 有三個佔位符號 (three.js、OrbitControls、資料)，程式先檢查每個都剛好出現一次，才真正替換。",
  ],
  real: `檢視器實際顯示約 ${(fu1.viewer_points / 1e4).toFixed(0)} 萬點 (IMG_8875)。`,
  refs: [["write_ply()", "^def write_ply\\("], ["quat_xyzw()", "^def quat_xyzw\\("], ["build_viewer()", "^def build_viewer\\("]],
});

add({
  kind: "node", step: "export", fn: "map_consistency()", title: "不用真值的一致性指標", repeat: "↻ 每個版本",
  file: "report.json",
  lead: "沒有真值，就用不需要真值的內部指標檢查品質，寫進 <code>report.json</code>。有、無回環兩個版本用同樣方式計算，才能直接比較。",
  params: [
    ["首尾距離 / 路徑長", "起點到終點的直線距離 ÷ 路徑總長", "拍攝時有走回起點才有意義"],
    ["起終點點雲重疊", "起點、終點各取 max(2, N÷10) 張", "終點的點到起點點雲的最近距離；≤ 5% 場景範圍算有重疊；抽樣 3 次取中位數"],
    ["平面厚度", "RANSAC 找最大的 3 個平面", "抽 6 萬點、試 300 次、距離門檻 1% 場景範圍；前兩大取平均；5 個種子取中位數"],
  ],
  math: `thickness = 1.4826 × median( |d − median(d)| ) / extent       d = 點到平面的有號距離
最近距離  : 暴力法分塊計算 |a − b|² = |a|² + |b|² − 2a·b       (Jetson 沒有 scipy)`,
  points: [
    "這些指標只能抓出明顯的不一致，<b>不等於絕對準確度</b>。平面厚度的雜訊很大 (10 個種子的結果範圍幾乎完全重疊)，僅供參考。",
    "report.json 還包含：參數、連接殘差的中位數與最大值、警告、各批推論資訊與各步驟耗時。",
  ],
  real: `IMG_8875 無回環：首尾距離 ${f2(cons1.loop_gap_over_path_pct)}% 路徑長；起終點最近距離 ${f2(cons1.start_end_overlap.median_nn_pct_of_extent)}% 場景範圍。`,
  refs: [["map_consistency()", "^def map_consistency\\("], ["dominant_planes()", "^def dominant_planes\\("], ["_nn_dist()", "^def _nn_dist\\("]],
});

add({
  kind: "dec", step: "export", fn: "main()", title: "有回環版本？",
  file: "compare.json",
  lead: "<code>--loop</code> 且 <code>loop.json</code> 的 status 為 ok，才會再輸出 <code>_loop</code> 版本。",
  branch: [
    ["是", "用 variant = <code>\"_loop\"</code> 把上面各輸出步驟再做一次 (讀 loop.json 的轉換)，輸出 <code>map_loop.ply</code>、<code>viewer_loop.html</code>、<code>trajectory_loop.txt</code>、<code>cameras_loop.json</code>、<code>report_loop.json</code>。最後 <code>compare_variants()</code> 把兩版指標並排寫進 <code>compare.json</code>，並印成表。"],
    ["否", "結束，只有一個版本。"],
  ],
  refs: [["compare_variants()", "^def compare_variants\\("]],
});

add({
  kind: "end", step: "misc", title: "成品",
  lead: "全部輸出都在 <code>--out</code> 資料夾。<code>.ply</code> 是最終點雲，<code>.pt</code> 只是推論的中間檔，可以刪除 (之後要重算)。",
  params: [
    ["map.ply · viewer.html", "最終點雲 · 互動檢視器", "有回環的版本檔名多一個 _loop"],
    ["trajectory.txt · cameras.json", "相機軌跡 · 每張影格的相機", "座標單位是 VGGT 任意單位"],
    ["report.json · compare.json", "品質報告 · 有無回環的比較", "不使用任何真值"],
  ],
  real: `整個流程合計 (含回環與兩版輸出)：IMG_8875 約 ${Math.round(total(T.v1))} 秒、IMG_8877 約 ${Math.round(total(T.v2))} 秒。`,
});

// ---------------------------------------------------------------- 渲染
const STEP_NAV = [["frames", "1 · frames"], ["infer", "2 · infer"], ["stitch", "3 · stitch"], ["loop", "3b · loop"], ["export", "4 · export"]];
const stemHtml = (r, last) => (last ? "" : `<div class="stem${r.file ? " has-file" : ""}">${r.file ? `<span class="file">${esc(r.file)}</span>` : ""}</div>`);

function expHtml(r) {
  let h = `<div class="exp" style="--c:var(--c-${r.step})">`;
  if (r.lead) h += `<p class="lead">${r.lead}</p>`;
  if (r.visual) h += `<div class="vis">${r.visual}</div>`;
  if (r.branch) h += `<div class="brs">${r.branch.map(([k, t]) => `<div class="br"><span class="tag ${k === "是" ? "yes" : "no"}">${k}</span><div>${t}</div></div>`).join("")}</div>`;
  if (r.params) h += `<div class="lab">參數</div><div class="tw"><table class="params">${r.params.map(([a, b, c]) => `<tr><td class="pn">${esc(a)}</td><td class="pv">${esc(b)}</td><td>${c}</td></tr>`).join("")}</table></div>`;
  if (r.math) h += `<div class="lab">計算</div><pre class="math">${esc(r.math)}</pre>`;
  if (r.points) h += `<div class="lab">重點</div><ul class="pts">${r.points.map((p) => `<li>${p}</li>`).join("")}</ul>`;
  if (r.real) h += `<div class="real"><b>實測</b>${r.real}</div>`;
  if (r.refs) h += `<div class="refs"><span>原始碼</span>${refsHtml(r.refs)}</div>`;
  return h + `</div>`;
}

let body = "";
rows.forEach((r, i) => {
  const last = i === rows.length - 1;
  let left = "", right = "";
  const rep = r.repeat ? `<span class="rep">${esc(r.repeat)}</span>` : "";
  if (r.kind === "band") {
    left = `<div class="badge">${esc(r.num)}</div>${stemHtml(r, last)}`;
    right = `<div class="band"><div class="band-h"><span class="band-n">步驟 ${esc(r.num)}</span><code>${esc(r.name)}</code></div><h2>${esc(r.title)}</h2><p>${esc(r.desc)}</p><div class="band-t">${esc(r.time)}</div></div>`;
  } else {
    let node = "";
    if (r.kind === "start" || r.kind === "end") node = `<div class="pill">${esc(r.title)}</div>`;
    else if (r.kind === "dec") node = `<div class="dec">${rep}<svg viewBox="0 0 270 104" preserveAspectRatio="none" aria-hidden="true"><polygon points="135,2 268,52 135,102 2,52"/></svg><div class="dec-t">${r.fn ? `<code>${esc(r.fn)}</code>` : ""}<b>${esc(r.title)}</b></div></div>`;
    else node = `<div class="node">${rep}<code>${esc(r.fn)}</code><b>${esc(r.title)}</b></div>`;
    left = node + stemHtml(r, last);
    right = expHtml(r);
  }
  const id = r.kind === "band" ? ` id="s-${r.step}"` : "";
  body += `<div class="row k-${r.kind}" style="--c:var(--c-${r.step})"${id}><div class="lane">${left}</div><div class="side">${right}</div></div>\n`;
});

const IO = [
  ["frames", "影片 (或影格資料夾)", "plan.json、frames/f00000.png …"],
  ["infer", "plan.json、frames/、VGGT 權重", "batches/bNNN/predictions.pt、batch.json"],
  ["stitch", "plan.json、batches/*/predictions.pt、batch.json", "stitch.json"],
  ["loop", "stitch.json、batches/*/predictions.pt (只讀外參)", "loop/predictions.pt、loop.json"],
  ["export", "stitch.json (有回環時另讀 loop.json)、batches/*/predictions.pt、frames/", "map.ply、trajectory.txt、cameras.json、viewer.html、report.json (有回環時再加 *_loop 與 compare.json)"],
];

const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VGGT-Ω 影片 → 點雲：程式流程圖</title>
<style>
:root {
  color-scheme: light;
  --bg: #f6f5f2; --surface: #ffffff; --ink: #191919; --ink2: #5c5c5c; --line: #e3e1dc; --line2: #b9b6ae; --soft: #efeeea;
  --accent: #1757ac; --accent-bg: #e8f0fb; --ok: #0a7a1b; --no: #b45309;
  --c-frames: #00b894; --c-infer: #f2a600; --c-stitch: #ee7fac; --c-loop: #6a4ce2; --c-export: #008a17; --c-misc: #8a8f98;
  --on-c: #101010;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --bg: #101010; --surface: #191919; --ink: #efefef; --ink2: #9c9c9c; --line: #2e2e2e; --line2: #555; --soft: #222;
    --accent: #6aabf1; --accent-bg: #16263a; --ok: #0aac23; --no: #f0a05a;
    --c-frames: #00a888; --c-infer: #d28e05; --c-stitch: #e24d8b; --c-loop: #9887ef; --c-export: #0aac23; --c-misc: #6b7078;
  }
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; background: var(--bg); color: var(--ink); line-height: 1.7; font-size: 15.5px;
  font-family: "Segoe UI", "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", system-ui, sans-serif; }
code { font-family: "Cascadia Mono", Consolas, "SFMono-Regular", monospace; font-size: .86em; background: var(--soft); padding: .08em .38em; border-radius: 4px; }
a { color: var(--accent); }

header.hero { background: var(--surface); border-bottom: 1px solid var(--line); padding: 44px 0 26px; }
.wrap { max-width: 1240px; margin: 0 auto; padding: 0 24px; }
.eyebrow { color: var(--ink2); font-size: .85rem; letter-spacing: .06em; margin: 0 0 8px; }
h1 { font-size: clamp(1.6rem, 3.6vw, 2.3rem); margin: 0 0 10px; line-height: 1.25; }
.lead0 { color: var(--ink2); max-width: 52em; margin: 0; }

.legend { display: flex; flex-wrap: wrap; gap: 14px 28px; align-items: center; margin-top: 20px; font-size: .86rem; color: var(--ink2); }
.legend .it { display: flex; align-items: center; gap: 8px; }
.lg-node { width: 34px; height: 18px; border: 1.5px solid var(--line2); border-left: 5px solid var(--c-infer); border-radius: 4px; background: var(--surface); }
.lg-pill { width: 34px; height: 18px; border-radius: 999px; background: var(--ink); }
.lg-dec { width: 28px; height: 18px; }
.lg-dec svg { width: 100%; height: 100%; overflow: visible; }
.lg-file { font-family: "Cascadia Mono", Consolas, monospace; font-size: .72rem; border: 1px dashed var(--line2); padding: 0 6px; border-radius: 4px; color: var(--ink); background: var(--bg); }
.lg-rep { font-size: .7rem; background: var(--c-infer); color: var(--on-c); padding: 0 8px; border-radius: 999px; }
.steps { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 14px; font-size: .86rem; }
.steps span { display: inline-flex; align-items: center; gap: 6px; color: var(--ink2); }
.steps i { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }

nav.toc { position: sticky; top: 0; z-index: 20; background: color-mix(in srgb, var(--surface) 92%, transparent); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); }
nav.toc .wrap { display: flex; gap: 4px 18px; overflow-x: auto; padding-top: 9px; padding-bottom: 9px; white-space: nowrap; }
nav.toc a { color: var(--ink2); text-decoration: none; font-size: .86rem; padding: 2px 0; border-bottom: 3px solid transparent; }
nav.toc a:hover, nav.toc a.on { color: var(--ink); border-bottom-color: var(--cc, var(--accent)); }

.flow { max-width: 1240px; margin: 0 auto; padding: 36px 24px 40px; }
.row { display: grid; grid-template-columns: 320px minmax(0, 1fr); column-gap: 44px; scroll-margin-top: 56px; }
.lane { display: flex; flex-direction: column; align-items: center; position: relative; }
.side { min-width: 0; padding-bottom: 22px; }
.row.k-band .side { padding-bottom: 16px; }

/* 左側流程線與箭頭 */
.stem { flex: 1; width: 2px; background: var(--line2); min-height: 34px; margin-bottom: 11px; position: relative; }
.stem::after { content: ""; position: absolute; left: 50%; bottom: -10px; transform: translateX(-50%); border-left: 7px solid transparent; border-right: 7px solid transparent; border-top: 10px solid var(--line2); }
.stem.has-file { min-height: 62px; }
.file { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); background: var(--bg); border: 1px dashed var(--line2); border-radius: 6px; padding: 1px 10px; font-family: "Cascadia Mono", Consolas, monospace; font-size: .72rem; color: var(--ink); white-space: nowrap; }

/* 節點 */
.node, .pill, .dec { width: 270px; position: relative; flex: none; }
.node { background: var(--surface); border: 1.5px solid var(--line2); border-left: 8px solid var(--c); border-radius: 10px; padding: 10px 14px 11px; display: flex; flex-direction: column; gap: 2px; }
.node code { background: none; padding: 0; color: var(--ink2); font-size: .78rem; }
.node b { font-size: .98rem; line-height: 1.4; }
.pill { background: var(--ink); color: var(--bg); border-radius: 999px; padding: 10px 18px; text-align: center; font-weight: 600; font-size: .94rem; line-height: 1.4; }
.dec { height: 104px; }
.dec svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.dec polygon { fill: var(--surface); stroke: var(--c); stroke-width: 2.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.dec-t { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 0 46px; line-height: 1.3; }
.dec-t code { background: none; padding: 0; color: var(--ink2); font-size: .7rem; }
.dec-t b { font-size: .88rem; }
.rep { position: absolute; top: -11px; right: 12px; background: var(--c); color: var(--on-c); font-size: .7rem; font-weight: 600; padding: 0 9px; border-radius: 999px; line-height: 1.6; z-index: 2; }
/* 節點右側的引線，連到說明卡 */
.node::after, .pill::after, .dec::after { content: ""; position: absolute; top: 50%; left: 100%; width: 69px; border-top: 1.5px dashed var(--line2); }

/* 步驟標題列 */
.badge { width: 46px; height: 46px; border-radius: 50%; background: var(--c); color: var(--on-c); font-weight: 700; font-size: 1.05rem; display: flex; align-items: center; justify-content: center; flex: none; box-shadow: 0 0 0 5px var(--bg); position: relative; z-index: 1; }
.band { border: 1px solid var(--line); border-top: 5px solid var(--c); background: var(--surface); border-radius: 12px; padding: 14px 20px 14px; }
.band-h { display: flex; align-items: center; gap: 10px; color: var(--ink2); font-size: .8rem; letter-spacing: .06em; }
.band h2 { margin: 2px 0 2px; font-size: 1.35rem; line-height: 1.3; }
.band p { margin: 0; color: var(--ink2); max-width: 46em; }
.band-t { margin-top: 8px; font-size: .84rem; color: var(--ink); }

/* 說明卡 */
.exp { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 16px 20px 14px; border-top: 4px solid var(--c); }
.exp .lead { margin: 0 0 6px; font-size: 1rem; }
.lab { font-size: .72rem; letter-spacing: .1em; color: var(--ink2); font-weight: 700; margin: 14px 0 6px; }
.tw { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; }
table.params { border-collapse: collapse; width: 100%; font-size: .85rem; }
table.params td { padding: 5px 11px; border-bottom: 1px solid var(--line); vertical-align: top; }
table.params tr:last-child td { border-bottom: 0; }
td.pn { font-family: "Cascadia Mono", Consolas, monospace; font-size: .8rem; white-space: nowrap; color: var(--ink); background: var(--soft); }
td.pv { font-family: "Cascadia Mono", Consolas, monospace; font-size: .8rem; white-space: nowrap; }
pre.math { margin: 0; background: var(--soft); border-radius: 8px; padding: 10px 14px; font-size: .8rem; line-height: 1.7; overflow-x: auto; font-family: "Cascadia Mono", Consolas, "SFMono-Regular", monospace; }
ul.pts { margin: 0; padding-left: 1.2em; }
ul.pts li { margin: 3px 0; font-size: .92rem; }
.real { margin-top: 12px; border-left: 4px solid var(--c); background: var(--soft); padding: 7px 13px; border-radius: 0 8px 8px 0; font-size: .88rem; }
.real b { margin-right: 10px; font-size: .74rem; letter-spacing: .1em; color: var(--ink2); }
.refs { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: .75rem; color: var(--ink2); align-items: center; }
.refs > span:first-child { letter-spacing: .1em; font-weight: 700; }
.ref { font-family: "Cascadia Mono", Consolas, monospace; }
.ref b { color: var(--ink); font-weight: 600; margin-left: 4px; }

.brs { display: grid; gap: 6px; margin: 6px 0 4px; }
.br { display: flex; gap: 10px; align-items: flex-start; font-size: .92rem; }
.br > div { padding-top: 1px; }
.tag { flex: none; min-width: 34px; text-align: center; font-weight: 700; font-size: .8rem; border-radius: 999px; padding: 0 8px; border: 1.5px solid; line-height: 1.7; }
.tag.yes { color: var(--ok); border-color: var(--ok); }
.tag.no { color: var(--no); border-color: var(--no); border-style: dashed; }

/* 批次小圖 */
.vis { margin: 8px 0 4px; }
.bt { font-size: .75rem; color: var(--ink2); max-width: 520px; }
.bt-h, .bt-r { display: grid; grid-template-columns: 46px repeat(10, 1fr); gap: 3px; align-items: center; }
.bt-h { margin-bottom: 3px; text-align: center; }
.bt-h::before { content: ""; }
.bt-r { margin: 3px 0; }
.bt-r i { font-style: normal; text-align: right; padding-right: 6px; }
.bt-r span { height: 17px; border-radius: 3px; background: var(--soft); }
.bt-r span.in { background: color-mix(in srgb, var(--c-frames) 35%, var(--surface)); border: 1px solid var(--c-frames); }
.bt-r span.sh { background: color-mix(in srgb, var(--c-infer) 55%, var(--surface)); border: 1px solid var(--c-infer); }
.bt-n { margin-top: 6px; }
/* 位姿圖小圖 */
.gv { width: 100%; max-width: 460px; height: auto; display: block; overflow: visible; }
.gv .ge { stroke: var(--line2); stroke-width: 2.5; }
.gv .gl { fill: none; stroke: var(--c-loop); stroke-width: 3; stroke-dasharray: 6 4; }
.gv .gn { fill: var(--surface); stroke: var(--ink2); stroke-width: 2; }
.gv .gn.fix { fill: var(--ink); }
.gv .gn.fix + .gnt { fill: var(--bg); }
.gv .gnt { font-size: 11px; fill: var(--ink); font-weight: 600; }
.gv .gt { font-size: 11px; fill: var(--ink2); }
.gv .gtl { fill: var(--ink); font-weight: 600; }

.io { max-width: 1240px; margin: 0 auto; padding: 0 24px 60px; }
.io h2 { font-size: 1.3rem; margin: 10px 0 10px; }
.io table { border-collapse: collapse; width: 100%; min-width: 560px; font-size: .88rem; background: var(--surface); }
.io th, .io td { text-align: left; padding: 8px 14px; border-bottom: 1px solid var(--line); vertical-align: top; }
.io th { background: var(--soft); font-size: .78rem; color: var(--ink2); }
.io tr:last-child td { border-bottom: 0; }
.io td:first-child { white-space: nowrap; font-weight: 600; }
.io td:first-child i { display: inline-block; width: 11px; height: 11px; border-radius: 3px; margin-right: 8px; vertical-align: -1px; }
footer { border-top: 1px solid var(--line); color: var(--ink2); font-size: .84rem; padding: 22px 0 50px; }

@media (max-width: 980px) {
  .row { grid-template-columns: 1fr; }
  .lane { margin-bottom: 4px; }
  .node::after, .pill::after, .dec::after { display: none; }
  .stem { min-height: 26px; }
  .stem.has-file { min-height: 50px; }
  .side { padding-bottom: 12px; }
}
</style>
</head>
<body>
<header class="hero"><div class="wrap">
  <p class="eyebrow">VGGT-Ω · Jetson Orin NX · vggt_pipeline.py (${srcLines} 行)</p>
  <h1>影片 → 點雲：程式流程圖</h1>
  <p class="lead0">從上往下依序執行。左邊是流程 (節點、判斷、每一步寫出的檔案)，右邊是該步驟用到的參數、計算方式、判斷條件，以及兩支實測影片的數字。原始碼行號是產生這份流程圖當時的行號。</p>
  <div class="legend">
    <span class="it"><span class="lg-pill"></span>起訖</span>
    <span class="it"><span class="lg-node"></span>處理 (函式名稱＋做什麼)</span>
    <span class="it"><span class="lg-dec"><svg viewBox="0 0 28 18"><polygon points="14,1 27,9 14,17 1,9" fill="var(--surface)" stroke="var(--c-infer)" stroke-width="2"/></svg></span>判斷 (是 / 否)</span>
    <span class="it"><span class="lg-file">plan.json</span>這一步寫出的檔案</span>
    <span class="it"><span class="lg-rep">↻ 對每一批</span>重複執行</span>
  </div>
  <div class="steps">${[["frames", "frames 抽影格"], ["infer", "infer 推論"], ["stitch", "stitch 串接"], ["loop", "loop 回環 (選用)"], ["export", "export 輸出"], ["misc", "共通 / 輸入輸出"]].map(([k, t]) => `<span><i style="background:var(--c-${k})"></i>${t}</span>`).join("")}</div>
</div></header>

<nav class="toc"><div class="wrap">${STEP_NAV.map(([k, t]) => `<a href="#s-${k}" style="--cc:var(--c-${k})">${t}</a>`).join("")}<a href="#io">檔案流向</a></div></nav>

<main class="flow">
${body}
</main>

<section class="io" id="io">
  <h2>各步驟讀寫的檔案</h2>
  <div class="tw"><table>
    <tr><th>步驟</th><th>讀</th><th>寫</th></tr>
    ${IO.map(([k, a, b]) => `<tr><td><i style="background:var(--c-${k})"></i>${k}</td><td>${a}</td><td>${b}</td></tr>`).join("")}
  </table></div>
</section>

<footer><div class="wrap">VGGT-Ω 影片 → 點雲 程式流程圖。實測數字取自 runs/IMG_8875_final 與 runs/IMG_8877 (Jetson Orin NX)，各步驟耗時取自第一次完整執行。重新產生：<code>node report/build_flowchart.js</code></div></footer>

<script>
(function () {
  var links = [].slice.call(document.querySelectorAll("nav.toc a[href^='#s-']"));
  var secs = links.map(function (a) { return document.querySelector(a.getAttribute("href")); });
  function spy() {
    var y = window.scrollY + 120, cur = -1;
    secs.forEach(function (s, i) { if (s && s.offsetTop <= y) cur = i; });
    links.forEach(function (a, i) { a.classList.toggle("on", i === cur); });
  }
  window.addEventListener("scroll", spy, { passive: true }); spy();
})();
</script>
</body>
</html>
`;

const out = path.join(ROOT, "VGGT_pipeline_flowchart.html");
fs.writeFileSync(out, html);
console.log("wrote", out, (html.length / 1024).toFixed(0) + " KB,", rows.length, "rows");
