#!/bin/bash
# 在 Jetson 上執行 vggt_pipeline.py 的啟動腳本：設定好 CUDA 函式庫、Python 路徑，其餘參數原樣傳給程式。
#   用法：./run_on_jetson.sh --video input/IMG_8875.MOV --out runs/IMG_8875
#   跑別的腳本 (例如回歸測試)：./run_on_jetson.sh --script tests/regress_old_predictions.py [參數]
# 需要的外部資源 (唯讀)：VGGT-Omega 的程式碼與權重，位置可用環境變數 VGGT_ROOT 覆蓋。
HERE="$(cd "$(dirname "$0")" && pwd)"
VGGT_ROOT="${VGGT_ROOT:-/mnt/vggt-data/pycuvslam-test/20261107-190235-vggt-omega}"
export VGGT_ROOT
# CUDA 函式庫是從 .deb 解開使用的，沒有安裝在系統裡
export LD_LIBRARY_PATH=/mnt/vggt-data/cuda-runtime/root/usr/local/cuda-12.6/targets/aarch64-linux/lib:/mnt/vggt-data/cuda-runtime/root/usr/lib/aarch64-linux-gnu
# vggt_omega 套件 + 主 venv 的 torch / cv2 / numpy / PIL
export PYTHONPATH="$VGGT_ROOT/source/vggt-omega:/mnt/vggt-data/venv/lib/python3.10/site-packages"
export PYTHONDONTWRITEBYTECODE=1
# 系統根目錄快滿了，暫存檔一律放資料碟
mkdir -p "$HERE/tmp"
export TMPDIR="$HERE/tmp"
cd "$HERE"
SCRIPT="$HERE/vggt_pipeline.py"
if [ "$1" = "--script" ]; then SCRIPT="$HERE/$2"; shift 2; fi
exec "$VGGT_ROOT/venv/bin/python" -u "$SCRIPT" "$@"
