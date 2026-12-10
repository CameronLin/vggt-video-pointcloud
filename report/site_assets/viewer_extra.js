
// ===== [site] 展示站強化（build_site.js 插在 viewer 主程式裡，位置在建立相機軌跡與繪圖函式之後）=====
// 內容：軌跡漸層色、3D 空間裡的影格照片、路徑重演（小車／小人）、與外層頁面同步（比較頁用）
const XQ = (s) => document.querySelector(s);

// ---- 軌跡漸層色
const XCA = new THREE.Color(0xff9d3a), XCB = new THREE.Color(0xff2e3d);
const xcol = (t) => new THREE.Color().copy(XCA).lerp(XCB, t);
dots.forEach((d, i) => { d.material = new THREE.MeshBasicMaterial({ color: xcol(i / Math.max(1, D.n - 1)) }); });
segs.forEach((s, i) => { s.material = new THREE.MeshBasicMaterial({ color: xcol((i + 1) / Math.max(1, D.n - 1)) }); });
const xlg = XQ("#legend i"); if (xlg) xlg.style.background = "linear-gradient(90deg,#ff9d3a,#ff2e3d)";

// ---- 原影片影格的畫中畫（路徑重演時顯示）
const XPIPEL = document.createElement("div"); XPIPEL.id = "pip";
XPIPEL.innerHTML = '<img alt=""><span>原影片影格</span>'; stage.appendChild(XPIPEL);
const XPIP = { el: XPIPEL, img: XPIPEL.querySelector("img") };

// ---- 目前影格的照片，貼在相機視錐的前方
let XASP = 4 / 3, XQC = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
const XTEX = D.thumbs.map((s, i) => {
  const im = new Image(), t = new THREE.Texture(im);
  im.onload = () => { t.needsUpdate = true; if (i === 0) XASP = im.naturalWidth / im.naturalHeight; setFrame(cur); };
  im.src = s; return t;
});
const qg = new THREE.BufferGeometry();
qg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12), 3));
qg.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)); qg.setIndex([0, 1, 2, 0, 2, 3]);
const qm = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.96, depthWrite: false });
const xq = new THREE.Mesh(qg, qm); xq.frustumCulled = false; scene.add(xq);

// 視錐依照片的長寬比畫、放大 3 倍（原本固定 4:3 又很小）；同時算出照片四個角
function frustum(c, s) {
  s *= 3; const h = .55 * s, w = h * XASP, d = 1.3 * s, R = c.R, p = c.pos, o = [];
  const q = [[-w, -h, d], [w, -h, d], [w, h, d], [-w, h, d]].map((v) => [0, 1, 2].map((r) => p[r] + R[3 * r] * v[0] + R[3 * r + 1] * v[1] + R[3 * r + 2] * v[2]));
  XQC = q; for (let i = 0; i < 4; i++) o.push(...p, ...q[i], ...q[i], ...q[(i + 1) % 4]); return o;
}
function setFrame(f) {
  cur = Math.max(0, Math.min(D.n - 1, f)); $("frame").value = cur; mat.uniforms.uFrame.value = cur;
  dots.forEach((d, i) => d.visible = i <= cur); segs.forEach((s, i) => s.visible = i + 1 <= cur);
  frus.geometry.attributes.position.array.set(frustum(D.cams[cur], D.frustum)); frus.geometry.attributes.position.needsUpdate = true;
  const a = qg.attributes.position.array; XQC.forEach((v, i) => { a[3 * i] = v[0]; a[3 * i + 1] = v[1]; a[3 * i + 2] = v[2]; }); qg.attributes.position.needsUpdate = true;
  if (!qm.map) { qm.map = XTEX[cur]; qm.needsUpdate = true; } else qm.map = XTEX[cur];
  $("flabel").textContent = `影格 ${cur + 1} / ${D.n} · 第 ${D.cams[cur].b + 1} / ${D.nb} 批 · ${D.cams[cur].t.toFixed(1)} 秒`;
  $("thumb").src = D.thumbs[cur]; XPIP.img.src = D.thumbs[cur]; dirty = true;
}
let XFLY = false, XSAVE = null;
function layers() {
  pts.visible = $("lPts").checked; pathGroup.visible = $("lPath").checked;
  frus.visible = !XFLY && $("lCam").checked; xq.visible = frus.visible;
}

