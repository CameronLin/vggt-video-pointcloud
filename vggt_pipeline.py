#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""vggt_pipeline.py：影片 → VGGT-Omega → 共用影格串接 → 點雲 (.ply) 與互動檢視器 (.html)

整個流程完全不使用 ground truth、Kinect 深度，或任何資料集的參考資訊。
唯一讀取的外部資源是 VGGT-Omega 的程式碼與權重 (唯讀，路徑見 --vggt-root)。

四個步驟 (可用 --steps 單獨執行，已完成的結果會直接沿用)：
  frames   從影片抽影格 (或讀取一個影像資料夾)，規劃批次          → plan.json、frames/
  infer    VGGT-Omega 逐批推論 (模型只載入一次)                    → batches/b000/predictions.pt ...
  stitch   相鄰批次用「共用影格」求 Sim(3)，逐批串接                → stitch.json
  loop     (選用，--loop) 找出走回起點的影格，另跑一批把兩端接起來，位姿圖最佳化 → loop.json、map_loop.ply ...
  export   各批轉到同一座標系、融合點雲、輸出成品                  → map.ply、trajectory.txt、viewer.html ...

共用影格法：相鄰兩批刻意包含同樣的幾張影像。同一張影像在兩批各算一次，同一個像素就是同一個實體點，
因此每個像素都有現成的 3D 對應，不需要特徵匹配；再用穩健的 Umeyama 求出兩批之間的 s、R、t。

