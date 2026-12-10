#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""平面厚度指標的雜訊有多大？用不同亂數種子對同一份點雲重複計算，再比較「沒有回環」與「有回環」兩版。
用法：./run_on_jetson.sh --script tests/plane_noise_check.py runs/IMG_8875_final"""
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import vggt_pipeline as vp   # noqa: E402


def read_ply(path):
    raw = pathlib.Path(path).read_bytes()
    end = raw.index(b"end_header\n") + len(b"end_header\n")
    n = int([l for l in raw[:end].decode().splitlines() if l.startswith("element vertex")][0].split()[2])
    rec = np.frombuffer(raw, dtype=[("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("r", "u1"), ("g", "u1"), ("b", "u1"), ("c", "<f4")], count=n, offset=end)
    return np.stack([rec["x"], rec["y"], rec["z"]], 1)


run = pathlib.Path(sys.argv[1])
res = {}
for name in ("map.ply", "map_loop.ply"):
    P = read_ply(run / name)
    lo, hi = np.percentile(P, 1, axis=0), np.percentile(P, 99, axis=0)
    extent = float(np.linalg.norm(hi - lo))
    vals = []
    for seed in range(10):
        planes = vp.dominant_planes(P, extent, np.random.RandomState(seed))
        vals.append(float(np.mean([p["thickness_pct_of_extent"] for p in planes[:2]])))
    res[name] = np.array(vals)
    print("%-13s 前兩大平面厚度 (佔場景範圍 %%)：中位數 %.3f，範圍 %.3f–%.3f，10 個種子 %s" % (name, np.median(vals), min(vals), max(vals), " ".join("%.3f" % v for v in vals)))
d = res["map_loop.ply"] - res["map.ply"]
print("同一個種子下，有回環減沒有回環：平均 %+.3f，%d/10 個種子是有回環比較厚" % (d.mean(), int((d > 0).sum())))
