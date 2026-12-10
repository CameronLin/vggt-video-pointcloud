#!/usr/bin/env python3
"""量 compare_overlap.py 裡「點雲最近鄰距離」的下限。

兩朵完全一樣的點雲，因為各自降取樣，最近鄰距離也不會是 0。這支腳本拿同一朵點雲 (compare_overlap.py 該組別的
「參考」成品)，隨機切成互不重疊的兩份 (各 20 萬點)，互相算最近鄰距離，用和 compare_overlap.py 完全相同的函式與單位
(佔場景範圍的百分比)。得到的數字就是「兩朵一樣的點雲只因為取樣不同」會有的距離。

用法 (在 Jetson 上)：./run_on_jetson.sh --script tests/noise_floor_overlap.py [--mode <組別>]
(組別見 compare_overlap.py，預設 ov1-768)
唯讀；結果寫到 runs/_exp/ 底下：ov1-768 → ov1/noise_floor.json，其他 → <輸出資料夾>/noise_floor_<組別>.json。
"""
import json

import numpy as np

from compare_overlap import MODE, N_SAMPLE, OUT_DIR, PAIRS, RUNS, SEED, nn_dist, pct, read_ply_xyz


def main():
    rng = np.random.RandomState(SEED)
    result = {}
    for name, d2, _ in PAIRS:
        for variant in ("", "_loop"):
            tag = name + (" 有回環" if variant else " 無回環")
            p = read_ply_xyz(RUNS / d2 / ("map%s.ply" % variant))
            lo, hi = np.percentile(p, 1, axis=0), np.percentile(p, 99, axis=0)
            extent = float(np.linalg.norm(hi - lo))
            perm = rng.permutation(len(p))                      # 打亂後前後切開 → 兩份互不重疊
            a, b = p[perm[:N_SAMPLE]], p[perm[N_SAMPLE:2 * N_SAMPLE]]
            both = np.concatenate([nn_dist(a, b), nn_dist(b, a)])
            r = {"points": len(p), "extent": extent,
                 "nn_median_pct_extent": 100 * pct(both, 50) / extent,
                 "nn_p90_pct_extent": 100 * pct(both, 90) / extent,
                 "nn_p99_pct_extent": 100 * pct(both, 99) / extent,
                 "within_1pct_extent": float((both < 0.01 * extent).mean())}
            result[tag] = r
            print("== %s | 點數 %d | 場景範圍 %.3f" % (tag, len(p), extent))
            print("   同一朵點雲、不重疊取樣：最近鄰距離 中位數 %.3f%%  p90 %.3f%%  p99 %.3f%%  | 距離 < 1%% 範圍的點占 %.1f%%"
                  % (r["nn_median_pct_extent"], r["nn_p90_pct_extent"], r["nn_p99_pct_extent"], 100 * r["within_1pct_extent"]))
    out = RUNS / OUT_DIR / ("noise_floor.json" if MODE == "ov1-768" else "noise_floor_%s.json" % MODE)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=1))
    print("\n已寫入", out)


if __name__ == "__main__":
    main()
