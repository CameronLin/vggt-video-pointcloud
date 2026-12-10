// 首頁用的輕量 3D：Hero 大圖（點雲隨影格「長出來」，並同步顯示原影片影格）與卡片（滑過去轉動）。
// 資料是 build_site.js 輸出的 assets/mini_*.bin（隨機取樣的點雲），不是完整的 viewer。
window.VGGTMini = (function () {
  "use strict";
  const G = window.GALLERY;
  const Q = new URLSearchParams(location.search);

  async function loadBin(url) {
    const b = await (await fetch(url)).arrayBuffer(), n = new DataView(b).getUint32(0, true);
    return { n, pos: new Float32Array(b, 16, n * 3), col: new Uint8Array(b, 16 + 12 * n, n * 3), fid: new Uint16Array(b, 16 + 15 * n, n) };
  }

  // 建立一個點雲場景。回傳 {render(prog), resize(), controls, ...}
  function build(canvas, meta, d, o) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setClearColor(0x000000, 0); // 透明，背景由頁面的 CSS 漸層提供
    const scene = new THREE.Scene(), pr = meta.pr, fov = o.fov || 40;
    const camera = new THREE.PerspectiveCamera(fov, 1, pr * 0.01, pr * 40); camera.up.set(...meta.up);
    const pc = new THREE.Vector3(...meta.pc);

    // 點雲：fid <= uProg 的點才長出來；剛長出來的點先閃白、由小變大
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(d.pos, 3));
    g.setAttribute("aCol", new THREE.BufferAttribute(d.col, 3, true));
    g.setAttribute("aFid", new THREE.BufferAttribute(Float32Array.from(d.fid), 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uProg: { value: 1e3 }, uSize: { value: pr * (o.size || 0.0065) }, uPx: { value: 700 } },
      vertexShader: "attribute vec3 aCol;attribute float aFid;uniform float uProg,uSize,uPx;varying vec3 vC;" +
        "void main(){float a=clamp((uProg-aFid)/1.2,0.0,1.0);a=a*a*(3.0-2.0*a);" +
        "vC=min(vec3(1.0),mix(vec3(1.0),aCol,smoothstep(0.0,0.7,a))*(1.0+0.5*(1.0-a)));" +
        "vec4 mv=modelViewMatrix*vec4(position,1.0);bool on=a>0.002;gl_Position=on?projectionMatrix*mv:vec4(2.0,2.0,2.0,1.0);" +
        "gl_PointSize=on?max(1.5,uSize*uPx/(-mv.z))*(0.35+0.65*a):0.0;}",
      fragmentShader: "varying vec3 vC;void main(){vec2 c=gl_PointCoord-vec2(0.5);if(dot(c,c)>0.25)discard;gl_FragColor=vec4(vC,1.0);}",
    });
    const pts = new THREE.Points(g, mat); pts.frustumCulled = false; scene.add(pts);

    // 相機軌跡（橙→紅的管子，隨進度延伸）+ 目前相機位置的亮點
    const P = []; for (let i = 0; i < meta.path.length; i++) P.push(new THREE.Vector3(...meta.path[i]));
    const curve = new THREE.CatmullRomCurve3(P, false, "centripetal"), segN = Math.max(8, meta.nf * 6), rad = 5, rT = pr * 0.0055;
    const tg = new THREE.TubeGeometry(curve, segN, rT, rad, false), cA = new THREE.Color(0xff9d3a), cB = new THREE.Color(0xff2e3d);
    const cols = new Float32Array(tg.attributes.position.count * 3), per = rad + 1, tc = new THREE.Color();
    for (let v = 0; v < tg.attributes.position.count; v++) { tc.copy(cA).lerp(cB, Math.floor(v / per) / segN); cols.set([tc.r, tc.g, tc.b], 3 * v); }
    tg.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    const tube = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ vertexColors: true })); scene.add(tube);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(rT * 2.4, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); scene.add(dot);
    const halo = new THREE.Mesh(new THREE.SphereGeometry(rT * 6, 14, 10), new THREE.MeshBasicMaterial({ color: 0xff5a1f, transparent: true, opacity: 0.3, depthWrite: false })); scene.add(halo);
    const tubeIdx = segN * rad * 6;

    const controls = new THREE.OrbitControls(camera, canvas);
    controls.enableZoom = false; controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.target.copy(pc); controls.autoRotate = !!o.rotate; controls.autoRotateSpeed = o.rotate || 0;
    const flip = meta.up[1] > 0, dd = flip ? [0.5, 0.35, 1] : [0.5, -0.35, -1], L = Math.hypot(...dd), r = pr * (o.dist || 2.6);
    camera.position.set(pc.x + dd[0] / L * r, pc.y + dd[1] / L * r, pc.z + dd[2] / L * r); controls.update();

    let w = 0, h = 0, lastProg = null;
    function resize() {
      w = canvas.clientWidth; h = canvas.clientHeight; if (!w || !h) return;
      renderer.setSize(w, h, false); camera.aspect = w / h;
      if (o.shift && w > 900) camera.setViewOffset(w, h, -w * 0.17, 0, w, h); else camera.clearViewOffset();
      camera.updateProjectionMatrix(); mat.uniforms.uPx.value = h * renderer.getPixelRatio() / (2 * Math.tan(fov * Math.PI / 360));
      if (lastProg !== null) render(lastProg); // 改變大小會清空畫布，立刻重畫（卡片平常不會自己重繪）
    }
    function render(prog) {
      if (!w) resize(); if (!w) return;
      lastProg = prog; mat.uniforms.uProg.value = prog;
      const f = Math.max(0, Math.min(1, prog / Math.max(1, meta.nf - 1)));
      tg.setDrawRange(0, Math.floor(f * segN) * rad * 6 >= tubeIdx ? tubeIdx : Math.floor(f * segN) * rad * 6);
      dot.visible = halo.visible = prog > 0; curve.getPoint(f, dot.position); halo.position.copy(dot.position);
      controls.update();
      renderer.render(scene, camera);
    }
    window.addEventListener("resize", resize);
    return { render, resize, controls, renderer };
  }

  // 可見時才跑動畫
  function whenVisible(el, on) {
    let vis = true; const io = new IntersectionObserver((e) => { vis = e[0].isIntersecting; on(vis && !document.hidden); }, { threshold: 0.05 });
    io.observe(el); document.addEventListener("visibilitychange", () => on(vis && !document.hidden));
  }

  async function hero() {
    const cv = document.getElementById("heroCv"), sc = G.scenes[G.hero], m = sc.mini;
    if (!cv || !m || !m.hero) return;
    const [d, thumbs] = await Promise.all([loadBin(m.hero.file), fetch(m.hero.thumbs).then((r) => r.json()).catch(() => [])]);
    const frozen = Q.get("freeze") !== null, C = build(cv, m, d, { fov: 40, rotate: frozen ? 0 : 1.1, shift: true, size: 0.0062, dist: parseFloat(Q.get("dist")) || (innerWidth <= 900 ? 3.4 : 2.25) });
    const nf = m.nf, FULL = nf - 1 + 1.2, GROW = 9, HOLD = 5, UNB = 1.4, T = GROW + HOLD + UNB;
    const hud = document.getElementById("heroHud"), pip = document.getElementById("heroPip"), img = pip && pip.querySelector("img"), cap = document.getElementById("heroCap"), bar = document.getElementById("heroBar");
    const ease = (u) => u * u * (3 - 2 * u);
    let last = -1, running = true; const t0 = performance.now();
    const progAt = (ms) => {
      if (frozen) return parseFloat(Q.get("freeze")) * FULL;
      const t = ((ms - t0) / 1000) % T;
      if (t < GROW) return ease(t / GROW) * FULL;
      if (t < GROW + HOLD) return FULL;
      const u = (t - GROW - HOLD) / UNB; return FULL * (1 - u * u) - 0.6 * u;
    };
    function frame(ms) {
      const p = progAt(ms); C.render(p);
      const k = Math.max(0, Math.min(nf - 1, Math.floor(p)));
      if (hud) { const az = Math.round(((C.controls.getAzimuthalAngle() * 180 / Math.PI) + 360) % 360), el = Math.round(90 - C.controls.getPolarAngle() * 180 / Math.PI), pad = (n, w) => String(Math.abs(n)).padStart(w, "0");
        hud.innerHTML = "FRAME <b>" + pad(k + 1, 2) + "</b> / " + pad(nf, 2) + "\nAZ " + pad(az, 3) + "°  EL " + (el < 0 ? "-" : "+") + pad(el, 2) + "°"; }
      if (pip) {
        pip.classList.toggle("on", p > 0.2 && thumbs.length > 0);
        if (k !== last && thumbs[k]) { img.src = thumbs[k]; last = k; }
        const lang = document.documentElement.dataset.lang;
        cap.textContent = (lang === "en" ? "Source video frame " : "原影片影格 ") + (k + 1) + " / " + nf;
        bar.style.width = Math.max(0, Math.min(100, p / FULL * 100)) + "%";
      }
    }
    const tick = (ms) => { if (!running) return; frame(ms); requestAnimationFrame(tick); };
    cv.classList.add("on"); document.getElementById("hero").classList.add("ready");
    C.resize(); frame(performance.now());
    if (!frozen) { requestAnimationFrame(tick); whenVisible(cv, (v) => { if (v && !running) { running = true; requestAnimationFrame(tick); } else if (!v) running = false; }); }
  }

  function cards() {
    document.querySelectorAll(".card[data-mini]").forEach((card) => {
      const sc = G.scenes[card.dataset.mini], cv = card.querySelector("canvas"); let C = null, loading = false, running = false;
      async function init() {
        if (C || loading) return; loading = true;
        try { const d = await loadBin(sc.mini.card.file); C = build(cv, sc.mini, d, { fov: 36, rotate: 0, size: 0.0085, dist: 2.45 }); C.resize(); C.render(1e3); cv.classList.add("on"); }
        catch (e) { loading = false; }
      }
      function loop() { if (!running || !C) return; C.render(1e3); requestAnimationFrame(loop); }
      const start = () => { init().then(() => { if (!C) return; C.controls.autoRotate = true; C.controls.autoRotateSpeed = 3.2; if (!running) { running = true; loop(); } }); };
      const stop = () => { running = false; if (C) C.controls.autoRotate = false; };
      card.addEventListener("pointerenter", start); card.addEventListener("pointerleave", stop);
      card.addEventListener("focusin", start); card.addEventListener("focusout", stop);
      const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { init(); io.disconnect(); } }, { rootMargin: "200px" }); io.observe(card);
    });
  }
  return { hero, cards };
})();
