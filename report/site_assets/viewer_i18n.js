// 注入每個 viewer：?lang=en（或瀏覽器語言不是中文）時，把介面文字翻成英文。
// 做法：整句比對 → regex 處理動態字串 → 子字串取代長句；用 MutationObserver 處理之後才出現的文字。
// 比對前先把全形標點換成半形，所以下面的 key 一律寫半形標點。
(function () {
  "use strict";
  var q = new URLSearchParams(location.search), lang = q.get("lang");
  if (!lang) { try { lang = localStorage.getItem("lang"); } catch (e) {} }
  if (!lang) lang = /^zh/i.test(navigator.language || "") ? "zh" : "en";
  if (lang !== "en") return;
  var NAMES = [["人視角", "Hand-held"], ["X3 地面", "X3 floor"], ["X3 桌面", "X3 desk"]];
  var EXACT = { "播放": "Playback", "顯示": "Display", "串接品質": "Stitching quality", "循環": "Loop", "點雲": "Points", "軌跡": "Path", "視錐": "Frustum",
    "只看目前影格": "Current frame only", "依批次上色": "Color by batch", "自動旋轉": "Auto-rotate", "點大小": "Point size", "預設視角": "Default view",
    "俯視": "Top view", "拉遠": "Zoom out", "連接": "Link", "尺度": "Scale", "殘差": "Residual", "▶ 播放動畫": "▶ Play animation", "▶ 播放": "▶ Play", "⏸ 暫停": "⏸ Pause",
    "路徑重演": "Path replay", "結束重演": "Exit replay", "原影片影格": "Source video frame" };
  var DYN = [
    [/點雲:(.*)$/, function (m, a) { a = a.replace("(回環最佳化)", " (loop-closure optimized)"); NAMES.forEach(function (n) { a = a.replace(n[0], n[1]); }); return "Point cloud: " + a; }],
    [/影格 (\d+) \/ (\d+) · 第 (\d+) \/ (\d+) 批 · ([\d.]+) 秒/, "Frame $1 / $2 · Batch $3 / $4 · $5 s"],
    [/([\d,]+) 張影格 · (\d+) 批 · 點雲 ([\d,]+) 點\(此頁顯示 ([\d,]+) 點\)/, "$1 frames · $2 batches · $3 points ($4 shown on this page)"],
    [/每批 (\d+) 張,重疊 (\d+) 張,解析度 (\d+)px/, "$1 frames per batch · overlap $2 · resolution $3px"],
    [/每批 (\d+) 張、重疊 (\d+) 張、解析度 (\d+)px/, "$1 frames per batch · overlap $2 · resolution $3px"],
    [/連接殘差最大 ([\d.]+)%/, "Max link residual $1%"],
    [/(\d+) 個連接有警告/, "$1 link(s) with warnings"],
    [/第 (\d+) → (\d+) 批/, "Batch $1 → $2"],
    [/頁面程式發生錯誤:/, "Page script error: "]];
  var SUB = [
    ["VGGT-Ω 共用影格串接 · 沒有使用 ground truth · 座標單位是 VGGT 的任意單位(不是公尺) · 拖曳旋轉、滾輪縮放、右鍵平移", "VGGT-Ω shared-frame stitching · no ground truth used · units are VGGT's arbitrary units (not meters) · drag to rotate, scroll to zoom, right-drag to pan"],
    ["點雲隨影格累積出現,軌跡與視錐逐步延伸。", "Points accumulate as frames advance; the path and camera frustum extend step by step."],
    ["殘差 = 共用影格的對應點在串接後的誤差中位數,佔點雲分散範圍的比例。沒有真值,所以只能用這種內部指標檢查。", "Residual = median error of corresponding points in the shared frames after stitching, as a % of the point cloud's extent. There is no ground truth, so only internal metrics like this can be checked."],
    ["拖曳旋轉 · 滾輪縮放 · 右鍵平移", "Drag to rotate · scroll to zoom · right-drag to pan"],
    ["目前影格的相機視錐", "Current-frame camera frustum"], ["估計的相機軌跡", "Estimated camera path"],
    ["這個瀏覽器無法啟用 WebGL。", "This browser cannot enable WebGL."],
    ["只有 1 批,沒有連接", "Only 1 batch, no links"], ["沒有警告", "no warnings"], ["VGGT-Ω 點雲檢視器", "VGGT-Ω Point Cloud Viewer"]];
  var CJK = /[㐀-鿿]/;
  function norm(s) { return s.replace(/，/g, ",").replace(/（/g, "(").replace(/）/g, ")").replace(/：/g, ":").replace(/ /g, " "); }
  function tr(s) {
    if (!CJK.test(s)) return s;
    var lead = s.match(/^\s*/)[0], trail = s.match(/\s*$/)[0], core = norm(s.trim());
    if (EXACT[core]) return lead + EXACT[core] + trail;
    var i; for (i = 0; i < DYN.length; i++) core = core.replace(DYN[i][0], DYN[i][1]);
    for (i = 0; i < SUB.length; i++) core = core.split(SUB[i][0]).join(SUB[i][1]);
    return lead + core + trail;
  }
  function walk(n) {
    if (n.nodeType === 3) { var p = n.parentNode && n.parentNode.nodeName; if (p === "SCRIPT" || p === "STYLE") return;
      var v = n.nodeValue, t = tr(v); if (t !== v) n.nodeValue = t; return; }
    if (n.nodeType !== 1 || n.nodeName === "SCRIPT" || n.nodeName === "STYLE") return;
    if (n.alt && CJK.test(n.alt)) n.alt = "Current frame";
    for (var c = n.firstChild; c; c = c.nextSibling) walk(c);
  }
  document.documentElement.lang = "en";
  document.title = tr(document.title);
  walk(document.body);
  new MutationObserver(function (ms) { ms.forEach(function (m) { if (m.type === "characterData") walk(m.target); else m.addedNodes.forEach(walk); }); })
    .observe(document.body, { childList: true, characterData: true, subtree: true });
})();
