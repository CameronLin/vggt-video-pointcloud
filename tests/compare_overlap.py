#!/usr/bin/env python3
"""比較 overlap = 1 與 overlap = 2 的成品（沒有真值，只量「兩者差多少」，不代表誰比較準）。

用法 (在 Jetson 上)：
    ./run_on_jetson.sh --script tests/compare_overlap.py [--mode <組別>]

組別 (--mode，預設 ov1-768)。每組是「參考 vs 另一個」，下面程式與輸出裡的 ov2 = 參考、ov1 = 另一個：
  ov1-768           解析度 768：overlap 2 (參考) vs overlap 1
  res688-ov         解析度 688：overlap 2 (參考) vs overlap 1
  res688-vs-768     overlap 2：768 (參考) vs 688
  res688-vs-768-ov1 overlap 1：768 (參考) vs 688

對每支影片、每個版本 (無回環 / 有回環)：
  1. 相機：兩邊影格相同，用相機位置做 Sim(3) 對齊 (Umeyama)，再看每張影格相機位置的差異。
  2. 點雲：把同一個 Sim(3) 套到「另一個」的點雲，雙向算最近鄰距離 (Chamfer)。
所有距離都除以「場景範圍」(對齊後參考點雲，各軸 1%–99% 範圍的對角線)，用百分比表示。
唯讀：只讀取 runs/ 裡的檔案，結果寫到 runs/_exp/ 底下 (見 MODES)。
"""
import json
import pathlib
import sys

import numpy as np
import torch

HERE = pathlib.Path(__file__).resolve().parent.parent
RUNS = HERE / "runs"
# 組別 → (影片清單 [(影片, 參考資料夾, 另一個資料夾)], 輸出資料夾 (在 runs/ 底下), 輸出檔名)
BASE768 = {"IMG_8873": "IMG_8873", "IMG_8875": "IMG_8875_final", "IMG_8877": "IMG_8877"}   # 解析度 768、overlap 2 的成品
VIDEOS = list(BASE768)
MODES = {
    "ov1-768": ([(v, BASE768[v], "_exp/ov1/" + v) for v in VIDEOS], "_exp/ov1", "compare_ov.json"),
    "res688-ov": ([(v, "_exp/res688/ov2/" + v, "_exp/res688/ov1/" + v) for v in VIDEOS], "_exp/res688", "compare_ov.json"),
    "res688-vs-768": ([(v, BASE768[v], "_exp/res688/ov2/" + v) for v in VIDEOS], "_exp/res688", "compare_res.json"),
    "res688-vs-768-ov1": ([(v, "_exp/ov1/" + v, "_exp/res688/ov1/" + v) for v in VIDEOS], "_exp/res688", "compare_res_ov1.json"),
}
MODE = sys.argv[sys.argv.index("--mode") + 1] if "--mode" in sys.argv else "ov1-768"
PAIRS, OUT_DIR, OUT_NAME = MODES[MODE]
N_SAMPLE = 200_000        # 點雲各取這麼多點 (固定亂數種子) 來算最近鄰
SEED = 0

PLY_DTYPE = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("r", "u1"), ("g", "u1"), ("b", "u1"), ("conf", "<f4")])


def read_ply_xyz(path):
    """讀這個 pipeline 輸出的 binary PLY，只回傳座標 (N, 3)。"""
    with open(path, "rb") as f:
        n = None
        while True:
            line = f.readline().decode("ascii", "replace").strip()
            if line.startswith("element vertex"):
                n = int(line.split()[-1])
            if line == "end_header":
                break
        data = np.fromfile(f, dtype=PLY_DTYPE, count=n)
    return np.stack([data["x"], data["y"], data["z"]], 1).astype(np.float64)


def read_traj(path):
    """TUM 軌跡檔 → 相機位置 (N, 3)。"""
    rows = [l.split() for l in open(path) if l.strip() and not l.startswith("#")]
    return np.array([[float(r[1]), float(r[2]), float(r[3])] for r in rows])


def umeyama(src, dst):
    """Sim(3)：dst ≈ s·R·src + t (最小平方)。"""
    mu_s, mu_d = src.mean(0), dst.mean(0)
    xs, xd = src - mu_s, dst - mu_d
    cov = xd.T @ xs / len(src)
    U, D, Vt = np.linalg.svd(cov)
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        S[2, 2] = -1                                  # 避免鏡射
    R = U @ S @ Vt
    s = np.trace(np.diag(D) @ S) / xs.var(0).sum()
    t = mu_d - s * R @ mu_s
    return s, R, t


