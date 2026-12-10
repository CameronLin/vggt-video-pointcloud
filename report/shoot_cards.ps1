# 用 Edge 無頭模式產生展示站的截圖：卡片/載入前的點雲圖 img/<視角>_cloud.png，與分享預覽圖 img/og.png。
# 順序：node report/build_site.js → 這支 → 再 build 一次（讓頁面找到新圖）。
# og.png 需要首頁的 3D 動畫資料（fetch），所以要先開預覽伺服器：node report/serve_site.js（預設 http://localhost:8765）
param([string]$Site = (Join-Path $PSScriptRoot "..\..\vggt-demo-site"), [string]$Server = "http://localhost:8765")
$edge = @("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "C:\Program Files\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw "找不到 Edge" }
$root = (Resolve-Path $Site).Path
$site = $root.Replace('\', '/')
$flags = @("--headless=new", "--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--virtual-time-budget=20000")
foreach ($slug in "handheld", "x3-floor", "x3-desk") {
    $out = Join-Path $root "img\${slug}_cloud.png"
    & $edge @flags --window-size=800,500 --screenshot="$out" "file:///$site/v/${slug}_r768_o2.html?embed=1&lang=en" 2>$null | Out-Null
    "{0}: {1:N0} bytes" -f $slug, (Get-Item $out).Length
}
$og = Join-Path $root "img\og.png"
& $edge @flags --window-size=1200,630 --screenshot="$og" "$Server/og.html?freeze=0.9&dist=3.3&lang=en" 2>$null | Out-Null
"og: {0:N0} bytes" -f (Get-Item $og).Length
