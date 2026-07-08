// デジタルツイン体験サイト プロトタイプ
// 依存: Three.js (CDN, importmap) のみ。スクロール進捗 p (0-1) が全演出を駆動する。
import * as THREE from 'three';

// ---------- 基本セットアップ ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0c12);
scene.fog = new THREE.Fog(0x0a0c12, 600, 1600);

const camera = new THREE.PerspectiveCamera(50, 1, 1, 4000);

scene.add(new THREE.HemisphereLight(0xcfd8e6, 0x14141c, 0.95));
const sun = new THREE.DirectionalLight(0xffe8c8, 1.1);
sun.position.set(240, 320, 120);
scene.add(sun);

// ---------- 街の生成（手続き的ローポリ都市） ----------
const GRID = 13;          // ブロック数（奇数で中心が原点）
const CELL = 34;          // ブロックピッチ
const HALF = ((GRID - 1) / 2) * CELL;
const TWIN_X = 400;       // 双子の街のXオフセット

const buildings = []; // { x, z, w, h, d }
for (let i = 0; i < GRID; i++) {
  for (let j = 0; j < GRID; j++) {
    const x = i * CELL - HALF;
    const z = j * CELL - HALF;
    if (Math.random() < 0.07) continue; // 公園・空き地
    const distN = Math.hypot(x, z) / (HALF * 1.2);
    const centerBoost = Math.exp(-distN * distN * 3.2);
    let h = 12 + Math.random() * 26 + centerBoost * 55;
    if (Math.random() < 0.04) h += 50 + Math.random() * 40; // ランドマーク
    const w = 16 + Math.random() * 6;
    const d = 16 + Math.random() * 6;
    buildings.push({ x, z, w, h, d });
  }
}

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const cityMat = new THREE.MeshLambertMaterial({ transparent: true });
const city = new THREE.InstancedMesh(boxGeo, cityMat, buildings.length);
{
  const m = new THREE.Matrix4();
  const col = new THREE.Color();
  buildings.forEach((b, k) => {
    m.makeScale(b.w, b.h, b.d);
    m.setPosition(b.x, b.h / 2, b.z);
    city.setMatrixAt(k, m);
    col.setHSL(0.09 + Math.random() * 0.03, 0.14, 0.66 + Math.random() * 0.18);
    city.setColorAt(k, col);
  });
}
scene.add(city);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(4000, 4000),
  new THREE.MeshLambertMaterial({ color: 0x0e1118 })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

// ---------- 点群（建物表面をサンプリング） ----------
const TOTAL_POINTS = 85000;
const totalArea = buildings.reduce((s, b) => s + 2 * b.h * (b.w + b.d) + b.w * b.d, 0);

function buildPointGeometry() {
  const pos = new Float32Array(TOTAL_POINTS * 3);
  const rand = new Float32Array(TOTAL_POINTS * 3);
  const seed = new Float32Array(TOTAL_POINTS);
  let n = 0;
  for (const b of buildings) {
    const area = 2 * b.h * (b.w + b.d) + b.w * b.d;
    const cnt = Math.max(30, Math.round((area / totalArea) * TOTAL_POINTS));
    for (let k = 0; k < cnt && n < TOTAL_POINTS; k++, n++) {
      // 面を面積比で選ぶ: 0=top, 1..4=側面
      const sideA = b.h * b.w, sideB = b.h * b.d, topA = b.w * b.d;
      const r = Math.random() * (2 * sideA + 2 * sideB + topA);
      let px, py, pz;
      if (r < topA) {
        px = b.x + (Math.random() - 0.5) * b.w;
        pz = b.z + (Math.random() - 0.5) * b.d;
        py = b.h;
      } else if (r < topA + 2 * sideA) {
        px = b.x + (Math.random() - 0.5) * b.w;
        pz = b.z + (r < topA + sideA ? 0.5 : -0.5) * b.d;
        py = Math.random() * b.h;
      } else {
        px = b.x + (r < topA + 2 * sideA + sideB ? 0.5 : -0.5) * b.w;
        pz = b.z + (Math.random() - 0.5) * b.d;
        py = Math.random() * b.h;
      }
      pos.set([px, py, pz], n * 3);
      const v = new THREE.Vector3().randomDirection();
      rand.set([v.x, v.y, v.z], n * 3);
      seed[n] = Math.random();
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, n * 3), 3));
  g.setAttribute('aRand', new THREE.BufferAttribute(rand.slice(0, n * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed.slice(0, n), 1));
  return g;
}
const pointGeo = buildPointGeometry();

function makePointMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uOpacity: { value: 0 },
      uAmp: { value: 60 },
      uTime: { value: 0 },
      uWaterY: { value: -10 },
      uWaterMix: { value: 0 },
      uSize: { value: 1.7 },
      uPR: { value: Math.min(devicePixelRatio, 2) },
      uColor: { value: new THREE.Color(0x59d9ff) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aRand;
      attribute float aSeed;
      uniform float uAmp, uTime, uWaterY, uSize, uPR;
      varying float vRisk;
      void main() {
        vec3 p = position
          + aRand * uAmp * (0.6 + 0.4 * sin(uTime * 0.7 + aSeed * 6.283))
          + aRand * 0.5 * sin(uTime * 1.3 + aSeed * 12.0);
        vRisk = step(position.y, uWaterY);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = uSize * uPR * (0.6 + aSeed) * clamp(260.0 / -mv.z, 0.5, 3.2);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity, uWaterMix;
      uniform vec3 uColor;
      varying float vRisk;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float a = uOpacity * (1.0 - smoothstep(0.3, 0.5, d)) * 0.85;
        vec3 col = mix(uColor, vec3(1.0, 0.38, 0.3), vRisk * uWaterMix);
        gl_FragColor = vec4(col, a);
      }`,
  });
}

const pointsMat = makePointMaterial();
const points = new THREE.Points(pointGeo, pointsMat);
scene.add(points);

// 双子の街（最終盤で横に出現する点群コピー）
const twinMat = makePointMaterial();
const twinPoints = new THREE.Points(pointGeo, twinMat);
twinPoints.position.x = TWIN_X;
scene.add(twinPoints);

// グリッド床（ツインモードで出現）
function makeGrid(x) {
  const g = new THREE.GridHelper(GRID * CELL + 60, GRID + 2, 0x59d9ff, 0x1b3d4d);
  g.material.transparent = true;
  g.material.opacity = 0;
  g.position.set(x, 0.3, 0);
  scene.add(g);
  return g;
}
const grid = makeGrid(0);
const twinGrid = makeGrid(TWIN_X);

// ---------- 水害シミュレーション ----------
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(GRID * CELL + 120, GRID * CELL + 120),
  new THREE.MeshBasicMaterial({ color: 0x2f7fd9, transparent: true, opacity: 0, depthWrite: false })
);
water.rotation.x = -Math.PI / 2;
water.position.y = -10;
scene.add(water);

// ---------- フィジカルAI 学習パス ----------
// 街路の交差点グリッド上をランダムウォークする「失敗パス」群 + 1本の「成功パス」
const nodeAt = (a, b) => new THREE.Vector3((a + 0.5) * CELL - HALF, 2, (b + 0.5) * CELL - HALF);
const NODE_N = GRID - 1;

function randomWalk(steps) {
  let a = Math.floor(Math.random() * NODE_N);
  let b = Math.floor(Math.random() * NODE_N);
  const pts = [nodeAt(a, b)];
  let lastDir = -1;
  for (let s = 0; s < steps; s++) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const ok = dirs
      .map((d, i) => ({ d, i }))
      .filter(({ d, i }) => i !== (lastDir ^ 1) && a + d[0] >= 0 && a + d[0] < NODE_N && b + d[1] >= 0 && b + d[1] < NODE_N);
    const pick = ok[Math.floor(Math.random() * ok.length)];
    a += pick.d[0]; b += pick.d[1]; lastDir = pick.i;
    pts.push(nodeAt(a, b));
  }
  return pts;
}

const FAIL_ROUTES = 90;
const failVerts = [];
for (let r = 0; r < FAIL_ROUTES; r++) {
  const pts = randomWalk(8 + Math.floor(Math.random() * 8));
  for (let s = 0; s < pts.length - 1; s++) failVerts.push(...pts[s].toArray(), ...pts[s + 1].toArray());
}
const failGeo = new THREE.BufferGeometry();
failGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(failVerts), 3));
const failMat = new THREE.LineBasicMaterial({
  color: 0xff9c6b, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
});
const failLines = new THREE.LineSegments(failGeo, failMat);
const FAIL_VERT_COUNT = failVerts.length / 3;
failLines.geometry.setDrawRange(0, 0);
scene.add(failLines);

// 成功パス: 街を斜めに横断する一本道
const successPts = [];
{
  let a = 0, b = 0;
  successPts.push(nodeAt(a, b));
  while (a < NODE_N - 1 || b < NODE_N - 1) {
    if (a < NODE_N - 1 && (b >= NODE_N - 1 || Math.random() < 0.5)) a++;
    else b++;
    successPts.push(nodeAt(a, b));
  }
}
const successCurvePre = new THREE.CatmullRomCurve3(successPts);
const successGeo = new THREE.TubeGeometry(successCurvePre, 96, 1.1, 6, false);
const successMat = new THREE.MeshBasicMaterial({
  color: 0x9fefff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
});
const successLine = new THREE.Mesh(successGeo, successMat);
successLine.geometry.setDrawRange(0, 0);
const SUCCESS_INDEX_COUNT = successGeo.index.count;
scene.add(successLine);

const agent = new THREE.Mesh(
  new THREE.SphereGeometry(2.4, 16, 16),
  new THREE.MeshBasicMaterial({ color: 0xc9f6ff, transparent: true, opacity: 0 })
);
scene.add(agent);

const successCurve = successCurvePre;

// ---------- スクロール → 進捗 ----------
let targetP = 0;
let p = 0;
function readScroll() {
  const max = document.documentElement.scrollHeight - innerHeight;
  targetP = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
}
addEventListener('scroll', readScroll, { passive: true });
readScroll();

// 区間 [a,b] を 0→1 に正規化（smoothstep）
const ramp = (v, a, b) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// 台形窓: fade-in [a,b] / fade-out [c,d]
const win = (v, a, b, c, d) => ramp(v, a, b) * (1 - ramp(v, c, d));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- カメラキーフレーム ----------
// { p, r: 半径, h: 高さ, ang: 方位角, tx/ty: 注視点 }
const CAM = [
  { p: 0.00, r: 430, h: 150, ang: 0.00, tx: 0,   ty: 25 },
  { p: 0.15, r: 310, h: 110, ang: 0.55, tx: 0,   ty: 25 },
  { p: 0.33, r: 350, h: 240, ang: 1.25, tx: 0,   ty: 10 },
  { p: 0.50, r: 330, h: 230, ang: 1.95, tx: 0,   ty: 5  },
  { p: 0.66, r: 190, h: 330, ang: 2.55, tx: 0,   ty: 0  },
  { p: 0.76, r: 300, h: 300, ang: 2.95, tx: 60,  ty: 0  },
  { p: 0.86, r: 640, h: 280, ang: 3.55, tx: 200, ty: 0  },
  { p: 1.00, r: 700, h: 320, ang: 3.85, tx: 200, ty: 0  },
];
function updateCamera(v, t) {
  let i = 0;
  while (i < CAM.length - 2 && v > CAM[i + 1].p) i++;
  const a = CAM[i], b = CAM[i + 1];
  const k = ramp(v, a.p, b.p);
  const r = lerp(a.r, b.r, k);
  const h = lerp(a.h, b.h, k);
  const ang = lerp(a.ang, b.ang, k) + t * 0.015; // 常時ゆっくり回る
  const tx = lerp(a.tx, b.tx, k);
  const ty = lerp(a.ty, b.ty, k);
  camera.position.set(tx + Math.cos(ang) * r, h + Math.sin(t * 0.5) * 2, Math.sin(ang) * r);
  camera.lookAt(tx, ty, 0);
}

// ---------- HTMLオーバーレイ ----------
const overlays = [...document.querySelectorAll('[data-in]')].map((el) => ({
  el,
  a: parseFloat(el.dataset.in),
  b: parseFloat(el.dataset.out),
}));
function updateOverlays(v) {
  for (const o of overlays) {
    const span = o.b - o.a;
    const fade = Math.min(0.035, span * 0.3);
    const fadeIn = o.a <= 0 ? 1 : ramp(v, o.a, o.a + fade); // 進捗0開始の要素は最初から表示
    const op = fadeIn * (1 - ramp(v, o.b - fade, o.b));
    o.el.style.opacity = op.toFixed(3);
    // 最終パネルだけリンクを押せるように
    if (o.el.classList.contains('final')) o.el.style.pointerEvents = op > 0.5 ? 'auto' : 'none';
  }
}

// ---------- メインループ ----------
function resize() {
  const w = innerWidth, hgt = innerHeight;
  renderer.setSize(w, hgt, false);
  camera.aspect = w / hgt;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
function frame() {
  const t = clock.getElapsedTime();
  if (window.__lockP != null) targetP = p = window.__lockP; // 検証用: 進捗を固定
  p += (targetP - p) * 0.09; // スクロールを滑らかに追従

  // --- フェーズ駆動 ---
  // 実体 ⇄ 点群
  const dissolve = ramp(p, 0.16, 0.30);           // 実体→点群
  const restore = ramp(p, 0.76, 0.84);            // 双子ショットで実体復帰
  cityMat.opacity = 1 - dissolve + restore * dissolve;
  city.visible = cityMat.opacity > 0.01;

  pointsMat.uniforms.uOpacity.value = dissolve * (1 - ramp(p, 0.74, 0.80));
  pointsMat.uniforms.uAmp.value = lerp(60, 1.2, dissolve);
  pointsMat.uniforms.uTime.value = t;

  // 双子の街
  twinMat.uniforms.uOpacity.value = ramp(p, 0.76, 0.84);
  twinMat.uniforms.uAmp.value = 1.2;
  twinMat.uniforms.uTime.value = t;

  // グリッド床
  grid.material.opacity = win(p, 0.2, 0.32, 0.72, 0.78) * 0.45;
  twinGrid.material.opacity = ramp(p, 0.78, 0.86) * 0.45;

  // 水害
  const flood = win(p, 0.37, 0.41, 0.52, 0.56);
  water.material.opacity = flood * 0.3;
  water.position.y = -8 + ramp(p, 0.39, 0.51) * 22;
  pointsMat.uniforms.uWaterY.value = water.position.y;
  pointsMat.uniforms.uWaterMix.value = flood;

  // フィジカルAI
  const failReveal = ramp(p, 0.57, 0.68);
  const aiWindow = 1 - ramp(p, 0.74, 0.78);
  failLines.geometry.setDrawRange(0, Math.floor(FAIL_VERT_COUNT * failReveal / 2) * 2);
  failMat.opacity = Math.min(failReveal * 3, 1) * 0.45 * aiWindow;
  const succ = ramp(p, 0.68, 0.735);
  successLine.geometry.setDrawRange(0, Math.floor(SUCCESS_INDEX_COUNT * succ / 3) * 3);
  successMat.opacity = Math.min(succ * 4, 1) * aiWindow;
  agent.material.opacity = successMat.opacity;
  if (succ > 0 && succ < 1) agent.position.copy(successCurve.getPoint(succ));
  agent.visible = succ > 0 && aiWindow > 0.05;

  updateCamera(p, t);
  updateOverlays(p);
  renderer.render(scene, camera);

  window.__dbg = {
    p, targetP, t,
    cam: camera.position.toArray().map((v) => Math.round(v)),
    cityOp: cityMat.opacity,
    ptsOp: pointsMat.uniforms.uOpacity.value,
    amp: pointsMat.uniforms.uAmp.value,
    drawCalls: renderer.info.render.calls,
    frame: renderer.info.render.frame,
  };
}
renderer.setAnimationLoop(frame);

// 検証・スクリーンショット撮影用: 進捗を固定して1フレーム描画する（解除は __lockP = null）
window.__renderAt = (v) => {
  window.__lockP = v;
  frame();
  return window.__dbg;
};