def nn_dist(a, b, chunk=512):
    """a 的每個點到 b 最近點的距離。

    兩步驟 (原本直接用不走矩陣乘法的 cdist，在 Jetson 上太慢)：
      1. 座標先置中並縮放到範圍 ≈ 1，用矩陣乘法版的 cdist (GPU，分段計算) 找出每個點的最近鄰「索引」。
         縮放後平方距離的 float32 誤差遠小於最近鄰距離的平方，所以挑出的最近鄰是對的 (最多在幾乎一樣近的點之間選錯)。
      2. 用 float64 對挑出的那一對重算精確距離，回傳的是這個距離。
    """
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    center = b.mean(0)
    scale = float(np.linalg.norm(np.percentile(b, 99, axis=0) - np.percentile(b, 1, axis=0)))
    A = torch.from_numpy((a - center) / scale).float().to(dev)
    B = torch.from_numpy((b - center) / scale).float().to(dev)
    idx = []
    for i in range(0, len(A), chunk):
        d = torch.cdist(A[i:i + chunk], B)                         # 預設：大矩陣走矩陣乘法，很快
        idx.append(d.argmin(1).cpu())
    idx = torch.cat(idx).numpy()
    return np.linalg.norm(a - b[idx], axis=1)


def pct(x, q):
    return float(np.percentile(x, q))


def main():
    rng = np.random.RandomState(SEED)
    result = {}
    for name, d2, d1 in PAIRS:
        for variant in ("", "_loop"):
            tag = name + (" 有回環" if variant else " 無回環")
            c2 = read_traj(RUNS / d2 / ("trajectory%s.txt" % variant))
            c1 = read_traj(RUNS / d1 / ("trajectory%s.txt" % variant))
            assert len(c1) == len(c2), "影格數不同"
            path = float(np.linalg.norm(np.diff(c2, axis=0), axis=1).sum())          # overlap=2 軌跡的路徑長
            raw = np.linalg.norm(c1 - c2, axis=1)                                     # 完全不對齊 (兩邊都以第 1 批為基準)
            s, R, t = umeyama(c1, c2)
            c1a = (s * (R @ c1.T)).T + t
            err = np.linalg.norm(c1a - c2, axis=1)                                    # Sim(3) 對齊後的差異

            p2 = read_ply_xyz(RUNS / d2 / ("map%s.ply" % variant))
            p1 = read_ply_xyz(RUNS / d1 / ("map%s.ply" % variant))
            p1a = (s * (R @ p1.T)).T + t
            lo, hi = np.percentile(p2, 1, axis=0), np.percentile(p2, 99, axis=0)
            extent = float(np.linalg.norm(hi - lo))                                   # 場景範圍
            a = p1a[rng.choice(len(p1a), min(N_SAMPLE, len(p1a)), replace=False)]
            b = p2[rng.choice(len(p2), min(N_SAMPLE, len(p2)), replace=False)]
            d12, d21 = nn_dist(a, b), nn_dist(b, a)                                   # 雙向最近鄰距離
            both = np.concatenate([d12, d21])

            r = {"frames": len(c1), "points_ov2": len(p2), "points_ov1": len(p1), "path_len": path, "extent": extent,
                 "sim3_scale": float(s),
                 "cam_unaligned_rmse_pct_path": 100 * float(np.sqrt((raw ** 2).mean())) / path,
                 "cam_rmse_pct_path": 100 * float(np.sqrt((err ** 2).mean())) / path,
                 "cam_max_pct_path": 100 * float(err.max()) / path,
                 "cam_max_frame": int(err.argmax()),
                 "cam_err_per_frame_pct_path": [round(100 * float(e) / path, 2) for e in err],
                 "pts_nn_median_pct_extent": 100 * pct(both, 50) / extent,
                 "pts_nn_p90_pct_extent": 100 * pct(both, 90) / extent,
                 "pts_nn_p99_pct_extent": 100 * pct(both, 99) / extent,
                 "pts_nn_ov1_to_ov2_median_pct": 100 * pct(d12, 50) / extent,
                 "pts_nn_ov2_to_ov1_median_pct": 100 * pct(d21, 50) / extent,
                 "pts_within_1pct_extent": float((both < 0.01 * extent).mean())}
            result[tag] = r
            print("== %s | 影格 %d | 路徑長 %.3f | 場景範圍 %.3f | Sim(3) 尺度 %.3f" % (tag, r["frames"], path, extent, s))
            print("   相機位置差異 (佔路徑長)：未對齊 RMSE %.2f%% → 對齊後 RMSE %.2f%%，最大 %.2f%% (影格 %d)"
                  % (r["cam_unaligned_rmse_pct_path"], r["cam_rmse_pct_path"], r["cam_max_pct_path"], r["cam_max_frame"]))
            print("   點雲最近鄰距離 (佔場景範圍)：中位數 %.3f%%  p90 %.3f%%  p99 %.3f%%  | 距離 < 1%% 範圍的點占 %.1f%%"
                  % (r["pts_nn_median_pct_extent"], r["pts_nn_p90_pct_extent"], r["pts_nn_p99_pct_extent"], 100 * r["pts_within_1pct_extent"]))
    out = RUNS / OUT_DIR / OUT_NAME
    out.write_text(json.dumps(result, ensure_ascii=False, indent=1))
    print("\n已寫入", out)


if __name__ == "__main__":
    main()