// ---- 繪圖（原本的 renderer.render；保留函式名稱讓 build_site.js 的 tick 修補不用改）
function render2() { renderer.render(scene, camera); }

// ---- 路徑重演：仿 ROSMASTER X3 的小車（X3 視角）／雙手拿著手機（人視角）沿估計的軌跡行進，點雲隨影格建立，鏡頭跟隨，旁邊顯示原影片影格
// XAVATAR 由 build_site.js 插入（"car" 或 "phone"）。尺寸用場景範圍 pr 換算並刻意放大。
// 人視角只畫「雙手＋手機」：手機放在相機的位置與朝向，螢幕顯示當下那一張影格（不畫整個人，因為不知道地板高度，人會飄在空中）。
const XFC = new THREE.CatmullRomCurve3(P, false, "centripetal"), XUP = new THREE.Vector3(...D.up).normalize(), XLEN = XFC.getLength();
const XCAR = XAVATAR !== "phone", XS = pr * (XCAR ? 0.07 : 0.075), XCAM = XCAR ? [4.4, 2.4, 3.0] : [3.2, 1.5, 1.4]; // XCAM = 鏡頭起始位置（後、右、上，單位是角色尺寸）
const XFQ = D.cams.map((c) => { const Rm = c.R, m = new THREE.Matrix4(); // 相機座標是 OpenCV（x 右、y 下、z 前），three.js 相機是 x 右、y 上、z 後
  m.set(Rm[0], -Rm[1], -Rm[2], 0, Rm[3], -Rm[4], -Rm[5], 0, Rm[6], -Rm[7], -Rm[8], 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(m); });
const XOUTM = new THREE.MeshBasicMaterial({ color: 0x0b0907, side: THREE.BackSide, transparent: true });
// 被點雲擋住時顯示半透明橘色輪廓（深度比較反過來）；先畫輪廓 (renderOrder 1) 再畫實體 (2)，輪廓才不會染到角色自己的背面
const XGHOST = new THREE.MeshBasicMaterial({ color: 0xff7a45, transparent: true, opacity: 0.42, depthFunc: THREE.GreaterDepth, depthWrite: false });
const xmat = (color) => new THREE.MeshPhongMaterial({ color, shininess: 55, specular: 0x333333, transparent: true });
// 一個零件：Phong 材質（有高光）+ 反向放大的黑色外殼（卡通描邊）；ol = 描邊粗細，0 = 不描邊
function xpart(par, geo, color, x, y, z, ol) {
  const m = new THREE.Mesh(geo, xmat(color)); m.renderOrder = 2; m.position.set(x, y, z); par.add(m);
  const gh = new THREE.Mesh(geo, XGHOST); gh.renderOrder = 1; m.add(gh);
  if (ol !== 0) { geo.computeBoundingBox(); const s = geo.boundingBox.getSize(new THREE.Vector3()), t = ol || 0.035;
    const o = new THREE.Mesh(geo, XOUTM); o.renderOrder = 2; o.scale.set(1 + t / Math.max(s.x, 1e-3), 1 + t / Math.max(s.y, 1e-3), 1 + t / Math.max(s.z, 1e-3)); m.add(o); }
  return m;
}
// 圓角方塊：圓角矩形截面擠出並倒角，邊角是平滑的曲面（w×h 是截面，d 是厚度）
function xrbox(w, h, d, r, bev) {
  bev = Math.min(bev, d / 2 - 0.001); const ws = w - 2 * bev, hs = h - 2 * bev, rs = Math.max(0.004, Math.min(r - bev, ws / 2 - 0.002, hs / 2 - 0.002)), x0 = -ws / 2, y0 = -hs / 2, s = new THREE.Shape();
  s.moveTo(x0 + rs, y0); s.lineTo(x0 + ws - rs, y0); s.absarc(x0 + ws - rs, y0 + rs, rs, -Math.PI / 2, 0);
  s.lineTo(x0 + ws, y0 + hs - rs); s.absarc(x0 + ws - rs, y0 + hs - rs, rs, 0, Math.PI / 2);
  s.lineTo(x0 + rs, y0 + hs); s.absarc(x0 + rs, y0 + hs - rs, rs, Math.PI / 2, Math.PI);
  s.lineTo(x0, y0 + rs); s.absarc(x0 + rs, y0 + rs, rs, Math.PI, Math.PI * 1.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.002, d - 2 * bev), bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 5, curveSegments: 12 });
  g.translate(0, 0, -(d - 2 * bev) / 2); return g;
}
const xplate = (w, l, t, r) => { const g = xrbox(w, l, t, r, Math.min(t * 0.4, 0.028)); g.rotateX(-Math.PI / 2); return g; }; // 水平的圓角板（厚度沿 y）
function xshadow(g, r, sx, sz) {
  const sh = new THREE.Mesh(new THREE.CircleGeometry(r, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false })); sh.renderOrder = 1;
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.012; sh.scale.set(sx, sz, 1); g.add(sh);
}
const xcyl = (rt, rb, h, seg) => new THREE.CylinderGeometry(rt, rb, h, seg || 28);

