// 注入每個 viewer：強制深色主題、路徑重演按鈕與畫中畫的樣式；?embed=1 時只顯示 3D 畫面
(function () {
  var css = ":root{--bg:#100e0c;--fg:#ece5d8;--mut:#a0978a;--card:#17140f;--bd:#2f2a22;--ac:#ff5a1f}" +
    "body{font-family:-apple-system,\"Segoe UI\",\"Noto Sans TC\",\"Microsoft JhengHei\",sans-serif}" +
    "#stage{border-color:var(--bd);border-radius:0;box-shadow:none;background:radial-gradient(ellipse at 50% 52%,#262019 0%,#100e0c 72%)}" +
    ".panel{border-radius:0;background:transparent;border-color:var(--bd)}.panel h3{font:500 12px ui-monospace,Consolas,\"IBM Plex Mono\",monospace;letter-spacing:.04em;color:var(--mut);margin-bottom:10px}" +
    "select,button{border-radius:0;font-family:ui-monospace,Consolas,\"IBM Plex Mono\",\"Noto Sans TC\",monospace;font-size:12.5px;background:transparent;border-color:#4a443a}button:hover{border-color:var(--ac);color:var(--ac)}" +
    "button.p{background:var(--ac);color:#14110d;border-color:var(--ac)}button.p:hover{color:#14110d;background:#ff7a45}" +
    "#thumb{border-radius:0}#err{border-radius:0}table{font-family:ui-monospace,Consolas,\"IBM Plex Mono\",monospace;font-size:12px}" +
    "#hud,#legend{font-family:ui-monospace,Consolas,\"IBM Plex Mono\",monospace;font-size:11.5px}" +
    "#bigPlay{border-radius:0;background:var(--ac);color:#14110d;font-size:15px;padding:10px 24px;box-shadow:none}#bigPlay:hover{background:#ff7a45;color:#14110d}" +
    "#bigFly{position:absolute;left:50%;top:calc(50% + 56px);transform:translateX(-50%);font-size:13.5px;padding:8px 20px;border-radius:0;border:1px solid #ece5d899;background:#100e0ccc;color:#ece5d8;cursor:pointer}" +
    "#bigFly:hover{background:#100e0c;border-color:var(--ac);color:var(--ac)}" +
    "#pip{display:none;position:absolute;right:12px;bottom:12px;will-change:transform;transform:translateZ(0);width:min(36%,300px);pointer-events:none;border-radius:0;overflow:hidden;border:1px solid #ece5d855;box-shadow:none;background:#000}" +
    "#pip img{width:100%;display:block;max-height:30vh;object-fit:cover}#pip span{position:absolute;left:0;right:0;top:0;padding:6px 8px 16px;font:11px ui-monospace,Consolas,monospace;color:#ece5d8;background:linear-gradient(#000b,transparent)}";
  if (/[?&]embed=1/.test(location.search))
    css += ".w{padding:0;max-width:none}h1,.sub,#err,.main>div:last-child,#bigPlay,#bigFly,#hud,#legend{display:none!important}.main{display:block;margin:0}#stage{height:100vh;min-height:0;border-radius:0;border:0;box-shadow:none}";
  // ?embed=2：視角頁用。隱藏 viewer 自己的標題列，3D 畫面佔滿整個 iframe，右側面板保留
  if (/[?&]embed=2/.test(location.search))
    css += ".w{padding:10px 10px 24px;max-width:none}h1,.sub,#err{display:none!important}.main{margin-top:0}#stage{height:calc(100vh - 20px);min-height:0}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
})();
