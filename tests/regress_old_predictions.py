#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""回歸測試：確認新程式算出的串接結果，和先前已驗證過的結果一致。整個測試不使用任何 ground truth。

先前在 TUM freiburg1_room 的 AVI 影格 (46 張，每秒 1 張，11 批，每批 6 張、重疊 2 張) 上，
共用影格串接得到各批相對第 1 批的累積尺度如下 (EXPECTED，取到小數 4 位)。

測試 A (快，不需要 GPU)：沿用舊的推論結果 predictions.pt，只跑新程式的 stitch 步驟，尺度必須吻合。
測試 B (--full，需要 GPU，約 2 分鐘)：從影格開始整個重跑 (含推論)，並和舊的 predictions.pt 逐項比較。

用法 (在 Jetson 的專案資料夾裡執行)：
  ./run_on_jetson.sh --script tests/regress_old_predictions.py            # 測試 A
  ./run_on_jetson.sh --script tests/regress_old_predictions.py --full     # 測試 A + B
"""
import argparse
import json
import pathlib
import shutil
import sys

import numpy as np
import torch

PROJECT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT))
import vggt_pipeline as vp   # noqa: E402

OLD = pathlib.Path("/mnt/vggt-data/results/overlap-avi")
EXPECTED = [1.0000, 1.1329, 1.1614, 1.1747, 1.1365, 1.1477, 1.0784, 0.9421, 1.1974, 1.0872, 0.8485]


def check(name, ok, detail=""):
    print("%s  %s  %s" % ("PASS" if ok else "FAIL", name, detail), flush=True)
    return ok


def fresh(path: pathlib.Path):
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True)


def scales_of(run):
    return [t["s"] for t in json.loads((run / "stitch.json").read_text())["transforms"]]


def test_a(out: pathlib.Path) -> bool:
    fresh(out)
    vp.main(["--frames-dir", str(OLD / "frames"), "--out", str(out), "--steps", "frames", "--res", "512", "--batch", "6", "--overlap", "2"])
    plan = json.loads((out / "plan.json").read_text())
    ok = check("批次規劃：11 批", len(plan["batches"]) == 11, "實際 %d 批" % len(plan["batches"]))
    for b, idxs in enumerate(plan["batches"]):                                   # 接上舊的推論結果
        old = OLD / "res512" / ("b%d" % b)
        ok &= check("第 %d 批的影格和舊資料相同" % b, json.loads((old / "frame_indices.json").read_text()) == [30 * i for i in idxs])
        d = vp.batch_dir(out, b)
        d.mkdir(parents=True)
        (d / "predictions.pt").symlink_to(old / "predictions.pt")
        vp.write_json(d / "batch.json", {"batch": b, "frames": idxs, "times": [plan["frames"][i]["time"] for i in idxs], "res": 512})
    vp.main(["--out", str(out), "--steps", "stitch"])
    got = scales_of(out)
    ok &= check("11 個累積尺度和舊結果一致 (誤差 < 6e-5)", all(abs(g - e) < 6e-5 for g, e in zip(got, EXPECTED)),
                "新 %s" % " ".join("%.4f" % g for g in got))
    return bool(ok)


def test_b(out: pathlib.Path) -> bool:
    fresh(out)
    vp.main(["--frames-dir", str(OLD / "frames"), "--out", str(out), "--steps", "frames,infer,stitch", "--res", "512", "--batch", "6", "--overlap", "2"])
    got = scales_of(out)
    ok = check("全部重跑後，累積尺度與舊結果相差 < 0.5%", all(abs(g / e - 1) < 0.005 for g, e in zip(got, EXPECTED)),
               "新 %s" % " ".join("%.4f" % g for g in got))
    worst_d = worst_e = 0.0
    for b in range(11):
        new = torch.load(vp.batch_dir(out, b) / "predictions.pt", map_location="cpu", weights_only=True)
        old = torch.load(OLD / "res512" / ("b%d" % b) / "predictions.pt", map_location="cpu", weights_only=True)
        dn, do = new["depth"].float(), old["depth"].float()
        worst_d = max(worst_d, float((dn - do).abs().max() / do.abs().median()))
        worst_e = max(worst_e, float((new["extrinsic"].float() - old["extrinsic"].float()).abs().max()))
    ok &= check("深度與舊結果的最大相對差異 < 1%", worst_d < 0.01, "最大 %.5f" % worst_d)
    ok &= check("相機外參與舊結果的最大差異 < 0.01", worst_e < 0.01, "最大 %.5f" % worst_e)
    return bool(ok)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true", help="也做測試 B (含 GPU 推論)")
    ap.add_argument("--workdir", default=str(PROJECT / "runs"), help="測試輸出放在哪裡")
    a = ap.parse_args()
    work = pathlib.Path(a.workdir)
    ok = test_a(work / "_regress_a")
    if a.full:
        ok &= test_b(work / "_regress_b")
    print("\n結果：%s" % ("全部通過" if ok else "有項目失敗"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