// ---- 小車：仿 ROSMASTER X3——鋁銀雙層圓角車板＋支柱、Jetson 板、頂部旋轉雷達、前方深度相機、四顆麥克納姆輪
function xmecanum(handed) {
  const w = new THREE.Group(), RR = 0.25, Y = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  const core = xcyl(0.17, 0.17, 0.2, 28); core.rotateZ(Math.PI / 2); xpart(w, core, 0x26282c, 0, 0, 0);
  for (const sx of [-1, 1]) { const rim = xcyl(0.2, 0.2, 0.02, 28); rim.rotateZ(Math.PI / 2); xpart(w, rim, 0x3a3d44, sx * 0.105, 0, 0, 0); }
  const hub = xcyl(0.07, 0.07, 0.26, 20); hub.rotateZ(Math.PI / 2); xpart(w, hub, 0xff5a1f, 0, 0, 0, 0);
  for (let k = 0; k < 12; k++) {
    const th = k / 12 * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
    const dir = new THREE.Vector3(1, 0, 0).addScaledVector(new THREE.Vector3(0, -s, c), handed).normalize(); // 滾輪軸與輪軸夾 45°
    const r = xpart(w, new THREE.SphereGeometry(0.058, 16, 12), 0x8d9096, 0, RR * 0.88 * c, RR * 0.88 * s, 0); // 桶狀小滾輪
    r.scale.set(1, 1.9, 1); r.quaternion.copy(q.setFromUnitVectors(Y, dir));
  }
  return w;
}
function xcar() {
  const g = new THREE.Group(), wheels = [], AL = 0xcfd3d9, SV = 0xe9ebee, DK = 0x3a3d44;
  xpart(g, xplate(0.84, 1.36, 0.07, 0.16), AL, 0, 0.3, 0.02);                         // 下層車板
  xpart(g, xrbox(0.52, 0.2, 0.76, 0.05, 0.03), DK, 0, 0.42, -0.02);                   // 電池／驅動板
  xpart(g, xplate(0.78, 1.16, 0.05, 0.14), AL, 0, 0.62, 0);                           // 上層車板
  xpart(g, xplate(0.78, 0.05, 0.016, 0.01), 0xff5a1f, 0, 0.655, 0.55, 0);              // 橘色飾條
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) xpart(g, xcyl(0.028, 0.028, 0.3, 14), SV, sx * 0.34, 0.46, sz * 0.5, 0); // 支柱
  xpart(g, xplate(0.34, 0.3, 0.035, 0.03), 0x1f4a3d, 0.1, 0.66, 0.1, 0.02);          // Jetson 板
  xpart(g, xrbox(0.2, 0.18, 0.06, 0.03, 0.015).rotateX(-Math.PI / 2), 0x6d727a, 0.1, 0.7, 0.1, 0.02); // 散熱器
  xpart(g, xcyl(0.1, 0.125, 0.07, 32), DK, 0, 0.7, -0.38);                            // 雷達底座
  xpart(g, xcyl(0.15, 0.15, 0.1, 40), 0x16171a, 0, 0.79, -0.38);                      // 雷達本體
  xpart(g, xcyl(0.157, 0.157, 0.018, 40), 0xff5a1f, 0, 0.8, -0.38, 0);                // 雷達橘色環
  xpart(g, xcyl(0.1, 0.11, 0.04, 32), DK, 0, 0.865, -0.38);                           // 雷達頂蓋
  xpart(g, xcyl(0.02, 0.02, 0.24, 14), SV, 0, 0.77, 0.5, 0);                          // 深度相機立柱
  xpart(g, xrbox(0.44, 0.1, 0.09, 0.045, 0.02), 0x16171a, 0, 0.9, 0.5);               // 深度相機
  for (const sx of [-1, 1]) { const l = xcyl(0.032, 0.032, 0.02, 20); l.rotateX(Math.PI / 2); xpart(g, l, 0x4f7fb0, sx * 0.12, 0.9, 0.552, 0); }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const w = xmecanum(sx * sz); w.position.set(sx * 0.56, 0.25, sz * 0.5); g.add(w); wheels.push(w);
    xpart(g, xrbox(0.1, 0.07, 0.15, 0.025, 0.012), DK, sx * 0.43, 0.27, sz * 0.5, 0); // 輪軸座
  }
  xshadow(g, 0.95, 0.9, 1.2);
  return { root: g, wheels };
}

