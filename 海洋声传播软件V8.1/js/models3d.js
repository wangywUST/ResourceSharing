/* ============================================================================
 * models3d.js —— 三维象形模型库（V1.3 新增 · V2.2 精修）
 *
 * 声源与接收端不再用「一个点」表示，而是用与实际平台外形相似的拼装模型：
 *   声源：潜艇（常规/核动力）、水面舰（游轮/货轮/科考船/驱逐舰/航母）、
 *         AUV/UUV、ROV、潜标、主动声呐换能器、爆炸声源、鲸类/海豚/鱼群；
 *   接收：单点水听器（带水面浮标）、拖曳线列阵（单线/多线）、舷侧阵、
 *         拖体阵、面阵、圆柱阵、球鼻艏阵、海底坐底阵/阵网、小型线阵。
 *
 * V2.2 精修：
 *   · 潜艇：LatheGeometry 水滴形流线耐压壳（长宽比 ≈6:1）+ 流线围壳
 *     + 七叶大侧斜桨 + 艏水平舵（常规）/围壳舵（核动力），替换旧胶囊体；
 *   · 水面舰：BoxGeometry 逐顶点整形船体（尖艏收窄、舷弧上扬、艏底抬升、
 *     方尾略收），不再是方盒子叠艏柱；
 *   · AUV：Lathe 鱼雷形体 + 导管推进器 + 艏部换能器窗；
 *   · 文字精灵：默认无底色块，改为深色细描边 + 柔和投影，任何背景可读。
 *
 * 全部由 Three.js 基本体 + Lathe 旋转体拼装，无外部模型文件，
 * 保持 file:// 双击可运行。模型整体归一化为「单位长度 ≈ 1」，
 * 由 render3d.js 按「恒定屏幕尺寸」每帧缩放：
 *   —— 模型不随三维地形放大缩小而变化，地形可任意缩放，模型始终清晰，
 *      且尺寸固定（不喧宾夺主）。
 *
 * 约定：模型局部坐标艏向 +Z（渲染层用 rotation.y = π − 艏向 把它对准真北）。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const M = {};

  /* ------------------------------------------------------ 声源类型 → 模型 */
  M.sourceKindOf = function (libKey) {
    switch (libKey) {
      case 'cruise': case 'cargo': case 'research': case 'destroyer': case 'carrier':
        return 'ship';
      case 'diesel_sub': return 'dieselSub';
      case 'nuclear_sub': return 'nuclearSub';
      case 'auv': return 'auv';
      case 'rov': return 'rov';
      case 'mooring': return 'mooring';
      case 'sonar_cw': case 'sonar_lfm': case 'sonar_hfm': case 'sonar_bpsk':
      case 'transducer':
        return 'projector';
      case 'explosive': return 'explosive';
      case 'whale': case 'dolphin': return 'whale';
      case 'fish': return 'fish';
      default: return 'dieselSub';
    }
  };

  /* ------------------------------------------------------------ 基础工具 */
  function T() { return window.THREE; }
  function mat(color, emissive, shiny) {
    return new (T()).MeshPhongMaterial({
      color, emissive: emissive || 0x000000, shininess: shiny === undefined ? 26 : shiny
    });
  }
  /* V7.3：模型原型缓存 —— 每种模型只真正建模一次，之后每个标记克隆实例
   * （Group.clone(true) 深拷贝层级、共享几何体与材质）。markers3D() 在选源、
   * 参数联动、方案加载时频繁整体重建，缓存后重建只是克隆（微秒级），
   * 模型再精细也不拖慢重建与拖拽帧率。注意：克隆体永不 dispose 几何 / 材质
   * （render3d.clearMarkers 只释放逐实例的引导线与文字精灵），缓存原型保持有效。 */
  const CACHE = {};
  function cached(key, build) {
    if (!CACHE[key]) CACHE[key] = build();
    return CACHE[key].clone(true);
  }
  function add(parent, geo, m, x, y, z, rx, ry, rz) {
    const o = new (T()).Mesh(geo, m);
    o.position.set(x || 0, y || 0, z || 0);
    if (rx) o.rotation.x = rx; if (ry) o.rotation.y = ry; if (rz) o.rotation.z = rz;
    parent.add(o);
    return o;
  }
  const cyl = (rt, rb, h, seg) => new (T()).CylinderGeometry(rt, rb, h, seg || 12);
  const sph = (r, seg) => new (T()).SphereGeometry(r, seg || 14, seg ? Math.max(8, seg - 4) : 10);
  const box = (a, b, c) => new (T()).BoxGeometry(a, b, c);
  const cone = (r, h, seg) => new (T()).ConeGeometry(r, h, seg || 12);
  const torus = (r, t) => new (T()).TorusGeometry(r, t, 8, 24);

  /* ---------------------------------------------------------- 文字精灵 */
  /**
   * 生成恒定屏幕尺寸的文字精灵（sizeAttenuation:false，不随距离缩放）。
   * V2.2：默认【无底色】——用柔和投影 + 深色细描边保证任何背景上可读，
   * 不再是带色块底板的粗糙样式；仅当显式传 opt.bg 时才画底板。
   * opt: {fs=26, color, bg, stroke, shadow, weight, pad}。scale 由调用方按视口比例设定。
   */
  M.makeTextSprite = function (text, opt) {
    opt = opt || {};
    // V2.3：科研风格纯文字 —— 不描边、不加粗、无阴影、无底色；
    // 颜色由调用方按主题传入（暗色白字 / 亮色黑字）。
    const fs = opt.fs || 26, pad = opt.pad || 6;
    const font = (opt.weight || '400') + ' ' + fs + 'px "Microsoft YaHei","Segoe UI",sans-serif';
    const cv = document.createElement('canvas');
    const c0 = cv.getContext('2d');
    c0.font = font;
    const tw = Math.ceil(c0.measureText(text).width) + pad * 2;
    const th = Math.ceil(fs * 1.3) + pad;
    cv.width = tw; cv.height = th;
    const c = cv.getContext('2d');
    c.font = font;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const x = tw / 2, y = th / 2 + 1;
    if (opt.bg) {
      c.fillStyle = opt.bg;
      c.beginPath();
      if (c.roundRect) c.roundRect(0, 0, tw, th, 5); else c.rect(0, 0, tw, th);
      c.fill();
    }
    c.fillStyle = opt.color || '#ffffff';
    c.fillText(text, x, y);
    const tex = new (T()).CanvasTexture(cv);
    tex.needsUpdate = true;
    const sp = new (T()).Sprite(new (T()).SpriteMaterial({ map: tex, transparent: true, depthTest: false, sizeAttenuation: false, fog: false }));
    // sizeAttenuation:false 时 scale≈1 约等于整屏高，0.03 ≈ 屏高 3%
    sp.scale.set(0.03 * (tw / th), 0.03, 1);
    sp.renderOrder = 20;
    return sp;
  };

  /* ============================================================ 声源模型 */
  /* 艏向 +Z，长度归一化 ≈ 1，水线在 y=0（水面舰吃水略向下） */

  /** 旋转体母线（V2.2）：points=[ [半径,沿轴位置], ... ]，绕局部 Y 旋转后转正到 +Z */
  function latheAlongZ(pts, seg) {
    const vs = pts.map(p => new (T()).Vector2(Math.max(0, p[0]), p[1]));
    const g = new (T()).LatheGeometry(vs, seg || 28);
    g.rotateX(Math.PI / 2);   // 母线 +Y -> 艏向 +Z
    return g;
  }

  /** 潜艇（V2.2 重制）：水滴形流线耐压壳（Lathe 旋转体，长宽比 ≈6:1）
   *  + 流线围壳 + 十字尾舵 + 七叶大侧斜螺旋桨 + 艏水平舵/围壳舵 */
  function buildSubmarine(nuclear) {
    const g = new (T()).Group();
    const hullMat = mat(nuclear ? 0x2f3d4a : 0x33414e, 0x0a1218, 34);
    const darkMat = mat(0x28323d, 0x080d12, 30);
    const R = 0.055, L = 0.68;
    // —— 主耐压壳：艉尖锥 → 中段圆柱 → 水滴艏（母线半径沿轴向）
    const prof = [
      [0.006, -L / 2], [0.020, -0.315], [0.036, -0.282], [0.048, -0.226],
      [0.054, -0.150], [R, -0.060], [R, 0.050], [0.052, 0.140],
      [0.043, 0.210], [0.031, 0.268], [0.015, 0.314], [0.000, L / 2]
    ];
    add(g, latheAlongZ(prof, 36), hullMat, 0, 0, 0);   // V7.3：旋转分段 30→36（缓存后无性能代价）
    // —— 指挥台围壳：流线 Blister（缩放球体）+ 顶部薄鳍
    const sail = add(g, sph(0.05, 16), darkMat, 0, R * 0.95, nuclear ? 0.02 : 0.10);
    sail.scale.set(0.42, 1.25, 3.1);
    add(g, box(0.028, 0.012, 0.19), darkMat, 0, R * 0.95 + 0.062, nuclear ? 0.02 : 0.10);
    // —— 潜望镜 / 通气管 / ESM（细桅，顶端小帽）
    add(g, cyl(0.005, 0.005, 0.085, 6), mat(0x10161c), 0, R + 0.095, (nuclear ? 0.02 : 0.10) - 0.015);
    add(g, sph(0.009, 6), mat(0x1d2b36), 0, R + 0.140, (nuclear ? 0.02 : 0.10) - 0.015);
    // —— 十字尾舵（薄翼，略后掠）
    for (const sgn of [-1, 1]) {
      const hz = add(g, box(0.17, 0.007, 0.085), darkMat, 0, 0, -0.275);
      hz.rotation.y = sgn * 0.0;  // 水平舵
      const vt = add(g, box(0.007, 0.17, 0.085), darkMat, 0, 0, -0.275);   // 垂直舵
      vt.rotation.x = 0.0;
    }
    // —— 艏水平舵（常规艇）/ 围壳舵（核艇）
    if (!nuclear) {
      for (const sx of [-1, 1]) {
        const f = add(g, box(0.085, 0.006, 0.045), darkMat, sx * 0.062, -0.004, 0.235);
        f.rotation.z = sx * 0.06;
      }
    } else {
      for (const sx of [-1, 1]) {
        const f = add(g, box(0.075, 0.006, 0.055), darkMat, sx * 0.028, R * 0.72, 0.06);
        f.rotation.z = sx * 0.10;
      }
    }
    // —— 七叶大侧斜螺旋桨（锥形毂 + 7 片侧斜桨叶）
    const hub = add(g, cone(0.024, 0.055, 10), mat(0x8a7a4a, 0x201804, 55), 0, 0, -L / 2 - 0.012, -Math.PI / 2);
    for (let i = 0; i < 7; i++) {
      const bl = add(g, box(0.010, 0.085, 0.0035), mat(0x9a8a55, 0x2a2208, 60), 0, 0, -L / 2 - 0.006);
      bl.rotateZ(i * 2 * Math.PI / 7);
      bl.rotateX(0.55);
      bl.rotateY(0.35);   // 侧斜角
    }
    hub.name = 'prop';
    // —— V7.3 精修：艏部声呐罩（深色钝球冠）+ 艏部耐压壳环缝
    const dome = add(g, sph(0.032, 14), mat(0x22303c, 0x0a141c, 42), 0, 0, L / 2 - 0.028);
    dome.scale.set(1.25, 0.85, 0.62);
    add(g, torus(0.040, 0.0032), mat(0x28323d), 0, 0, 0.225);   // 艏部环缝（半径贴当地艇壳）
    // —— V7.3 精修：艉轴（桨毂到艇体）+ 逃生舱口（围壳后方小凸台）+ 消声瓦接缝环 ×2
    add(g, cyl(0.011, 0.011, 0.055, 8), mat(0x8a7a4a, 0x201804, 50), 0, 0, -L / 2 + 0.024, Math.PI / 2);
    add(g, cyl(0.016, 0.016, 0.018, 8), darkMat, 0, R * 0.9, (nuclear ? 0.02 : 0.10) - 0.105);
    for (const zz of [-0.02, 0.155]) {
      const seam = add(g, cyl(R + 0.0012, R + 0.0012, 0.006, 34), mat(0x2a3641), 0, 0, zz, Math.PI / 2);
      seam.name = 'seam';
    }
    return g;
  }

  /** 水面舰（V2.2 重制）：顶点收窄船体（尖艏外飘、艉部方尾、艏底抬升）
   *  + 上层建筑 + 桅杆 + 烟囱。船体由 BoxGeometry 逐顶点整形，不再是方盒子。 */
  function shapedHull(L, B, D) {
    const g = new (T()).BoxGeometry(B, D, L, 1, 1, 18);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const t = z / (L / 2);          // −1（艉）.. +1（艏）
      let w = 1;
      if (t > 0.45) {                 // 艏部：向艏尖收窄
        const k = (t - 0.45) / 0.55;
        w = Math.max(0.10, 1 - Math.pow(k, 1.55) * 0.92);
      } else if (t < -0.60) {         // 艉部：方尾略收
        const k = (-t - 0.60) / 0.40;
        w = Math.max(0.55, 1 - Math.pow(k, 1.8) * 0.45);
      }
      let yy = y;
      if (t > 0.35 && y > 0) {        // 艏部甲板上扬（舷弧）
        yy += (t - 0.35) / 0.65 * D * 0.30;
      }
      if (t > 0.30 && y < 0) {        // 艏底抬升（防直角艏）
        yy += (t - 0.30) / 0.70 * D * 0.55;
      }
      pos.setX(i, x * w);
      pos.setY(i, yy);
    }
    g.computeVertexNormals();
    return g;
  }
  function buildShip(kind) {
    const g = new (T()).Group();
    const hullMat = mat(0x54636f, 0x0c1218, 30);
    const deckMat = mat(0x6b7a86, 0x0c1218, 24);
    const supMat = mat(0xcfd8de, 0x1a2026, 36);            // 上层建筑浅灰白
    const L = 0.62, B = 0.115, D = 0.075;
    // —— 整形船体（水线在 y≈0，略带吃水）
    const hull = new (T()).Mesh(shapedHull(L, B, D), hullMat);
    hull.position.y = -0.012;
    g.add(hull);
    // —— 主甲板（缩短，避免盖住收窄的艏艉曲面）
    add(g, box(B * 0.94, 0.010, L * 0.80), deckMat, 0, 0.024, -0.015);
    if (kind === 'carrier') {
      // 航母：平直甲板 + 岛式上层建筑 + 舰载机剪影
      add(g, box(B * 1.45, 0.012, L * 1.04), deckMat, 0, 0.036, 0);
      add(g, box(0.032, 0.085, 0.13), supMat, B * 0.52, 0.075, -0.02);
      add(g, cyl(0.006, 0.006, 0.07, 6), mat(0x10161c), B * 0.52, 0.145, -0.05);
      for (let i = 0; i < 4; i++) add(g, box(0.05, 0.008, 0.03), mat(0x33424e), -0.03 + (i % 2) * 0.06, 0.05, -0.12 + Math.floor(i / 2) * 0.09);
      // V7.3 精修：甲板中线虚线 + 斜角甲板边线 + 岛上相控阵板
      for (let i = 0; i < 7; i++) add(g, box(0.004, 0.002, 0.03), mat(0xf2f5f8), 0, 0.043, -0.24 + i * 0.08);
      const angled = add(g, box(0.004, 0.002, 0.34), mat(0xf2f5f8), -0.038, 0.043, -0.06);
      angled.rotation.y = -0.10;
      for (const sz of [-1, 1]) {
        const arr = add(g, box(0.014, 0.020, 0.002), mat(0x22303c), B * 0.52 + sz * 0.017, 0.096, -0.02);
        arr.rotation.y = sz * 0.5;
      }
    } else if (kind === 'cruise' || kind === 'cargo') {
      // 客轮/货轮：多层层甲板建筑 + 集装箱/烟囱
      const decks = kind === 'cruise' ? 3 : 2;
      for (let d = 0; d < decks; d++)
        add(g, box(0.082, 0.028, kind === 'cruise' ? 0.33 : 0.22), supMat, 0, 0.044 + d * 0.029, kind === 'cruise' ? 0.02 : -0.05);
      if (kind === 'cargo') {
        for (let i = 0; i < 6; i++)
          add(g, box(0.058, 0.030, 0.048), mat([0xa04b3a, 0x3a6ea0, 0xb08a3a][i % 3]), 0, 0.047, 0.05 + i * 0.072);
        // V7.3 精修：艉部克令吊（立柱 + 斜吊杆 ×2）
        for (const sx of [-0.028, 0.028]) {
          add(g, cyl(0.006, 0.006, 0.085, 6), mat(0xb08a3a), sx, 0.088, 0.235);
          const jib = add(g, cyl(0.004, 0.004, 0.11, 6), mat(0xb08a3a), sx, 0.122, 0.20);
          jib.rotation.x = -0.85;
        }
      }
      // V7.3 精修：客轮两舷救生艇吊架（胶囊救生艇 ×4）
      if (kind === 'cruise') {
        for (let i = 0; i < 4; i++) {
          const z = 0.10 - i * 0.075;
          add(g, cyl(0.003, 0.003, 0.03, 6), mat(0x9fb3c6), 0.043, 0.062, z, Math.PI / 2);
          const lb = add(g, cyl(0.007, 0.007, 0.034, 8), mat(0xe8a33c, 0x3a2404, 46), 0.048, 0.058, z, Math.PI / 2);
          lb.name = 'lifeboat';
          add(g, sph(0.007, 6), mat(0xd09028), 0.048, 0.058, z + 0.017);
        }
      }
      const funnel = add(g, cyl(0.017, 0.021, 0.06, 10), mat(0xb8483a, 0x2a0c08), 0, 0.052 + decks * 0.029, kind === 'cruise' ? -0.13 : -0.02);
      funnel.rotation.x = -0.12;    // 烟囱后倾
      // V7.3 精修：烟囱顶深色排烟口环
      const fring = add(g, torus(0.0175, 0.004), mat(0x2c3a46), 0, 0.052 + decks * 0.029 + 0.028, kind === 'cruise' ? -0.132 : -0.024);
      fring.rotation.x = Math.PI / 2;   // Torus 默认孔轴 +Z，转 90° 摆成水平环抱烟囱口
    } else {
      // 军舰（科考船/驱逐舰）：舰桥 + 封闭桅杆 + 后倾烟囱 + 主炮
      add(g, box(0.072, 0.048, 0.15), supMat, 0, 0.053, 0.02);
      const brg = add(g, box(0.058, 0.030, 0.075), supMat, 0, 0.092, 0.0);
      brg.rotation.x = -0.06;
      add(g, cyl(0.006, 0.006, 0.10, 6), mat(0x10161c), 0, 0.155, 0.0);
      add(g, box(0.024, 0.013, 0.024), mat(0x2c3a46), 0, 0.208, 0.0);   // 雷达
      const fn = add(g, cyl(0.015, 0.019, 0.048, 10), mat(0x5a6a76), 0, 0.078, -0.125);
      fn.rotation.x = -0.15;
      add(g, cyl(0.011, 0.015, 0.028, 10), mat(0x33424e), 0, 0.043, 0.175, Math.PI / 2);  // 主炮（指向艏）
      if (kind === 'destroyer') {
        // V7.3 精修（驱逐舰）：艏艉 Mk41 垂发井格 + 舰桥四面相控阵 + 近防炮
        for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++)
          add(g, box(0.012, 0.004, 0.012), mat(0x22303c), -0.014 + i * 0.028, 0.031, 0.245 - j * 0.016);
        for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)
          add(g, box(0.012, 0.004, 0.012), mat(0x22303c), -0.014 + i * 0.028, 0.031, -0.225 - j * 0.016);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const arr = add(g, box(0.016, 0.022, 0.0025), mat(0x22303c), sx * 0.038, 0.062 + (sz > 0 ? 0.012 : 0), sz * 0.055);
          arr.rotation.y = sx * 0.6 * (sz > 0 ? 1 : -1);
        }
        add(g, cyl(0.007, 0.007, 0.02, 8), mat(0x33424e), 0, 0.040, -0.185, Math.PI / 2);
        add(g, cyl(0.009, 0.009, 0.012, 8), mat(0x2c3a46), 0, 0.046, -0.185, Math.PI / 2);
      } else {
        // V7.3 精修（科考船）：艉部 A 型架绞车 + 舷侧吊杆 + 仪器集装箱
        for (const sx of [-0.026, 0.026]) {
          const leg = add(g, cyl(0.005, 0.005, 0.14, 6), mat(0xb08a3a), sx, 0.10, -0.245);
          leg.rotation.x = -0.35;
        }
        add(g, cyl(0.005, 0.005, 0.062, 6), mat(0xb08a3a), 0, 0.152, -0.268, 0, 0, Math.PI / 2);
        add(g, cyl(0.014, 0.014, 0.05, 8), mat(0x33424e), 0, 0.038, -0.16, Math.PI / 2);   // 绞车卷筒
        add(g, box(0.030, 0.022, 0.048), mat(0x3a6ea0), -0.022, 0.042, -0.05);
        add(g, box(0.030, 0.022, 0.048), mat(0xa04b3a), 0.022, 0.042, -0.05);
      }
    }
    return g;
  }

  /** AUV/UUV（V2.2 重制）：Lathe 鱼雷形体 + 十字鳍 + 导管推进器（黄色涂装） */
  function buildAuv() {
    const g = new (T()).Group();
    const body = mat(0xd4a017, 0x2a2005, 52);
    // —— 鱼雷形旋转体（艉部收细 + 钝艏）
    const prof = [
      [0.004, -0.275], [0.016, -0.255], [0.032, -0.215], [0.046, -0.145],
      [0.055, -0.045], [0.055, 0.055], [0.048, 0.130], [0.034, 0.190], [0.0, 0.235]
    ];
    add(g, latheAlongZ(prof, 26), body, 0, 0, 0);
    // 艏部换能器窗（环形 + 深色端面；Torus 孔轴即 +Z，无需旋转）
    add(g, torus(0.034, 0.007), mat(0x1d2b36), 0, 0, 0.205);
    add(g, sph(0.014, 10), mat(0x1d2b36, 0x0a141c), 0, 0, 0.208);
    // —— 中段亮色识别带
    add(g, cyl(0.056, 0.056, 0.02, 22), mat(0x8a6d10), 0, 0, -0.10, Math.PI / 2);
    // —— 十字鳍（薄翼，带小后掠）
    add(g, box(0.15, 0.006, 0.062), mat(0x8a6d10), 0, 0, -0.175);
    add(g, box(0.006, 0.15, 0.062), mat(0x8a6d10), 0, 0, -0.175);
    // —— 导管推进器（导管环孔轴 +Z + 4 桨叶）
    add(g, torus(0.048, 0.011), mat(0x33424e), 0, 0, -0.262);
    add(g, cone(0.016, 0.03, 8), mat(0x8a7a4a), 0, 0, -0.278, -Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const p = add(g, box(0.008, 0.062, 0.003), mat(0x9a8a55, 0x2a2208, 60), 0, 0, -0.268);
      p.rotateZ(i * Math.PI / 2);
      p.rotateX(0.5);
    }
    // —— V7.3 精修：背部天线（尾部通信桅）+ 顶置多普勒计程仪窗 + 侧扫声呐条带
    add(g, cyl(0.004, 0.004, 0.06, 6), mat(0x1d2b36), 0, 0.058, -0.16);
    add(g, sph(0.007, 6), mat(0xd8c86a, 0x40380a), 0, 0.056, 0.09);
    for (const sx of [-1, 1]) add(g, box(0.004, 0.012, 0.16), mat(0x1d2b36), sx * 0.055, 0.006, 0.02);
    return g;
  }

  /** ROV：开架式观察型 ROV（浮筒 + 框架 + 推进器 + 灯） */
  function buildRov() {
    const g = new (T()).Group();
    const fm = mat(0xd4a017, 0x2a2005);
    const dm = mat(0x33424e);
    // 上下浮筒
    add(g, cyl(0.030, 0.030, 0.34, 10), fm, 0, 0.06, 0, Math.PI / 2);
    add(g, cyl(0.030, 0.030, 0.34, 10), fm, 0, -0.06, 0, Math.PI / 2);
    // 框架立柱
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      add(g, box(0.012, 0.14, 0.012), dm, sx * 0.055, 0, sz * 0.16);
    // 水平推进器 ×2
    add(g, torus(0.026, 0.008), dm, 0.05, 0.02, 0.06).rotation.y = Math.PI / 2;
    add(g, torus(0.026, 0.008), dm, -0.05, 0.02, 0.06).rotation.y = Math.PI / 2;
    // 垂直推进器
    add(g, torus(0.026, 0.008), dm, 0, 0.0, -0.14);
    // 照明灯 + 云台
    add(g, sph(0.018, 10), mat(0xfff2c0, 0x554a10), 0.04, -0.02, 0.18);
    add(g, box(0.05, 0.04, 0.04), mat(0x1d2b36), 0, -0.02, 0.02);
    // V7.3 精修：双机械手（前伸臂 + 爪）+ 侧扫声呐鱼
    for (const sx of [-1, 1]) {
      add(g, box(0.008, 0.008, 0.11), mat(0xb08a3a), sx * 0.045, -0.05, 0.10);
      const claw = add(g, box(0.014, 0.006, 0.03), mat(0x8a6d10), sx * 0.045, -0.05, 0.165);
      claw.name = 'claw';
    }
    add(g, cyl(0.010, 0.010, 0.16, 8), mat(0x33424e), 0, 0.10, 0.03, Math.PI / 2);
    return g;
  }

  /** 潜标：浮球 + 系留缆 + 仪器包 */
  function buildMooring() {
    const g = new (T()).Group();
    // 仪器包（模型锚定在布放深度处）
    add(g, cyl(0.045, 0.045, 0.16, 12), mat(0xc0392b, 0x2a0805), 0, 0, 0);
    add(g, sph(0.048, 12), mat(0x33424e), 0, 0, 0.09);
    // 向上的系留缆（渲染层再补到海面的引导线）
    add(g, cyl(0.004, 0.004, 0.5, 6), mat(0x9fb3c6), 0, 0.33, 0);
    add(g, sph(0.06, 12), mat(0xe67e22, 0x3a1e02), 0, 0.60, 0);   // 浮球
    return g;
  }

  /** 主动声呐换能器/投影器：辐射面 + 外壳 + 支架 */
  function buildProjector() {
    const g = new (T()).Group();
    add(g, cyl(0.09, 0.11, 0.14, 16), mat(0x1d6f6f, 0x04201e, 40), 0, 0, 0);
    add(g, cyl(0.085, 0.085, 0.02, 16), mat(0xd8c86a, 0x40380a, 60), 0, 0, 0.08);   // 辐射面
    add(g, torus(0.10, 0.012), mat(0x33424e), 0, 0, 0.02);
    // 支架
    for (const sx of [-1, 1]) add(g, box(0.012, 0.12, 0.012), mat(0x33424e), sx * 0.08, -0.10, -0.05);
    // 发射波束示意（半透明锥）
    const bc = new (T()).Mesh(cone(0.30, 0.45, 16, 1, true),
      new (T()).MeshBasicMaterial({ color: 0xf39c12, transparent: true, opacity: 0.18, side: (T()).DoubleSide, depthWrite: false }));
    bc.rotation.x = Math.PI / 2; bc.position.set(0, 0, 0.30); g.add(bc);
    return g;
  }

  /** 爆炸声源：球形装药 + 引线 */
  function buildExplosive() {
    const g = new (T()).Group();
    add(g, sph(0.09, 14), mat(0x2c3e50, 0x0a0f14), 0, 0, 0);
    add(g, cyl(0.008, 0.008, 0.10, 6), mat(0xb08a3a), 0, 0.10, 0);
    add(g, sph(0.014, 8), mat(0xe74c3c, 0x40100a), 0, 0.16, 0);
    return g;
  }

  /** 鲸类/海豚：流线体 + 尾鳍 + 胸鳍 */
  function buildWhale(dolphin) {
    const g = new (T()).Group();
    const bm = mat(dolphin ? 0x5a7d9a : 0x35566e, 0x081018, 50);
    const body = add(g, sph(0.09, 14), bm, 0, 0, 0.02);
    body.scale.set(0.75, 0.72, 3.4);                              // 拉伸成流线体
    // 尾鳍（水平）
    const fl = add(g, box(0.16, 0.008, 0.09), bm, 0, 0.01, -0.30);
    fl.rotation.x = 0.3;
    // 背鳍
    const df = add(g, cone(0.028, 0.07, 4), bm, 0, 0.07, -0.04);
    df.rotation.x = -0.25; df.rotation.y = Math.PI / 4;
    // 胸鳍
    for (const sx of [-1, 1]) {
      const pf = add(g, box(0.07, 0.006, 0.03), bm, sx * 0.07, -0.03, 0.12);
      pf.rotation.z = sx * 0.4;
    }
    return g;
  }

  /** 鱼群：一簇小鱼剪影 */
  function buildFish() {
    const g = new (T()).Group();
    const bm = mat(0x6f8fa8, 0x0c141c, 60);
    const pos = [[0, 0, 0], [0.09, 0.04, 0.07], [-0.08, -0.03, 0.05], [0.05, -0.05, -0.08], [-0.06, 0.05, -0.06], [0.02, 0.08, -0.02]];
    for (const [x, y, z] of pos) {
      const b = add(g, sph(0.022, 8), bm, x, y, z);
      b.scale.set(0.7, 0.9, 2.6);
      const t = add(g, cone(0.012, 0.02, 4), bm, x, y, z - 0.055);
      t.rotation.x = -Math.PI / 2;
    }
    return g;
  }

  /** 选中单元的三维坐标系（V7.3）：三支细箭头（X 东 / Y 上 / Z 北——北 = 场景 −Z）
   *  + 原点小八面体。挂在标记根组上方，随模型一起恒定屏幕尺寸缩放；
   *  拖坐标系（或直接拖模型本体）= 在水平面移动该单元。 */
  /** V7.4：选中单元的拖拽坐标系（三根彩色轴 + 原点球）——
   *  · 原点落在单元自身（模型根点），不再悬在模型上方；
   *  · 整体加大（轴长 0.26→0.51、轴径 0.011→0.016、箭头 0.028/0.078→0.042/0.11），
   *    并给每根轴配一个**不可见粗圆柱拾取代理**（半径 0.055），细轴也能稳稳点中；
   *  · 每根轴带 userData.axis：'x'（场景 +X = 东）、'z'（场景 +Z = 南/−Z = 北）、'y'（向上 = 变浅），
   *    拖动某根轴只沿该轴移动（见 render3d.handleMarkerDrag）；
   *  · 配色与场景轴名一致：红 = X 东向、蓝 = Y 北向、绿 = Z 深度。
   *  材质 depthTest:false → 轴永远压在模型前面，不会被艇体/舰体挡住而点不到。 */
  M.buildGizmo = function () {
    return cached('gizmo', () => {
      const g = new (T()).Group();
      const arm = (color, axis, rx, rz) => {
        const a = new (T()).Group();
        a.userData.axis = axis;
        const m = new (T()).MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
        const shaft = new (T()).Mesh(cyl(0.016, 0.016, 0.40, 10), m);
        shaft.position.y = 0.20;
        const tip = new (T()).Mesh(cone(0.042, 0.11, 12), m);
        tip.position.y = 0.455;
        const pick = new (T()).Mesh(cyl(0.055, 0.055, 0.34, 8),
          new (T()).MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false }));
        pick.position.y = 0.30;
        pick.name = 'gizmoPick';
        a.add(shaft); a.add(tip); a.add(pick);
        if (rx) a.rotation.x = rx;
        if (rz) a.rotation.z = rz;
        return a;
      };
      g.add(arm(0xe05656, 'x', 0, -Math.PI / 2));        // 场景 +X（东）
      g.add(arm(0x53c06a, 'y', 0, 0));                    // 场景 +Y（向上 → 变浅）
      g.add(arm(0x4f8fd6, 'z', -Math.PI / 2, 0));         // 指向场景 −Z = 北（Y 北向）
      const org = new (T()).Mesh(new (T()).OctahedronGeometry(0.042),
        new (T()).MeshBasicMaterial({ color: 0xf2f5f8, depthTest: false }));
      g.add(org);
      g.renderOrder = 18;
      return g;
    });
  };

  /** 声源入口：返回 {group, sizeMul}
   *  V7.3：原型缓存 + 克隆（见 cached 注释）—— 精细化后的模型只在首次构建时
   *  付出一次建模成本，之后 markers3D() 重建、拖拽都走克隆，不影响运行速度。 */
  M.buildSource = function (libKey) {
    const kind = M.sourceKindOf(libKey);
    let sizeMul = 1;
    switch (kind) {
      case 'ship': sizeMul = 1.15; break;
      case 'nuclearSub': sizeMul = 1.1; break;
      case 'auv': sizeMul = 0.85; break;
      case 'rov': sizeMul = 0.9; break;
      case 'mooring': sizeMul = 0.8; break;
      case 'projector': sizeMul = 0.75; break;
      case 'explosive': sizeMul = 0.7; break;
      case 'whale': sizeMul = 0.9; break;
      case 'fish': sizeMul = 0.8; break;
    }
    const group = cached('src:' + kind + ':' + libKey, () => {
      switch (kind) {
        case 'ship': return buildShip(libKey);
        case 'nuclearSub': return buildSubmarine(true);
        case 'auv': return buildAuv();
        case 'rov': return buildRov();
        case 'mooring': return buildMooring();
        case 'projector': return buildProjector();
        case 'explosive': return buildExplosive();
        case 'whale': return buildWhale(libKey === 'dolphin');
        case 'fish': return buildFish();
        default: return buildSubmarine(false);
      }
    });
    return { group, sizeMul, kind };
  };

  /* ============================================================ 接收模型 */

  /** 单点监测：水听器球 + 立缆 + 水面浮标（V7.3 精修：双环形水听器阵 + 浮标项圈 + 信号灯 + 天线） */
  function buildPoint() {
    const g = new (T()).Group();
    add(g, sph(0.075, 14), mat(0x1e8449, 0x062a12, 50), 0, 0, 0);
    add(g, torus(0.095, 0.010), mat(0x2c5a3e), 0, 0, 0);
    add(g, torus(0.086, 0.006), mat(0x8fd4a8, 0x1a3a24, 60), 0, 0, 0.028);   // V7.3：第二圈水听器环
    add(g, cyl(0.005, 0.005, 0.55, 6), mat(0x9fb3c6), 0, 0.30, 0);
    add(g, sph(0.055, 12), mat(0xe67e22, 0x3a1e02), 0, 0.60, 0);   // 浮标
    add(g, torus(0.058, 0.008), mat(0xc05a10, 0x301602), 0, 0.60, 0).rotation.x = Math.PI / 2;   // 浮标水线项圈
    add(g, cone(0.012, 0.05, 4), mat(0xb03030), 0, 0.66, 0);
    add(g, sph(0.011, 8), mat(0xffe9a8, 0x6a5210), 0, 0.69, 0);   // V7.3：信号灯
    add(g, cyl(0.003, 0.003, 0.05, 6), mat(0x33424e), 0.012, 0.715, 0);   // V7.3：遥测天线
    return g;
  }

  /** 拖曳线列阵：拖缆 + 阵段（含阵元凸起） + 尾部阻尼器（艏向 +Z 为拖曳方向）
   *  V7.3 精修：缆-阵之间加隔振模块（VIM，前后粗端帽），尾部柔性尾锥变细 */
  function buildTowedLine(nLines, nShow) {
    const g = new (T()).Group();
    const em = mat(0x2c5a3e, 0x061e0e);
    const sm = mat(0x8fd4a8, 0x1a3a24, 60);   // 阵元
    const sep = 0.055;
    for (let l = 0; l < nLines; l++) {
      const y = -(nLines - 1) * sep / 2 + l * sep;
      // 拖缆
      add(g, cyl(0.006, 0.006, 0.16, 6), mat(0x9fb3c6), 0, y, 0.32);
      // 隔振模块（VIM）：缆-阵过渡的粗短节
      add(g, cyl(0.021, 0.021, 0.055, 10), mat(0x33424e), 0, y, 0.222);
      // 声阵段
      add(g, cyl(0.016, 0.016, 0.55, 10), em, 0, y, -0.03);
      // 阵元（等距凸球）
      for (let i = 0; i < nShow; i++) {
        const z = 0.22 - 0.5 * i / Math.max(1, nShow - 1);
        add(g, sph(0.021, 8), sm, 0, y, z);
      }
      // 尾部阻尼器 + 柔性尾锥
      add(g, box(0.02, 0.02, 0.09), mat(0x33424e), 0, y, -0.35);
      add(g, cone(0.013, 0.07, 8), em, 0, y, -0.425, -Math.PI / 2);
    }
    return g;
  }

  /** 拖体阵：拖体 + 环形阵元 */
  function buildTowBody() {
    const g = new (T()).Group();
    add(g, cyl(0.006, 0.006, 0.18, 6), mat(0x9fb3c6), 0, 0, 0.36);
    add(g, box(0.10, 0.10, 0.16), mat(0x2c5a3e, 0x061e0e), 0, 0, 0.05);
    add(g, sph(0.06, 12), mat(0x2c5a3e), 0, 0, 0.15);
    const R = 0.085;
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      add(g, sph(0.018, 8), mat(0x8fd4a8, 0x1a3a24, 60), Math.cos(a) * R, Math.sin(a) * R, -0.05);
    }
    add(g, cyl(0.02, 0.02, 0.06, 8), mat(0x33424e), 0, 0, -0.12);
    return g;
  }

  /** 面阵：矩形框架 + 网格阵元（竖直面阵，法向 +Y_local 即阵列法向可随姿态旋转） */
  function buildPlanar(nShow) {
    const g = new (T()).Group();
    const fm = mat(0x2c5a3e, 0x061e0e);
    const sm = mat(0x8fd4a8, 0x1a3a24, 60);
    const W = 0.42, H = 0.34;
    // 外框（两根圆柱交叉成矩形）
    add(g, cyl(0.008, 0.008, W, 6), fm, 0, H / 2, 0, 0, 0, Math.PI / 2);
    add(g, cyl(0.008, 0.008, W, 6), fm, 0, -H / 2, 0, 0, 0, Math.PI / 2);
    add(g, cyl(0.008, 0.008, H, 6), fm, -W / 2, 0, 0);
    add(g, cyl(0.008, 0.008, H, 6), fm, W / 2, 0, 0);
    // 网格阵元
    const nr = Math.max(2, Math.round(Math.sqrt(nShow))), nc = nr;
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++)
      add(g, sph(0.016, 8), sm,
        -W / 2 + W * (c + 0.5) / nc, -H / 2 + H * (r + 0.5) / nr, 0);
    return g;
  }

  /** 圆柱阵：双层圆环阵元 + 隔振法兰 */
  function buildCylindrical(nShow) {
    const g = new (T()).Group();
    const em = mat(0x2c5a3e, 0x061e0e);
    const sm = mat(0x8fd4a8, 0x1a3a24, 60);
    const R = 0.11, H = 0.26;
    add(g, cyl(R + 0.012, R + 0.012, 0.02, 20), em, 0, H / 2 + 0.015, 0);
    add(g, cyl(R + 0.012, R + 0.012, 0.02, 20), em, 0, -H / 2 - 0.015, 0);
    const per = Math.max(4, Math.min(10, Math.round(nShow / 2)));
    for (let l = 0; l < 2; l++)
      for (let i = 0; i < per; i++) {
        const a = 2 * Math.PI * i / per;
        add(g, sph(0.018, 8), sm, Math.cos(a) * R, (l - 0.5) * H * 0.5, Math.sin(a) * R);
      }
    return g;
  }

  /** 球鼻艏阵：半球阵元分布 */
  function buildBow(nShow) {
    const g = new (T()).Group();
    const sm = mat(0x8fd4a8, 0x1a3a24, 60);
    const sh = new (T()).Mesh(sph(0.10, 14, 8),
      new (T()).MeshPhongMaterial({ color: 0x2c5a3e, transparent: true, opacity: 0.35, depthWrite: false }));
    g.add(sh);
    const n = Math.max(4, Math.min(10, nShow));
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n;
      add(g, sph(0.017, 8), sm, 0.10 * Math.cos(a) * 0.9, 0.10 * Math.sin(a) * 0.5, 0.075);
    }
    add(g, cyl(0.02, 0.02, 0.1, 8), mat(0x33424e), 0, 0, -0.12, Math.PI / 2);
    return g;
  }

  /** 坐底阵/阵网：水平线列/网格 + 底座 */
  function buildSeabed(net, nShow) {
    const g = new (T()).Group();
    const em = mat(0x2c5a3e, 0x061e0e);
    const sm = mat(0x8fd4a8, 0x1a3a24, 60);
    const L = 0.5;
    add(g, box(0.03, 0.02, L + 0.08), mat(0x33424e), 0, -0.02, 0);
    const lines = net ? 3 : 1;
    for (let l = 0; l < lines; l++) {
      const x = -(lines - 1) * 0.09 + l * 0.18;
      add(g, cyl(0.010, 0.010, L, 8), em, x, 0.005, 0, Math.PI / 2);
      const n = Math.max(2, Math.min(8, nShow));
      for (let i = 0; i < n; i++)
        add(g, sph(0.017, 8), sm, x, 0.028, -L / 2 + L * i / (n - 1));
    }
    return g;
  }

  /** 接收入口：返回 {group, sizeMul}（V7.3：原型缓存 + 克隆，同 buildSource） */
  M.buildReceiver = function (arrayKey, nElements) {
    const n = Math.max(1, nElements | 0);
    const nShow = Math.min(10, n);
    let sizeMul = 1;
    switch (arrayKey) {
      case 'point': sizeMul = 0.72; break;
      case 'towed_single': sizeMul = 1.1; break;
      case 'towed_multi': sizeMul = 1.15; break;
      case 'flank': sizeMul = 1.0; break;
      case 'towed_body': sizeMul = 0.85; break;
      case 'planar': sizeMul = 1.0; break;
      case 'cylindrical': sizeMul = 1.0; break;
      case 'bow': sizeMul = 0.85; break;
      case 'seabed_fixed': sizeMul = 1.0; break;
      case 'seabed_net': sizeMul = 1.05; break;
      default: sizeMul = 0.9;
    }
    const group = cached('rx:' + arrayKey + ':' + nShow, () => {
      switch (arrayKey) {
        case 'point': return buildPoint();
        case 'towed_single': return buildTowedLine(1, nShow);
        case 'towed_multi': return buildTowedLine(3, Math.max(3, Math.round(nShow / 3)));
        case 'flank': return buildTowedLine(2, nShow);
        case 'towed_body': return buildTowBody();
        case 'planar': return buildPlanar(nShow);
        case 'cylindrical': return buildCylindrical(nShow);
        case 'bow': return buildBow(nShow);
        case 'seabed_fixed': return buildSeabed(false, nShow);
        case 'seabed_net': return buildSeabed(true, nShow);
        default: return buildTowedLine(1, nShow);
      }
    });
    return { group, sizeMul, kind: arrayKey };
  };

  /** 选中高亮环（水平放置，随模型一起恒定屏幕尺寸缩放；V7.3 原型缓存 + 克隆） */
  M.buildSelRing = function (color) {
    return cached('ring:' + (color || 0), () => {
      // V2.3：精细小圈 —— 半径缩小、环宽变细（0.05）、去掉四个刻度角标，
      // 只保留一圈细环 + 一圈更细的外衬环，克制不花哨。
      const g = new (T()).Group();
      const main = new (T()).Mesh(
        new (T()).RingGeometry(0.40, 0.45, 48),
        new (T()).MeshBasicMaterial({ color: color || 0xf39c12, transparent: true, opacity: 0.85, side: (T()).DoubleSide, depthWrite: false }));
      main.rotation.x = -Math.PI / 2;
      main.position.y = 0;
      g.add(main);
      const halo = new (T()).Mesh(
        new (T()).RingGeometry(0.50, 0.515, 48),
        new (T()).MeshBasicMaterial({ color: color || 0xf39c12, transparent: true, opacity: 0.28, side: (T()).DoubleSide, depthWrite: false }));
      halo.rotation.x = -Math.PI / 2;
      g.add(halo);
      return g;
    });
  };

  OAS.Models3D = M;
})(window.OAS);
