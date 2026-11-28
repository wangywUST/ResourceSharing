/* ============================================================================
 * render3d.js —— 三维渲染模块（Three.js UMD，本地 vendor/three.min.js）· V1.4
 *
 * 坐标系：X 东向(m)、Y 北向(m)、Z 深度(向下为正, m) —— 符合水声行业习惯。
 * Three.js 场景映射：sceneX = X, sceneY = -Z（深度向下为负）, sceneZ = -Y（北 = -Z）。
 * V2.2 修复：①地形网格行序翻转，北真正落在 -Z（此前地形南北颠倒，俯视图不符上北下南）；
 *            ②toScene/fromScene 的 z 归一化统一除以 spanX（与地形同比例，非方形区域不再越界）。
 * 深度轴独立缩放（垂直拉伸）可实时调节，用于解决百 km 海域 / 百 m 水深被压扁的问题。
 * 自实现轨道控制（不依赖 OrbitControls，因 file:// 下 ES module 不可用）。
 *
 * V1.3 新增：
 *   ① 三维坐标系带尺寸标注 —— X/Y 轴公里刻度、Z 轴米刻度、轴名与四角经纬度
 *      均为恒定屏幕尺寸的文字精灵，任意缩放下清晰可读；
 *   ② 声源 / 接收端用象形模型（潜艇、水面舰、AUV、拖曳阵、面阵、圆柱阵…，
 *      见 models3d.js）表示，模型按「恒定屏幕尺寸」每帧缩放：
 *      不随地形放大缩小而变化，地形可任意缩放而模型始终清晰、尺寸固定；
 *   ③ 选中模型可在三维场景中拖动：普通拖拽 = 前后左右（水平面），
 *      Alt+拖拽 = 上下（深度），位置参数经回调随动刷新到面板；
 *   ④ 垂直切面支持「过任意基准点的任意方位」，供单声源 / 多声源两种
 *      声场模式共用（采样器回调由 app 注入）。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  /**
   * V1.4：渲染器改为「工厂」——同一页面可并存多个独立三维视图
   * （① 三维地形布放视图 ② 核心切面/声线视图），各自持有场景、相机与画布。
   */
  function createRenderer() {
  const R = {};
  let THREE = null, scene, renderer, perspCam, camera, container, overlay;
  let root = null, terrainMesh = null, seaPlane = null, gridGroup = null, markersGroup = null;
  let labelsGroup = null, axisLabelGroup = null;
  let sliceGroup = null, raysGroup = null, fieldGroup = null;
  let sliceCenter = null, cursorObj = null;   // V1.4：当前切面几何（平移工具用）/ 联动光标
  let sliceStats = null;                      // V4.0：贴地形切面网格统计（冒烟测试钩子）
  let sliceCovStats = null;                   // V7.0：切面内探测分区叠加统计（冒烟测试钩子）
  // V7.5：切面图（声场分布图 / 被探范围图）不透明度 —— 1 = 完全不透明（默认）。
  // 只改材质 opacity（不重算、不重建几何/纹理），因此拖动滑条是瞬时的；
  // 纹理像素本身恒为全不透明（255），透明度完全由材质控制，半透明时才不会发灰。
  let sliceAlpha = 1;
  let region = null, vScale = 1, autoVS = 1;   // V5.6：投影固定透视，正交投影已删除
  let orbit = { theta: 0.85, phi: 0.95, radius: 1600, target: [0, 0, 0] };
  let pickCallback = null, dragTarget = null, lastMouse = null;
  let spanX = 1, spanY = 1, origin = { lon: 0, lat: 0 };
  // 主题相关：tok 为当前绘图 token；gridMat/axisMat/seaMat 需在切换主题时改色
  let tok = null, regionMaxD = 100, gridMat = null, axisMat = null;
  // V1.3：模型标记与拖拽
  let srcMk = [], rxMk = [];
  let markerDrag = null, markerPickCb = null, markerMoveCb = null;
  function theme() {
    if (tok) return tok;
    if (OAS.Theme && OAS.Theme.tokens) tok = OAS.Theme.tokens();
    return tok || { scene: '#eef4f9', grid3d: '#9fb3c6', axis3d: '#1b4f72', terrainTint: [1, 1, 1], seaOpacity: 0.22, text: '#26374a' };
  }

  const SCALE = 1000;   // 场景水平跨度归一化为 1000 单位
  // V2.2 修复：z 方向归一化必须与地形网格一致（都除以 spanX）——
  // 之前 z 除以 spanY，非方形区域（spanX≠spanY）时标记/切面/声线会偏离地形边缘。
  // 方向约定不变：北 = 场景 -Z（与 azToSceneDir、轴标注、四角经纬度一致）。
  function toScene(lon, lat, depth) {
    const p = OAS.Geo.lonLatToXY(lon, lat, origin);
    return [p.x / spanX * SCALE, -(depth || 0) / spanX * SCALE * vScale, -p.y / spanX * SCALE];
  }
  function fromScene(x, z) {
    const px = x / SCALE * spanX, py = -z / SCALE * spanX;
    return OAS.Geo.xyToLonLat(px, py, origin);
  }
  /** 方位角（正北顺时针）-> 场景 XZ 平面单位方向（X 东、Z 南） */
  function azToSceneDir(az) { return [Math.sin(az), -Math.cos(az)]; }

  R.init = function (el) {
    THREE = window.THREE;
    if (!THREE) throw new Error('Three.js 未加载（vendor/three.min.js）');
    container = el;
    scene = new THREE.Scene();
    const t0 = theme();
    scene.background = new THREE.Color(t0.scene);
    scene.fog = new THREE.Fog(new THREE.Color(t0.scene), 2600, 7000);
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(el.clientWidth || 800, el.clientHeight || 500);
    renderer.setClearColor(new THREE.Color(t0.scene), 1);
    el.appendChild(renderer.domElement);
    const w = el.clientWidth || 800, h = el.clientHeight || 500;
    perspCam = new THREE.PerspectiveCamera(45, w / h, 1, 20000);
    camera = perspCam;
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dl = new THREE.DirectionalLight(0xffffff, 0.85);
    dl.position.set(600, 900, 400); scene.add(dl);
    const dl2 = new THREE.DirectionalLight(0xbcd6ee, 0.35);
    dl2.position.set(-500, 300, -600); scene.add(dl2);
    root = new THREE.Group(); scene.add(root);
    gridGroup = new THREE.Group(); root.add(gridGroup);
    axisLabelGroup = new THREE.Group(); root.add(axisLabelGroup);   // V1.3：坐标标注（不随雾淡出）
    markersGroup = new THREE.Group(); root.add(markersGroup);
    labelsGroup = new THREE.Group(); root.add(labelsGroup);         // V1.3：模型名称标签
    measureGroup = new THREE.Group(); root.add(measureGroup);       // V2.5：测距标记与连线
    measureLabelGroup = new THREE.Group(); root.add(measureLabelGroup);  // V2.5：测距标注
    sliceGroup = new THREE.Group(); root.add(sliceGroup);
    raysGroup = new THREE.Group(); root.add(raysGroup);
    fieldGroup = new THREE.Group(); root.add(fieldGroup);
    overlay = U.el('div', 'r3d-overlay');
    el.appendChild(overlay);
    bindControls();
    R.render();
    window.addEventListener('resize', () => { if (container) R.resize(); });
    return R;
  };
  R.resize = function () {
    if (!renderer || !container) return;
    const w = container.clientWidth, h = container.clientHeight;
    // V1.5：板块切换时隐藏容器的尺寸为 0，此时不能 setSize(0,0)（会把视口清成空并把 aspect 变成 NaN）
    if (!w || !h) return;
    renderer.setSize(w, h);
    perspCam.aspect = w / h; perspCam.updateProjectionMatrix();
    R.render();
  };

  /* ------------------------------------------------------------ 轨道控制 */
  /**
   * V1.4：clickMode —— 核心视图的「选择 / 平移」工具
   *   'orbit'（默认）：左键旋转，模型可拖动
   *   'slice'：左键点击海面 -> 回调 sliceClickCb(lon,lat)，用于移动切面基准点
   *   'span' ：左键拖拽 -> 沿切面法向平移，回调 slicePanCb(deltaMeters, ended)
   */
  let clickMode = 'orbit', sliceClickCb = null, slicePanCb = null, slicePanDrag = null;
  R.setClickMode = m => { clickMode = m || 'orbit'; };
  R.getClickMode = () => clickMode;
  R.onSliceClick = cb => { sliceClickCb = cb; };
  R.onSlicePan = cb => { slicePanCb = cb; };
  /* ---------- V2.5：测距工具 —— 水平面上两点（或多点）之间的距离与方位 ----------
   *  「测距」模式下左键在海面 / 水平面上依次点击测点，实时绘制测点标记、
   *  连线与每段「距离 + 方位」标注；双击清除。俯视图下即为水平面量测。 */
  let measureGroup = null, measureLabelGroup = null, measurePts = [], measureCb = null;
  R.onMeasure = cb => { measureCb = cb; };
  R.measureClear = function () {
    measurePts = [];
    if (measureGroup) {
      while (measureGroup.children.length) {
        const c = measureGroup.children.pop(); measureGroup.remove(c);
        if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose();
      }
    }
    if (measureLabelGroup) {
      while (measureLabelGroup.children.length) {
        const c = measureLabelGroup.children.pop(); measureLabelGroup.remove(c);
        if (c.isSprite) disposeSprite(c);
      }
    }
    R.render();
  };
  /** 测距信息：测点、每段距离/方位、总距离（米）——供 UI 与冒烟断言 */
  R.measureInfo = function () {
    const segs = [];
    let totalM = 0;
    for (let i = 1; i < measurePts.length; i++) {
      const b = OAS.Geo.radialBearing(measurePts[i - 1].lon, measurePts[i - 1].lat, measurePts[i].lon, measurePts[i].lat);
      totalM += b.range;
      segs.push({ from: i - 1, to: i, rangeM: b.range, azDeg: U.rad2deg(b.az) });
    }
    return { n: measurePts.length, points: measurePts.map(p => ({ lon: p.lon, lat: p.lat })), segs, totalM };
  };
  /** 添加测点（点击 / 测试钩子共用） */
  R.measureAdd = function (lon, lat) {
    measurePts.push({ lon, lat });
    rebuildMeasure();
    if (measureCb) { try { measureCb(R.measureInfo()); } catch (err) { console.error(err); } }
    return R.measureInfo();
  };
  function measureHit(e) {
    const ray = makeRay(e);
    const pt = new THREE.Vector3();
    // 与海平面（y=0）求交 —— 测的是水平面距离，俯视图下即为图上两点量距
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt)) return null;
    const ll = fromScene(pt.x, pt.z);
    return clampToRegion(ll.lon, ll.lat);
  }
  function rebuildMeasure() {
    if (!measureGroup) return;
    while (measureGroup.children.length) {
      const c = measureGroup.children.pop(); measureGroup.remove(c);
      if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose();
    }
    while (measureLabelGroup.children.length) {
      const c = measureLabelGroup.children.pop(); measureLabelGroup.remove(c);
      if (c.isSprite) disposeSprite(c);
    }
    const col = theme().mode === 'dark' ? 0xffd24a : 0xb8860b;
    const txtCol = theme().mode === 'dark' ? '#ffdf6b' : '#7a5200';
    const rad = SCALE * 0.006;
    measurePts.forEach((p, i) => {
      const s = toScene(p.lon, p.lat, 0);
      const m = new THREE.Mesh(new THREE.SphereGeometry(rad, 12, 10), new THREE.MeshBasicMaterial({ color: col }));
      m.position.set(s[0], 1.5, s[2]);
      measureGroup.add(m);
      const lab = OAS.Models3D.makeTextSprite('P' + (i + 1), { color: txtCol, bg: null, weight: '400' });
      lab.position.set(s[0], rad * 3.2, s[2]);
      measureLabelGroup.add(lab);
    });
    for (let i = 1; i < measurePts.length; i++) {
      const a = toScene(measurePts[i - 1].lon, measurePts[i - 1].lat, 0);
      const b = toScene(measurePts[i].lon, measurePts[i].lat, 0);
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a[0], 1.5, a[2]), new THREE.Vector3(b[0], 1.5, b[2])]);
      const ln = new THREE.Line(g, new THREE.LineDashedMaterial({ color: col, dashSize: 14, gapSize: 9, transparent: true, opacity: 0.95 }));
      ln.computeLineDistances();
      measureGroup.add(ln);
      const seg = OAS.Geo.radialBearing(measurePts[i - 1].lon, measurePts[i - 1].lat, measurePts[i].lon, measurePts[i].lat);
      const lab = OAS.Models3D.makeTextSprite(
        U.fmt(seg.range / 1000, 2) + ' km · ' + U.fmt(U.rad2deg(seg.az), 0) + '°',
        { color: txtCol, bg: null, weight: '400' });
      lab.position.set((a[0] + b[0]) / 2, rad * 3.2 + 3, (a[2] + b[2]) / 2);
      measureLabelGroup.add(lab);
    }
    R.render();
  }
  /** 切面平面（垂直，法向在 XZ 内）与鼠标射线的交点，返回场景坐标 */
  function slicePlaneHit(e, centerScene, dirScene) {
    const ray = makeRay(e);
    const n = new THREE.Vector3(dirScene[0], 0, dirScene[1]).normalize();  // 面的法向
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(centerScene[0], 0, centerScene[2]));
    const pt = new THREE.Vector3();
    return ray.ray.intersectPlane(plane, pt) ? pt : null;
  }
  function bindControls() {
    const dom = renderer.domElement;
    dom.addEventListener('contextmenu', e => e.preventDefault());
    dom.addEventListener('mousedown', e => {
      lastMouse = { x: e.clientX, y: e.clientY, button: e.button };
      if (e.button === 0) {
        // V2.5：测距模式 —— 点击海面 / 水平面添加测点
        if (clickMode === 'measure') {
          const ll = measureHit(e);
          if (ll) R.measureAdd(ll.lon, ll.lat);
          return;
        }
        // V1.4：核心视图「选择」工具 —— 点击海面拾取切面基准点
        if (clickMode === 'slice' && sliceClickCb) {
          const ray = makeRay(e);
          const pt = new THREE.Vector3();
          if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt)) {
            const ll = fromScene(pt.x, pt.z);
            try { sliceClickCb(ll.lon, ll.lat); } catch (err) { console.error(err); }
          }
          return;
        }
        // V1.4：核心视图「平移」工具 —— 沿切面法向平移（拖动）
        if (clickMode === 'span' && slicePanCb && sliceCenter) {
          const p0 = slicePlaneHit(e, sliceCenter.c, sliceCenter.d);
          if (p0) {
            slicePanDrag = { p0, at: Date.now() };
            dom.style.cursor = 'ew-resize';
          }
          return;
        }
        // Shift+左键：放置标记（保留 V1.2 交互）
        if (e.shiftKey && pickCallback) { doPick(e); return; }
        // V1.3：普通左键按在模型上 -> 拖动该声源 / 接收端
        // V7.4：按在拖拽坐标系的某根轴上 -> 只沿该轴移动（东西 / 南北 / 深浅）
        const hit = pickMarkerEx(e);
        if (hit) {
          const mk = hit.mk;
          if (markerPickCb) { try { markerPickCb(mk.info); } catch (err) { console.error(err); } }
          if (hit.axis) {
            const dir = hit.axis === 'x' ? new THREE.Vector3(1, 0, 0)
              : (hit.axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0));
            const t0 = axisParam(makeRay(e).ray, mk.root.position, dir);
            markerDrag = { mk, axis: hit.axis, dir, origin0: mk.root.position.clone(),
              t0: t0 === null ? 0 : t0 };
            dom.style.cursor = hit.axis === 'y' ? 'ns-resize' : 'move';
          } else {
            markerDrag = { mk, axis: null, vertical: !!e.altKey };
            dom.style.cursor = 'grabbing';
          }
          dragTarget = 'marker';
          return;
        }
      }
      dragTarget = e.button === 2 || e.button === 1 ? 'pan' : 'rotate';
    });
    window.addEventListener('mousemove', e => {
      if (slicePanDrag && slicePanCb && sliceCenter) {
        const p1 = slicePlaneHit(e, sliceCenter.c, sliceCenter.d);
        if (p1) {
          const n = new THREE.Vector3(sliceCenter.d[0], 0, sliceCenter.d[1]).normalize();
          const dist = (p1.x - slicePanDrag.p0.x) * n.x + (p1.z - slicePanDrag.p0.z) * n.z;   // 场景单位
          try { slicePanCb(dist / SCALE * spanX, false); } catch (err) { console.error(err); }
        }
        return;
      }
      if (!lastMouse || !dragTarget) return;
      const dx = e.clientX - lastMouse.x, dy = e.clientY - lastMouse.y;
      lastMouse = { x: e.clientX, y: e.clientY, button: lastMouse.button };
      if (dragTarget === 'marker' && markerDrag) { handleMarkerDrag(e); return; }
      if (dragTarget === 'rotate') {
        orbit.theta -= dx * 0.005;
        orbit.phi = U.clamp(orbit.phi - dy * 0.005, 0.08, Math.PI / 2 - 0.02);
      } else {
        const s = orbit.radius * 0.0015;
        orbit.target[0] -= dx * s; orbit.target[2] += dy * s;
      }
      updateCamera(); R.render();
    });
    window.addEventListener('mouseup', () => {
      if (markerDrag && markerMoveCb) {
        const mk = markerDrag.mk;
        try { markerMoveCb(mk.info, mk.lon, mk.lat, mk.depth, true); } catch (err) { console.error(err); }
      }
      if (slicePanDrag && slicePanCb) { try { slicePanCb(0, true); } catch (err) { console.error(err); } }
      slicePanDrag = null;
      markerDrag = null;
      if (renderer) renderer.domElement.style.cursor = '';
      lastMouse = null; dragTarget = null;
    });
    dom.addEventListener('wheel', e => {
      e.preventDefault();
      orbit.radius = U.clamp(orbit.radius * (e.deltaY > 0 ? 1.12 : 0.89), 120, 12000);
      updateCamera(); R.render();
    }, { passive: false });
    // V2.5：测距模式下双击清除所有测点
    dom.addEventListener('dblclick', e => {
      if (clickMode !== 'measure') return;
      e.preventDefault();
      R.measureClear();
      if (measureCb) { try { measureCb(R.measureInfo()); } catch (err) { console.error(err); } }
    });
  }
  function updateCamera() {
    const { theta, phi, radius, target } = orbit;
    const x = target[0] + radius * Math.sin(phi) * Math.sin(theta);
    const y = target[1] + radius * Math.cos(phi);
    const z = target[2] + radius * Math.sin(phi) * Math.cos(theta);
    camera.position.set(x, y, z); camera.lookAt(target[0], target[1], target[2]);
  }
  function makeRay(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.params = { Line: { threshold: 0.01 }, Points: { threshold: 0.01 } };
    ray.setFromCamera(mouse, camera);
    return ray;
  }
  function doPick(e) {
    const ray = makeRay(e);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const pt = new THREE.Vector3();
    if (ray.ray.intersectPlane(plane, pt)) {
      const ll = fromScene(pt.x, pt.z);
      if (pickCallback) pickCallback(ll);
    }
  }
  R.onPick = cb => { pickCallback = cb; };
  R.onMarkerPick = cb => { markerPickCb = cb; };
  R.onMarkerMove = cb => { markerMoveCb = cb; };

  /* ------------------------------------------------------ 地形与坐标轴 */
  function depthColor(d, maxD) {
    const tint = theme().terrainTint || [1, 1, 1];
    let c;
    if (d < 0) { // 陆地（高于海面）
      const t = U.clamp(-d / Math.max(100, maxD * 0.15), 0, 1);
      c = [0.55 + 0.25 * t, 0.68 - 0.18 * t, 0.42 - 0.12 * t];
    } else {
      const t = U.clamp(d / Math.max(1, maxD), 0, 1);
      c = [0.16 + 0.30 * (1 - t), 0.42 + 0.28 * (1 - t), 0.62 + 0.20 * (1 - t)];
    }
    return [c[0] * tint[0], c[1] * tint[1], c[2] * tint[2]];
  }
  R.setRegion = function (reg) {
    region = reg;
    if (!reg) return;
    origin = { lon: (reg.lonMin + reg.lonMax) / 2, lat: (reg.latMin + reg.latMax) / 2 };
    const a = OAS.Geo.lonLatToXY(reg.lonMin, reg.latMin, origin);
    const b = OAS.Geo.lonLatToXY(reg.lonMax, reg.latMax, origin);
    spanX = Math.max(1, b.x - a.x); spanY = Math.max(1, b.y - a.y);
    let maxD = 100;
    for (const row of reg.elevation) for (const e of row) if (e !== null) maxD = Math.max(maxD, -e);
    regionMaxD = maxD;
    // V3.1：自动垂直拉伸与「区域尺寸 + 区域最大深度」双重关联 ——
    // 目标：深度方向高度 ≈ 水平最大边 × 0.28（即长宽高约 3.5 : 1），
    // 浅海大区域自动获得大倍数、深海小区域自动获得小倍数，画面纵横比例协调。
    autoVS = U.clamp(0.28 * Math.max(spanX, spanY) / Math.max(1, maxD), 0.5, 2000);
    R.setVerticalScale(vScale === 1 ? autoVS : vScale);
    buildAxes(maxD);
    R.render();
  };
  R.autoVerticalScale = () => autoVS;
  R.setVerticalScale = function (k) {
    vScale = U.clamp(k, 0.2, 2000);
    if (!region) return;
    buildTerrain();
    buildAxes(regionMaxD);   // V1.3：深度刻度位置随垂直拉伸同步
    // V2.5 修复：垂直拉伸改变后，已放置的模型 / 切面 / 声线 / 体渲染 / 覆盖贴图
    // 必须按新 vScale 重新定位 —— 否则模型仍停在旧比例的位置上，
    // 视觉上「沉到海底以下 / 飘到海面以上」，与参数面板数值不一致。
    reapplyOverlays();
    R.render();
  };
  /* ---------- V2.5：叠加层最近一次设置（垂直拉伸 / 主题切换后原样重建） ---------- */
  let lastSliceOpt = null, lastRaysArg = null, lastVolumeArg = null;
  let reapplyQueued = false;
  function reapplyOverlays() {
    // 模型重定位很便宜，立即做；切面 / 声线 / 体渲染重建较重，rAF 合并到下一帧
    for (const mk of allMarkers()) positionMarker(mk, mk.lon, mk.lat, mk.depth);
    updateMarkerScales();
    if (reapplyQueued) return;
    reapplyQueued = true;
    requestAnimationFrame(function () {
      reapplyQueued = false;
      if (lastSliceOpt) R.setSlice(lastSliceOpt);
      if (lastRaysArg) R.setRays(lastRaysArg.rays, lastRaysArg.azDeg, lastRaysArg.centerLL);
      if (lastVolumeArg) R.setVolumeField(lastVolumeArg.field, lastVolumeArg.opt);
      R.render();
    });
  }
  /** 按当前 vScale 与主题重建地形网格与海平面（主题切换时也要调用） */
  function buildTerrain() {
    if (!region) return;
    if (terrainMesh) { root.remove(terrainMesh); terrainMesh.geometry.dispose(); terrainMesh.material.dispose(); }
    if (seaPlane) { root.remove(seaPlane); seaPlane.geometry.dispose(); seaPlane.material.dispose(); }
    const nx = region.nx, ny = region.ny;
    const geo = new THREE.PlaneGeometry(SCALE, SCALE * spanY / spanX, nx - 1, ny - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, colors = [];
    const maxD = regionMaxD;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        // V2.2 修复南北朝向：PlaneGeometry 行 j 从 -Z 到 +Z（实测顶点序），
        // 而 elevation[j] 的 j=0 是南（lat 升序）——之前直接取 elevation[j]，
        // 导致地形北在 +Z、与 toScene/轴标注（北=−Z）相反，俯视图里地形南北颠倒。
        // 现在几何行 j 读数据行 ny-1-j：北（数据末行）落在 -Z，与全场景约定一致。
        const e = region.elevation[ny - 1 - j][i];
        const d = e === null || e === undefined ? 0 : -e;
        // PlaneGeometry 顶点顺序：行 j 从 -Z 到 +Z（rotateX 后）
        const idx = j * nx + i;
        pos.setY(idx, -d / spanX * SCALE * vScale);
        const c = depthColor(d, maxD);
        colors.push(Math.min(1, c[0]), Math.min(1, c[1]), Math.min(1, c[2]));
      }
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    // V2.5：地形不加高光 —— 真实 GEBCO 海底粗糙度 + Phong 高光会在海面下
    // 形成闪烁花斑（用户看到的「斑纹」之一），科研显示只需漫反射明暗
    const mat = new THREE.MeshPhongMaterial({ vertexColors: true, side: THREE.DoubleSide, specular: 0x030303, shininess: 4, flatShading: false });
    terrainMesh = new THREE.Mesh(geo, mat); root.add(terrainMesh);
    terrainMesh.visible = terrainSurfOn;   // V5.6：海底图可隐藏（隐藏后呈线框地形）
    // 海平面
    const sg = new THREE.PlaneGeometry(SCALE, SCALE * spanY / spanX);
    sg.rotateX(-Math.PI / 2);
    const so = theme().seaOpacity === undefined ? 0.22 : theme().seaOpacity;
    const seaMat = new THREE.MeshPhongMaterial({
      color: 0x4d94c8, transparent: true, opacity: so, side: THREE.DoubleSide, depthWrite: false,
      // V2.5 修复「选区后海面斑纹」：海平面严格回到 y=0（海平面高程）。
      // 此前固定 y=0.5 世界单位 —— 垂直拉伸 ×120 时相当于 0.46 m 真实高程，
      // 海岸带 ±1~2 m 的潮间带格点与海平面交错穿越（正高程陆地格点被淹在
      // 半透明海面下、浅水格点反而露出海面），沿岸形成大片斑驳噪点。
      // polygonOffset 把与地形共面（高程恰为 0）的像素推后，防 z-fighting 闪烁。
      polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2
    });
    seaPlane = new THREE.Mesh(sg, seaMat);
    seaPlane.position.y = 0; seaPlane.visible = seaSurfOn;   // V7.2：海面图可隐藏
    root.add(seaPlane);
    buildTerrainGrid();   // V5.2：海底精细网格叠加（开关打开时才真正生成）
  }

  /* ======================================================================
   * V5.2：海底精细网格（可选择项）
   *   沿 GEBCO 高程网格铺贴经纬网格线，每条折线逐点跟随真实海底起伏
   *   （不是平面网格），因此地形轮廓、海山、陆坡的细节都会被网格勾出来，
   *   视觉上地形显得「精细」。线条数自适应区域网格分辨率，
   *   与绘制量级无关，开关关闭时完全不生成几何体（零开销）。
   *   V5.6：目标线条数 56→170（配合 DEM 网格 96→288，线密度约 ×3，地形更显精细）。
   * ==================================================================== */
  let terrainGridOn = true, terrainGridMesh = null, terrainGridInfo = { on: false, nxLines: 0, nyLines: 0, verts: 0 };   // V7.3：默认打开（打开软件即见经纬网格线）
  let terrainSurfOn = true;   // V5.6：海底图（彩色地形面）显示开关 —— 关闭后只留网格线（线框地形）
  let seaSurfOn = true;       // V7.2：海面图（半透明海平面）显示开关 —— 与海底图同款交互
  function buildTerrainGrid() {
    if (terrainGridMesh) {
      root.remove(terrainGridMesh);
      terrainGridMesh.geometry.dispose();
      terrainGridMesh.material.dispose();
      terrainGridMesh = null;
    }
    terrainGridInfo = { on: false, nxLines: 0, nyLines: 0, verts: 0 };
    if (!region || !terrainGridOn || !THREE) return;
    const nx = region.nx, ny = region.ny;
    if (!(nx > 2 && ny > 2)) return;
    const half = SCALE / 2, halfY = SCALE * spanY / spanX / 2;
    const dScale = SCALE * vScale / spanX;          // 深度(m) → 场景单位
    const LIFT = 0.9;                                // 抬离海底面，防 z-fighting（≈0.09% 板宽）
    // 目标线条数：区域网格够密时约 170 条/方向（V5.6 加密 3×），稀疏网格最多每 1 格一条
    const TGT = 170;
    const stepI = Math.max(1, Math.round((nx - 1) / TGT));
    const stepJ = Math.max(1, Math.round((ny - 1) / TGT));
    const sx = (i) => -half + (nx > 1 ? i / (nx - 1) : 0) * SCALE;
    const sz = (j) => -halfY + (ny > 1 ? j / (ny - 1) : 0) * 2 * halfY;
    const dy = (j, i) => {
      const e = region.elevation[ny - 1 - j][i];
      const d = (e === null || e === undefined) ? 0 : -e;
      return -d * dScale + LIFT;
    };
    const pts = [];
    let nxLines = 0, nyLines = 0;
    // ① 沿经度方向的线（行固定、列推进）
    for (let j = 0; j < ny; j += stepJ) {
      nyLines++;
      for (let i = 0; i < nx - 1; i += stepI) {
        const i1 = Math.min(nx - 1, i + stepI);
        pts.push(sx(i), dy(j, i), sz(j), sx(i1), dy(j, i1), sz(j));
      }
    }
    // ② 沿纬度方向的线（列固定、行推进）
    for (let i = 0; i < nx; i += stepI) {
      nxLines++;
      for (let j = 0; j < ny - 1; j += stepJ) {
        const j1 = Math.min(ny - 1, j + stepJ);
        pts.push(sx(i), dy(j, i), sz(j), sx(i), dy(j1, i), sz(j1));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const dark = theme().mode === 'dark';
    const mat = new THREE.LineBasicMaterial({
      color: dark ? 0x9fd8ff : 0x0f3c5c,
      transparent: true, opacity: dark ? 0.30 : 0.26, depthWrite: false
    });
    terrainGridMesh = new THREE.LineSegments(g, mat);
    root.add(terrainGridMesh);
    terrainGridInfo = { on: true, nxLines, nyLines, verts: pts.length / 3 };
  }
  /** 开关海底精细网格；返回当前状态 */
  R.setTerrainGrid = function (on) {
    terrainGridOn = !!on;
    buildTerrainGrid();
    R.render();
    return terrainGridOn;
  };
  R.terrainGridInfo = () => Object.assign({}, terrainGridInfo);
  /** V5.6：开关海底图（彩色海底地形面）—— 隐藏后与「网格」叠加呈线框地形 */
  R.setTerrainSurface = function (on) {
    terrainSurfOn = !!on;
    if (terrainMesh) terrainMesh.visible = terrainSurfOn;
    R.render();
    return terrainSurfOn;
  };
  R.getTerrainSurface = () => terrainSurfOn;   // 冒烟 / 探针断言用
  /** V7.2：开关海面图（半透明海平面）—— 与海底图同款交互；隐藏后俯视直视水体 */
  R.setSeaSurface = function (on) {
    seaSurfOn = !!on;
    if (seaPlane) seaPlane.visible = seaSurfOn;
    R.render();
    return seaSurfOn;
  };
  R.getSeaSurface = () => seaSurfOn;   // 冒烟 / 探针断言用
  /** 切换主题：更新场景底色/雾/网格/坐标轴，并按新地形色调重建地形 */
  R.setTheme = function (tokens) {
    tok = tokens || null;
    if (!renderer) return;
    const t = theme();
    const bg = new THREE.Color(t.scene);
    scene.background = bg;
    if (scene.fog) scene.fog.color = bg.clone();
    renderer.setClearColor(bg, 1);
    if (gridMat) gridMat.color.set(t.grid3d);
    if (axisMat) axisMat.color.set(t.axis3d);
    if (region) buildTerrain();
    buildAxes(regionMaxD);
    R.render();
  };

  function buildAxes(maxD) {
    while (gridGroup.children.length) {
      const c = gridGroup.children.pop(); gridGroup.remove(c);
      if (c.geometry) c.geometry.dispose();
      // 材质 gridMat / axisMat 跨次复用（主题切换只改颜色），此处不销毁
    }
    const t = theme();
    if (!gridMat) gridMat = new THREE.LineBasicMaterial({ color: t.grid3d, transparent: true, opacity: 0.55 });
    else gridMat.color.set(t.grid3d);
    const mat = gridMat;
    const pts = [];
    // 水平网格（海平面上方一点）
    const half = SCALE / 2, halfY = SCALE * spanY / spanX / 2;
    for (let i = 0; i <= 10; i++) {
      const x = -half + SCALE * i / 10, y = -halfY + SCALE * spanY / spanX * i / 10;
      pts.push(x, 2, -halfY, x, 2, halfY);
      pts.push(-half, 2, y, half, 2, y);
    }
    // 深度轴（Z 向下为正，场景 Y 负）
    const dmax = Math.max(100, maxD);
    for (let i = 0; i <= 5; i++) {
      const yy = -dmax / spanX * SCALE * vScale * i / 5;
      pts.push(-half, yy, -halfY, -half, yy, halfY);
      pts.push(-half, yy, -halfY, half, yy, -halfY);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    gridGroup.add(new THREE.LineSegments(g, mat));
    // 坐标轴主线
    if (!axisMat) axisMat = new THREE.LineBasicMaterial({ color: t.axis3d, linewidth: 2 });
    else axisMat.color.set(t.axis3d);
    const am = axisMat;
    const ap = [ -half, 2, -halfY, half, 2, -halfY,   // X 东（沿北边缘 z=-halfY）
                 -half, 2, halfY, -half, 2, -halfY,   // Y 北（自南向北，箭头指北）
                 -half, 2, -halfY, -half, -dmax / spanX * SCALE * vScale, -halfY ]; // Z 深度
    const ag = new THREE.BufferGeometry(); ag.setAttribute('position', new THREE.Float32BufferAttribute(ap, 3));
    gridGroup.add(new THREE.LineSegments(ag, am));
    // V1.3：轴端箭头
    const arrow = (from, to) => {
      const dir = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]).normalize();
      const coneG = new THREE.ConeGeometry(6, 18, 8);
      const o = new THREE.Mesh(coneG, new THREE.MeshBasicMaterial({ color: t.axis3d }));
      o.position.set(to[0], to[1], to[2]);
      o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      gridGroup.add(o);
    };
    arrow([-half, 2, -halfY], [half + 8, 2, -halfY]);
    // V2.2：Y 轴箭头指向北（-Z 方向），与「Y 北向」标注一致（之前误指向 +Z=南）
    arrow([-half, 2, halfY], [-half, 2, -halfY - 8]);
    arrow([-half, 2, -halfY], [-half, -dmax / spanX * SCALE * vScale - 8, -halfY]);
    // V2.2：轴刻度短线（与轴标注同步长的垂直小刻度，让轴线更精致、可读）
    const tk = SCALE * 0.016;
    const tpts = [];
    const stX = niceStep(spanX, 5), stY = niceStep(spanY, 5), stZ = niceStep(Math.max(100, maxD), 4);
    for (let v = 0; v <= spanX * 1.0001; v += stX) {
      const sx = -half + v / spanX * SCALE;
      tpts.push(sx, 2, -halfY, sx, 2, -halfY - tk);              // X 刻度（北边缘，向外）
    }
    for (let v = 0; v <= spanY * 1.0001; v += stY) {
      const sz = halfY - v / spanY * 2 * halfY;                  // v=0 南边缘 → 北
      tpts.push(-half, 2, sz, -half - tk, 2, sz);                // Y 刻度（西边缘，向外）
    }
    for (let v = stZ; v <= maxD * 1.0001; v += stZ) {
      const sy = -v / spanX * SCALE * vScale;
      tpts.push(-half, sy, -halfY, -half - tk, sy, -halfY);      // Z 刻度（西北角，向外）
    }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(tpts, 3));
    gridGroup.add(new THREE.LineSegments(tg, am));
    buildAxisLabels(dmax);
    updateOverlay(maxD);
  }

  /* ============================ V1.3：坐标系尺寸标注 ============================ */
  /** 1/2/2.5/5×10^k 整齐步长（与 plot2d 同规则） */
  function niceStep(range, count) {
    if (!(range > 0)) return 1;
    const raw = range / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  function disposeSprite(sp) {
    if (sp.material) {
      if (sp.material.map) sp.material.map.dispose();
      sp.material.dispose();
    }
  }
  /**
   * 坐标轴尺寸标注（恒定屏幕尺寸文字精灵，不随缩放变化，始终清晰）：
   *   X 轴（北边缘）公里刻度、Y 轴（西边缘）公里刻度、Z 轴（西北角）米刻度、
   *   轴名（X 东向/Y 北向/Z 深度）、四角经纬度。
   */
  function buildAxisLabels(maxD) {
    while (axisLabelGroup.children.length) {
      const c = axisLabelGroup.children.pop(); axisLabelGroup.remove(c);
      if (c.isSprite) disposeSprite(c);
    }
    if (!region) return;
    const t = theme();
    // V2.3：科研风格纯文字 —— 暗色主题白字、亮色主题黑字，不随主题强调色变化
    const col = t.mode === 'dark' ? '#ffffff' : '#101418';
    const half = SCALE / 2, halfY = SCALE * spanY / spanX / 2;
    const off = SCALE * 0.028;   // 标注离开轴线的世界偏移（≈2.8% 板面）
    const tick = (text, x, y, z, sc) => {
      // V2.3：纯文字（无底色/无描边/无阴影/正常字重）
      const sp = OAS.Models3D.makeTextSprite(text, { color: col, bg: null, fs: 22, weight: '400' });
      sp.scale.multiplyScalar(sc || 0.75);
      sp.userData.text = text;   // V7.2：供 labelInfo 断言（标识字与轴刻度同大）
      sp.userData.base = [sp.scale.x, sp.scale.y];   // 基准缩放（updateLabelScales 按投影模式修正）
      sp.position.set(x, y, z);
      axisLabelGroup.add(sp);
    };
    // X 轴（东向，沿北边缘 z=-halfY）：0..spanX 米
    const stepX = niceStep(spanX, 5);
    for (let v = 0; v <= spanX * 1.0001; v += stepX) {
      const sx = -half + v / spanX * SCALE;
      const lbl = spanX >= 2000 ? U.fmt(v / 1000, v >= 10000 ? 0 : 1) : U.fmt(v, 0);
      tick(lbl, sx, 2, -halfY - off, 0.62);
    }
    // Y 轴（北向，沿西边缘 x=-half）：0..spanY 米，v=0 在南边缘（z=+halfY）
    const stepY = niceStep(spanY, 5);
    for (let v = 0; v <= spanY * 1.0001; v += stepY) {
      const sz = halfY - v / spanY * 2 * halfY;
      const lbl = spanY >= 2000 ? U.fmt(v / 1000, v >= 10000 ? 0 : 1) : U.fmt(v, 0);
      tick(lbl, -half - off, 2, sz, 0.62);
    }
    // Z 轴（深度，西北角竖直向下）：0..maxD 米
    const stepZ = niceStep(maxD, 4);
    for (let v = stepZ; v <= maxD * 1.0001; v += stepZ) {
      const sy = -v / spanX * SCALE * vScale;
      tick(U.fmt(v, 0) + ' m', -half - off, sy, -halfY - off, 0.62);
    }
    // 轴名（向板内偏移，避免与四角经纬度标注重叠）
    // V7.4：轴名（X 东向 / Y 北向 / Z 深度）缩到与声源 / 接收机标识字同一档（0.62，V7.3 为 0.8）
    tick('X 东向 ' + (spanX >= 2000 ? '(km)' : '(m)'), half + off * 1.2, 2, -halfY + off * 2.4, 0.62);
    tick('Y 北向 ' + (spanY >= 2000 ? '(km)' : '(m)'), -half + off * 2.4, 2, halfY + off * 1.2, 0.62);
    tick('Z 深度 (m)', -half - off * 1.4, -maxD / spanX * SCALE * vScale - off * 0.6, -halfY - off, 0.62);
    // 四角经纬度（西南 + 东北）
    const f3 = v => v.toFixed(2) + '°';
    tick(f3(region.latMin) + 'N, ' + f3(region.lonMin) + 'E', -half, 2, halfY + off, 0.66);
    tick(f3(region.latMax) + 'N, ' + f3(region.lonMax) + 'E', half, 2, -halfY - off, 0.66);
  }

  function updateOverlay(maxD) {
    const dmax = Math.max(100, maxD || 1000);
    const kmx = spanX / 1000, kmy = spanY / 1000;
    // V5.1：删除鼠标操作提示行（「左键拖拽旋转 · 右键平移…」）—— 统一移入帮助文档，画面只留数据标注
    // V5.6：删除「坐标约定」行（图上已有 X/Y/Z 轴标注，无需重复）与投影说明（投影固定透视）
    overlay.innerHTML =
      '<div class="r3d-axis-tag">水平范围 ' + U.fmt(kmx, 1) + ' × ' + U.fmt(kmy, 1) + ' km ｜ 最大水深 ' + U.fmt(dmax, 0) + ' m</div>' +
      '<div class="r3d-axis-tag">垂直拉伸 ×' + U.fmt(vScale, 1) + '</div>';
  }
  /* ============================ V1.3：象形模型标记 ============================ */
  function makeMarker(model, sizeMul, info) {
    const mk = new THREE.Group();
    mk.userData = { isMarker: true, info };
    // 模型艏向 +Z（局部），旋转对准真北航向：rotation.y = π − heading
    model.rotation.y = Math.PI - U.deg2rad(info.heading || 0);
    mk.add(model);
    const ring = OAS.Models3D.buildSelRing(info.kind === 'src' ? 0xf39c12 : 0x2ecc71);
    ring.visible = !!info.sel;
    mk.add(ring);
    // V7.4：选中单元上出现三维拖拽坐标系（红 = X 东向 / 蓝 = Y 北向 / 绿 = Z 深度）——
    //   ① 原点**落在单元自身**（模型根点 0,0,0），不再悬在模型上方；
    //   ② 未选中时完全不出现（连同心环一起隐藏，画面上不留多余元素）；
    //   ③ 每根轴带 userData.axis，拖动某根轴只沿该轴移动（东西 / 南北 / 深浅）。
    const gizmo = OAS.Models3D.buildGizmo();
    gizmo.position.set(0, 0, 0);
    gizmo.visible = !!info.sel;
    mk.add(gizmo);
    markersGroup.add(mk);
    const label = OAS.Models3D.makeTextSprite(info.name, {
      // V2.3：纯文字标注 —— 暗色白字 / 亮色黑字，不用彩色字
      color: theme().mode === 'dark' ? '#ffffff' : '#101418',
      bg: null, weight: '400',
      // V7.2：标识字缩小到与坐标轴刻度同大（fs 22 + 0.62 倍率，与 buildAxisLabels 的 tick 完全一致）——
      // 之前用默认 fs 26 全尺寸（约为轴刻度的 1.6 倍），画面文字偏大不够科研范；缩小后仍矢量渲染、任何缩放都清晰
      fs: 22
    });
    label.scale.multiplyScalar(0.62);
    label.userData.text = info.name;
    label.userData.base = [label.scale.x, label.scale.y];
    labelsGroup.add(label);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({
      color: info.kind === 'src' ? 0xc0392b : 0x1e8449, transparent: true, opacity: 0.55
    }));
    markersGroup.add(line);
    return { root: mk, ring, gizmo, label, line, info, sizeMul, lon: 0, lat: 0, depth: 0 };
  }
  function positionMarker(mk, lon, lat, depth) {
    const p = toScene(lon, lat, depth);
    mk.root.position.set(p[0], p[1], p[2]);
    const pa = mk.line.geometry.attributes.position;
    pa.setXYZ(0, p[0], 0.5, p[2]);
    pa.setXYZ(1, p[0], p[1], p[2]);
    pa.needsUpdate = true;
    mk.lon = lon; mk.lat = lat; mk.depth = depth;
  }
  function clearMarkers() {
    while (markersGroup.children.length) {
      const c = markersGroup.children.pop(); markersGroup.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
    while (labelsGroup.children.length) {
      const c = labelsGroup.children.pop(); labelsGroup.remove(c);
      if (c.isSprite) disposeSprite(c);
    }
    srcMk = []; rxMk = [];
  }
  /**
   * 设置声源 / 接收端象形模型标记。
   * sel: {srcIdx, rxIdx} —— 选中的模型加高亮环（可在三维中拖动）。
   */
  R.setMarkers = function (sources, receivers, sel) {
    clearMarkers();
    if (!region || !OAS.Models3D) return;
    (sources || []).forEach((s, i) => {
      if (!s.enabled) return;
      const b = OAS.Models3D.buildSource(s.libKey);
      const mk = makeMarker(b.group, b.sizeMul, {
        kind: 'src', idx: i, sel: !!(sel && sel.srcIdx === i),
        name: s.name, heading: s.heading || 0
      });
      positionMarker(mk, s.lon, s.lat, s.depth);
      srcMk.push(mk);
    });
    (receivers || []).forEach((r, i) => {
      const b = OAS.Models3D.buildReceiver(r.arrayKey, r.nElements);
      const mk = makeMarker(b.group, b.sizeMul, {
        kind: 'rx', idx: i, sel: !!(sel && sel.rxIdx === i),
        name: r.name, heading: r.heading || 0
      });
      positionMarker(mk, r.lon, r.lat, r.depth);
      rxMk.push(mk);
    });
    R.render();
  };
  /** 更新选中高亮（不重建模型，拖拽/点选时频繁调用）
   *  V7.3：选中标记同时在模型上方点亮三维坐标系（gizmo，拖它即可拖动单元） */
  R.setSelection = function (sel) {
    for (const mk of srcMk) {
      const on = !!(sel && sel.srcIdx === mk.info.idx);
      mk.ring.visible = on; if (mk.gizmo) mk.gizmo.visible = on;
    }
    for (const mk of rxMk) {
      const on = !!(sel && sel.rxIdx === mk.info.idx);
      mk.ring.visible = on; if (mk.gizmo) mk.gizmo.visible = on;
    }
    R.render();
  };
  /** V7.3：标记状态清单（选中 / 坐标系 / 位置 —— 冒烟与探针断言用） */
  R.markerInfo = function () {
    return allMarkers().map(m => ({
      name: m.info.name, kind: m.info.kind, idx: m.info.idx,
      sel: m.ring.visible, gizmo: !!(m.gizmo && m.gizmo.visible),
      axes: m.gizmo ? m.gizmo.children.filter(c => c.userData && c.userData.axis).map(c => c.userData.axis) : [],
      gizmoOrigin: m.gizmo ? [+m.gizmo.position.x.toFixed(3), +m.gizmo.position.y.toFixed(3), +m.gizmo.position.z.toFixed(3)] : null,
      labelAbove: +(m.label.position.y - m.root.position.y).toFixed(4),
      lon: +m.lon.toFixed(5), lat: +m.lat.toFixed(5), depth: Math.round(m.depth * 10) / 10
    }));
  };
  /** V7.4：拖拽坐标系某根轴箭头的屏幕像素坐标（自动化测试定位用）
   *  axis ∈ {'x','y','z'}；返回 {x,y,visible}（相对画布左上角） */
  R.gizmoScreen = function (kind, idx, axis) {
    const arr = kind === 'rx' ? rxMk : srcMk;
    const mk = arr.find(m => m.info.idx === idx);
    if (!mk || !mk.gizmo || !renderer) return null;
    const arm = mk.gizmo.children.find(c => c.userData && c.userData.axis === axis);
    if (!arm) return null;
    const tip = arm.children[1];   // [shaft, tip, pick]
    const v = new THREE.Vector3();
    tip.getWorldPosition(v);
    v.project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: Math.round((v.x * 0.5 + 0.5) * rect.width), y: Math.round((-v.y * 0.5 + 0.5) * rect.height), visible: v.z < 1 };
  };
  /** V7.3：标记在画布内的屏幕像素坐标（自动化拖拽测试定位用；不可见返回 visible:false） */
  R.markerScreen = function (kind, idx) {
    const arr = kind === 'rx' ? rxMk : srcMk;
    const mk = arr.find(m => m.info.idx === idx);
    if (!mk || !renderer) return null;
    const v = mk.root.position.clone().project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: Math.round((v.x * 0.5 + 0.5) * rect.width), y: Math.round((-v.y * 0.5 + 0.5) * rect.height), visible: v.z < 1 };
  };
  function allMarkers() { return srcMk.concat(rxMk); }
  /** 恒定屏幕尺寸：模型世界尺寸 = 相机距离 × 固定比例（约 5.5% 视野），
   *  地形任意缩放时模型屏幕大小不变，且始终可见、不喧宾夺主 */
  /** 文字精灵恒定屏幕尺寸：透视由着色器按距离补偿 */
  function updateLabelScales() {
    for (const g of [axisLabelGroup, labelsGroup, measureLabelGroup]) {
      if (!g) continue;
      for (const sp of g.children) {
        if (!sp.isSprite || !sp.userData.base) continue;
        sp.scale.set(sp.userData.base[0], sp.userData.base[1], 1);
      }
    }
  }
  function updateMarkerScales() {
    const MARK_FRAC = 0.055;
    for (const mk of allMarkers()) {
      const f = camera.position.distanceTo(mk.root.position) * MARK_FRAC;
      const s = f * (mk.sizeMul || 1);
      mk.root.scale.setScalar(s);
      // V7.4：标识字恒在单元正上方（无论是否选中）——坐标系原点已落到模型上，
      // 竖轴箭头长约 0.51（局部单位），字放在 1.18 处刚好在箭头之上、不与轴打架
      mk.label.position.set(mk.root.position.x, mk.root.position.y + s * 1.18, mk.root.position.z);
    }
  }
  /** V7.4：拾取标记（同时判定是否命中拖拽坐标系的某根轴）
   *  返回 { mk, axis } —— axis ∈ {'x','y','z',null}；null 表示点在模型本体上（自由水平拖拽）。
   *  命中优先级由射线距离决定：点轴就按轴拖，点模型就按原方式拖，两者互不干扰。 */
  function pickMarkerEx(e) {
    const ray = makeRay(e);
    const hits = ray.intersectObjects(markersGroup.children, true).filter(h => h.object && h.object.isMesh);
    if (!hits.length) return null;
    let o = hits[0].object, axis = null;
    while (o && !(o.userData && o.userData.isMarker)) {
      if (!axis && o.userData && o.userData.axis) axis = o.userData.axis;
      o = o.parent;
    }
    if (!o) return null;
    const mk = allMarkers().find(m => m.root === o);
    return mk ? { mk, axis: axis } : null;
  }
  /** 射线与一条直线（原点 origin、方向 dir）的最近点参数 t —— 轴向拖拽的数学基础：
   *  拖动时取「视线射线与该轴的最近点」在轴上的位置，再与按下瞬间的 t0 相减得位移量，
   *  因此拖动过程中单元严格沿该轴滑动，不会因为鼠标抬高而斜着跑。 */
  function axisParam(ray, origin, dir) {
    const w0 = new THREE.Vector3().subVectors(origin, ray.origin);
    const a = dir.dot(dir), b = dir.dot(ray.direction), c = ray.direction.dot(ray.direction);
    const d = dir.dot(w0), e = ray.direction.dot(w0);
    const den = a * c - b * b;
    if (Math.abs(den) < 1e-9) return null;
    return (b * e - c * d) / den;
  }
  /** V7.4：沿单轴拖拽（东西 / 南北 / 深度）—— 只改该轴，另外两轴保持不动；
   *  范围与自由拖拽同规则：不出四周边界、不入海底（留 2 m 底距）、不出水面（最小 1 m），
   *  水平落到陆地 / 无水深数据处则拒绝（保持原位）。 */
  function dragAlongAxis(mk, e) {
    const t = axisParam(makeRay(e).ray, markerDrag.origin0, markerDrag.dir);   // 固定用按下时的原点，避免累积漂移
    if (t === null) return;
    const delta = t - markerDrag.t0;            // 场景单位位移（沿该轴）
    if (!isFinite(delta)) return;
    const p = markerDrag.origin0.clone().addScaledVector(markerDrag.dir, delta);
    if (markerDrag.axis === 'y') {
      // 竖直轴：只改深度（向上 = 变浅）
      const bed = seabedAtLL(mk.lon, mk.lat);
      if (!(isFinite(bed) && bed > 4)) return;
      const fullDepth = -p.y * spanX / (SCALE * vScale);
      positionMarker(mk, mk.lon, mk.lat, U.clamp(fullDepth, 1, bed - 2));
    } else {
      // 水平轴（x = 东西 / z = 南北）：只改位置，深度不变
      const ll = fromScene(p.x, p.z);
      const c = clampToRegion(ll.lon, ll.lat);
      const bed = seabedAtLL(c.lon, c.lat);
      if (!(isFinite(bed) && bed > 4)) return;   // 陆地 / 无数据：拒绝落点
      positionMarker(mk, c.lon, c.lat, U.clamp(mk.depth, 1, bed - 2));
    }
    updateMarkerScales();
    renderer.render(scene, camera);
    if (markerMoveCb) { try { markerMoveCb(mk.info, mk.lon, mk.lat, mk.depth, false); } catch (err) { console.error(err); } }
  }
  function handleMarkerDrag(e) {
    const mk = markerDrag.mk;
    if (markerDrag.axis) { dragAlongAxis(mk, e); return; }
    const ray = makeRay(e);
    const pt = new THREE.Vector3();
    if (!markerDrag.vertical) {
      // 前后左右：在模型当前深度所在水平面上拖动
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -mk.root.position.y);
      if (!ray.ray.intersectPlane(plane, pt)) return;
      const half = SCALE / 2 + SCALE * 0.06, halfY = SCALE * spanY / spanX / 2 + SCALE * 0.06;
      pt.x = U.clamp(pt.x, -half, half);
      pt.z = U.clamp(pt.z, -halfY, halfY);
      const ll = fromScene(pt.x, pt.z);
      // V1.4：声源 / 接收端必须落在仿真区域内，否则无法读取该点声场
      const c = clampToRegion(ll.lon, ll.lat);
      // V7.3：水平移动同样限制在当地水柱内 —— 陆地 / 浅于 4 m 的位置不允许布放
      // （原来只钳经纬度，深度不变地平移到近岸会把单元压到海底以下）；
      // 深度超过当地水柱时自动收到海底上方（留 2 m 底距），保证「不出水面、不入海底」。
      const bed = seabedAtLL(c.lon, c.lat);
      if (isFinite(bed) && bed > 4) {
        positionMarker(mk, c.lon, c.lat, U.clamp(mk.depth, 1, bed - 2));
      }
    } else {
      // 上下：在与视线垂直的竖直平面内拖动，改变深度
      const n = new THREE.Vector3();
      camera.getWorldDirection(n); n.y = 0;
      if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
      n.normalize();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, mk.root.position);
      if (!ray.ray.intersectPlane(plane, pt)) return;
      // V2.5：深度严格限制在当地水柱内 —— 海面以下、海底以上（留 2 m 底距），
      // 任何拖动 / 显示比例下都不会「布放到海底以下或海面以上」。
      // V7.3：陆地 / 无水深数据处（bed ≤ 4 m）不再允许改深度（原来误放行到 12000 m）。
      const bed = seabedAtLL(mk.lon, mk.lat);
      if (isFinite(bed) && bed > 4) {
        const depth = U.clamp(-pt.y * spanX / (SCALE * vScale), 1, bed - 2);
        positionMarker(mk, mk.lon, mk.lat, depth);
      }
    }
    updateMarkerScales();
    renderer.render(scene, camera);
    if (markerMoveCb) { try { markerMoveCb(mk.info, mk.lon, mk.lat, mk.depth, false); } catch (err) { console.error(err); } }
  }
  /** V1.4：把经纬度夹紧到仿真区域内（留极小内边距，保证点位确实落在网格上） */
  function clampToRegion(lon, lat) {
    if (!region) return { lon, lat };
    const padLon = (region.lonMax - region.lonMin) * 0.002;
    const padLat = (region.latMax - region.latMin) * 0.002;
    return {
      lon: U.clamp(lon, region.lonMin + padLon, region.lonMax - padLon),
      lat: U.clamp(lat, region.latMin + padLat, region.latMax - padLat)
    };
  }
  R.clampToRegion = clampToRegion;
  /** V2.5：当地海底深度（正水深；陆地 / 无数据返回 -1），用于布放钳制 */
  function seabedAtLL(lon, lat) {
    if (!region || !region.elevation || !region.elevation.length) return -1;
    const nx = region.nx || region.elevation[0].length, ny = region.elevation.length;
    const fi = U.clamp((lon - region.lonMin) / Math.max(1e-9, region.lonMax - region.lonMin) * (nx - 1), 0, nx - 1);
    const fj = U.clamp((lat - region.latMin) / Math.max(1e-9, region.latMax - region.latMin) * (ny - 1), 0, ny - 1);
    const e = region.elevation[Math.round(fj)][Math.round(fi)];
    if (e === null || e === undefined) return -1;
    return -e;   // elevation 为负水深（海面以下为负），返回正水深
  }
  R.seabedAtLL = seabedAtLL;

  /* -------------------------------------------------------------- 切面 */
  function makeTexture(canvas) {
    const t = new THREE.CanvasTexture(canvas);
    /* V7.6 关键修复：canvas 里画的是**已经 sRGB 编码**的颜色值，必须显式声明色彩空间。
     * 缺这一行的后果：three 把 0.84 当线性值，输出时再做一次 sRGB 编码 → 0.84^(1/2.2) ≈ 0.93，
     * 于是 (214,69,65) 的正红被渲染成 (236,142,138) 的粉红、整体发白去饱和 ——
     * 这正是"被探范围图总像蒙了一层灰、红不是正红"的**主因**（实测像素与理论值逐通道吻合）。 */
    if (typeof THREE.SRGBColorSpace !== 'undefined') t.colorSpace = THREE.SRGBColorSpace;
    else if (typeof THREE.sRGBEncoding !== 'undefined') t.encoding = THREE.sRGBEncoding;
    t.needsUpdate = true;
    return t;
  }
  /**
   * V1.3 通用切面绘制。
   * opt: {type:'horizontal'|'vertical',
   *       center:{lon,lat}  切面经过的基准点（单声源=声源位置；多声源=任意基准），
   *       azimuth(deg)      切面方位（绕基准点旋转），
   *       rMin, rMax(m)     沿切面的距离范围（单声源 0..rMax；多声源可为 -L..L），
   *       depth(m)          水平切面深度，
   *       zMaxPlot(m)       垂直切面的深度上限，
   *       sample(azRad, r, z) -> dB  声场采样器（TL 或多声源合成 SPL，由 app 注入），
   *       bathyFn(r)->m     垂直切面海底（可选），
   *       cmap, zMin, zMax }
   */
  R.setSlice = function (opt) {
    lastSliceOpt = (opt && opt.sample) ? Object.assign({}, opt) : null;   // V2.5：垂直拉伸后原样重建
    while (sliceGroup.children.length) {
      const c = sliceGroup.children.pop(); sliceGroup.remove(c);
      if (c.geometry) c.geometry.dispose(); if (c.material) { if (c.material.map) c.material.map.dispose(); c.material.dispose(); }
    }
    sliceCenter = null;
    sliceStats = null;
    sliceCovStats = null;
    if (!region || !opt || !opt.sample) { R.render(); return; }
    const cScene = toScene(opt.center.lon, opt.center.lat, 0);
    const az = U.deg2rad(opt.azimuth || 0);
    const d = azToSceneDir(az);
    let use = opt, rMin = 0, rMax = 0;
    if (opt.type !== 'horizontal') {
      // V1.4：垂直切面先在仿真区域矩形内裁剪，纹理与几何都按裁剪后的范围绘制
      const rr = clipLineToRegion(cScene, d, opt.rMin === undefined ? 0 : opt.rMin, opt.rMax === undefined ? 1e9 : opt.rMax);
      if (!rr) { R.render(); return; }
      rMin = rr[0]; rMax = rr[1];
      use = Object.assign({}, opt, { rMin: rMin, rMax: rMax });
    }
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
    const cx = cv.getContext('2d');
    cx.fillStyle = theme().panel3 || '#dbe7f0'; cx.fillRect(0, 0, 512, 256);
    drawSliceField(cx, use);
    const tex = makeTexture(cv);
    if (opt.type === 'horizontal') {
      // V1.4：水平切面与仿真区域等大（矩形），严格不出区域
      const y = -(opt.depth || 0) / spanX * SCALE * vScale;
      const g = new THREE.PlaneGeometry(SCALE, SCALE * spanY / spanX);
      g.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: sliceAlpha, side: THREE.DoubleSide, depthWrite: false }));
      mesh.userData.sliceMap = true;
      mesh.position.set(0, y + 1, 0);
      sliceGroup.add(mesh);
      addSliceOutline([[-SCALE / 2, 0, -SCALE * spanY / spanX / 2], [SCALE / 2, 0, -SCALE * spanY / spanX / 2],
        [SCALE / 2, 0, SCALE * spanY / spanX / 2], [-SCALE / 2, 0, SCALE * spanY / spanX / 2]], y + 1.5);
      // V7.0：水平切面也写统计（sliceMeshInfo 不再只对垂直切面有效；horizontal 标记 + 切面深度）
      sliceStats = { nSeg: 0, horizontal: true, depth: opt.depth || 0, rMin: 0, rMax: 0, zbMin: opt.depth || 0, zbMax: opt.depth || 0, zbMid: opt.depth || 0, flat: true };
    } else {
      const zTop = Math.max(10, opt.zMaxPlot || 3000);
      const hgt = zTop / spanX * SCALE * vScale;
      const P = (r, y) => [cScene[0] + d[0] * r / spanX * SCALE, y, cScene[2] + d[1] * r / spanX * SCALE];
      // V4.0：切面下缘贴着真实地形走（不再是矩形）——
      // 逐列采样 bathyFn 得到海底深度，构建「海面直线 + 海底曲线」的条带网格；
      // 纹理 v 坐标按各列海底深度缩放（v = 1 − z_底/zTop），声场颜色与深度严格对应。
      const NC = 128;
      const zb = [];
      for (let i = 0; i <= NC; i++) {
        const r = rMin + (rMax - rMin) * i / NC;
        const b = opt.bathyFn ? Math.max(0, Math.min(opt.bathyFn(r), zTop)) : zTop;
        zb.push(b);
      }
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= NC; i++) {
        const r = rMin + (rMax - rMin) * i / NC;
        const top = P(r, 0.8), bot = P(r, -zb[i] / zTop * hgt);
        pos.push(...top, ...bot);
        const u = i / NC;
        uv.push(u, 1, u, 1 - zb[i] / zTop);
        if (i < NC) {
          const a = 2 * i;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      const vg = new THREE.BufferGeometry();
      vg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      vg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      vg.setIndex(idx);
      vg.computeVertexNormals();
      const sMesh = new THREE.Mesh(vg, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: sliceAlpha, side: THREE.DoubleSide, depthWrite: false }));
      sMesh.userData.sliceMap = true;
      sliceGroup.add(sMesh);
      // 轮廓：上边直线 + 下边沿地形曲线
      const outline = [P(rMin, 0.8), P(rMax, 0.8)];
      for (let i = NC; i >= 0; i--) {
        const r = rMin + (rMax - rMin) * i / NC;
        outline.push(P(r, -zb[i] / zTop * hgt));
      }
      addSliceOutline(outline);
      addSliceTrace([P(rMin, 0.8), P(rMax, 0.8)]);   // 海面切痕（虚线），便于判断切面走向与范围
      sliceCenter = { c: cScene, d, rMin, rMax };
      // V4.0：贴地形切面统计（冒烟测试用）—— 列数 / 海底深度范围 / 中点海底深度
      let zbMin = Infinity, zbMax = -Infinity;
      for (const b of zb) { zbMin = Math.min(zbMin, b); zbMax = Math.max(zbMax, b); }
      sliceStats = { nSeg: NC, rMin, rMax, zbMin, zbMax, zbMid: zb[Math.floor(NC / 2)], flat: (zbMax - zbMin) < 1 };
    }
    R.render();
  };
  /** 切面轮廓（亮色细线）：让切面边界在任何视角下都清楚可辨 */
  function addSliceOutline(pts, yOff) {
    const g = new THREE.BufferGeometry().setFromPoints(
      pts.map(p => new THREE.Vector3(p[0], (yOff === undefined ? p[1] : yOff), p[2])));
    g.setIndex([0, 1, 1, 2, 2, 3, 3, 0]);
    sliceGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: theme().hi || 0xc0392b, transparent: true, opacity: 0.85 })));
  }
  function addSliceTrace(pts) {
    const g = new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(p[0], 1.2, p[2])));
    const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color: theme().hi || 0xc0392b, dashSize: 18, gapSize: 12, transparent: true, opacity: 0.9 }));
    l.computeLineDistances(); sliceGroup.add(l);
  }
  /** 把经过 c 的直线（方向 d）裁剪到区域矩形内，返回 [rMin,rMax]（米，沿 d 的带符号距离） */
  function clipLineToRegion(c, d, rMin, rMax) {
    const half = SCALE / 2, halfY = SCALE * spanY / spanX / 2;
    let t0 = (rMin === undefined ? -1e9 : rMin) / spanX * SCALE;
    let t1 = (rMax === undefined ? 1e9 : rMax) / spanX * SCALE;
    const axes = [[-half, half, c[0], d[0]], [-halfY, halfY, c[2], d[1]]];
    for (const [lo, hi, cc, dd] of axes) {
      if (Math.abs(dd) < 1e-9) { if (cc < lo - 1e-6 || cc > hi + 1e-6) return null; continue; }
      let a = (lo - cc) / dd, b = (hi - cc) / dd;
      if (a > b) { const t = a; a = b; b = t; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (!(t1 > t0)) return null;
    return [t0 / SCALE * spanX, t1 / SCALE * spanX];
  }
  /* V6.3：删除导出的 R.clipLineToRegion —— 内部 clipLineToRegion 已够用，外部无调用 */
  /* 切面「被探范围」独立成图（不叠加声场分布，两张图互斥）——
   *   V7.4 语义配色（与 2D 切面同源 Sonar.covColor）：
   *     红 = 可探测（SNR ≥ DT）、黄 = 临界（DT−6 ≤ SNR < DT）、绿 = 盲区（SNR < DT−6），
   *     三色之间跨 12 dB 平滑过渡（绿→黄→红连续渐变，不是硬色块）；
   *   · 分区界限（SNR = DT 与 SNR = DT−6 两条）改用**黑色细实线**（1.3px）——
   *     在红/黄/绿底色上都比白线醒目，区域界限一眼可辨；
   *   · 逐像素 512×256 与声场分布同分辨率；海底以下画沉积层底色 + 海底地形线；
   *   · 无数据（域外 / 无解）透明，不产生假边界。
   * 口径：opt.covAt(r, z) / opt.covAtLL(lon, lat) 由 app 注入 —— **以声源为原点**的声呐方程 SNR。 */
  function drawCovMap(cx, opt, kind) {
    const W = 512, H = 256;
    const dt = opt.covDT;
    const rMin = opt.rMin || 0, rMax = Math.max((opt.rMin || 0) + 1, opt.rMax || 10000);
    const zTop = Math.max(10, opt.zMaxPlot || 3000);
    const depth = opt.depth || 0;
    const g2 = new Float32Array(W * H);   // SNR 网格（等值线与着色同源；无数据按探测侧 dt+999 不产假边界）
    const valid = new Uint8Array(W * H);   // 有效数据格（着色用；海底之下/域外不着色）
    const img = cx.createImageData(W, H);
    const seabedRGB = theme().mode === 'dark' ? [36, 29, 22] : [222, 214, 198];
    const bathyPx = [];
    let nBlind = 0, nCrit = 0, nDetect = 0;
    if (kind === 'vertical') {
      for (let px = 0; px < W; px++) {
        const r = rMin + px / (W - 1) * (rMax - rMin);
        bathyPx.push(opt.bathyFn ? Math.max(0, opt.bathyFn(r)) : zTop);
      }
      for (let py = 0; py < H; py++) {
        const z = py / (H - 1) * zTop;
        for (let px = 0; px < W; px++) {
          const q = (py * W + px) * 4, k = py * W + px;
          if (z > bathyPx[px]) {           // 海底以下：沉积层底色（与声场图一致）
            img.data[q] = seabedRGB[0]; img.data[q + 1] = seabedRGB[1]; img.data[q + 2] = seabedRGB[2]; img.data[q + 3] = 255;   // V7.5：像素恒全不透明，透明度交给材质 opacity
            g2[k] = dt + 999; continue;
          }
          const v = opt.covAt(rMin + px / (W - 1) * (rMax - rMin), z);
          g2[k] = isFinite(v) ? v : (dt + 999);
          if (!isFinite(v)) { img.data[q + 3] = 0; continue; }   // 无数据（域外 / 无解）→ 透明
          valid[k] = 1;
          if (v >= dt) nDetect++; else if (v >= dt - 6) nCrit++; else nBlind++;
        }
      }
    } else {
      const lon0 = region.lonMin, lon1 = region.lonMax, lat0 = region.latMax, lat1 = region.latMin;
      for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
        const lon = lon0 + px / (W - 1) * (lon1 - lon0);
        const lat = lat0 + py / (H - 1) * (lat1 - lat0);
        const q = (py * W + px) * 4, k = py * W + px;
        const bed = seabedAtLL(lon, lat);
        let v = NaN;
        if (isFinite(bed) && bed >= depth) v = opt.covAtLL(lon, lat);
        g2[k] = isFinite(v) ? v : (dt + 999);
        if (!isFinite(v)) { img.data[q + 3] = 0; continue; }      // 陆地 / 域外 / 海底之下 → 透明
        valid[k] = 1;
        if (v >= dt) nDetect++; else if (v >= dt - 6) nCrit++; else nBlind++;
      }
    }
    // 第二遍：SNR → 三色语义连续着色（红可探 / 黄临界 / 绿盲区，跨 12 dB 平滑过渡；全不透明）
    for (let k = 0; k < W * H; k++) {
      if (!valid[k]) continue;
      const q = k * 4;
      const c = OAS.Sonar.covColor(g2[k], dt);
      if (!c) { img.data[q + 3] = 0; continue; }
      img.data[q] = Math.round(c[0]); img.data[q + 1] = Math.round(c[1]); img.data[q + 2] = Math.round(c[2]);
      img.data[q + 3] = 255;
    }
    cx.putImageData(img, 0, 0);
    // 分区界限（marching squares，与着色同网格 512×256）——
    // V7.4：两条界限改为**黑色细实线**（1.3px，无衬底、无虚线）—— 比白线更醒目
    const segsDetect = OAS.Sonar.contour(g2, W, dt, H);
    const segsBlind = OAS.Sonar.contour(g2, W, dt - 6, H);
    const drawSegs = (segs, color, w) => {
      if (!segs.length) return;
      cx.strokeStyle = color; cx.lineWidth = w;
      cx.lineJoin = 'round'; cx.lineCap = 'round';
      cx.beginPath();
      for (const s of segs) { cx.moveTo(s.x1, s.y1); cx.lineTo(s.x2, s.y2); }
      cx.stroke();
    };
    drawSegs(segsDetect, '#0a0d12', 1.3);   // 可探测边界（SNR = DT）：黑色细实线
    drawSegs(segsBlind, '#0a0d12', 1.3);     // 盲区边界（SNR = DT−6）：黑色细实线
    if (kind === 'vertical') {
      // 海底地形线（与声场图同款；分割线之后画，压在最上层）
      cx.strokeStyle = theme().mode === 'dark' ? '#f0d9a8' : '#6b5535';
      cx.lineWidth = 2; cx.beginPath();
      for (let px = 0; px < W; px++) {
        const py2 = U.clamp(bathyPx[px] / zTop * H, 0, H);
        px === 0 ? cx.moveTo(px, py2) : cx.lineTo(px, py2);
      }
      cx.stroke();
    }
    sliceCovStats = { nx: W, ny: H, dt,
      nBlind, nCrit, nDetect, blindSegs: segsBlind.length, detectSegs: segsDetect.length, standalone: true,
      scheme: 'red-detect/yellow-crit/green-blind', smooth: true, lineColor: '#0a0d12' };
  }
  function drawSliceField(cx, opt) {
    // V7.2/V7.4：被探范围开启 → 切面整幅换成被探范围图（语义三色 红可探/黄临界/绿盲区 + 黑色细实线分区界限，两张图互斥）
    if (opt.covOnly && ((opt.type === 'horizontal' && opt.covAtLL) || (opt.type !== 'horizontal' && opt.covAt)) && isFinite(opt.covDT)) {
      drawCovMap(cx, opt, opt.type === 'horizontal' ? 'horizontal' : 'vertical');
      return;
    }
    const cmap = opt.cmap || 'jet';
    const zMin = opt.zMin === undefined ? 40 : opt.zMin, zMax = opt.zMax === undefined ? 110 : opt.zMax;
    const sample = opt.sample;
    const W = 512, H = 256, img = cx.createImageData(W, H);
    if (opt.type === 'horizontal') {
      // 水平切面：与区域等大的矩形纹理，直接按经纬度采样（严格不出界）
      const depth = opt.depth || 0;
      const lon0 = region.lonMin, lon1 = region.lonMax, lat0 = region.latMax, lat1 = region.latMin;
      for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
        const lon = lon0 + px / (W - 1) * (lon1 - lon0);
        const lat = lat0 + py / (H - 1) * (lat1 - lat0);
        const q = (py * W + px) * 4;
        const v = opt.sampleLL ? opt.sampleLL(lon, lat, depth) : sample(0, 0, depth);
        // 采样点在计算范围外 / 无有效声场：透明，不参与着色（不外推）
        if (!isFinite(v)) { img.data[q + 3] = 0; continue; }
        const c = OAS.Plot.colorAt(cmap, (v - zMin) / Math.max(1, zMax - zMin));
        img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; img.data[q + 3] = 255;   // V7.5：像素恒全不透明（透明度由材质 opacity 控制）
      }
      cx.putImageData(img, 0, 0);
      // V7.2：被探范围与声场分布互斥（covOnly 分支已在函数开头整幅替换，此处不再叠加）
    } else {
      // 垂直切面：距离-深度（r 从 rMin 到 rMax，z 从 0 到 zMaxPlot）
      const rMin = opt.rMin || 0, rMax = Math.max(opt.rMin + 1, opt.rMax || 10000);
      const zTop = Math.max(10, opt.zMaxPlot || 3000);
      const rValid = opt.rValid === undefined ? Infinity : opt.rValid;
      const bathyPx = [];
      for (let px = 0; px < W; px++) {
        const r = rMin + px / (W - 1) * (rMax - rMin);
        bathyPx.push(opt.bathyFn ? Math.max(0, opt.bathyFn(r)) : zTop);
      }
      const seabedRGB = theme().mode === 'dark' ? [36, 29, 22] : [222, 214, 198];
      for (let py = 0; py < H; py++) {
        const z = py / (H - 1) * zTop;
        for (let px = 0; px < W; px++) {
          const r = rMin + px / (W - 1) * (rMax - rMin);
          const q = (py * W + px) * 4;
          // 海底以下不是水体：画沉积层底色，不参与声场显示
          if (z > bathyPx[px]) { img.data[q] = seabedRGB[0]; img.data[q + 1] = seabedRGB[1]; img.data[q + 2] = seabedRGB[2]; img.data[q + 3] = 255; continue; }   // V7.5：像素恒全不透明
          // 超出计算距离：不显示（不做外推）
          if (Math.abs(r) > rValid) { img.data[q + 3] = 0; continue; }   // V4.1：负 r（反方位一侧）同样有效
          const v = sample(U.deg2rad(opt.azimuth || 0), r, z);
          if (!isFinite(v)) { img.data[q + 3] = 0; continue; }
          const c = OAS.Plot.colorAt(cmap, (v - zMin) / Math.max(1, zMax - zMin));
          img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; img.data[q + 3] = 255;   // V7.5：像素恒全不透明（透明度由材质 opacity 控制）
        }
      }
      cx.putImageData(img, 0, 0);
      // V7.2：被探范围与声场分布互斥（covOnly 分支已在函数开头整幅替换，此处不再叠加）
      // 海底线（地形线）：亮色描边，浅水/深水都看得清
      cx.strokeStyle = theme().mode === 'dark' ? '#f0d9a8' : '#6b5535';
      cx.lineWidth = 2.5; cx.beginPath();
      for (let px = 0; px < W; px++) {
        const py2 = U.clamp(bathyPx[px] / zTop * H, 0, H);
        px === 0 ? cx.moveTo(px, py2) : cx.lineTo(px, py2);
      }
      cx.stroke();
    }
  }
  /* V7.5：切面图不透明度 —— 只改贴图材质的 opacity，不重算声场、不重建纹理，拖动即时生效。
   * a ∈ [0.1, 1]，1 = 完全不透明（默认）；0.1 仍保留轮廓可辨，不作为全隐形（要隐藏请用「被探范围/声场」切换）。
   * 轮廓线、声线、模型标记不受影响 —— 半透明时它们仍清晰，正好"透过图看到结构"。 */
  R.setSliceAlpha = function (a) {
    const v = isFinite(a) ? Math.min(1, Math.max(0.05, a)) : 1;
    sliceAlpha = v;
    if (!sliceGroup) return sliceAlpha;
    for (const c of sliceGroup.children) {
      if (!c.userData || !c.userData.sliceMap || !c.material) continue;
      c.material.transparent = true;
      c.material.opacity = v;
      c.material.needsUpdate = true;
    }
    if (sliceGroup.children.length) R.render();
    return sliceAlpha;
  };
  /* V7.6：切面贴图的色彩空间声明状态（冒烟断言用）—— canvas 纹理必须 sRGB，
   * 否则会被二次编码而发白。返回每张贴图的 colorSpace/encoding 与纹理尺寸。 */
  R.sliceTexInfo = function () {
    const list = [];
    if (sliceGroup) for (const c of sliceGroup.children) {
      if (!c.userData || !c.userData.sliceMap || !c.material || !c.material.map) continue;
      const m = c.material.map;
      list.push({ colorSpace: m.colorSpace || null, encoding: m.encoding || null,
        w: m.image && m.image.width, h: m.image && m.image.height, opacity: c.material.opacity });
    }
    return list;
  };
  R.sliceAlphaInfo = function () {
    const list = [];
    if (sliceGroup) for (const c of sliceGroup.children) {
      if (c.userData && c.userData.sliceMap && c.material) list.push({ opacity: c.material.opacity, transparent: !!c.material.transparent });
    }
    return { alpha: sliceAlpha, maps: list };
  };
  R.clearSlice = function () { R.setSlice(null); };
  /** V4.0：贴地形切面网格信息（冒烟测试钩子）—— 128 段条带网格 + 海底深度沿程分布
   *  V7.0：附 cov 字段 —— 切面内探测分区叠加统计（未叠加时为 null） */
  R.sliceMeshInfo = function () {
    if (!sliceStats) return null;
    const o = Object.assign({}, sliceStats);
    if (sliceCovStats) o.cov = Object.assign({}, sliceCovStats);
    return o;
  };

  /* ------------------------------------------------------------ 声线 */
  /** rays: [{points:[[r,z],...], kind}]，沿指定方位绘制；centerLL 为声源位置（r=0 处） */
  R.setRays = function (rays, azDeg, centerLL) {
    while (raysGroup.children.length) {
      const c = raysGroup.children.pop(); raysGroup.remove(c);
      if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose();
    }
    if (!rays || !rays.length) { lastRaysArg = null; R.render(); return; }
    lastRaysArg = { rays, azDeg, centerLL };   // V2.5：垂直拉伸后原样重建
    const colors = [0x2e86de, 0xf39c12, 0x8e44ad, 0x7f8c8d, 0x16a085];
    const az = U.deg2rad(azDeg || 0);
    const d = azToSceneDir(az);
    const c0 = centerLL ? toScene(centerLL.lon, centerLL.lat, 0) : [0, 0, 0];
    for (const ray of rays) {
      const pts = [];
      for (const [r, z] of ray.points) {
        const s = r / spanX * SCALE;
        pts.push(new THREE.Vector3(c0[0] + d[0] * s, -z / spanX * SCALE * vScale, c0[2] + d[1] * s));
      }
      if (pts.length < 2) continue;
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      raysGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: colors[(ray.kind || 0) % colors.length], transparent: true, opacity: 0.9 })));
    }
    R.render();
  };
  R.clearRays = function () { R.setRays(null); };

  /* --------------------------------------------------- 声场体渲染/等值面 */
  /** 多层半透明水平切片近似体渲染（专业上称切片堆叠体绘制） */
  R.setVolumeField = function (field, opt) {
    lastVolumeArg = (field && opt && opt.mode !== 'none' && region) ? { field, opt } : null;  // V2.5：垂直拉伸后原样重建
    while (fieldGroup.children.length) {
      const c = fieldGroup.children.pop(); fieldGroup.remove(c);
      if (c.geometry) c.geometry.dispose(); if (c.material) { if (c.material.map) c.material.map.dispose(); c.material.dispose(); }
    }
    if (!field || !opt || opt.mode === 'none' || !region) { R.render(); return; }
    const nLayer = Math.max(2, Math.min(12, opt.layers || 6));
    // V2.4：体渲染圆盘以「声源」为圆心（此前固定在区域中心，声源偏离中心时整体错位）；
    // 每个像素按真实地理坐标取样（真实方位 / 真实距离），
    // 且海底遮蔽（该深度上不是海水）与超出计算距离的像素一律透明——声场只在海水部分显示。
    const cSrc = (opt.srcLon !== undefined) ? toScene(opt.srcLon, opt.srcLat, 0) : [0, 0, 0];
    const rMax = field.ranges[field.ranges.length - 1];
    const rMaxScene = rMax / spanX * SCALE;              // 计算距离对应的场景半径
    const planeH = SCALE * spanY / spanX;                // 平面 Z 向全宽（与区域等大）
    for (let L = 0; L < nLayer; L++) {
      const depth = field.depths[Math.round((field.depths.length - 1) * (L + 0.5) / nLayer)];
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
      const cx = cv.getContext('2d'), img = cx.createImageData(256, 256);
      for (let py = 0; py < 256; py++) for (let px = 0; px < 256; px++) {
        // 纹理上 = 北 = 场景 -Z，右 = 东 = +X（与三维水平切面同一约定）
        const x = (px / 256 - 0.5) * 2, y = (py / 256 - 0.5) * 2;
        const sx = x * SCALE / 2, sz = y * planeH / 2;
        const q = (py * 256 + px) * 4;
        const distScene = Math.hypot(sx, sz);
        if (distScene > rMaxScene) { img.data[q + 3] = 0; continue; }    // 超出计算距离：不外推
        const ll = fromScene(cSrc[0] + sx, cSrc[2] + sz);
        const bed = OAS.Geo.depthAt(region, ll.lon, ll.lat);
        if (!isFinite(bed) || bed < depth) { img.data[q + 3] = 0; continue; }  // 海底遮蔽 / 陆地
        const az = (Math.atan2(sx, -sz) + 2 * Math.PI) % (2 * Math.PI);  // 正北顺时针方位
        const rM = distScene / SCALE * spanX;                            // 真实距离（米）
        const tl = OAS.Sonar.tlFromField(field, az, rM, depth);
        // V2.5：无声线解（影区填充 160 dB）透明，不画色标端色
        if (!isFinite(tl) || tl >= 159.99) { img.data[q + 3] = 0; continue; }
        const c = OAS.Plot.colorAt(opt.cmap || 'jet', (tl - (opt.zMin || 40)) / Math.max(1, (opt.zMax || 110) - (opt.zMin || 40)));
        img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2];
        img.data[q + 3] = U.clamp((opt.opacity || 0.18) * 255 * (1 - (tl - (opt.zMin || 40)) / 120), 0, 255);
      }
      cx.putImageData(img, 0, 0);
      const g = new THREE.PlaneGeometry(SCALE, planeH);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.MeshBasicMaterial({ map: makeTexture(cv), transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(cSrc[0], -depth / spanX * SCALE * vScale + 1, cSrc[2]);
      fieldGroup.add(mesh);
    }
    R.render();
  };

  /* ------------------------------------------------------------- 输出 */
  R.render = function () {
    if (renderer && scene && camera) {
      updateCamera();
      updateMarkerScales();
      updateLabelScales();
      renderer.render(scene, camera);
    }
  };
  R.snapshot = function (filename) {
    R.render();
    renderer.domElement.toBlob(b => { if (b) U.download(filename || '三维视图快照.png', b); }, 'image/png');
  };
  /* V6.3：删 R.resetView —— R.setView(name) 的 else 分支即为复位（等轴测 0.85/0.95），
     旧接口仅由已移除的 #btn-reset-view 使用，属重复实现。 */
  /**
   * V1.4：标准视角 —— 俯视 / 正视 / 侧视 / 复位（等轴测）
   * 场景约定：+X 东、+Z 南、-Y 深度向下；相机位置 = target + r(sinφsinθ, cosφ, sinφcosθ)
   *   俯视 θ=0, φ≈0.02（自天顶向下看，北朝上）
   *   正视 θ=0, φ≈π/2（自南向北看，即观察 XZ... 正立面）
   *   侧视 θ=π/2, φ≈π/2（自东向西看，观察南北剖面）
   */
  R.setView = function (name) {
    const r = orbit.radius || 1600;
    if (name === 'top') orbit = { theta: 0, phi: 0.03, radius: r, target: [0, 0, 0] };
    else if (name === 'front') orbit = { theta: 0, phi: Math.PI / 2 - 0.03, radius: r, target: [0, 0, 0] };
    else if (name === 'side') orbit = { theta: Math.PI / 2, phi: Math.PI / 2 - 0.03, radius: r, target: [0, 0, 0] };
    else orbit = { theta: 0.85, phi: 0.95, radius: Math.max(900, r), target: [0, 0, 0] };
    updateCamera(); R.render();
    return orbit;
  };
  R.getViewName = () => {
    const { theta, phi } = orbit;
    if (phi < 0.15) return 'top';
    if (Math.abs(phi - (Math.PI / 2 - 0.03)) < 0.12) return Math.abs(Math.sin(theta)) > 0.9 ? 'side' : 'front';
    return 'free';
  };
  /** V1.4：联动光标 —— 底部剖面图上的读数点投影回三维切面 */
  R.setCursor = function (lon, lat, depth) {
    if (!cursorObj) {
      const g = new THREE.Group();
      const dot = new THREE.Mesh(new THREE.SphereGeometry(3, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xffe066 }));
      dot.userData.noPick = true;
      const ringG = new THREE.RingGeometry(8, 11, 24);
      const ring = new THREE.Mesh(ringG, new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      g.add(dot); g.add(ring);
      cursorObj = g;
      scene.add(g);
      cursorObj.userData.ring = ring;
    }
    const p = toScene(lon, lat, depth);
    cursorObj.position.set(p[0], p[1], p[2]);
    const k = camera.position.distanceTo(cursorObj.position) * 0.004;
    cursorObj.scale.setScalar(Math.max(0.5, k));
    cursorObj.visible = true;
    R.render();
  };
  R.clearCursor = function () { if (cursorObj) { cursorObj.visible = false; R.render(); } };
  R.getCursorVisible = () => !!(cursorObj && cursorObj.visible);
  /** V2.2 测试钩子：验证地形南北朝向与全场景约定一致（北 = 场景 −Z）。
   *  几何行 0 落在 z=−halfY（北），其深度应等于数据末行（latMax=北）的深度。 */
  R.checkOrientation = function () {
    if (!region || !terrainMesh) return null;
    const pos = terrainMesh.geometry.attributes.position;
    const nx = region.nx, ny = region.ny, ci = Math.floor(nx / 2);
    const z0 = pos.getZ(ci), zN = pos.getZ((ny - 1) * nx + ci);
    const y0 = pos.getY(ci);
    const eN = region.elevation[ny - 1][ci];
    const dN = (eN === null || eN === undefined) ? 0 : -eN;
    const dRow0 = -y0 * spanX / (SCALE * vScale);
    return { northAtMinusZ: z0 < zN, depthRow0: dRow0, depthNorthRow: dN, depthMatch: Math.abs(dRow0 - dN) < 2 };
  };
  R.getViewState = () => ({ orbit: Object.assign({}, orbit), vScale });
  R.setViewState = function (s) {
    if (!s) return;
    orbit = Object.assign({}, s.orbit); vScale = s.vScale || 1;
    R.setVerticalScale(vScale); R.render();
  };
  /** 冒烟 / 自检用：模型与坐标标注计数 */
  R.debugInfo = function () {
    return {
      markers: srcMk.length + rxMk.length,
      srcMarkers: srcMk.length, rxMarkers: rxMk.length,
      axisSprites: axisLabelGroup ? axisLabelGroup.children.length : 0,
      labels: labelsGroup ? labelsGroup.children.length : 0,
      sliceObjects: sliceGroup ? sliceGroup.children.length : 0,
      rayObjs: raysGroup ? raysGroup.children.length : 0,
      slice: sliceCenter ? { rMin: sliceCenter.rMin, rMax: sliceCenter.rMax, az: Math.atan2(sliceCenter.d[0], -sliceCenter.d[1]) * 180 / Math.PI } : null,
      view: R.getViewName(),
      clickMode
    };
  };
  /** V7.2 冒烟 / 断言用：文字精灵清单（标识字 vs 坐标轴刻度的字号一致性检验）
   *  labels = 声源 / 接收机标识字；axis = 坐标轴刻度与轴名 —— scale.y 为屏幕高度占比 */
  R.labelInfo = function () {
    const pick = g => (g ? g.children : []).map(s => ({
      text: s.userData.text || '', sx: +s.scale.x.toFixed(4), sy: +s.scale.y.toFixed(4)
    }));
    return { labels: pick(labelsGroup), axis: pick(axisLabelGroup), sea: seaSurfOn, terrain: terrainSurfOn };
  };
  /** 冒烟 / 自检用：把经纬度+深度投影为屏幕像素坐标（用于模拟拖拽事件） */
  R.projectToScreen = function (lon, lat, depth) {
    if (!renderer || !camera) return null;
    const p = toScene(lon, lat, depth);
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      inFront: v.z < 1
    };
  };

  return R;
  }
  OAS.Render3D = createRenderer();          // 主实例：三维地形 / 布放视图
  OAS.Render3D.create = createRenderer;     // 追加实例：核心切面 / 声线视图
})(window.OAS);