// ---- 人視角：雙手握著手機。手機的位置與朝向就是相機（螢幕朝向拍攝者），螢幕貼當下那一張影格
function xphone() {
  const g = new THREE.Group(), body = new THREE.Group(), WH = 0xf4f1ea, hands = [];
  g.add(body);
  xpart(body, xrbox(1, 1, 0.07, 0.13, 0.025), 0x14110d, 0, 0, 0);
  const scr = new THREE.MeshBasicMaterial({ map: XTEX[0], transparent: true }), sm = new THREE.Mesh(new THREE.PlaneGeometry(0.93, 0.95), scr); sm.position.z = 0.037; sm.renderOrder = 3; body.add(sm);
  for (const sx of [-1, 1]) {
    const h = new THREE.Group(); g.add(h); hands.push(h);
    const palm = xpart(h, new THREE.SphereGeometry(0.12, 24, 16), WH, 0, -0.1, 0.0); palm.scale.set(0.8, 1.1, 0.85);
    const thumb = xpart(h, new THREE.SphereGeometry(0.06, 16, 12), WH, -sx * 0.02, 0.1, 0.07); thumb.scale.set(0.85, 1.35, 0.9);
    const dir = new THREE.Vector3(sx * 0.12, -0.62, 0.78).normalize(), arm = xpart(h, xcyl(0.07, 0.09, 0.44, 24), WH, 0, -0.1, 0);
    arm.position.copy(new THREE.Vector3(0, -0.1, 0).addScaledVector(dir, 0.26)); arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  }
  return { root: g, body, hands, scr };
}
const XAV = XCAR ? xcar() : xphone(), XAVG = new THREE.Group(), XROOT = XAV.root;
XROOT.scale.setScalar(XS); XAVG.add(XROOT); XAVG.visible = false; scene.add(XAVG);
const XT0 = Math.abs(XUP.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
const XSIDE = new THREE.Vector3().crossVectors(XUP, XT0).normalize();
const XHL = new THREE.HemisphereLight(0xfff1e0, 0x4a4036, 1.0); XHL.position.copy(XUP); scene.add(XHL);
const XDL = new THREE.DirectionalLight(0xffffff, 0.85); XDL.position.copy(XUP).multiplyScalar(2).add(XSIDE); scene.add(XDL);

const XHEAD = XT0.clone().addScaledVector(XUP, -XT0.dot(XUP)).normalize(), XPH = new THREE.Vector3(), XM = new THREE.Matrix4(), XQT = new THREE.Quaternion();
const XR = new THREE.Vector3(), XF = new THREE.Vector3(), XT = new THREE.Vector3(), XFT = new THREE.Vector3(), XOFF = new THREE.Vector3(), XTG = new THREE.Vector3(), XZ = new THREE.Vector3(0, 0, -1);
let XHINIT = false, XDYAW = 0;
function XAVPOSE(a) {
  const N = D.n, f = Math.max(0, Math.min(1, a / Math.max(1, N - 1))); XFC.getPoint(f, XT);
  if (XCAR) XTG.copy(XFC.getTangent(f));
  else { const i = Math.max(0, Math.min(N - 2, Math.floor(a))), fr = Math.max(0, Math.min(1, a - i)); XQT.copy(XFQ[i]).slerp(XFQ[Math.min(N - 1, i + 1)], fr); XTG.copy(XZ).applyQuaternion(XQT); }
  XTG.addScaledVector(XUP, -XTG.dot(XUP)); // 朝向 = 行進方向（小車）／相機前方（手機）的水平分量，再平滑
  XPH.copy(XHEAD); const first = !XHINIT;
  if (XTG.lengthSq() > 1e-10) { XTG.normalize(); if (first) { XHEAD.copy(XTG); XHINIT = true; } else XHEAD.lerp(XTG, 0.18).normalize(); }
  XDYAW = first ? 0 : Math.atan2(XOFF.crossVectors(XPH, XHEAD).dot(XUP), XPH.dot(XHEAD)); // 這一幀朝向轉了多少，鏡頭跟著繞
  XR.crossVectors(XUP, XHEAD).normalize(); XF.crossVectors(XR, XUP).normalize();
  const dist = f * XLEN;
  if (XCAR) {
    XM.makeBasis(XR, XUP, XF); XAVG.quaternion.setFromRotationMatrix(XM);
    XAVG.position.copy(XT).addScaledVector(XUP, -XS * 0.9); // 相機位置 = 小車前方的深度相機
    XAV.wheels.forEach((w) => { w.rotation.x = dist / (XS * 0.26); });
    XROOT.position.y = Math.abs(Math.sin(dist / (XS * 0.9))) * 0.012 * XS; XROOT.rotation.z = Math.sin(dist / (XS * 1.1)) * 0.02;
  } else {
    XAVG.position.copy(XT); XAVG.quaternion.copy(XQT);
    XAV.body.scale.x = XASP; XAV.hands.forEach((h, k) => { h.position.set((k ? 1 : -1) * (0.5 * XASP + 0.03), 0, 0.02); });
    const fi = Math.max(0, Math.min(N - 1, Math.round(a))); if (XAV.scr.map !== XTEX[fi]) { XAV.scr.map = XTEX[fi]; XAV.scr.needsUpdate = true; }
  }
}
// 鏡頭跟隨：目標點移到角色身上，鏡頭跟著平移，並隨角色轉向繞著它轉；使用者仍可旋轉、縮放
function XFOLLOW() {
  XFT.copy(XAVG.position).addScaledVector(XUP, XCAR ? XS * 0.5 : 0);
  XOFF.copy(camera.position).sub(controls.target).applyAxisAngle(XUP, XDYAW);
  camera.position.copy(XFT).add(XOFF); controls.target.copy(XFT);
}
function XFLYON(on) {
  if (on === XFLY) return; XFLY = on;
  if (on) {
    XSAVE = { p: camera.position.clone(), t: controls.target.clone(), ps: $("psize").value, sc: pathGroup.children.map((c) => c.scale.clone()) };
    pathGroup.children.forEach((c) => { if (c.geometry.type === "CylinderGeometry") { c.scale.x *= 0.4; c.scale.z *= 0.4; } else c.scale.multiplyScalar(0.5); }); $("psize").value = Math.max(0.3, XSAVE.ps * 0.6); apply();
    XHINIT = false; XAVG.visible = true; XPIPEL.style.display = "block";
    $("fly").textContent = "結束重演"; $("bigPlay").style.display = "none"; XBF.style.display = "none"; setPlaying(true);
    XAVPOSE(playing ? acc : cur);
    XFT.copy(XAVG.position).addScaledVector(XUP, XCAR ? XS * 0.5 : 0); controls.target.copy(XFT);
    camera.position.copy(XFT).addScaledVector(XF, -XS * XCAM[0]).addScaledVector(XR, XS * XCAM[1]).addScaledVector(XUP, XS * XCAM[2]); // 從後方斜上看
  } else {
    XAVG.visible = false; XPIPEL.style.display = "none"; $("fly").textContent = "路徑重演";
    camera.position.copy(XSAVE.p); controls.target.copy(XSAVE.t); controls.update(); $("psize").value = XSAVE.ps; pathGroup.children.forEach((c, k) => c.scale.copy(XSAVE.sc[k])); apply();
  }
  layers(); dirty = true;
}
function XFLYSTEP() { if (!XFLY) return; XAVPOSE(playing ? acc : cur); XFOLLOW(); dirty = true; }
const XFB = document.createElement("button"); XFB.id = "fly"; XFB.className = "p"; XFB.textContent = "路徑重演";
const XFR = document.createElement("div"); XFR.className = "row"; XFR.appendChild(XFB); $("play").parentNode.after(XFR);
XFB.onclick = () => XFLYON(!XFLY);
const XBF = document.createElement("button"); XBF.id = "bigFly"; XBF.textContent = "路徑重演"; XBF.onclick = () => XFLYON(true); stage.appendChild(XBF);
cv.addEventListener("pointerdown", () => { XBF.style.display = "none"; });

// ---- 與外層頁面同步相機、影格、播放（比較頁用；座標用場景中心與範圍正規化）
let inSync = false; const VC = D.view.pc;
const post = (m) => { if (window.parent !== window) window.parent.postMessage(Object.assign({ vggt: 1 }, m), "*"); };
controls.addEventListener("change", () => { if (inSync || XFLY) return; const p = camera.position, t = controls.target;
  post({ cam: { p: [0, 1, 2].map((i) => (p.getComponent(i) - VC[i]) / pr), t: [0, 1, 2].map((i) => (t.getComponent(i) - VC[i]) / pr) } }); });
$("frame").addEventListener("input", (e) => post({ frame: parseInt(e.target.value) }));
window.addEventListener("message", (e) => { const m = e.data; if (!m || m.vggt !== 1 || e.source !== window.parent) return;
  if (m.cam) { inSync = true; camera.position.set(...m.cam.p.map((v, i) => VC[i] + v * pr)); controls.target.set(...m.cam.t.map((v, i) => VC[i] + v * pr)); controls.update(); inSync = false; dirty = true; }
  if (m.frame !== undefined) { setPlaying(false); setFrame(m.frame); }
  if (m.play !== undefined) setPlaying(!!m.play);
  if (m.rewind) { setPlaying(false); acc = 0; setFrame(0); } });
