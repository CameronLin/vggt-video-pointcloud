// 產生 ../VGGT_shared_frame_explained.html (單一檔案：樣板 + 資料 + 照片內嵌)。
// 數字來自 runs/ 的 JSON，行號從 vggt_pipeline.py 掃描。用法：node report/build_shared_frame.js
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const rd = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
const SRC = fs.readFileSync(path.join(ROOT, "vggt_pipeline.py"), "utf8").split("\n");
const lineOf = (pat) => { const re = new RegExp(pat); const i = SRC.findIndex((l) => re.test(l)); if (i < 0) throw new Error("原始碼找不到：" + pat); return i + 1; };

function video(dir, name) {
  const rep = rd(dir + "/report.json"), cam = rd(dir + "/cameras.json");
  const c = cam.find((x) => x.frame === 2) || cam[0];
  return {
    name, frames: rep.frames, batches: rep.batches,
    intr: { fx: c.fx, fy: c.fy, cx: c.cx, cy: c.cy, W: Math.round(c.cx * 2), H: Math.round(c.cy * 2) },
    links: rep.links.map((l) => ({ link: l.link, from_batch: l.from_batch, to_batch: l.to_batch, shared_frames: l.shared_frames, pixels_passed_filter: l.pixels_passed_filter, samples: l.samples, scale: l.scale, rotation_deg: l.rotation_deg, translation_norm: l.translation_norm, residual_pct: l.residual_pct })),
    summary: { med: rep.summary.residual_pct_median, max: rep.summary.residual_pct_max },
  };
}
const v1 = video("runs/IMG_8875_final", "IMG_8875"), v2 = video("runs/IMG_8877", "IMG_8877");

// 解析度比較 (同一支影片 IMG_8875 的四個版本，加上 IMG_8877 的最終設定)；推論時間取自各自的 report.json
const runDef = [
  ["512／每批 6 張 (第一版)", "runs/IMG_8875"], ["640／每批 5 張", "runs/IMG_8875_res640"], ["768／每批 4 張", "runs/IMG_8875_res768"],
  ["768／每批 4 張，體素 0.001 (預設)", "runs/IMG_8875_final"], ["IMG_8877：768／每批 4 張 (預設)", "runs/IMG_8877"],
];
const runs = runDef.map(([name, dir]) => {
  const rep = rd(dir + "/report.json"), cam = rd(dir + "/cameras.json")[0], w = Math.round(cam.cx * 2), h = Math.round(cam.cy * 2);
  return { name, res: rep.params.res, w, h, px: w * h, batches: rep.batches, points: rep.summary.points_final, resMed: rep.summary.residual_pct_median, resMax: rep.summary.residual_pct_max, infer: (rep.timings_sec && rep.timings_sec.infer) || null };
});

// 資料與頁面敘述對不上就中止 (頁面裡寫了「768」「2 張共用影格」「第 1 個連接 …」等固定敘述)
const assert = (c, m) => { if (!c) throw new Error("資料與敘述不符：" + m); };
assert(runs[3].res === 768 && runs[4].res === 768 && runs[0].res === 512 && runs[1].res === 640, "解析度");
assert(runs[3].px === 331776 && runs[4].px === 331776, "768 的像素數");
assert(v1.links[0].shared_frames.length === 2 && v1.links[0].samples === 30000, "共用影格數與抽樣數");
assert(v1.intr.W === 432 && v1.intr.H === 768, "IMG_8875 的輸入影像大小");

const DATA = {
  img: "data:image/jpeg;base64," + fs.readFileSync(path.join(__dirname, "img", "v1_frame2.jpg")).toString("base64"),
  v1, v2, runs,
  refs: { plan_batches: lineOf("^def plan_batches\\("), world_points: lineOf("^def world_points\\("), link: lineOf("^def link\\("), umeyama: lineOf("^def umeyama\\("), sim3_robust: lineOf("^def sim3_robust\\("), s3_comp: lineOf("^def s3_comp\\("), stitch_stage: lineOf("^def stitch_stage\\(") },
};

const tpl = fs.readFileSync(path.join(__dirname, "shared_frame_template.html.in"), "utf8");
if (tpl.split("/*__DATA__*/null").length !== 2) throw new Error("樣板裡的資料佔位符號必須剛好出現一次");
const out = path.join(ROOT, "VGGT_shared_frame_explained.html");
fs.writeFileSync(out, tpl.replace("/*__DATA__*/null", () => JSON.stringify(DATA)));
console.log("wrote", out, (fs.statSync(out).size / 1024).toFixed(0) + " KB");