座標系：以第 1 批為基準，單位是 VGGT 的任意單位 (不是公尺)。預設把 OpenCV 的 y 向下翻成 y 向上 (--no-flip 可關閉)。
"""
# ---------------------------------------------------------------- 閱讀指南 (給第一次看這份程式的人)
# 檔案由上而下的順序 = 資料流動的順序：
#   固定設定 → 小工具 → 步驟 1 (frames) → 步驟 2 (infer) → 步驟 3 (stitch)
#   → 步驟 3b (loop) → 步驟 4 (export) → main
# 每個步驟都把結果存在 --out 資料夾裡，下一步再從磁碟讀，所以可以單獨重跑任何一步：
#   plan.json                                  影格清單與批次規劃 (步驟 1 寫)
#   frames/f00000.png ...                      抽出的影格
#   batches/b000/predictions.pt、batch.json    每批 VGGT 的原始輸出 (步驟 2 寫；.pt 是中間檔，不是成品)
#   stitch.json                                每批的 Sim(3) 與每個連接的品質 (步驟 3 寫)
#   loop/、loop.json                           回環批次與最佳化後的 Sim(3) (步驟 3b 寫，選用)
#   map.ply、viewer.html、trajectory.txt ...   最終成品 (步驟 4 寫)；有回環的版本檔名多一個 _loop
# 幾個貫穿全檔的概念：
#   批次 (batch)  VGGT 一次只放得下幾張影像，所以把影格切成好幾批。
#                 每批的 3D 座標系是各自獨立的，原點大約在該批第 1 張影像的相機，
#                 單位也是 VGGT 自己決定的任意單位 (不是公尺)。
#   共用影格      相鄰兩批刻意包含同樣的幾張影像，是把兩批接起來的依據 (見 link())。
#   Sim(3)        相似變換 (s, R, t)：x' = s·R·x + t。
#                 s = 縮放、R = 3×3 旋轉矩陣、t = 平移，共 7 個自由度。
#                 S[i] = 把「第 i 批的座標」換算到「第 1 批座標系」的 Sim(3)；
#                 S[0] 是單位轉換 (什麼都不變)。
#   外參 E        VGGT 輸出的 3×4 矩陣 [R | t]，把「批次座標」轉成「相機座標」(世界 → 相機)。
#   內參 K        3×3 矩陣，含焦距與主點，用來把像素 (u, v) 加上深度還原成 3D 點。
# 閱讀建議：先看 main() 了解整體流程，再依序看各步驟；最核心的是 link() 與 sim3_robust() (共用影格串接)。
from __future__ import annotations

# 標準函式庫
import argparse  # 解析命令列參數
import base64  # 把二進位資料轉成文字 (放進 HTML 檢視器)
import datetime as dt  # 時間戳記
import gc  # 主動回收記憶體
import hashlib  # 計算權重檔的 SHA-256
import io  # 在記憶體裡暫存圖片 (做縮圖)
import json  # 讀寫 JSON 檔
import os  # 檔案與系統操作
import pathlib  # 路徑處理
import re  # 正規表示式 (檔名自然排序用)
import sys  # 系統相關 (模組搜尋路徑、結束碼)
import threading  # 背景執行緒 (MemoryGuard 監看記憶體)
import time  # 計時

# 第三方套件：cv2 = OpenCV (讀影片、影像處理)；numpy = 陣列運算；torch = PyTorch (模型與 GPU)；PIL
# = 讀圖與縮圖
import cv2
import numpy as np
import torch
from PIL import Image

# 這個檔案所在的資料夾；用來找 viewer_template.html.in 與 assets/
HERE = pathlib.Path(__file__).resolve().parent

# ---------------------------------------------------------------- 固定設定
# VGGT-Omega 的程式碼與權重放在哪裡 (唯讀)。可用環境變數 VGGT_ROOT 或 --vggt-root 改
DEFAULT_VGGT_ROOT = os.environ.get("VGGT_ROOT", "/mnt/vggt-data/pycuvslam-test/20261107-190235-vggt-omega")
# 權重檔相對於上面那個資料夾的位置
CHECKPOINT_REL = "checkpoints/vggt_omega_1b_512.pt"
# 權重檔的 SHA-256 校驗碼 (加 --verify-weights 才會核對，確認檔案沒壞)
CHECKPOINT_SHA256 = "c02da418b18bb01d0392598d3f6147366bcde1bb70fd08a5e3bf7925b0667934"
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".bmp"}  # --frames-dir 接受的影像副檔名
# ---- 串接 (共用影格法) 用的參數
SAMPLES_PER_FRAME = 15000          # 每張共用影格最多抽幾個像素來求 Sim(3)
ROBUST_ITERS = 6                   # 穩健擬合的輪數
ROBUST_KEEP = 0.8                  # 每輪保留誤差最小的比例
WARN_RESIDUAL_PCT = 10.0           # 連接殘差超過這個百分比就警告 (初步門檻，尚未用資料驗證)
WARN_SCALE_RANGE = (0.5, 2.0)      # 批間尺度超出這個範圍就警告
# ---- 保護與流程設定
MIN_MEM_AVAILABLE_MB = 600         # 推論前可用記憶體低於這個值就中止，避免 Jetson 當機
STEPS = ["frames", "infer", "stitch", "loop", "export"]  # 所有步驟的名稱，執行順序固定
# ---- 回環最佳化用的參數
LOOP_MAX_DIST_STEPS = 2.5          # 回環候選：兩台相機最多相距幾個「相機平均步長」
LOOP_MAX_ANGLE_DEG = 60.0          # 回環候選：兩台相機的視線方向最多差幾度
LOOP_MAX_RESIDUAL_PCT = 15.0       # 回環連接的殘差超過這個百分比就放棄 (比一般連接的警告門檻寬鬆)
# 位姿圖的 sigma = 對各種誤差的「容許量」。愈小 = 愈相信這條連接，最佳化時愈不願意改動它
SIGMA_SEQ = (0.02, 0.02, 0.03)     # 位姿圖：相鄰批次連接的容許誤差 (旋轉 rad、log 尺度、平移 = 倍數 × 典型平移量)，愈小愈被信任
SIGMA_LOOP = (0.03, 0.03, 0.045)   # 位姿圖：回環連接，放寬為 1.5 倍
DEFAULT_RES, DEFAULT_BATCH, DEFAULT_OVERLAP = 768, 4, 2   # 新規劃時的預設值。IMG_8875 的比較：768/4 的細節最清楚；512/6 較快 (見 README)

T0 = time.time()  # 程式啟動時間；log() 用它顯示「已經過幾秒」


def log(msg: str) -> None:
    # 每行訊息前面加上「程式已執行幾秒」；flush=True 讓訊息立刻顯示 (不被緩衝)，長時間執行時才看得到進度
    print("[%7.1fs] %s" % (time.time() - T0, msg), flush=True)


# json.dumps 不認得 numpy 的數字與陣列，這裡手動轉成 Python 內建型別；其他不認得的東西轉成字串
def _json_default(o):
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return float(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    return str(o)


def write_json(path, obj) -> None:
    """先寫暫存檔再替換，避免寫到一半被中斷留下壞檔。"""
    path = pathlib.Path(path)
    # 暫存檔名：例如 plan.json → plan.json.tmp
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1, default=_json_default), encoding="utf-8")
    # 替換是一步完成的：讀的人要嘛看到舊檔，要嘛看到完整的新檔，不會看到寫到一半的檔案
    os.replace(tmp, path)


def read_json(path):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


def meminfo_mb() -> dict:
    """/proc/meminfo 的 MemAvailable 與已用 swap (MB)。"""
    v = {}
    # /proc/meminfo 每行的格式是「名稱:  數值 kB」
    for line in pathlib.Path("/proc/meminfo").read_text().splitlines():
        k, rest = line.split(":", 1)
        if k in ("MemAvailable", "SwapTotal", "SwapFree"):
            v[k] = int(rest.split()[0]) / 1024.0  # kB → MB
    # avail = 還能使用的記憶體；swap_used = 已經用掉的交換空間。Jetson 的 CPU 與 GPU 共用這 8 GB，swap
    # 暴增通常代表快撐不住了
    return {"avail": v.get("MemAvailable", float("inf")), "swap_used": v.get("SwapTotal", 0.0) - v.get("SwapFree", 0.0)}


# 記憶體「看門狗」：推論時另開一個執行緒，每 0.2 秒檢查一次記憶體。用法：with MemoryGuard() as guard:
# ...  (結束後 guard.low = 期間見過的最低可用記憶體)
class MemoryGuard:
    """推論期間每 0.2 秒檢查一次記憶體。可用記憶體過低、或 swap 比開始時暴增，就直接結束程式 (結束碼 3)，
    避免 Jetson 整台卡死。已完成的批次不受影響，之後可以續跑。"""

    def __init__(self, min_avail_mb: float = 450.0, max_swap_delta_mb: float = 300.0):
        self.min_avail, self.max_swap = min_avail_mb, max_swap_delta_mb
        self.stop = threading.Event()  # 用來通知監看執行緒「可以結束了」
        self.low = float("inf")  # 監看期間見過的最低可用記憶體 (會記進 batch.json)

    def __enter__(self):
        self.base = meminfo_mb()["swap_used"]  # 開始時的 swap 用量；之後比較「增加了多少」
        self.thread = threading.Thread(target=self._run, daemon=True)  # daemon=True：主程式結束時，這個執行緒會跟著結束
        self.thread.start()
        return self

    def _run(self):
        # wait(0.2) 等 0.2 秒；等待期間如果 stop 被設定就提早回傳 True，離開迴圈
        while not self.stop.wait(0.2):
            m = meminfo_mb()
            self.low = min(self.low, m["avail"])
            # 條件：可用記憶體低於門檻，或 swap 比開始時多用了超過 max_swap
            if m["avail"] < self.min_avail or m["swap_used"] - self.base > self.max_swap:
                print("\n記憶體不足 (可用 %.0f MB，swap 增加 %.0f MB)，為避免當機直接結束。請降低 --res 或 --batch 後續跑。"
                      % (m["avail"], m["swap_used"] - self.base), flush=True)
                # os._exit 會立刻終止整個程式 (不做清理、不等其他執行緒)。因為記憶體不足時，
                # 正常的結束流程本身也可能卡死整台機器。結束碼 3 = 記憶體不足
                os._exit(3)

    # 離開 with 區塊時：通知監看執行緒停止，並等它收尾
    def __exit__(self, *exc):
        self.stop.set()
        self.thread.join(timeout=1)
        return False  # False = 不吞掉 with 區塊裡發生的例外


# 只回傳 MemAvailable 一個數字 (每批推論開始前的檢查用)
def mem_available_mb() -> float:
    for line in pathlib.Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable"):
            return int(line.split()[1]) / 1024.0
    return float("inf")


def batch_dir(run: pathlib.Path, b: int) -> pathlib.Path:
    # 例如 batch_dir(run, 3) → run/batches/b003
    return run / "batches" / ("b%03d" % b)


# ================================================================ 步驟 1：抽影格與規劃批次
# 等比例縮小到最長邊 ≤ long_side，原本就比較小就不放大。INTER_AREA 是縮小影像時畫質最好的插值方式
def _resize_long(img, long_side: int):
    h, w = img.shape[:2]
    scale = long_side / float(max(h, w))
    if scale >= 1.0:
        return img
    return cv2.resize(img, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)


def _sharpness(img) -> float:
    """影像清晰度：拉普拉斯變異數，愈大愈清楚 (手持影片的動態模糊會讓它變小)。"""
    # 步驟：轉灰階 → 拉普拉斯 (二階微分，邊緣處數值大) → 取變異數。影像越清楚、邊緣越銳利，變異數越大
    return float(cv2.Laplacian(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())


def extract_frames(video, frames_dir, stride, t_start, t_end, max_frames, sharp_window, long_side):
    """依時間間隔從影片取影格。循序解碼，只對目標時間附近的影格做色彩轉換。

    stride        相鄰影格的時間間隔 (秒)
    sharp_window  在每個目標時間前後這麼多秒內挑最清楚的一張；0 = 直接取最接近的一張
    long_side     存檔前把影格縮到最長邊 (像素)，VGGT 之後還會再縮到 --res
    """
    # 開啟影片 (OpenCV 內部用 FFmpeg 解碼)
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError("無法開啟影片：%s" % video)
    if hasattr(cv2, "CAP_PROP_ORIENTATION_AUTO"):
        cap.set(cv2.CAP_PROP_ORIENTATION_AUTO, 1)          # 依檔案內的旋轉資訊自動轉正 (手機直拍)
    # 讀影片的每秒張數；讀不到 (或不合理) 就假設 30
    fps = cap.get(cv2.CAP_PROP_FPS)
    fps = fps if fps and fps > 1 else 30.0
    # info：影片本身的資訊，最後寫進 plan.json
    info = {"path": str(video), "fps": fps, "frame_count": int(cap.get(cv2.CAP_PROP_FRAME_COUNT)),
            "reported_width": int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), "reported_height": int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))}
    log("影片：%.2f fps，%d 張，回報大小 %dx%d" % (fps, info["frame_count"], info["reported_width"], info["reported_height"]))

    frames_dir.mkdir(parents=True, exist_ok=True)
    win = max(sharp_window, 0.55 / fps)        # 至少要涵蓋半個影格間隔，才一定有候選影格
    # 狀態變數：picked = 已存檔的影格
    # best = 目前這個目標時間附近分數最高的候選 (分數, 時間, 原始序號, 影像)
    picked, best = [], None
    # k = 第幾個目標時間；target = 目前的目標時間 (秒) = 起點 + k × 間隔；done = 是否已取夠
    k, target, done = 0, t_start, False
    # src = 已解碼到第幾張 (從 0 起算)；t_first = 第一張的時間戳記 (用來把時間歸零)；last_t =
    # 前一張的時間；shown = 是否已印過解碼後的大小
    src, t_first, last_t, shown = -1, None, -1.0, False
    report_at = time.time()  # 每 10 秒印一次進度

    def flush():
        """結算目前這個目標時間：存下最好的候選，並把目標往後移一個間隔。"""
        # nonlocal：要修改外層函式 extract_frames 裡的變數
        nonlocal best, k, target, done
        # 有候選：把最好的一張存成 f00000.png、f00001.png ... 並記進 picked
        if best is not None:
            score, t, s, img = best
            idx = len(picked)
            path = frames_dir / ("f%05d.png" % idx)
            cv2.imwrite(str(path), img)
            picked.append({"index": idx, "time": round(t, 4), "target": round(target, 4), "src_frame": s, "path": str(path),
                           "sharpness": None if sharp_window <= 0 else round(score, 2)})
            best = None
        # 換下一個目標時間
        k += 1
        target = t_start + k * stride
        # 已取夠 --max-frames 張就結束
        if max_frames and len(picked) >= max_frames:
            done = True

    # 主迴圈：一張一張往下解碼，但只有靠近目標時間的影格才取出彩色影像 (解碼最花時間，色彩轉換可以省)
    while not done:
        if not cap.grab():                                   # 解碼一張 (不做色彩轉換)
            break
        src += 1
        # 這一張的時間戳記 (毫秒 → 秒)
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        if t_first is None:
            t_first = t
        # 讓第一張的時間從 0 開始
        t -= t_first
        if not t > last_t:                                   # 時間戳記異常時，改用「前一張 + 一個影格間隔」
            t = last_t + 1.0 / fps if last_t >= 0 else 0.0
        last_t = t
        # 超過 --end-sec 就停止
        if t_end is not None and t > t_end + win:
            break
        while t > target + win and not done:                 # 已經過了目標時間，結算它
            flush()
        if done:
            break
        # 這一張落在目標時間附近 (±win 秒) → 它是候選
        if abs(t - target) <= win:
            ok, img = cap.retrieve()                         # 只有候選影格才取出彩色影像
            if ok:
                small = _resize_long(img, long_side)
                if not shown:
                    log("第一張解碼後大小 %dx%d (縮到 %dx%d 存檔)" % (img.shape[1], img.shape[0], small.shape[1], small.shape[0]))
                    info["decoded_width"], info["decoded_height"] = int(img.shape[1]), int(img.shape[0])
                    shown = True
                # 評分：要挑清楚的 (--sharp-window > 0) 就用清晰度；否則用「離目標時間越近越好」(取負的時間差，
                # 分數大者勝)
                score = _sharpness(small) if sharp_window > 0 else -abs(t - target)
                # 只保留目前分數最高的候選
                if best is None or score > best[0]:
                    best = (score, t, src, small)
        if time.time() - report_at > 10:
            log("解碼中… 已讀 %d 張 (%.1f 秒處)，已取 %d 張影格" % (src + 1, t, len(picked)))
            report_at = time.time()
    # 影片結束時，最後一個目標時間如果還有候選，也要存下來
    if not done and best is not None:
        flush()
    cap.release()
    # 一張都沒有解碼出來 (iPhone 的 HEVC 影片常見這個問題)
    if src < 0:
        raise RuntimeError("影片一張都解碼不出來。iPhone 的 HEVC 影片常見此問題，請先轉成 H.264，"
                           "例如在電腦上執行：ffmpeg -i 輸入.mov -c:v libx264 -crf 18 輸出.mp4")
    # 補上解碼統計 (寫進 plan.json)
    info["decoded_frames"] = src + 1
    info["duration_sec"] = round(last_t, 3)
    if len(picked) < 2:
        raise RuntimeError("只取到 %d 張影格，請檢查 --stride-sec / --start-sec / --end-sec" % len(picked))
    return picked, info


# 自然排序用：把檔名切成「文字、數字」交錯的清單，數字當整數比較，所以 f2.png 會排在 f10.png 前面
# (一般字串排序會相反)
def _natural_key(p: pathlib.Path):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", p.name)]


def frames_from_dir(folder, stride):
    """直接使用一個影像資料夾 (已抽好的影格)；時間以「序號 × stride」代替。"""
    files = sorted([p for p in pathlib.Path(folder).iterdir() if p.suffix.lower() in IMAGE_EXT], key=_natural_key)
    if len(files) < 2:
        raise RuntimeError("資料夾裡至少要有 2 張影像：%s" % folder)
    return ([{"index": i, "time": round(i * stride, 4), "target": round(i * stride, 4), "src_frame": i, "path": str(p.resolve()), "sharpness": None}
             for i, p in enumerate(files)], {"frames_dir": str(pathlib.Path(folder).resolve())})


def plan_batches(n: int, size: int, overlap: int):
    """切批次：每批 size 張，相鄰兩批重疊 overlap 張。最後一批可能較短，但至少有 overlap + 1 張。"""
    if not 1 <= overlap < size:
        raise ValueError("--overlap 必須至少 1 且小於 --batch")
    # 每批起點的間隔 = 批大小 − 重疊。例：size=4、overlap=2 → 起點 0, 2, 4, ... → [0,1,2,3]、[2,3,4,5]、
    # [4,5,6,7] ...，相鄰兩批共用 2 張
    stride = size - overlap
    batches, s = [], 0
    while True:
        batches.append(list(range(s, min(s + size, n))))
        # 這一批已經涵蓋到最後一張 → 結束 (最後一批可能比 size 短)
        if s + size >= n:
            break
        s += stride
    return batches


def apply_overrides(run, plan, args):
    """沿用既有影格時，允許改 --res / --batch / --overlap：重新規劃批次，不需要重新解碼影片。
    已算好的批次只有在「影格清單與解析度都相同」時才會被沿用，其餘會自動重算。"""
    # p = plan.json 目前記的參數
    p = plan["params"]
    # 命令列有指定的值優先，沒指定就維持原本的
    new = {"res": args.res or p["res"], "batch": args.batch or p["batch"], "overlap": args.overlap or p["overlap"]}
    # 三個值都沒變 → 什麼都不用做
    if all(new[k] == p[k] for k in new):
        return plan
    log("改用新的設定：解析度 %d→%d，每批 %d→%d 張，重疊 %d→%d 張" % (p["res"], new["res"], p["batch"], new["batch"], p["overlap"], new["overlap"]))
    # 更新參數，並用新設定重新切批次 (影格清單沒變，所以不用重新解碼影片)
    plan["params"].update(new)
    plan["batches"] = plan_batches(len(plan["frames"]), new["batch"], new["overlap"])
    write_json(run / "plan.json", plan)
    return plan


def frames_stage(run, args):
    frames_dir = run / "frames"
    # 有給影片 → 解碼並抽影格；否則使用現成的影格資料夾
    if args.video:
        frames, source = extract_frames(args.video, frames_dir, args.stride_sec, args.start_sec, args.end_sec, args.max_frames,
                                        args.sharp_window, args.frame_long_side)
    else:
        frames, source = frames_from_dir(args.frames_dir, args.stride_sec)
    # 解析度、每批張數、重疊張數：命令列沒指定就用預設 (768 / 4 / 2)
    res, size, overlap = args.res or DEFAULT_RES, args.batch or DEFAULT_BATCH, args.overlap or DEFAULT_OVERLAP
    batches = plan_batches(len(frames), size, overlap)
    # plan 是整個流程的「藍圖」，之後每個步驟都靠它：source = 輸入來源、frames = 影格清單、batches =
    # 每批包含哪些影格序號、params = 參數
    plan = {"source": source, "frames": frames, "batches": batches,
            "params": {"res": res, "batch": size, "overlap": overlap, "stride_sec": args.stride_sec,
                       "sharp_window": args.sharp_window, "frame_long_side": args.frame_long_side, "seed": args.seed}}
    write_json(run / "plan.json", plan)
    log("影格 %d 張 → %d 批 (每批 %d 張，重疊 %d 張，解析度 %d)" % (len(frames), len(batches), size, overlap, res))
    return plan


# ================================================================ 步驟 2：VGGT-Omega 推論
class Vggt:
    """VGGT-Omega 推論器。做法和先前的推論腳本相同：主幹用 BF16，輸出頭用 FP32 (Jetson 8 GB 記憶體需要)。"""

    def __init__(self, root, res: int, verify: bool = False):
        # root = VGGT-Omega 的位置；res = 輸入解析度
        self.root, self.res = pathlib.Path(root), res
        # 讓 Python 找得到 VGGT-Omega 的原始碼 (它不是用 pip 安裝的)
        sys.path.insert(0, str(self.root / "source/vggt-omega"))
        # 在這裡才 import (而不是放在檔案開頭)：只有真的要推論時才需要載入這些大型套件，執行其他步驟會快很多
        from vggt_omega.models import VGGTOmega
        from vggt_omega.utils.load_fn import load_and_preprocess_images
        from vggt_omega.utils.pose_enc import encoding_to_camera
        # 先存起來，predict() 會用：載入並前處理影像、把模型輸出的姿態編碼轉成相機外參與內參
        self._load_images, self._to_camera = load_and_preprocess_images, encoding_to_camera
        # 檢查硬體：需要 CUDA GPU，而且要支援 BF16 (主幹用 BF16 才塞得進 8 GB)
        if not torch.cuda.is_available():
            raise RuntimeError("找不到 CUDA")
        if not torch.cuda.is_bf16_supported():
            raise RuntimeError("這張 GPU 不支援 BF16")
        # ckpt = 權重檔 (checkpoint) 的完整路徑
        ckpt = self.root / CHECKPOINT_REL
        # (選用) 核對權重檔的 SHA-256，確認檔案沒壞、版本正確
        if verify:
            h = hashlib.sha256()
            with open(ckpt, "rb") as f:
                # 分段讀 (每次 8 MB) 邊讀邊算，避免一次把整個大檔讀進記憶體
                for block in iter(lambda: f.read(8 * 1024 * 1024), b""):
                    h.update(block)
            if h.hexdigest() != CHECKPOINT_SHA256:
                raise RuntimeError("權重檔的 SHA-256 與預期不符")
            log("權重校驗碼相符")
        t = time.perf_counter()
        with torch.device("meta"):                           # 先建立空殼，不佔記憶體
            model = VGGTOmega()
        state = torch.load(ckpt, map_location="cpu", weights_only=True, mmap=True)   # 記憶體對映，不一次讀入
        # assign=True：直接把權重張量當成模型的參數 (不複製)，搭配上面的 meta 空殼與 mmap，
        # 記憶體裡只會有一份權重；strict=True：名稱必須完全對得上
        incompat = model.load_state_dict(state, strict=True, assign=True)
        # 權重已經掛在模型上，不再需要這個字典
        del state
        gc.collect()
        if incompat.missing_keys or incompat.unexpected_keys:
            raise RuntimeError("權重和模型不相符：missing=%s unexpected=%s" % (incompat.missing_keys, incompat.unexpected_keys))
        # 切到推論模式 (關閉 dropout 等訓練時才用的行為)
        model.eval()
        # 主幹 (aggregator，佔絕大部分的參數與運算) 放上 GPU 並用 BF16 省記憶體與時間；兩個輸出頭比較小，用
        # FP32 維持精度
        model.aggregator.to(device="cuda", dtype=torch.bfloat16)
        if model.camera_head is not None:
            model.camera_head.to(device="cuda", dtype=torch.float32)
        if model.dense_head is not None:
            model.dense_head.to(device="cuda", dtype=torch.float32)
        # 等 GPU 真的搬完，之後量到的記憶體與時間才準
        torch.cuda.synchronize()
        self.model = model
        log("模型載入完成 (%.1f 秒)，GPU 已用 %.0f MB" % (time.perf_counter() - t, torch.cuda.memory_allocated() / 1048576))

    # inference_mode：不記錄梯度，省記憶體也更快
    @torch.inference_mode()
    def predict(self, paths):
        """一批影像 → 深度、深度信心、相機外參與內參、前處理後的影像 (都放回 CPU)。"""
        # 讀入影像並縮放到最長邊 = res (patch_size=16：邊長要是 16 的倍數)，轉成張量放上 GPU
        images = self._load_images([str(p) for p in paths], mode="max_size", image_resolution=self.res, patch_size=16).to("cuda")
        # 補上「批次」維度，形狀 → (1, 張數, 3, 高, 寬)
        if images.ndim == 4:
            images = images.unsqueeze(0)
        # autocast：主幹以 BF16 計算。tokens = 各層輸出的特徵；start = 影像 patch token 從第幾個開始
        with torch.autocast(device_type="cuda", dtype=torch.bfloat16):
            tokens, start = self.model.aggregator(images)
        # 輸出頭需要最後一層的特徵，沒有就是出錯
        if tokens[-1] is None:
            raise RuntimeError("Aggregator 沒有保留最後一層")
        # 輸出頭用 FP32，所以先把特徵轉成 float32
        head_tokens = [x.float() if isinstance(x, torch.Tensor) else x for x in tokens]
        # enabled=False：關掉自動降精度，保持 FP32
        with torch.autocast(device_type="cuda", enabled=False):
            # 相機頭：預測每張影像的相機姿態 (編碼形式 pose_enc)
            pose_enc = self.model.camera_head(head_tokens, patch_token_start=start)
            # 密集頭：預測每個像素的深度 depth 與信心 conf
            depth, conf = self.model.dense_head(head_tokens, images=images.float(), patch_token_start=start)
        # 把姿態編碼轉成外參 (世界→相機，3×4) 與內參 (焦距、主點，3×3)；需要影像大小才能換算
        extrinsic, intrinsic = self._to_camera(pose_enc.float(), images.shape[-2:])
        # 收集所有輸出；images 是前處理後的影像 (之後給點雲上色用)
        out = {"pose_enc": pose_enc, "depth": depth, "depth_conf": conf, "extrinsic": extrinsic, "intrinsic": intrinsic, "images": images}
        # 全部搬回 CPU 並脫離計算圖，這樣才能釋放 GPU 記憶體
        out = {k: v.detach().cpu() for k, v in out.items()}
        # 釋放 GPU 上的中間結果，讓下一批有空間
        del tokens, head_tokens, images
        torch.cuda.synchronize()
        torch.cuda.empty_cache()
        return out

    # 卸載模型並釋放 GPU 記憶體
    def close(self):
        del self.model
        gc.collect()
        torch.cuda.empty_cache()


def infer_stage(run, plan, args):
    # 取出影格清單與批次 (每批 = 影格序號的清單)
    frames, batches = plan["frames"], plan["batches"]
    res = plan["params"]["res"]

    # 判斷第 b 批是不是已經算過：要有 predictions.pt 與 batch.json，
    # 而且影格清單與解析度都和現在的規劃相同 (--force 則一律重算)
    def cached(b, idxs):
        meta = batch_dir(run, b) / "batch.json"
        if args.force or not (batch_dir(run, b) / "predictions.pt").exists() or not meta.exists():
            return False
        m = read_json(meta)
        return m.get("frames") == idxs and m.get("res") == res

    # 需要跑的批次 = 沒有可沿用結果的批次。所以中斷後再執行，會從上次停下來的地方繼續
    todo = [b for b, idxs in enumerate(batches) if not cached(b, idxs)]
    log("推論：共 %d 批，已有 %d 批可沿用，需要跑 %d 批" % (len(batches), len(batches) - len(todo), len(todo)))
    if not todo:
        return
    # 模型只載入一次，所有批次共用 (載入約 7～8 秒)
    vggt = Vggt(args.vggt_root, res, verify=args.verify_weights)
    t_start = time.time()
    for n, b in enumerate(todo):
        # 每批開始前先檢查記憶體；太低就中止 (已完成的批次會保留，之後可續跑)
        avail = mem_available_mb()
        if avail < MIN_MEM_AVAILABLE_MB:
            raise RuntimeError("可用記憶體只剩 %.0f MB (低於 %d MB)，先中止以免系統當機；已完成的批次會保留，之後可續跑" % (avail, MIN_MEM_AVAILABLE_MB))
        idxs = batches[b]
        d = batch_dir(run, b)
        d.mkdir(parents=True, exist_ok=True)
        # 重設 GPU 記憶體峰值的計數，量到的才是「這一批」的峰值
        torch.cuda.reset_peak_memory_stats()
        t = time.perf_counter()
        # 推論期間由 MemoryGuard 監看記憶體，太低就直接結束程式
        with MemoryGuard() as guard:
            out = vggt.predict([frames[i]["path"] for i in idxs])
        sec = time.perf_counter() - t
        # 存下這批的原始輸出。.pt 是中間檔，用來續跑與串接
        torch.save(out, d / "predictions.pt")
        # batch.json 記錄這批的影格序號、時間、解析度、耗時、記憶體等；也用來判斷下次能不能沿用
        write_json(d / "batch.json", {"batch": b, "frames": idxs, "times": [frames[i]["time"] for i in idxs], "paths": [frames[i]["path"] for i in idxs],
                                      "res": res, "forward_seconds": round(sec, 3), "cuda_peak_mb": round(torch.cuda.max_memory_allocated() / 1048576),
                                      "mem_available_mb": round(avail), "mem_available_min_mb": round(guard.low), "created": dt.datetime.now().astimezone().isoformat()})
        # 釋放記憶體
        del out
        # 預估剩餘時間 = 平均每批耗時 × 剩餘批數
        eta = (time.time() - t_start) / (n + 1) * (len(todo) - n - 1)
        log("第 %d/%d 批完成：%d 張，%.1f 秒，GPU 峰值 %d MB，預計還要 %.0f 秒" % (n + 1, len(todo), len(idxs), sec, torch.cuda.max_memory_allocated() / 1048576, eta))
    vggt.close()


# ================================================================ 步驟 3：共用影格串接
# 一批的資料 b (load_batch 的回傳值) 是一個字典：
#   b["D"]       深度，形狀 (張數, 高, 寬)
#   b["CF"]      深度信心，形狀同上，數值越大越可信
#   b["E"]       外參 [R|t]，形狀 (張數, 3, 4)，把「批次座標」轉成「相機座標」
#   b["K"]       內參，形狀 (張數, 3, 3)
#   b["IM"]      前處理後的影像，形狀 (張數, 3, 高, 寬)，數值 0～1，點雲上色用
#   b["frames"]  這批每張影像的「全域影格序號」；b["ts"] 是對應的時間 (秒)
# 「批次座標系」就是 VGGT 在這一批裡決定的 3D 座標系 (各批互相獨立，要靠串接才會對齊)。
def load_batch(run, b):
    """讀一批的推論結果 (D 深度、CF 信心、E 外參 世界→相機、K 內參、IM 影像)。"""
    return load_batch_dir(batch_dir(run, b))


def load_batch_dir(d):
    # 讀 .pt 檔 (weights_only=True：只允許讀取張量，比較安全)
    p = torch.load(d / "predictions.pt", map_location="cpu", weights_only=True)
    meta = read_json(d / "batch.json")
    # 深度：取第 0 筆 (去掉批次維度)；如果最後多一個長度 1 的通道就去掉 → (張數, 高, 寬)
    D = p["depth"].float().numpy()[0]
    if D.ndim == 4:
        D = D[..., 0]
    # 整理成上面說明過的字典
    return {"D": D, "CF": p["depth_conf"].float().numpy()[0], "E": p["extrinsic"].double().numpy()[0], "K": p["intrinsic"].double().numpy()[0],
            "IM": p["images"].float().numpy()[0], "frames": meta["frames"], "ts": meta["times"]}


def world_points(b, i):
    """第 i 張影像的每個像素 → 該批座標系的 3D 點，(H*W, 3)。像素順序固定，所以同一張影像在兩批中相同索引就是同一像素。"""
    n, h, w = b["D"].shape
    # 每個像素的座標 (u = 欄、v = 列)，再用 ravel() 展開成一維，順序固定為「逐列由左到右」
    uu, vv = np.meshgrid(np.arange(w, dtype=np.float64), np.arange(h, dtype=np.float64))
    # 齊次座標 [u, v, 1]，形狀 (3, 高×寬)
    pix = np.stack([uu.ravel(), vv.ravel(), np.ones(h * w)])
    xc = (np.linalg.inv(b["K"][i]) @ pix) * b["D"][i].ravel()          # 相機座標 = K⁻¹ [u,v,1] × 深度
    # 這張影像的外參：x_cam = R · x_批次 + t
    Rm, t = b["E"][i][:, :3], b["E"][i][:, 3]
    return (Rm.T @ (xc - t[:, None])).T                                  # 批次座標 = Rᵀ (x_cam − t)


def camera_center(b, i):
    Rm, t = b["E"][i][:, :3], b["E"][i][:, 3]
    # 相機中心 = 相機座標的原點 (x_cam = 0) 在批次座標系的位置 → x = −Rᵀ·t
    return -Rm.T @ t


# Sim(3) 以 (s, R, t) 表示：x' = s R x + t
IDENTITY = (1.0, np.eye(3), np.zeros(3))


def s3_inv(S):
    s, Rm, t = S
    # 反轉 x' = s·R·x + t：x = (1/s)·Rᵀ·x' − (1/s)·Rᵀ·t
    return (1 / s, Rm.T, -(Rm.T @ t) / s)


def s3_comp(A, B):
    """先套 B，再套 A。"""
    sa, Ra, ta = A
    sb, Rb, tb = B
    # 合成 A(B(x)) = sa·Ra·(sb·Rb·x + tb) + ta = (sa·sb)·(Ra·Rb)·x + (sa·Ra·tb + ta)
    return (sa * sb, Ra @ Rb, sa * (Ra @ tb) + ta)


def s3_apply(S, X):
    s, Rm, t = S
    # X 的每一列是一個點 (N×3)，所以「每個點乘 R」寫成 X @ Rᵀ
    return s * (np.atleast_2d(X) @ Rm.T) + t


def rotation_angle_deg(Rm) -> float:
    # 旋轉矩陣的跡 trace(R) = 1 + 2·cosθ，所以 θ = arccos((trace − 1) / 2)；clip 是避免浮點誤差讓
    # arccos 的輸入超出 [−1, 1]
    return float(np.degrees(np.arccos(np.clip((np.trace(Rm) - 1) / 2, -1, 1))))


def umeyama(X, Y):
    """已知一一對應的點 X、Y (N×3)，求最小平方的 s, R, t 使 Y ≈ s R X + t。"""
    # mx、my = X、Y 各自的重心
    mx, my = X.mean(0), Y.mean(0)
    # 去掉重心 → 只剩形狀，平移的影響消失
    Xc, Yc = X - mx, Y - my
    # 交叉協方差矩陣 (3×3) 的奇異值分解 (SVD)，最佳旋轉就藏在 U 與 Vt 裡 (Umeyama, 1991)
    U, S, Vt = np.linalg.svd(Yc.T @ Xc / len(X))
    # Dm 負責修正行列式的符號：如果 det < 0，解其實是鏡射 (左右手相反)，要把最後一軸翻回來才是真正的旋轉
    Dm = np.eye(3)
    Dm[2, 2] = np.sign(np.linalg.det(U @ Vt))                   # 保證是旋轉而不是鏡射
    # 最佳旋轉
    Rm = U @ Dm @ Vt
    # 最佳縮放 = (奇異值的加權和) ÷ (X 各點到重心的平均平方距離)
    s = np.trace(np.diag(S) @ Dm) / (Xc ** 2).sum(1).mean()
    # 平移：讓 X 的重心經過轉換後剛好落在 Y 的重心：t = my − s·R·mx
    return float(s), Rm, my - s * Rm @ mx


def sim3_robust(X, Y):
    """抗離群點：反覆「求解 → 只留誤差最小的 80% → 再求解」。回傳 s, R, t、殘差中位數、Y 的分散程度。"""
    # idx = 目前參與擬合的點的索引 (一開始是全部的點)
    idx = np.arange(len(X))
    # 反覆：用 idx 的點求解 → 算「所有點」的誤差 → 只留誤差最小的 80% → 再求解。
    # 這樣深度估錯的離群點會被逐步剔除
    for _ in range(ROBUST_ITERS):
        s, Rm, t = umeyama(X[idx], Y[idx])
        # r = 每個點經過轉換後，和對應點 Y 的距離
        r = np.linalg.norm((s * (Rm @ X.T).T + t) - Y, axis=1)
        # np.quantile(r, 0.8) = 誤差的第 80 百分位；誤差不超過它的點留下
        idx = np.where(r <= np.quantile(r, ROBUST_KEEP))[0]
    # 最後用留下來的點再求一次
    s, Rm, t = umeyama(X[idx], Y[idx])
    r = np.linalg.norm((s * (Rm @ X.T).T + t) - Y, axis=1)
    # 回傳：轉換、殘差中位數 (用所有點算)、Y 的分散程度 (各點到重心距離的中位數)。
    # 兩者相除就是「相對殘差」，和場景大小無關
    return s, Rm, t, float(np.median(r)), float(np.median(np.linalg.norm(Y - Y.mean(0), axis=1)))


def link(A, B, shared, rng):
    """用共用影格求「後批 B 的座標 → 前批 A 的座標」的 Sim(3)。"""
    # XA、XB = 兩批各自的對應 3D 點 (兩邊的第 k 列互相對應)；per_frame = 每張共用影格有多少像素通過濾除
    XA, XB, per_frame = [], [], []
    for f in shared:
        # 這張共用影格在 A 批、B 批裡各是第幾張
        ia, ib = A["frames"].index(f), B["frames"].index(f)
        pa, pb = world_points(A, ia), world_points(B, ib)           # 同一張影像、兩批各自的 3D 點
        # 兩批各自對這張影像每個像素的信心值
        ca, cb = A["CF"][ia].ravel(), B["CF"][ib].ravel()
        # 遮罩 m：只留下「兩批都可信」的像素 = 兩邊的 3D 點都是有效數字、
        # 兩邊的信心都不低於各自這張影像的中位數 (前 50%)、兩邊的深度都大於 0
        m = (np.isfinite(pa).all(1) & np.isfinite(pb).all(1) & (ca >= np.median(ca)) & (cb >= np.median(cb))
             & (A["D"][ia].ravel() > 0) & (B["D"][ib].ravel() > 0))
        # 通過的像素索引
        ii = np.where(m)[0]
        # 通過的像素太少，無法可靠地求解，直接報錯而不是硬接
        if len(ii) < 100:
            raise RuntimeError("共用影格 %d 可用的像素只有 %d 個，無法串接" % (f, len(ii)))
        # 最多隨機抽 SAMPLES_PER_FRAME 個像素 (加快速度；亂數種子固定，結果可以重現)
        ii = rng.choice(ii, min(len(ii), SAMPLES_PER_FRAME), replace=False)
        # 同一組索引 ii 同時用在 A 與 B → 同一個像素 = 同一個實體點，所以 XA[k] 與 XB[k] 互相對應
        XA.append(pa[ii])
        XB.append(pb[ii])                                           # 兩批取相同索引 → 一一對應
        per_frame.append(int(m.sum()))
    # 把所有共用影格的對應點接在一起
    XA, XB = np.concatenate(XA), np.concatenate(XB)
    # 求「B → A」的 Sim(3)：XA ≈ s·R·XB + t (參數順序是 來源 在前、目標 在後)
    s, Rm, t, med, spread = sim3_robust(XB, XA)
    # 回傳：(s, R, t)、相對殘差、使用的點數、每張影格通過濾除的像素數
    return (s, Rm, t), med / spread, len(XA), per_frame


def stitch_stage(run, plan, args):
    nb = len(plan["batches"])
    # S[i] = 第 i 批 → 第 1 批座標系的 Sim(3) (第 1 批本身是單位轉換)；links = 每個連接的品質紀錄
    S, links = [IDENTITY], []
    if nb == 1:
        log("只有 1 批，不需要串接")
    # 固定種子的亂數產生器 → 每次抽樣的結果都一樣
    rng = np.random.RandomState(plan["params"]["seed"])
    # prev = 前一批的資料。一次只載入兩批 (前一批與目前這批)，節省記憶體
    prev = load_batch(run, 0) if nb > 1 else None
    # 從第 2 批開始，每一批都和它的前一批串接
    for i in range(1, nb):
        cur = load_batch(run, i)
        # 共用影格 = 兩批都包含的影格序號
        shared = [f for f in cur["frames"] if f in prev["frames"]]
        # M = 目前這批 → 前一批 的 Sim(3)；res = 相對殘差
        M, res, npts, passed = link(prev, cur, shared, rng)
        # 累乘：先用 M 換到前一批，再用 S[i−1] 換到第 1 批。誤差也會一路累積，所以越後面的批次漂移越大
        # (這就是回環最佳化要解決的問題)
        S.append(s3_comp(S[i - 1], M))
        # 串接後，同一張共用影格的相機中心在兩批各算一次，距離應該很小 (獨立的一致性檢查)
        gap = [float(np.linalg.norm(s3_apply(S[i - 1], camera_center(prev, prev["frames"].index(f)))
                                    - s3_apply(S[i], camera_center(cur, cur["frames"].index(f))))) for f in shared]
        # 品質警告：殘差過高，或相鄰兩批的尺度變化過大 (可能串接失敗)
        warn = []
        if res * 100 > WARN_RESIDUAL_PCT:
            warn.append("殘差偏高 (%.1f%%)" % (res * 100))
        if not WARN_SCALE_RANGE[0] <= M[0] <= WARN_SCALE_RANGE[1]:
            warn.append("批間尺度變化大 (%.2f)" % M[0])
        # 連接紀錄：用到的影格、像素數、尺度、旋轉角、平移長度、相對殘差 (%)、共用影格的相機差距、警告
        links.append({"link": i, "from_batch": i, "to_batch": i - 1, "shared_frames": shared, "pixels_passed_filter": passed, "samples": npts,
                      "scale": M[0], "rotation_deg": rotation_angle_deg(M[1]), "translation_norm": float(np.linalg.norm(M[2])),
                      "residual_pct": res * 100, "camera_gap": gap, "warnings": warn})
        log("連接 %2d (第 %d 批 → 第 %d 批)：尺度 %.4f，旋轉 %.1f°，殘差 %.2f%%%s" %
            (i, i + 1, i, M[0], links[-1]["rotation_deg"], res * 100, ("  ⚠ " + "、".join(warn)) if warn else ""))
        # 下一輪：這一批變成「前一批」
        prev = cur
    # stitch.json 存每批的 Sim(3) 與所有連接的品質；loop 與 export 步驟都會讀它
    write_json(run / "stitch.json", {"transforms": [{"s": s, "R": R, "t": t} for s, R, t in S], "links": links, "seed": plan["params"]["seed"]})
    return S, links


def read_stitch(run):
    st = read_json(run / "stitch.json")
    return [(x["s"], np.array(x["R"]), np.array(x["t"])) for x in st["transforms"]], st["links"]


def read_transforms(run, variant=""):
    """variant = "" 讀串接結果 (stitch.json)；"_loop" 讀回環最佳化後的結果 (loop.json)。連接的品質數字一律取自 stitch.json。"""
    st = read_json(run / "stitch.json")
    src = read_json(run / "loop.json") if variant == "_loop" else st
    return [(x["s"], np.array(x["R"]), np.array(x["t"])) for x in src["transforms"]], st["links"]


# ================================================================ 步驟 3b：回環最佳化 (選用)
# 相機沿路徑累積的誤差，只靠相鄰連接無法發現。如果拍攝時走回曾經去過的地方，就能多一條「首尾相連」的約束，
# 再把所有連接放在一起重新調整 (位姿圖最佳化)，把累積誤差分攤到整條路徑。整個過程不使用 ground truth。
# 本步驟的流程 (詳見 loop_stage)：
#   1. 用串接結果算出每張影格的相機位置與朝向
#   2. 找「時間相隔很久、位置卻很接近、看向同一方向」的影格對 = 回環候選 (走回了曾經來過的地方)
#   3. 把候選兩端附近的幾張影格另外跑成一批 (回環批次)；
#      它和原本的兩批各有共用影格，用 link() 就能求出那兩批之間的直接連接
#   4. 位姿圖最佳化：所有相鄰連接 + 這條回環連接，一起調整到整體最一致
def owner_map(plan):
    """每張影格採用哪一批：位置最靠近批次中央的那一批 (平手取較前面的批)。回傳 (影格→批次, 批次→影格清單)。"""
    n, batches = len(plan["frames"]), plan["batches"]
    # owner[f] = 影格 f 歸哪一批負責：選「影格位置最靠近該批中央」的批次 (中央的預測通常最可靠)，
    # 平手選編號小的。min() 比較的是 (離中央的距離, 批號)
    owner = {f: min((abs(idxs.index(f) - (len(idxs) - 1) / 2), bi) for bi, idxs in enumerate(batches) if f in idxs)[1] for f in range(n)}
    # 反過來：每一批負責哪些影格。輸出點雲時每張影格只用一次，不會因為共用影格而重複
    return owner, {bi: [f for f in range(n) if owner[f] == bi] for bi in range(len(batches))}


def camera_poses(run, plan, S):
    """每張影格的相機中心與朝向 (串接座標系、不翻轉)，用來找回環候選。回傳 {影格: (中心, 世界←相機的旋轉)}。"""
    # owned[bi] = 第 bi 批負責的影格
    _, owned = owner_map(plan)
    out = {}
    for bi, fs in owned.items():
        if not fs:
            continue
        # 只需要外參：用記憶體對映讀取，不把深度與影像讀進記憶體 (Jetson 的可用記憶體很緊，之後還要載入模型)
        E = torch.load(batch_dir(run, bi) / "predictions.pt", map_location="cpu", weights_only=True, mmap=True)["extrinsic"].double().numpy()[0]
        frames_in_batch = read_json(batch_dir(run, bi) / "batch.json")["frames"]
        for f in fs:
            Rm, t = E[frames_in_batch.index(f)][:, :3], E[frames_in_batch.index(f)][:, 3]
            # 相機中心換到串接座標系；旋轉 = 這批的旋轉 S[bi][1] × (世界←相機的旋轉 Rmᵀ)
            out[f] = (s3_apply(S[bi], -Rm.T @ t)[0], S[bi][1] @ Rm.T)
        del E
    gc.collect()
    return out


def find_loop_candidates(poses, n, min_gap):
    """找「時間相隔很久、相機位置接近、視線方向相似」的影格對。分數 = 距離 (以相機步長為單位) + 角度 / 30，愈小愈好。"""
    # P = 每張影格的相機位置 (N×3)
    P = np.array([poses[f][0] for f in range(n)])
    Z = np.array([poses[f][1][:, 2] for f in range(n)])            # 相機的視線方向 (OpenCV 的 +z)
    # step = 相鄰影格相機距離的中位數 (「相機平均步長」)，當作距離的單位，讓門檻不受場景大小影響
    step = float(np.median(np.linalg.norm(np.diff(P, axis=0), axis=1)))
    cand = []
    for i in range(n):
        # j 至少比 i 晚 min_gap 張，才算「時間相隔很久」
        for j in range(i + min_gap, n):
            # 兩台相機視線方向的夾角：單位向量的內積 = cos(夾角)
            ang = float(np.degrees(np.arccos(np.clip(Z[i] @ Z[j], -1, 1))))
            # 視線差太多就不算
            if ang > LOOP_MAX_ANGLE_DEG:
                continue
            # 距離，以「相機平均步長」為單位
            d = float(np.linalg.norm(P[i] - P[j]) / step)
            # 分數 = 距離 + 角度 ÷ 30，越小越好 (相差 1 步與相差 30° 視為同樣的代價)
            cand.append({"i": i, "j": j, "dist_steps": d, "angle_deg": ang, "score": d + ang / 30.0})
    # 分數最小 (最像回到原處) 的排最前面
    cand.sort(key=lambda c: c["score"])
    return cand, step


def side_window(f, batches, n, count):
    """回環一端要放進回環批次的影格：以 f 附近連續的 count 張，盡量多張落在同一個既有批次裡 (才能用共用影格串接)。"""
    best = None
    # 試所有「包含影格 f 的連續 count 張」視窗
    for start in range(f - count + 1, f + 1):
        w = list(range(start, start + count))
        # 超出影格範圍的視窗不要
        if w[0] < 0 or w[-1] >= n:
            continue
        # 評分 key (愈大愈好)：先比「視窗裡最多有幾張落在同一個既有批次」，再比「視窗中心離 f 愈近愈好」。
        # 落在同一批的愈多，之後愈容易用共用影格接回去
        key = (max(len(set(w) & set(b)) for b in batches), -abs(start + (count - 1) / 2 - f))
        if best is None or key > best[0]:
            best = (key, w)
    return best[1]


def rotvec(Rm):
    """旋轉矩陣 → 旋轉向量 (方向 = 旋轉軸，長度 = 角度，弧度)。"""
    # 旋轉角 θ：trace(R) = 1 + 2·cosθ
    ang = np.arccos(np.clip((np.trace(Rm) - 1) / 2, -1, 1))
    # 幾乎沒有旋轉 → 零向量 (避免下面除以 0)
    if ang < 1e-9:
        return np.zeros(3)
    # 旋轉軸 = R 的反對稱部分 ÷ (2·sinθ)；乘上角度 θ 就是旋轉向量
    ax = np.array([Rm[2, 1] - Rm[1, 2], Rm[0, 2] - Rm[2, 0], Rm[1, 0] - Rm[0, 1]]) / (2 * np.sin(ang))
    return ax * ang


def rotmat(v):
    """旋轉向量 → 旋轉矩陣 (Rodrigues 公式)。"""
    # th = 旋轉角度 (向量長度)
    th = np.linalg.norm(v)
    if th < 1e-12:
        return np.eye(3)
    # k = 旋轉軸 (單位向量)
    k = v / th
    # K = 軸 k 的反對稱矩陣 (叉積矩陣)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    # Rodrigues 公式：R = I + sinθ·K + (1 − cosθ)·K²
    return np.eye(3) + np.sin(th) * K + (1 - np.cos(th)) * (K @ K)


def optimise_graph(S0, edges, iters=60):
    """位姿圖最佳化 (Levenberg-Marquardt)。節點 = 每批的 Sim(3)，第 1 批固定；
    邊 (i, j, M, sig)：M 是量到的「第 j 批 → 第 i 批」轉換，sig = (旋轉, log 尺度, 平移) 的容許誤差，愈大愈不被信任。
    回傳 (最佳化後的 S, 最佳化前成本, 最佳化後成本)。"""
    # n = 批次數 (圖的節點數)
    n = len(S0)

    # pack / unpack：把「每批一個 Sim(3)」和「一長串實數 x」互相轉換，供最佳化器調整。每批 7 個數 =
    # 旋轉向量 3 + log(尺度) 1 + 平移 3 (用 log 讓尺度保持為正)。第 1 批固定不動，不放進 x
    def pack(S):
        return np.concatenate([np.r_[rotvec(Rm), np.log(s), t] for (s, Rm, t) in S[1:]])

    def unpack(x):
        S = [IDENTITY]
        for k in range(n - 1):
            v = x[7 * k:7 * k + 7]
            S.append((float(np.exp(v[3])), rotmat(v[:3]), v[4:].copy()))
        return S

    # 殘差向量：每條邊上「目前的相對轉換」和「量到的轉換 M」差多少。已經除以各自的容許誤差 sig，
    # 所以越不可信的邊影響越小。全部為 0 代表所有量測互相吻合
    def resid(x):
        S = unpack(x)
        out = []
        for (i, j, M, sig) in edges:
            # 邊 (i, j)：M 是量到的 j → i；目前的相對轉換 = S[i]⁻¹ ∘ S[j]；E = M⁻¹ ∘ (S[i]⁻¹ ∘ S[j])
            E = s3_comp(s3_inv(M), s3_comp(s3_inv(S[i]), S[j]))       # 完全一致時 E 是單位轉換
            # 把 E 拆成 旋轉角 / log 尺度 / 平移，各自除以容許誤差 → 變成無單位的「幾個標準差」
            out.append(np.r_[rotvec(E[1]) / sig[0], np.log(E[0]) / sig[1], E[2] / sig[2]])
        return np.concatenate(out)

    # x = 初始值 = 串接的結果
    x = pack(S0)
    # lam = Levenberg-Marquardt 的阻尼係數：大 → 像梯度下降 (小步、穩)；小 → 像高斯-牛頓 (大步、快)
    lam = 1e-3
    r = resid(x)
    # 成本 = 殘差平方和；cost0 記下最佳化前的成本，最後一起回報
    cost = cost0 = float(r @ r)
    # 最多 iters 輪；每輪：算 Jacobian → 解線性方程 → 檢查成本有沒有下降
    for _ in range(iters):
        J = np.zeros((len(r), len(x)))
        for k in range(len(x)):                                       # 數值微分求 Jacobian
            dx = np.zeros_like(x)
            dx[k] = 1e-6
            J[:, k] = (resid(x + dx) - r) / 1e-6
        # H = JᵀJ (近似的二階導數矩陣)，g = Jᵀr (梯度)
        H, g = J.T @ J, J.T @ r
        improved = False
        for _ in range(8):                                            # 帶阻尼的解：成本下降就接受，否則加大阻尼
            # LM 的解：(H + λ·diag(H))·step = −g
            step = np.linalg.solve(H + lam * np.diag(np.diag(H) + 1e-9), -g)
            r2 = resid(x + step)
            c2 = float(r2 @ r2)
            # 成本下降 → 接受這一步，並縮小阻尼 (下次更積極)
            if c2 < cost:
                x, r, cost, lam, improved = x + step, r2, c2, lam * 0.3, True
                break
            # 沒下降 → 放大阻尼再試
            lam *= 10
        # 8 次都沒有改善，或步伐已經極小 → 收斂，結束
        if not improved or np.linalg.norm(step) < 1e-9:
            break
    return unpack(x), cost0, cost


def edge_error(S, a, b, M, tref):
    """目前各批的轉換和「回環連接量到的轉換」差多少：旋轉 (度)、尺度 (%)、平移 (以典型連接平移量為單位)。"""
    # 若完全一致，E 是單位轉換 (旋轉 0°、尺度 1、平移 0)；偏離多少 =
    # 目前串接結果和回環連接之間的矛盾有多大
    E = s3_comp(s3_inv(M), s3_comp(s3_inv(S[a]), S[b]))
    return {"rotation_deg": rotation_angle_deg(E[1]), "scale_pct": abs(E[0] - 1) * 100, "translation_over_typical_link": float(np.linalg.norm(E[2]) / tref)}


def loop_stage(run, plan, args):
    # 讀串接的結果 S
    S, _ = read_stitch(run)
    n, batches, nb = len(plan["frames"]), plan["batches"], len(plan["batches"])
    # 至少要 3 批才談得上「回環」(只有 2 批就只有一個連接)
    if nb < 3:
        log("批次少於 3 批，不做回環")
        return None
    t0 = time.time()
    # owner：影格 → 負責的批次
    owner, _ = owner_map(plan)
    # 每張影格的相機位置與朝向 (串接座標系)
    poses = camera_poses(run, plan, S)
    # 回環候選的兩張影格至少要相隔幾張：預設 max(6, 影格數 ÷ 3)
    min_gap = args.loop_min_gap or max(6, n // 3)
    # 找出所有候選，依分數由小到大排序
    cand, step = find_loop_candidates(poses, n, min_gap)
    # 去掉兩端屬於同一批的候選 (那本來就接在一起，不算回環)
    cand = [c for c in cand if owner[c["i"]] != owner[c["j"]]]
    # info 最後會存成 loop.json；先預設狀態是「沒有候選」，成功後才改成 ok
    info = {"status": "no_candidate", "min_gap_frames": min_gap, "median_camera_step": step, "top_candidates": cand[:5]}
    # 連最好的候選距離都超過門檻 → 沒有走回原處，不做回環
    if not cand or cand[0]["dist_steps"] > LOOP_MAX_DIST_STEPS:
        write_json(run / "loop.json", info)
        log("沒有找到合適的回環 (需要兩張相隔至少 %d 張、相機距離在 %.1f 步以內、視線差在 %d° 以內的影格)，不做回環" % (min_gap, LOOP_MAX_DIST_STEPS, LOOP_MAX_ANGLE_DEG))
        return None
    # best = 分數最好的一對 (影格 i 與 j)
    best = cand[0]
    # 每一端要放進回環批次幾張影格：批大小的一半 (至少 2 張)
    count = max(2, plan["params"]["batch"] // 2)
    # 每一端取該影格附近連續的幾張，盡量落在同一個既有批次裡
    win_i, win_j = side_window(best["i"], batches, n, count), side_window(best["j"], batches, n, count)
    # 兩端合起來 (去重、排序) = 回環批次要跑的影格
    loop_frames = sorted(set(win_i) | set(win_j))
    log("回環候選：影格 %d 與 %d (相距 %.2f 步，視線差 %.1f°)，回環批次用影格 %s" % (best["i"], best["j"], best["dist_steps"], best["angle_deg"], loop_frames))

    # ---- 把這幾張影格另外跑一批 VGGT，它和原本兩批各有共用影格，就能接起來
    d = run / "loop"
    d.mkdir(exist_ok=True)
    res = plan["params"]["res"]
    meta_path = d / "batch.json"
    # 如果同樣的回環批次已經算過 (影格與解析度都相同) 就沿用
    cached = (not args.force and (d / "predictions.pt").exists() and meta_path.exists()
              and read_json(meta_path).get("frames") == loop_frames and read_json(meta_path).get("res") == res)
    if cached:
        log("沿用已有的回環批次推論結果")
    else:
        # 沒有現成結果：載入模型，把回環批次跑一次 VGGT (跑完卸載模型，把 GPU 記憶體還給後面的輸出)
        vggt = Vggt(args.vggt_root, res, verify=args.verify_weights)
        torch.cuda.reset_peak_memory_stats()
        t = time.perf_counter()
        with MemoryGuard() as guard:
            out = vggt.predict([plan["frames"][i]["path"] for i in loop_frames])
        sec = time.perf_counter() - t
        torch.save(out, d / "predictions.pt")
        write_json(meta_path, {"batch": "loop", "frames": loop_frames, "times": [plan["frames"][i]["time"] for i in loop_frames],
                               "paths": [plan["frames"][i]["path"] for i in loop_frames], "res": res, "forward_seconds": round(sec, 3),
                               "cuda_peak_mb": round(torch.cuda.max_memory_allocated() / 1048576), "mem_available_min_mb": round(guard.low)})
        del out
        vggt.close()
        log("回環批次推論完成 (%.1f 秒)" % sec)
    # L = 回環批次的資料 (深度、信心、外參 ...)
    L = load_batch_dir(d)

    # best_batch(win)：視窗 win 的影格最常落在哪一批，就把那批當作「這一端對應的既有批次」
    def best_batch(win):
        return max(range(nb), key=lambda bi: (len(set(win) & set(batches[bi])), -bi))
    # a、b = 回環兩端各自對應的既有批次 (第 a 批、第 b 批)
    a, b = best_batch(win_i), best_batch(win_j)
    # 兩端若落在同一批，就沒有「繞一圈」的資訊可用，放棄
    if a == b:
        info.update({"status": "rejected", "reason": "回環兩端落在同一批"})
        write_json(run / "loop.json", info)
        log("回環兩端落在同一批，放棄")
        return None
    # sh_a、sh_b = 回環批次與第 a、b 批各自的共用影格
    sh_a, sh_b = [f for f in win_i if f in batches[a]], [f for f in win_j if f in batches[b]]
    # 種子 +1：不和串接步驟用一模一樣的亂數序列
    rng = np.random.RandomState(plan["params"]["seed"] + 1)
    # 一次只載入一批，用完就丟掉，節省記憶體
    Ba = load_batch(run, a)
    S_aL, res_a, n_a, _ = link(Ba, L, sh_a, rng)                      # 回環批次 → 第 a 批
    del Ba
    Bb = load_batch(run, b)
    S_bL, res_b, n_b, _ = link(Bb, L, sh_b, rng)                      # 回環批次 → 第 b 批
    del Bb
    # 組合：b → 回環批次 → a，就得到「第 b 批 → 第 a 批」的直接連接 (回環連接)；
    # 它不經過中間那一長串相鄰連接
    M_ab = s3_comp(S_aL, s3_inv(S_bL))                                # 第 b 批 → 第 a 批，繞過回環批次得到
    # 回環連接的品質紀錄
    info["edge"] = {"a": a, "b": b, "shared_a": sh_a, "shared_b": sh_b, "residual_a_pct": res_a * 100, "residual_b_pct": res_b * 100,
                    "samples": [n_a, n_b], "scale": M_ab[0], "rotation_deg": rotation_angle_deg(M_ab[1])}
    log("回環連接：第 %d 批 ↔ 第 %d 批，殘差 %.2f%% / %.2f%%" % (a + 1, b + 1, res_a * 100, res_b * 100))
    # 回環連接的殘差太大 → 可能找錯了回環 (例如兩處長得很像但其實不同)，放棄，避免把原本的地圖拉壞
    if max(res_a, res_b) * 100 > LOOP_MAX_RESIDUAL_PCT:
        info.update({"status": "rejected", "reason": "回環連接的殘差過高 (%.1f%%)，可能找錯了回環" % (max(res_a, res_b) * 100)})
        write_json(run / "loop.json", info)
        log("回環連接殘差過高，放棄 (不會輸出回環版本)")
        return None

    # ---- 位姿圖：相鄰連接 + 回環連接，一起調整
    # Ms[k] = 目前串接結果中「第 k+1 批 → 第 k 批」的相對轉換 (批號從 0 起算)，當作相鄰連接的量測值
    Ms = [s3_comp(s3_inv(S[k]), S[k + 1]) for k in range(nb - 1)]
    # tref = 典型的連接平移量 (中位數)，用來把「平移的容許誤差」換成合適的單位
    tref = float(np.median([np.linalg.norm(M[2]) for M in Ms]))
    # 容許誤差 sig = (旋轉 rad、log 尺度、平移 = 倍數 × 典型平移量)；max(tref, 1e-3) 避免 tref 太小或為 0
    sig = (SIGMA_SEQ[0], SIGMA_SEQ[1], SIGMA_SEQ[2] * max(tref, 1e-3))
    # 回環連接的容許誤差放寬一些 (SIGMA_LOOP)
    sig_loop = (SIGMA_LOOP[0], SIGMA_LOOP[1], SIGMA_LOOP[2] * max(tref, 1e-3))
    # 所有的邊 = 每個相鄰連接 + 一條回環連接 (a, b)
    edges = [(k, k + 1, Ms[k], sig) for k in range(nb - 1)] + [(a, b, M_ab, sig_loop)]
    # 位姿圖最佳化 → S2 = 最佳化後各批的 Sim(3)；c0、c1 = 最佳化前後的成本
    S2, c0, c1 = optimise_graph(S, edges)
    # 比較最佳化前後，回環連接與目前結果的矛盾有多大 (越小代表越吻合)
    before, after = edge_error(S, a, b, M_ab, tref), edge_error(S2, a, b, M_ab, tref)
    log("位姿圖最佳化：成本 %.1f → %.1f" % (c0, c1))
    log("回環連接發現的漂移 (最佳化前)：旋轉 %.2f°、尺度 %.2f%%、平移 %.2f 倍典型連接" % (before["rotation_deg"], before["scale_pct"], before["translation_over_typical_link"]))
    log("                    (最佳化後)：旋轉 %.2f°、尺度 %.2f%%、平移 %.2f 倍典型連接" % (after["rotation_deg"], after["scale_pct"], after["translation_over_typical_link"]))
    # 全部寫進 loop.json；export 步驟會讀裡面的 transforms，輸出有回環的版本
    info.update({"status": "ok", "candidate": best, "windows": {"first": win_i, "second": win_j}, "loop_frames": loop_frames,
                 "typical_link_translation": tref, "sigma_sequential": sig, "sigma_loop": sig_loop,
                 "optimise": {"cost_before": c0, "cost_after": c1}, "edge_error_before": before, "edge_error_after": after,
                 "seconds": round(time.time() - t0, 2), "transforms": [{"s": s_, "R": R_, "t": t_} for s_, R_, t_ in S2]})
    write_json(run / "loop.json", info)
    return info


# ================================================================ 步驟 4：融合點雲與輸出
def quat_xyzw(R_):
    """旋轉矩陣 → 四元數 [x, y, z, w]，w >= 0。"""
    # 旋轉矩陣 → 四元數的標準算法：依 trace 與對角線元素的大小選數值最穩定的分支 (避免除以接近 0 的數)
    t = np.trace(R_)
    if t > 0:
        s = np.sqrt(t + 1) * 2
        w, x, y, z = s / 4, (R_[2, 1] - R_[1, 2]) / s, (R_[0, 2] - R_[2, 0]) / s, (R_[1, 0] - R_[0, 1]) / s
    elif R_[0, 0] > R_[1, 1] and R_[0, 0] > R_[2, 2]:
        s = np.sqrt(1 + R_[0, 0] - R_[1, 1] - R_[2, 2]) * 2
        w, x, y, z = (R_[2, 1] - R_[1, 2]) / s, s / 4, (R_[0, 1] + R_[1, 0]) / s, (R_[0, 2] + R_[2, 0]) / s
    elif R_[1, 1] > R_[2, 2]:
        s = np.sqrt(1 + R_[1, 1] - R_[0, 0] - R_[2, 2]) * 2
        w, x, y, z = (R_[0, 2] - R_[2, 0]) / s, (R_[0, 1] + R_[1, 0]) / s, s / 4, (R_[1, 2] + R_[2, 1]) / s
    else:
        s = np.sqrt(1 + R_[2, 2] - R_[0, 0] - R_[1, 1]) * 2
        w, x, y, z = (R_[1, 0] - R_[0, 1]) / s, (R_[0, 2] + R_[2, 0]) / s, (R_[1, 2] + R_[2, 1]) / s, s / 4
    q = np.array([x, y, z, w])
    # 正規化成單位四元數
    q /= np.linalg.norm(q)
    # q 與 −q 代表同一個旋轉，統一讓 w ≥ 0
    return (q if q[3] >= 0 else -q).tolist()


def voxel_best(P, conf, size):
    """體素降取樣：每個體素只留信心最高的那個點，回傳保留的索引。"""
    # 體素 = 邊長 size 的小方格；先找點雲的最小角落當原點
    lo = P.min(0)
    # k = 每個點所在體素的整數座標 (i, j, l)
    k = np.floor((P - lo) / size).astype(np.int64)
    # m = 各軸的格子數 (多留 2 格當邊界)，用來把三維座標壓成一個整數
    m = k.max(0) + 2
    # key = 體素編號：同一個體素裡的點 key 相同 (像把三維陣列攤平成一維)
    key = (k[:, 0] * m[1] + k[:, 1]) * m[2] + k[:, 2]
    # lexsort：先依 key 排序，key 相同的再依 −conf 排序 (信心高的在前面)
    order = np.lexsort((-conf, key))                      # 同一體素內，信心高的排前面
    # 排序後，每個 key 的第一個點 = 該體素裡信心最高的點
    ks = key[order]
    first = np.r_[True, ks[1:] != ks[:-1]]
    return order[first]


def write_ply(path, P, RGB, conf, comment):
    # 結構化陣列：每個點一筆，欄位與型別對應 PLY 檔裡的 property (float32 座標、uint8 顏色、float32 信心)
    rec = np.empty(len(P), dtype=[("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("red", "u1"), ("green", "u1"), ("blue", "u1"), ("confidence", "<f4")])
    rec["x"], rec["y"], rec["z"] = P[:, 0], P[:, 1], P[:, 2]
    rec["red"], rec["green"], rec["blue"] = RGB[:, 0], RGB[:, 1], RGB[:, 2]
    rec["confidence"] = conf
    # PLY 標頭 (ASCII 文字)：宣告格式是二進位 little-endian、頂點數、每個欄位；標頭之後直接接二進位資料
    header = ("ply\nformat binary_little_endian 1.0\ncomment %s\nelement vertex %d\nproperty float x\nproperty float y\nproperty float z\n"
              "property uchar red\nproperty uchar green\nproperty uchar blue\nproperty float confidence\nend_header\n" % (comment, len(P)))
    # 先寫標頭，再把整個陣列一次寫成二進位 (又快、檔案又小)
    with open(path, "wb") as f:
        f.write(header.encode("ascii"))
        rec.tofile(f)


# 把陣列的原始位元組轉成 base64 文字，才能直接放進 HTML 裡的 JSON；檢視器那端再解回陣列
def b64(a) -> str:
    return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()


def _nn_dist(A, B, chunk=400):
    """A 中每個點到 B 的最近距離 (暴力法；A、B 都已抽樣。Jetson 沒有 scipy)。"""
    # 轉成 float32 省記憶體、加快運算
    A, B = A.astype(np.float32), B.astype(np.float32)
    # |b|²：對每個 B 點先算好
    bb = (B ** 2).sum(1)
    out = np.empty(len(A), np.float32)
    # 分塊處理 A (每塊 chunk 個點)，避免一次產生巨大的距離矩陣把記憶體吃光
    for s in range(0, len(A), chunk):
        a = A[s:s + chunk]
        # |a − b|² = |a|² + |b|² − 2·a·b：用一次矩陣乘法算出這一塊所有 A–B 配對的距離平方
        d2 = (a ** 2).sum(1)[:, None] + bb[None, :] - 2 * a @ B.T
        # 每個 a 取最小的距離平方再開根號；maximum(…, 0) 是防止浮點誤差造成的微小負數
        out[s:s + chunk] = np.sqrt(np.maximum(d2.min(1), 0))
    return out


def dominant_planes(P, extent, rng, count=3):
    """逐一找出最大的平面 (RANSAC)，並量每個平面的厚度 (絕對偏差中位數，單位：佔場景範圍的 %)。"""
    # 先隨機抽最多 6 萬個點，RANSAC 才不會太慢
    Q = P[rng.choice(len(P), min(len(P), 60000), replace=False)].astype(np.float64)
    # tau = 判定「點在平面上」的距離門檻 (場景範圍的 1%)；planes = 結果；rest = 還沒被歸類到任何平面的點
    tau, planes, rest = 0.01 * extent, [], Q
    # 每一輪找一個平面 (預設找 3 個)
    for _ in range(count):
        if len(rest) < 1000:
            break
        best = None
        # RANSAC：隨機挑 3 個點定義一個平面，數有多少點離它 < tau；重複 300 次，取點數最多的那個
        for _ in range(300):
            p0, p1, p2 = rest[rng.choice(len(rest), 3, replace=False)]
            # 兩個邊向量的外積 = 平面的法向量
            nrm = np.cross(p1 - p0, p2 - p0)
            norm = np.linalg.norm(nrm)
            # 三點幾乎在同一條線上 → 定義不出平面，跳過
            if norm < 1e-12:
                continue
            nrm /= norm
            # 點到平面的距離 = |(點 − p0) · 法向量|
            cnt = int((np.abs((rest - p0) @ nrm) < tau).sum())
            if best is None or cnt > best[0]:
                best = (cnt, p0, nrm)
        # 取得分最高的平面
        cnt, p0, nrm = best
        # 每個點到該平面的有號距離
        dist = (rest - p0) @ nrm
        band = np.abs(dist) < 0.04 * extent                            # 範圍放寬到 4%，才會把因漂移而錯開的另一層算進來
        # mad = 距離分布的「穩健標準差」：絕對偏差的中位數 × 1.4826 (對常態分布剛好等於標準差)；
        # 這就是「平面厚度」
        mad = float(np.median(np.abs(dist[band] - np.median(dist[band]))) * 1.4826)
        # 法向量統一朝上 (+y)，方便比較
        if nrm[1] < 0:
            nrm = -nrm
        # 記錄：法向量、佔抽樣點的比例、厚度 (佔場景範圍的 %)
        planes.append({"normal": nrm.tolist(), "share_of_points": cnt / len(Q), "thickness_pct_of_extent": 100 * mad / extent})
        rest = rest[np.abs(dist) >= tau]                               # 去掉這個平面再找下一個
    return planes


def map_consistency(P, FID, cams, extent, n, seed):
    """不需要真值的一致性指標，有、無回環兩個版本用同樣方式計算，可以直接比較 (都是愈小愈好，除了 coverage)：
    1. 軌跡首尾距離 / 路徑長 (拍攝時有走回起點才有意義；回環連接會直接影響這項)。
    2. 起點附近與終點附近的點雲重疊：終點的點到起點點雲的最近距離，漂移會讓同一面牆疊成兩層。
    3. 主要平面 (多半是地板、天花板) 的厚度：漂移會讓平面變厚或分成兩層。這項不是回環約束直接決定的，較能獨立反映整體一致性。"""
    rng = np.random.RandomState(seed)
    # 每張影格的相機位置
    pos = np.array([c["position"] for c in cams])
    # seg = 相鄰兩台相機之間的距離 (路徑的每一小段長度)
    seg = np.linalg.norm(np.diff(pos, axis=0), axis=1)
    # gap = 起點到終點的直線距離
    gap = float(np.linalg.norm(pos[0] - pos[-1]))
    # 指標 1：首尾距離 ÷ 路徑總長 (%)，以及首尾距離 ÷ 平均每步長度
    out = {"loop_gap_over_path_pct": 100 * gap / float(seg.sum()), "loop_gap_over_step": gap / float(np.median(seg))}
    # 指標 2：起點附近與終點附近的點雲重疊程度。k = 起點、終點各取幾張影格的點 (總數的 1/10，至少 2 張)
    k = max(2, n // 10)
    A0, B0 = P[FID < k], P[FID >= n - k]                               # 起點附近、終點附近的點
    if len(A0) > 100 and len(B0) > 100:
        covs, meds = [], []
        for r in range(3):                                             # 抽樣 3 次取中位數，降低抽樣雜訊
            rr = np.random.RandomState(seed + 100 + r)
            A = A0[rr.choice(len(A0), min(len(A0), 30000), replace=False)]      # 參考：起點的點
            B = B0[rr.choice(len(B0), min(len(B0), 6000), replace=False)]       # 查詢：終點的點
            d = _nn_dist(B, A)
            # 距離在場景範圍 5% 以內才算「有重疊」
            near = d <= 0.05 * extent
            # coverage = 有重疊的比例
            covs.append(float(near.mean()))
            # 重疊處的最近距離中位數 (佔場景範圍 %)：愈小代表兩次看到同一面牆時疊得愈齊
            meds.append(float(100 * np.median(d[near]) / extent) if near.any() else float("nan"))
        out["start_end_overlap"] = {"frames_each_end": k, "coverage": float(np.median(covs)), "median_nn_pct_of_extent": float(np.nanmedian(meds))}
    runs = [dominant_planes(P, extent, np.random.RandomState(seed + k)) for k in range(5)]     # 單次抽樣的雜訊不小，取 5 次的中位數
    # 指標 3：平面厚度。報告第一次抽樣找到的平面；厚度指標則取 5 次抽樣的中位數
    out["planes"] = runs[0]
    means = [float(np.mean([p["thickness_pct_of_extent"] for p in r[:2]])) for r in runs if r]
    if means:
        out["plane_thickness_mean_pct"] = float(np.median(means))
        out["plane_thickness_range_pct"] = [min(means), max(means)]
    return out


def export_stage(run, plan, args, variant=""):
    # variant = "" 表示讀串接結果 (stitch.json)；"_loop" 表示讀回環最佳化後的結果 (loop.json)。
    # 輸出的檔名會加上 variant，例如 map_loop.ply
    nb, frames, batches = len(plan["batches"]), plan["frames"], plan["batches"]
    n = len(frames)
    # S = 每批的 Sim(3)；links = 串接的品質紀錄 (兩個版本的品質數字都取自 stitch.json)
    S, links = read_transforms(run, variant)
    # V = 座標軸翻轉矩陣 (預設繞 x 軸轉 180°，把 OpenCV 的 y 向下變成 y 向上)
    V = np.eye(3) if args.no_flip else np.diag([1.0, -1.0, -1.0])     # 繞 x 軸轉 180°：OpenCV 的 y 向下 → y 向上
    # owned[bi] = 第 bi 批負責輸出的影格 (每張影格只輸出一次)
    owner, owned = owner_map(plan)

    # ---- 第一輪：相機位姿，並用抽樣的信心值決定門檻
    # 為什麼要兩輪：信心門檻要根據「所有影格」的信心分布決定，
    # 所以第一輪先收集每張影格的相機位姿與信心樣本、算出門檻，第二輪才真正挑點
    cams, conf_samples = {}, []
    for bi in range(nb):
        if not owned[bi]:
            continue
        # 一次只載入一批 (深度與影像很佔記憶體)
        b = load_batch(run, bi)
        # 這一批 → 第 1 批座標系的 Sim(3) (s, R, t)
        s, Rg, tg = S[bi]
        for f in owned[bi]:
            i = b["frames"].index(f)
            # 相機中心：先套 Sim(3) 換到第 1 批座標系，再套翻轉 V
            C = V @ s3_apply((s, Rg, tg), camera_center(b, i))[0]
            Rcw = V @ Rg @ b["E"][i][:, :3].T                             # 世界←相機 的旋轉
            cams[f] = {"frame": f, "time": frames[f]["time"], "batch": bi, "position": C, "rotation": Rcw,
                       "fx": float(b["K"][i][0, 0]), "fy": float(b["K"][i][1, 1]), "cx": float(b["K"][i][0, 2]), "cy": float(b["K"][i][1, 2])}
            # d = 深度、c = 信心 (都展平成一維)
            d, c = b["D"][i].ravel(), b["CF"][i].ravel()
            # valid：深度與信心都是有效的數字
            valid = np.isfinite(d) & (d > 0) & np.isfinite(c)
            # 每 4 個取 1 個當樣本 (省記憶體)，用來估計整體的信心分布
            conf_samples.append(c[valid][::4])
        del b
    # 門檻 = 信心分布的第 (100 − keep) 百分位 → 只保留信心最高的前 keep% 的點
    thr = float(np.percentile(np.concatenate(conf_samples), 100 - args.keep))
    log("信心門檻 %.3f (保留前 %g%%)" % (thr, args.keep))

    # ---- 第二輪：像素轉 3D、套各批轉換、合併
    # P = 座標、COL = 顏色、CONF = 信心、FID = 這個點來自哪一張影格 (用來分批上色與算指標)
    P, COL, CONF, FID = [], [], [], []
    for bi in range(nb):
        if not owned[bi]:
            continue
        # 第二輪同樣一次只載入一批
        b = load_batch(run, bi)
        s, Rg, tg = S[bi]
        for f in owned[bi]:
            i = b["frames"].index(f)
            # 這張影格每個像素的 3D 點 (批次座標系)
            pts = world_points(b, i)
            d, c = b["D"][i].ravel(), b["CF"][i].ravel()
            # ok：點有效、深度為正、信心 ≥ 門檻
            ok = np.isfinite(pts).all(1) & np.isfinite(d) & (d > 0) & np.isfinite(c) & (c >= thr)
            # 套 Sim(3) 轉到第 1 批座標系，再套翻轉 V；存成 float32 省空間
            P.append(((s3_apply((s, Rg, tg), pts[ok])) @ V.T).astype(np.float32))
            # 取出影像 (3, 高, 寬) → 轉成 (高, 寬, 3) → 展平成 (像素數, 3)，數值 0～1 換成 0～255 的 uint8 顏色
            COL.append(np.clip(np.moveaxis(b["IM"][i], 0, -1).reshape(-1, 3)[ok] * 255, 0, 255).astype(np.uint8))
            CONF.append(c[ok].astype(np.float32))
            # 記下每個點來自哪一張影格
            FID.append(np.full(int(ok.sum()), f, dtype=np.uint16))
        del b
        log("融合：第 %d/%d 批" % (bi + 1, nb))
    # 把所有批次、所有影格的片段接成一整個點雲
    P, COL, CONF, FID = (np.concatenate(x) for x in (P, COL, CONF, FID))
    stats = {"points_after_confidence": int(len(P))}

    # ---- 去除遠離場景的離群點 (以 0.5%～99.5% 百分位框，外擴 crop_margin 倍)
    if args.crop_margin >= 0:
        # 為了速度，只用約 40 萬個點來估計場景範圍
        sub = P[:: max(1, len(P) // 400000)]
        # 取 0.5%～99.5% 百分位當作「核心範圍」(忽略最極端的點)
        lo, hi = np.percentile(sub, 0.5, axis=0), np.percentile(sub, 99.5, axis=0)
        # 核心範圍往外擴 crop_margin 倍
        pad = (hi - lo) * args.crop_margin
        # 落在擴張後範圍內的點留下，其餘 (飛得很遠的離群點) 丟掉
        keep = ((P >= lo - pad) & (P <= hi + pad)).all(1)
        stats["outliers_removed"] = int((~keep).sum())
        P, COL, CONF, FID = P[keep], COL[keep], CONF[keep], FID[keep]
    # 用 1%～99% 百分位算「場景範圍」(對角線長度)，當作尺度的基準
    lo, hi = np.percentile(P, 1, axis=0), np.percentile(P, 99, axis=0)
    extent = float(np.linalg.norm(hi - lo))
    # 體素大小 = --voxel × 場景範圍
    size = args.voxel * extent
    # 體素降取樣：每個體素只留信心最高的點 → 點雲不會過度擁擠，也不再因為共用影格而重複
    sel = voxel_best(P, CONF, size)
    P, COL, CONF, FID = P[sel], COL[sel], CONF[sel], FID[sel]
    stats.update({"scene_extent": extent, "voxel_size": size, "points_final": int(len(P))})
    log("點雲：%d 點 (場景範圍 %.3f，體素 %.4f)" % (len(P), extent, size))

    # order = 依影格順序排列的相機
    order = [cams[f] for f in range(n)]
    pos = np.array([c["position"] for c in order])
    # step = 相機平均步長 (相鄰相機距離的中位數)；檢視器用它決定相機錐體的大小
    step = float(np.median(np.linalg.norm(np.diff(pos, axis=0), axis=1))) if len(pos) > 1 else 1.0
    stats["median_camera_step"] = step
    # 寫進 PLY 與軌跡檔頭的說明文字
    comment = "VGGT-Omega shared-frame stitching; units are VGGT units (not metres); %s" % ("OpenCV axes (y down)" if args.no_flip else "y up")
    write_ply(run / ("map%s.ply" % variant), P, COL, CONF, comment)

    # trajectory.txt：TUM 格式，每行 = 時間 位置 (x y z) 旋轉四元數 (qx qy qz qw)，相機→世界
    with open(run / ("trajectory%s.txt" % variant), "w", encoding="utf-8") as f:
        f.write("# timestamp(s) tx ty tz qx qy qz qw   (camera-to-world, %s)\n" % comment)
        for c in order:
            q = quat_xyzw(c["rotation"])
            f.write("%.4f %.6f %.6f %.6f %.6f %.6f %.6f %.6f\n" % (c["time"], *c["position"], *q))
    # cameras.json：每張影格的位置、旋轉、內參 (給檢視器與後續分析用)
    write_json(run / ("cameras%s.json" % variant), [{"frame": c["frame"], "time": c["time"], "batch": c["batch"], "position": c["position"],
                                       "rotation_cam_to_world": c["rotation"], "fx": c["fx"], "fy": c["fy"], "cx": c["cx"], "cy": c["cy"]} for c in order])

    # 建立互動檢視器 (單一 HTML 檔)
    viewer_info = build_viewer(run, plan, order, links, P, COL, FID, stats, args, variant)
    stats.update(viewer_info)

    # 不需要真值的一致性指標 (首尾距離、起終點重疊、平面厚度)
    consistency = map_consistency(P, FID, order, extent, n, plan["params"]["seed"])
    # gaps = 串接後，同一張共用影格的相機中心在兩批各算一次的差距 (獨立的一致性檢查)
    gaps = [g for lk in links for g in lk["camera_gap"]]
    # summary = 這個版本的摘要，會寫進 report.json，也用來比較有、無回環
    summary = {"points_final": stats["points_final"], "links": len(links),
               "residual_pct_median": float(np.median([lk["residual_pct"] for lk in links])) if links else None,
               "residual_pct_max": float(max(lk["residual_pct"] for lk in links)) if links else None,
               "camera_gap_over_step_median": float(np.median(gaps) / step) if gaps else None,
               "warnings": [{"link": lk["link"], "warnings": lk["warnings"]} for lk in links if lk["warnings"]], "consistency": consistency}
    # 一併讀入各步驟的耗時 (timings.json)，寫進報告
    timings = read_json(run / "timings.json") if (run / "timings.json").exists() else {}
    batch_meta = [read_json(batch_dir(run, b) / "batch.json") for b in range(nb) if (batch_dir(run, b) / "batch.json").exists()]
    # report.json：參數、摘要、每個連接的品質、各批推論資訊與說明
    write_json(run / ("report%s.json" % variant), {"variant": variant or "stitch", "created": dt.datetime.now().astimezone().isoformat(), "input": plan["source"], "params": plan["params"],
                                     "frames": n, "batches": nb, "summary": summary, "fusion": stats, "links": links, "timings_sec": timings,
                                     "inference": [{k: m[k] for k in ("batch", "frames", "forward_seconds", "cuda_peak_mb")} for m in batch_meta],
                                     "note": "座標單位是 VGGT 的任意單位；沒有使用任何 ground truth，品質只能用連接殘差與共用影格的相機差距檢查。"})
    log("完成：%s" % run)
    return summary


def build_viewer(run, plan, order, links, P, COL, FID, stats, args, variant=""):
    """把點雲 (必要時再降取樣到 --viewer-max-points)、相機軌跡、縮圖包成單一 HTML。"""
    # sel = 要放進網頁的點的索引 (預設全部)
    sel = np.arange(len(P))
    size = stats["voxel_size"]
    # 點太多網頁會卡：超過 --viewer-max-points 就改用更大的體素再降取樣 (只影響網頁；.ply 不受影響)
    if len(sel) > args.viewer_max_points:
        size *= (len(sel) / args.viewer_max_points) ** 0.5            # 點數大約和體素邊長的平方成反比，先估一個
        sel = voxel_best(P, np.ones(len(P), np.float32), size)
        # 上面只是估計，可能還是太多 → 逐步加大體素，直到夠少
        while len(sel) > args.viewer_max_points:
            size *= 1.1
            sel = voxel_best(P, np.ones(len(P), np.float32), size)
    # 每張影格做成縮圖 (最長邊 208、JPEG 品質 70)，轉成 base64 文字塞進 HTML，所以檢視器是單一檔案
    thumbs = []
    for c in order:
        im = Image.open(plan["frames"][c["frame"]]["path"]).convert("RGB")
        im.thumbnail((208, 208))
        bio = io.BytesIO()
        im.save(bio, "JPEG", quality=70)
        thumbs.append("data:image/jpeg;base64," + base64.b64encode(bio.getvalue()).decode())
    # 相機位置
    pos = np.array([c["position"] for c in order])
    # 點雲的範圍 (1%～99% 百分位)
    lo, hi = np.percentile(P[sel], 1, axis=0), np.percentile(P[sel], 99, axis=0)
    # 再把相機位置也包含進範圍 (相機可能在點雲外面)
    alo, ahi = np.minimum(lo, pos.min(0)), np.maximum(hi, pos.max(0))
    # data = 給網頁用的所有資料；座標、顏色、影格編號先轉成二進位再 base64，比 JSON 數字陣列小很多
    data = {"title": pathlib.Path(plan["source"].get("path", plan["source"].get("frames_dir", "影像"))).stem, "n": len(order), "nb": len(plan["batches"]),
            "npts": int(len(sel)), "pos": b64(P[sel].astype(np.float32)), "col": b64(COL[sel]), "fid": b64(FID[sel].astype(np.uint16)),
            "cams": [{"b": c["batch"], "t": c["time"], "pos": c["position"].tolist(), "R": c["rotation"].ravel().tolist()} for c in order],
            "thumbs": thumbs, "up": [0, -1, 0] if args.no_flip else [0, 1, 0],
            "view": {"pc": ((alo + ahi) / 2).tolist(), "pr": float((ahi - alo).max() / 2 * 1.1)},
            "frustum": float(stats["median_camera_step"]) * 0.45,
            "links": [{"link": lk["link"], "scale": lk["scale"], "residual": lk["residual_pct"], "warn": lk["warnings"]} for lk in links],
            "ply_points": stats["points_final"], "params": plan["params"]}
    # 回環版本在標題標註
    if variant == "_loop":
        data["title"] += "(回環最佳化)"
    # 檢視器範本 (HTML) 裡有三個佔位符號：three.js、OrbitControls、資料。這裡把它們換成實際內容，
    # 產生單一 HTML 檔
    html = (HERE / "viewer_template.html.in").read_text(encoding="utf-8")
    parts = {"/*__THREE__*/": (HERE / "assets/three.min.js").read_text(encoding="utf-8"),
             "/*__ORBIT__*/": (HERE / "assets/OrbitControls.js").read_text(encoding="utf-8"),
             "/*__DATA__*/": json.dumps(data, ensure_ascii=False)}
    for tok, s in parts.items():
        # 佔位符號必須剛好出現一次；內容裡也不能含 </script，否則會提早結束網頁裡的 script 標籤
        if html.count(tok) != 1 or "</script" in s.lower():
            raise RuntimeError("檢視器範本的佔位符號有問題：" + tok)
    # 檢查都通過後才真正替換 (先檢查再替換，避免只換了一半)
    for tok, s in parts.items():
        html = html.replace(tok, s)
    (run / ("viewer%s.html" % variant)).write_text(html, encoding="utf-8")
    log("檢視器：%d 點" % len(sel))
    return {"viewer_points": int(len(sel))}


def compare_variants(run, summaries):
    """把「沒有回環」和「有回環」兩個版本的指標並排寫進 compare.json，並印成表。"""
    # a = 沒有回環的指標、b = 有回環的指標
    a, b = summaries[""]["consistency"], summaries["_loop"]["consistency"]
    loop = read_json(run / "loop.json")

    def row(name, va, vb, unit=""):
        return {"metric": name, "stitch": va, "stitch_loop": vb, "unit": unit}
    # 每個指標一列：名稱、無回環的值、有回環的值、單位
    rows = [row("軌跡首尾距離 / 路徑長", a["loop_gap_over_path_pct"], b["loop_gap_over_path_pct"], "%"),
            row("軌跡首尾距離 / 相機步長", a["loop_gap_over_step"], b["loop_gap_over_step"], "步")]
    # 有些指標要資料足夠才算得出來，兩個版本都有才比較
    if "start_end_overlap" in a and "start_end_overlap" in b:
        rows.append(row("起點與終點點雲：重疊比例", a["start_end_overlap"]["coverage"], b["start_end_overlap"]["coverage"], "(愈大愈好)"))
        rows.append(row("起點與終點點雲：最近距離中位數 / 場景範圍", a["start_end_overlap"]["median_nn_pct_of_extent"], b["start_end_overlap"]["median_nn_pct_of_extent"], "%"))
    if "plane_thickness_mean_pct" in a and "plane_thickness_mean_pct" in b:
        rows.append(row("前兩大平面的厚度 / 場景範圍 (雜訊大，僅供參考)", a["plane_thickness_mean_pct"], b["plane_thickness_mean_pct"], "%"))
    # compare.json：指標對照、回環連接在最佳化前後的矛盾、最佳化成本、各版本找到的平面
    write_json(run / "compare.json", {"rows": rows, "loop_edge_before": loop.get("edge_error_before"), "loop_edge_after": loop.get("edge_error_after"),
                                      "optimise": loop.get("optimise"), "planes_stitch": a.get("planes"), "planes_stitch_loop": b.get("planes"),
                                      "note": "兩個版本用同樣方式計算，都沒有使用真值。首尾距離與起訖點重疊會直接受回環連接影響，平面厚度較能獨立反映整體一致性。"})
    log("---- 沒有回環 vs 有回環 ----")
    # 印成表格 (None 先換成 nan，才能用數字格式印出)
    for r in rows:
        log("%-34s %10.3f → %10.3f  %s" % (r["metric"], r["stitch"] if r["stitch"] is not None else float("nan"), r["stitch_loop"] if r["stitch_loop"] is not None else float("nan"), r["unit"]))


# ================================================================ 主程式
def parse_args(argv=None):
    # argparse：定義命令列參數。ArgumentDefaultsHelpFormatter 會在 --help 裡自動顯示每個參數的預設值
    ap = argparse.ArgumentParser(description="影片 → VGGT-Omega → 共用影格串接 → 點雲 (.ply)。不使用 ground truth。",
                                 formatter_class=argparse.ArgumentDefaultsHelpFormatter)
    # --video 與 --frames-dir 只能擇一
    src = ap.add_mutually_exclusive_group()
    src.add_argument("--video", help="輸入影片")
    src.add_argument("--frames-dir", help="改用已抽好影格的影像資料夾 (測試用)")
    ap.add_argument("--out", required=True, help="輸出資料夾 (每個影片一個)")
    # --steps：預設執行 frames、infer、stitch、export；回環要另外加 --loop
    ap.add_argument("--steps", default=",".join(x for x in STEPS if x != "loop"), help="要執行的步驟，逗號分隔：" + ",".join(STEPS) + "；loop 預設不執行，請加 --loop")
    # 以下依功能分組，--help 會分組顯示
    g = ap.add_argument_group("影格")
    g.add_argument("--stride-sec", type=float, default=1.0, help="相鄰影格的時間間隔 (秒)")
    g.add_argument("--start-sec", type=float, default=0.0, help="從影片第幾秒開始")
    g.add_argument("--end-sec", type=float, default=None, help="到影片第幾秒為止 (預設到結尾)")
    g.add_argument("--max-frames", type=int, default=None, help="最多取幾張影格")
    g.add_argument("--sharp-window", type=float, default=0.0, help="在目標時間前後幾秒內挑最清楚的一張；0 = 取最接近的一張")
    g.add_argument("--frame-long-side", type=int, default=1024, help="存檔影格的最長邊 (像素)")
    g = ap.add_argument_group("VGGT 與批次")
    g.add_argument("--res", type=int, default=None, help="VGGT 輸入解析度 (最長邊，需為 16 的倍數)；未指定時新規劃用 768，沿用 plan.json 時維持原值")
    g.add_argument("--batch", type=int, default=None, help="每批影像張數 (Jetson 8 GB 在 512 解析度下最多約 6 張)；未指定時新規劃用 4，沿用 plan.json 時維持原值")
    g.add_argument("--overlap", type=int, default=None, help="相鄰兩批共用的影像張數；未指定時新規劃用 2，沿用 plan.json 時維持原值")
    g.add_argument("--vggt-root", default=DEFAULT_VGGT_ROOT, help="VGGT-Omega 的程式碼與權重位置 (唯讀)")
    g.add_argument("--verify-weights", action="store_true", help="載入前核對權重檔的 SHA-256 (多花約 10 秒)")
    g.add_argument("--force", action="store_true", help="忽略已有的推論結果，全部重跑")
    g = ap.add_argument_group("串接與輸出")
    g.add_argument("--seed", type=int, default=0, help="抽樣用的亂數種子")
    g.add_argument("--keep", type=float, default=50.0, help="保留深度信心最高的前幾 %% 的點")
    g.add_argument("--voxel", type=float, default=0.001, help="體素大小，佔場景範圍的比例；每個體素只留一個點")
    g.add_argument("--crop-margin", type=float, default=0.5, help="去除遠離場景的離群點：核心範圍外擴的倍數；負數 = 不去除")
    g.add_argument("--viewer-max-points", type=int, default=500000, help="網頁檢視器最多顯示的點數")
    g.add_argument("--no-flip", action="store_true", help="不要把 y 向下翻成 y 向上 (保持 OpenCV 座標)")
    g.add_argument("--loop", action="store_true", help="串接後做回環最佳化 (拍攝時有走回曾經去過的地方才有用)，並輸出有、無回環兩個版本方便比較")
    g.add_argument("--loop-min-gap", type=int, default=None, help="回環候選的兩張影格至少相隔幾張 (預設：影格數的 1/3，至少 6)")
    # a = 解析結果；底下檢查參數是否合理
    a = ap.parse_args(argv)
    # 解析度必須是 16 的倍數 (VGGT 以 16×16 像素為一個 patch)
    if a.res is not None and a.res % 16:
        ap.error("--res 必須是 16 的倍數")
    # 步驟名稱必須認得
    unknown = [s for s in a.steps.split(",") if s not in STEPS]
    if unknown:
        ap.error("不認得的步驟：%s" % unknown)
    return a


def main(argv=None) -> int:
    args = parse_args(argv)
    # run = 輸出資料夾 (每支影片一個)，沒有就建立
    run = pathlib.Path(args.out).resolve()
    run.mkdir(parents=True, exist_ok=True)
    # 要執行的步驟，依固定順序排列
    steps = [s for s in STEPS if s in args.steps.split(",")]
    # --loop：如果步驟裡沒有明確列出 loop，就自動插在 stitch 之後
    if args.loop and "loop" not in steps and "stitch" in steps:
        steps.insert(steps.index("stitch") + 1, "loop")      # --loop：串接之後接著做回環
    # frames 步驟需要影片或影格資料夾
    if "frames" in steps and not (args.video or args.frames_dir):
        raise SystemExit("執行 frames 步驟需要 --video 或 --frames-dir")
    # timings.json 累計各步驟耗時 (秒)；只重跑某一步時，其他步驟原本的數字會保留
    timings = read_json(run / "timings.json") if (run / "timings.json").exists() else {}

    # timed(名稱, 函式, 參數 ...)：執行函式並計時，把耗時寫進 timings.json，回傳函式的結果
    def timed(name, fn, *a):
        t = time.perf_counter()
        out = fn(*a)
        timings[name] = round(time.perf_counter() - t, 2)
        write_json(run / "timings.json", timings)
        return out

    # 步驟 1：frames → 取得 plan。沒有執行 frames 的話，就改讀已經存在的 plan.json
    plan = timed("frames", frames_stage, run, args) if "frames" in steps else None
    if plan is None:
        if not (run / "plan.json").exists():
            raise SystemExit("找不到 %s，請先執行 frames 步驟" % (run / "plan.json"))
        plan = read_json(run / "plan.json")
        # 如果命令列改了 --res / --batch / --overlap，重新規劃批次
        plan = apply_overrides(run, plan, args)
        log("沿用 plan.json：%d 張影格、%d 批、解析度 %d" % (len(plan["frames"]), len(plan["batches"]), plan["params"]["res"]))
    # 步驟 2：VGGT 推論 (已經有結果的批次會跳過)
    if "infer" in steps:
        timed("infer", infer_stage, run, plan, args)
    # 步驟 3：共用影格串接
    if "stitch" in steps:
        timed("stitch", stitch_stage, run, plan, args)
    # 步驟 3b：回環最佳化 (--loop)
    if "loop" in steps:
        timed("loop", loop_stage, run, plan, args)
    # 步驟 4：輸出成品
    if "export" in steps:
        # variants = 要輸出的版本。"" = 只有串接 (沒有回環)；有回環成功時再加上 "_loop"
        variants = [""]
        if args.loop and (run / "loop.json").exists() and read_json(run / "loop.json").get("status") == "ok":
            variants.append("_loop")                     # 有回環：兩個版本都輸出，方便比較
        # summaries = 各版本的摘要，最後用來比較有、無回環
        summaries = {}
        for v in variants:
            summaries[v] = timed("export" + v, export_stage, run, plan, args, v)
            rp = run / ("report%s.json" % v)
            if rp.exists():                              # 報告是在 export 裡寫的，當時還沒有 export 自己的耗時，這裡補上
                rep = read_json(rp)
                rep["timings_sec"] = timings
                write_json(rp, rep)
        # 把「沒有回環」版本的摘要印到畫面上
        log("摘要：%s" % json.dumps(summaries[""], ensure_ascii=False, default=_json_default))
        # 兩個版本都有，才做比較
        if len(variants) == 2:
            compare_variants(run, summaries)
    # 結束碼 0 = 成功 (MemoryGuard 因記憶體不足中止時則是 3)
    return 0


# 只有直接執行這個檔案時才跑 main()；被別的程式 import 時 (例如 tests/ 裡的腳本) 不會執行
if __name__ == "__main__":
    sys.exit(main())
