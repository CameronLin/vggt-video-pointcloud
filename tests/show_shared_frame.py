#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用真實輸出示範「共用影格」到底是怎麼共用的 (只讀取，不改任何檔案、不載入模型)。

做法：取第 1 批 (b000) 與第 2 批 (b001) 的 predictions.pt，
  1. 確認兩批都含有同樣的幾張影格 (共用影格)
  2. 在共用影格上挑同一個像素，看它在兩個座標系裡的 3D 座標有多不同
  3. 用 link() 求出轉換，把第 2 批的點換到第 1 批座標系，看它落在哪裡
  4. 取只存在第 2 批的影格上的一個點，示範這個轉換怎麼把「新的內容」接到第 1 批的地圖上

用法：./run_on_jetson.sh --script tests/show_shared_frame.py runs/IMG_8875_final
"""
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import vggt_pipeline as vp   # noqa: E402

run = pathlib.Path(sys.argv[1]).resolve()
plan = vp.read_json(run / "plan.json")
A, B = vp.load_batch(run, 0), vp.load_batch(run, 1)         # A = 第 1 批 (前一批)，B = 第 2 批 (後一批)
shared = [f for f in B["frames"] if f in A["frames"]]
np.set_printoptions(precision=3, suppress=True)
f2 = lambda v: "(" + ", ".join("%+.3f" % x for x in v) + ")"

print("=" * 72)
print("1. 兩批各包含哪些影格 (數字 = 全域影格序號，也就是第幾秒的那一張)")
print("   第 1 批 (b000)：", A["frames"])
print("   第 2 批 (b001)：", B["frames"])
print("   共用影格        ：", shared, " ← 同一個檔案，被丟進 VGGT 兩次 (各一批)")
for f in shared:
    print("   影格 %d 的檔案：%s" % (f, plan["frames"][f]["path"]))

f = shared[0]
ia, ib = A["frames"].index(f), B["frames"].index(f)
pa, pb = vp.world_points(A, ia), vp.world_points(B, ib)
h, w = A["D"][ia].shape
print("=" * 72)
print("2. 同一張影像 (影格 %d)，在兩批裡各是第幾張、相機在哪裡" % f)
print("   在第 1 批裡是第 %d 張；在第 2 批裡是第 %d 張" % (ia + 1, ib + 1))
print("   影像大小 %d×%d = %s 個像素，兩批的像素排列順序完全相同" % (w, h, format(h * w, ",")))
print("   相機位置 (第 1 批座標系)：", f2(vp.camera_center(A, ia)), "  ← 離原點有一段距離")
print("   相機位置 (第 2 批座標系)：", f2(vp.camera_center(B, ib)), "  ← 第 2 批的第 1 張，相機就是原點")

v, u = h // 2, w // 2
k = v * w + u
print("=" * 72)
print("3. 取同一個像素 (欄 u=%d, 列 v=%d，就是影像正中央)" % (u, v))
print("   在第 1 批：深度 %.3f，信心 %.2f → 3D 座標 %s" % (A["D"][ia][v, u], A["CF"][ia][v, u], f2(pa[k])))
print("   在第 2 批：深度 %.3f，信心 %.2f → 3D 座標 %s" % (B["D"][ib][v, u], B["CF"][ib][v, u], f2(pb[k])))
print("   兩個座標「看起來」完全不同，但其實是現實中的同一個點，只是座標系不同 (原點、方向、尺度都不一樣)")

rng = np.random.RandomState(plan["params"]["seed"])
M, res, n, per_frame = vp.link(A, B, shared, rng)
s, R, t = M
print("=" * 72)
print("4. link()：用共用影格上的大量對應點，求出「第 2 批 → 第 1 批」的轉換 (Sim(3))")
print("   每張共用影格通過濾除的像素數：", per_frame, "→ 實際抽樣 %s 對點" % format(n, ","))
print("   縮放 s = %.4f" % s)
print("   旋轉 = %.2f°" % vp.rotation_angle_deg(R))
print("   平移 t =", f2(t))
print("   相對殘差 = %.2f%% (對齊後還差多少，佔點雲分散程度)" % (res * 100))

print("=" * 72)
print("5. 把第 2 批的那個像素，用這組轉換換到第 1 批的座標系")
q = vp.s3_apply(M, pb[k])[0]
print("   第 2 批座標 %s" % f2(pb[k]))
print("   換算後      %s" % f2(q))
print("   第 1 批本來 %s" % f2(pa[k]))
print("   兩者相差 %.4f (VGGT 單位)" % np.linalg.norm(q - pa[k]))
ca, cb = A["CF"][ia].ravel(), B["CF"][ib].ravel()
m = (np.isfinite(pa).all(1) & np.isfinite(pb).all(1) & (ca >= np.median(ca)) & (cb >= np.median(cb)) & (A["D"][ia].ravel() > 0) & (B["D"][ib].ravel() > 0))
d = np.linalg.norm(vp.s3_apply(M, pb[m]) - pa[m], axis=1)
print("   影格 %d 上所有通過濾除的 %s 個像素：相差的中位數 %.4f，90%% 的像素相差在 %.4f 以內" % (f, format(int(m.sum()), ","), np.median(d), np.quantile(d, 0.9)))
print("   (對照：整張影像的點雲分散程度約 %.3f)" % np.median(np.linalg.norm(pa[m] - pa[m].mean(0), axis=1)))

new = [x for x in B["frames"] if x not in A["frames"]]
if new:
    g = new[0]
    ig = B["frames"].index(g)
    pg = vp.world_points(B, ig)
    kk = (h // 2) * w + w // 2
    print("=" * 72)
    print("6. 接上「新的內容」：影格 %d 只存在於第 2 批，第 1 批從來沒看過它" % g)
    print("   它中央像素在第 2 批座標系：%s" % f2(pg[kk]))
    print("   用同一組轉換換過去      ：%s  ← 現在它有了「第 1 批座標系」的座標" % f2(vp.s3_apply(M, pg[kk])[0]))
    cg = vp.camera_center(B, ig)
    print("   影格 %d 的相機位置：第 2 批座標 %s → 第 1 批座標 %s" % (g, f2(cg), f2(vp.s3_apply(M, cg)[0])))
    print("   這就是串接：共用影格 %s 求出轉換，整個第 2 批 (包含影格 %s) 都用這組轉換搬到第 1 批的座標系" % (shared, new))
print("=" * 72)
