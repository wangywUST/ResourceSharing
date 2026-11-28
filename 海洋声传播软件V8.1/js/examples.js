/* ============================================================================
 * examples.js —— 11 个标准测试算例 / 帮助文档 / 物理自检套件
 * 算例用于验证仿真结果的物理合理性；自检覆盖声速剖面折射、Thorp 吸收、
 * 海底反射损失、声呐方程探测区、会聚区与信号级合成。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util, E = OAS.Env, G = OAS.Geo, S = OAS.Source, AR = OAS.Array, P = OAS.Prop, SG = OAS.Signal;

  /* ==================================================================== 算例 */
  const EX = {};

  function clipAll(key) {
    // V3.1：fine 层按组分卷懒加载 —— 数据未到位时抛带 lazyKey 的错误，
    // 由 A.loadExamples / A.loadProject 异步补载对应分卷后重试
    const s = G.getSample(key);
    if (!s) { const err = new Error('离线水深数据分卷尚未加载：' + key); err.lazyKey = key; throw err; }
    return G.clipRegion(key, { lonMin: s.lonMin, lonMax: s.lonMax, latMin: s.latMin, latMax: s.latMax }, 288);   // V5.6：DEM 密度 ×3（与 view.gridN 同步）
  }
  /** 按指定经纬度窗口裁剪（用于使区域尺度与 maxRange 匹配，避免覆盖图出现大片仿真未覆盖区） */
  function clipBox(key, lonMin, lonMax, latMin, latMax) {
    return G.clipRegion(key, { lonMin, lonMax, latMin, latMax }, 288);   // V5.6：DEM 密度 ×3
  }
  function centerOf(reg) { return { lon: (reg.lonMin + reg.lonMax) / 2, lat: (reg.latMin + reg.latMax) / 2 }; }
  function offset(c, dAzKm, azDeg) {
    const p = G.polarToLonLat(c.lon, c.lat, U.deg2rad(azDeg), dAzKm * 1000);
    return p;
  }

  EX.list = [
    {
      id: 'shallow_negative',
      name: '算例 1 · 浅海负梯度传播',
      purpose: '验证声速剖面驱动声线向声速较低处弯曲、多次触底反射损失与影区形成。',
      expect: '夏季负梯度（c 随深度减小）使声线向下弯曲并频繁触底，传播损失随距离快速增大；' +
        '深海侧/远距离出现明显影区；垂直切面可见声线轨迹向下弯折。',
      physics: '东海陆架真实 GEBCO 水深 0–148 m；负梯度 SSP −0.05 s⁻¹；1 kHz；射线模型。',
      build(st) {
        st.regionSampleKey = 'east_china_sea_shelf';
        st.region = clipAll('east_china_sea_shelf');
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'negative', { zMax: 300, nz: 61 });
        st.env.month = 7; st.env.lat = 28.5; st.env.lon = 123.5;
        st.env.bottomType = 'sand'; st.env.windSpeed = 5;
        st.env.bottomDepth = 120;
        const src = S.create('sonar_cw', { lon: c.lon - 0.10, lat: c.lat, depth: 25, sl: 200, freq: 1000, bandwidth: 0, pulseWidth: 0.05 });
        st.sources = [src];
        const p = offset(c, 18, 90);
        st.receivers = [AR.create('point', { lon: p.lon, lat: p.lat, depth: 60, nl: 60, dt: 6 })];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 1000, srcDepth: 25, maxRange: 30000, zMax: 300,
          angleSpanDeg: 45, nAzimuth: 12, coherence: true, spreading: 'cylindrical',
          maxBounces: 24
        });
        Object.assign(st.sonar, { mode: 'active', sl: 200, nl: 60, di: 0, ts: 10, dt: 8, targetDepth: 60 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'slice';
        st.view.zMin = 30; st.view.zMax = 110;
        st.project.name = '算例1 浅海负梯度传播';
      }
    },
    {
      id: 'deep_convergence',
      name: '算例 2 · 深海声道会聚区',
      purpose: '验证深海声道（SOFAR）对声线的束缚作用与第一会聚区（convergence zone）的形成。',
      expect: 'Munk 标准剖面声道轴约 1000 m，声源置于声道轴附近时声线绕轴上下折返而不触海面/海底；' +
        '在 40–70 km 处声线聚焦、TL 出现局部极小（第一会聚区），其后周期性出现会聚区；' +
        '会聚区之前（15–35 km）声道轴之外的影区 TL 明显抬高。' +
        '算例刻意布置两个接收点：一个落在影区、一个落在会聚区附近，可直接对比。' +
        '低频简正波模型应给出一致的波导传播趋势。',
      physics: '西太平洋菲律宾海真实 GEBCO 水深 3300–6500 m；Munk 剖面 ε=0.0057, B=1000 m；100 Hz；射线模型。',
      build(st) {
        st.regionSampleKey = 'west_pacific_deep';
        st.region = clipAll('west_pacific_deep');
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'munk', { zMax: 5000, nz: 121, axis: 1000, B: 1000, eps: 0.0057 });
        st.env.month = 3; st.env.lat = 18.5; st.env.lon = 132.5;
        st.env.bottomType = 'clay'; st.env.windSpeed = 3; st.env.bottomDepth = 5000;
        const src = S.create('sonar_cw', { lon: c.lon - 0.55, lat: c.lat, depth: 1000, sl: 205, freq: 100, bandwidth: 0, pulseWidth: 0.5 });
        st.sources = [src];
        // 两个接收点：25 km（第一会聚区之前的影区）与 60 km（会聚区/后续聚焦带）
        const pShadow = offset({ lon: src.lon, lat: src.lat }, 25, 90);
        const pCZ = offset({ lon: src.lon, lat: src.lat }, 60, 90);
        st.receivers = [
          AR.create('point', { lon: pShadow.lon, lat: pShadow.lat, depth: 1000, nl: 55, dt: 5, name: '影区监测点 (25 km)' }),
          AR.create('point', { lon: pCZ.lon, lat: pCZ.lat, depth: 1000, nl: 55, dt: 5, name: '会聚带监测点 (60 km)' })
        ];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 100, srcDepth: 1000, maxRange: 200000, zMax: 5000,
          angleSpanDeg: 14, nAngles: 700, dt: 0.05, nAzimuth: 8, coherence: true
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 175, nl: 55, di: 6, ts: 15, dt: 5, targetDepth: 1000 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'slice';
        st.view.zMin = 55; st.view.zMax = 120;
        st.project.name = '算例2 深海声道会聚区';
      }
    },
    {
      id: 'submarine_shadow',
      name: '算例 3 · 潜艇被动探测影区',
      purpose: '验证潜艇辐射噪声传播后的声场分布、可探测区 / 静默区 / 影区划分与被动声呐方程。',
      expect: '常规潜艇低声源级 + 强线谱，经深海波导传播后形成随距离起伏的 TL 场；' +
        '被动声呐方程 SL−TL−NL+DI ≥ DT 划分出可探测区（绿）、临界区（黄）与影区（红）；' +
        '提高 DT 覆盖率单调下降；多接收站联合后警戒区扩大。',
      physics: '南海中央深海盆真实 GEBCO 水深 0–4594 m；季节气候态剖面；250 Hz 潜艇辐射噪声；射线模型；拖曳线列阵。',
      build(st) {
        // 区域取 1°×1°（约 107 km × 111 km），与 maxRange 100 km 匹配，避免覆盖图出现大片仿真未覆盖区
        st.regionSampleKey = 'south_china_sea_basin';
        st.region = clipBox('south_china_sea_basin', 115.0, 116.0, 14.0, 15.0);
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'climate', { zMax: 4500, nz: 101, month: 1, lat: 14.5 });
        st.env.month = 1; st.env.lat = 14.5; st.env.lon = 115.5;
        st.env.bottomType = 'silt'; st.env.windSpeed = 8; st.env.bottomDepth = 4200;
        const src = S.create('diesel_sub', { lon: c.lon - 0.25, lat: c.lat - 0.10, depth: 120, sl: 145, freq: 250 });
        st.sources = [src];
        const p1 = offset(c, 25, 60), p2 = offset(c, 35, 150);
        st.receivers = [
          AR.create('towed_single', { lon: p1.lon, lat: p1.lat, depth: 200, nElements: 24, spacing: 1.5, nl: 68, dt: 8, name: '拖曳线列阵站' }),
          AR.create('point', { lon: p2.lon, lat: p2.lat, depth: 300, nl: 68, dt: 8, name: '固定监测点' })
        ];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 250, srcDepth: 120, maxRange: 100000, zMax: 4500,
          angleSpanDeg: 30, nAzimuth: 24, coherence: false, spreading: 'cylindrical',
          maxBounces: 30
        });
        // 按**窄带线谱检测**计算（被动声呐方程各项须同一带宽）：
        //   SL = 安静型现代常规潜艇 50 Hz 轴频线谱源级 115 dB re 1μPa @1m
        //       （文献典型 105–120；V4.0 起内核 TL 为物理绝对量，此口径下
        //        DT 扫描才有"可探测区随 DT 收缩"的区分度——演示影区/静默区判决）
        //   NL = 该频点 1 Hz 带宽环境噪声谱级 65 dB re 1μPa/√Hz（海况 4 级 + 中等航运）
        //   DI = 24 元拖曳线列阵指向性指数 12 dB；DT = 8 dB
        Object.assign(st.sonar, { mode: 'passive', sl: 115, nl: 65, di: 12, ts: 15, dt: 8, targetDepth: 120 });
        st.project.note = '被动声呐方程按窄带线谱检测计算：SL 取安静型现代常规潜艇 50 Hz 轴频线谱源级 115 dB re 1μPa@1m（V4.0 物理绝对量口径），' +
          'NL 取该频点 1 Hz 带宽环境噪声谱级 65 dB re 1μPa/√Hz，DI=12 dB（24 元拖曳线列阵），DT=8 dB。';
        
        st.view.rxLib = 'towed_single'; st.view.plotMode = 'coverage';
        st.view.zMin = 45; st.view.zMax = 120;
        st.project.name = '算例3 潜艇被动探测影区';
      }
    },
    {
      id: 'yellow_sea_winter_duct',
      name: '算例 4 · 冬季黄海表面声道',
      purpose: '验证冬季强对流混合形成的近等温水体中，压力驱动的声速正梯度把声能束缚在表层声道。',
      expect: '冬季（2 月）北黄海垂直混合到底、近等温，声速随深度线性增加（约 +0.017 s⁻¹ 量级）；' +
        '声线持续上弯折射、被限制在表层声道内，传播损失随距离的增速明显低于球面扩展；' +
        '声道之下（近海底）出现声影区；垂直切面可见声线上弯的弧族。',
      physics: '北黄海真实 GEBCO 水深 50–80 m；正梯度 SSP（近等温 + 压力项）；2 kHz CW；射线模型。',
      build(st) {
        st.regionSampleKey = 'north_yellow_sea';
        st.region = clipAll('north_yellow_sea');
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'positive', { zMax: 120, nz: 61, c0: 1470 });
        st.env.month = 2; st.env.lat = 38.2; st.env.lon = 123.0;
        st.env.bottomType = 'silt'; st.env.windSpeed = 8; st.env.bottomDepth = 70;
        st.env.note = '北黄海冬季（2 月）垂直对流混合到底、近等温（4–6 °C），声速正梯度由压力项主导 —— 可用 WOA23 2 月剖面对照。';
        const src = S.create('sonar_cw', { lon: c.lon - 0.18, lat: c.lat, depth: 20, sl: 195, freq: 2000, bandwidth: 0, pulseWidth: 0.08 });
        st.sources = [src];
        const s0 = { lon: src.lon, lat: src.lat };
        const p1 = offset(s0, 25, 90), p2 = offset(s0, 48, 90);
        st.receivers = [
          AR.create('point', { lon: p1.lon, lat: p1.lat, depth: 30, nl: 58, dt: 6, name: '声道内监测点 (25 km)' }),
          AR.create('point', { lon: p2.lon, lat: p2.lat, depth: 55, nl: 58, dt: 6, name: '近海底监测点 (48 km)' })
        ];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 2000, srcDepth: 20, maxRange: 60000, zMax: 120,
          angleSpanDeg: 30, nAzimuth: 12, coherence: true, spreading: 'cylindrical', maxBounces: 20
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 195, nl: 58, di: 0, ts: 10, dt: 8, targetDepth: 30 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'slice';
        st.view.zMin = 30; st.view.zMax = 90;
        st.project.name = '算例4 冬季黄海表面声道';
      }
    },
    {
      id: 'scs_shelf_slope',
      name: '算例 5 · 南海北部陆架坡折跨坡传播',
      purpose: '验证声场从宽阔陆架跨坡折带进入陆坡深水区时，地形剧变对传播损失的调制。',
      expect: '陆架段（水深 100–190 m）声场受海底反射主导，衰减缓慢；' +
        '跨坡折段（~45–50 km，水深从 190 m 跃增至 350 m+）声线开始向下折射进入深水，出现折射阴影；' +
        '陆坡深水段声场转为波导型，TL 起伏加大并出现局部聚焦；' +
        '三个不同深度的接收站接收级差异直接反映跨坡传播损失的空间变化。',
      physics: '南海北部陆架—陆坡真实 GEBCO 水深 100–665 m（陆架→坡折→陆坡三段地形，15″ 原始精度）；气候态 SSP；500 Hz；射线模型。',
      build(st) {
        st.regionSampleKey = 'south_china_sea_shelf';
        // 只取东南角跨坡折窗口（113–114E / 19–21N），与 maxRange 120 km 匹配
        st.region = clipBox('south_china_sea_shelf', 113.0, 114.0, 19.1, 20.7);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'climate', { zMax: 1500, nz: 81, month: 8, lat: 20.4 });
        st.env.month = 8; st.env.lat = 20.4; st.env.lon = 113.9;
        st.env.bottomType = 'sand'; st.env.windSpeed = 6; st.env.bottomDepth = 600;
        // 声源在陆架上（当地水深 ~105 m），向南跨坡折传播
        const src = S.create('research', { lon: 113.90, lat: 20.45, depth: 50, sl: 168 });
        st.sources = [src];
        const s0 = { lon: src.lon, lat: src.lat };
        const pShelf = offset(s0, 25, 180), pBreak = offset(s0, 55, 180), pSlope = offset(s0, 110, 180);
        st.receivers = [
          AR.create('point', { lon: pShelf.lon, lat: pShelf.lat, depth: 60, nl: 60, dt: 8, name: '陆架站 (25 km · 60 m)' }),
          AR.create('point', { lon: pBreak.lon, lat: pBreak.lat, depth: 250, nl: 60, dt: 8, name: '坡折站 (55 km · 250 m)' }),
          AR.create('point', { lon: pSlope.lon, lat: pSlope.lat, depth: 400, nl: 60, dt: 8, name: '陆坡站 (110 km · 400 m)' })
        ];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 500, srcDepth: 50, maxRange: 120000, zMax: 1500,
          angleSpanDeg: 40, nAzimuth: 10, coherence: true, maxBounces: 24
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 168, nl: 60, di: 3, ts: 10, dt: 8, targetDepth: 300 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'slice';
        st.view.zMin = 50; st.view.zMax = 120;
        st.project.name = '算例5 南海北部陆架坡折跨坡传播';
      }
    },
    {
      id: 'beibu_gulf_active',
      name: '算例 6 · 北部湾主动声呐探测',
      purpose: '验证主动声呐方程（SL−2TL+TS−NL+DI≥DT）在浅海实测地形上的探测覆盖区划分。',
      expect: '北部湾平坦浅海（30–50 m）中 LFM 主动声呐形成以声呐为中心的环形可探测区；' +
        '提高 DT 门限则可探测区收缩、临界区（黄）扩大；海底多次反射损失使远距覆盖衰减加快；' +
        '2D 探测覆盖图呈红（影区）/黄（临界）/绿（可探测）三色分布，覆盖率统计随 DT 单调下降。',
      physics: '北部湾真实 GEBCO 水深 20–55 m；负梯度 SSP；3 kHz LFM（脉冲压缩）；主动声呐方程；射线模型。',
      build(st) {
        st.regionSampleKey = 'beibu_gulf';
        // 只取北部湾中部 0.28°×0.28° 窗口（~31 km，与 maxRange 15 km 匹配，避免大片仿真未覆盖区）
        st.region = clipBox('beibu_gulf', 108.36, 108.64, 20.86, 21.14);
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'negative', { zMax: 80, nz: 41 });
        st.env.month = 7; st.env.lat = 21.0; st.env.lon = 108.5;
        st.env.bottomType = 'clay'; st.env.windSpeed = 4; st.env.bottomDepth = 40;
        const src = S.create('sonar_lfm', { lon: c.lon, lat: c.lat, depth: 15, sl: 210, freq: 3000, bandwidth: 800, pulseWidth: 0.2, pri: 5 });
        st.sources = [src];
        const p = offset(c, 9, 120);
        st.receivers = [AR.create('point', { lon: p.lon, lat: p.lat, depth: 25, nl: 55, dt: 6, name: '回波监测点 (9 km)' })];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 3000, srcDepth: 15, maxRange: 15000, zMax: 80,
          angleSpanDeg: 60, nAzimuth: 16, coherence: true, spreading: 'cylindrical', maxBounces: 16
        });
        Object.assign(st.sonar, { mode: 'active', sl: 210, nl: 55, di: 15, ts: 15, dt: 10, targetDepth: 25 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'coverage';
        st.view.zMin = 20; st.view.zMax = 80;
        st.project.name = '算例6 北部湾主动声呐探测';
      }
    },
    {
      id: 'malacca_multipath',
      name: '算例 7 · 马六甲海峡浅水密集多途',
      purpose: '验证浅水强多途信道的时延扩展结构：海面/海底多次反射叠加形成的密集冲激响应。',
      expect: '马六甲海峡浅水（25–90 m）中宽带爆炸声源的接收冲激响应呈密集多途梳齿：' +
        '首发直达后 10–100 ms 内出现数十次海面/海底反射到达，幅度按反射次数递减；' +
        '时域波形被显著展宽（发射 80 ms → 接收数百 ms）；到达结构图中可分辨反射阶次。',
      physics: '马六甲海峡真实 GEBCO 水深 25–90 m；热带浅海负梯度；爆炸声源（宽带 + 气泡脉动）；射线模型信号级合成。',
      build(st) {
        st.regionSampleKey = 'malacca_strait';
        st.region = clipAll('malacca_strait');
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'negative', { zMax: 150, nz: 61 });
        st.env.month = 5; st.env.lat = 5.0; st.env.lon = 99.0;
        st.env.bottomType = 'sand'; st.env.windSpeed = 5; st.env.bottomDepth = 70;
        st.env.note = '热带浅海强负梯度：可用 WOA23 5 月剖面加载真实温盐结构对照。';
        const src = S.create('explosive', { lon: c.lon - 0.11, lat: c.lat, depth: 30, sl: 235, freq: 200, bandwidth: 2000, pulseWidth: 0.08 });
        st.sources = [src];
        const s0 = { lon: src.lon, lat: src.lat };
        const p1 = offset(s0, 6, 90), p2 = offset(s0, 14, 90);
        st.receivers = [
          AR.create('point', { lon: p1.lon, lat: p1.lat, depth: 30, nl: 62, dt: 8, name: '近距站 (6 km)' }),
          AR.create('point', { lon: p2.lon, lat: p2.lat, depth: 35, nl: 62, dt: 8, name: '远距站 (14 km)' })
        ];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 200, srcDepth: 30, maxRange: 20000, zMax: 150,
          angleSpanDeg: 45, nAzimuth: 8, coherence: true, maxBounces: 30
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 235, nl: 62, di: 0, ts: 10, dt: 10, targetDepth: 30 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'arrival';
        st.view.zMin = 30; st.view.zMax = 90;
        st.project.name = '算例7 马六甲海峡浅水密集多途';
      }
    },
    {
      id: 'mariana_abyssal_sofar',
      name: '算例 8 · 马里亚纳海沟超深海声道',
      purpose: '验证超深海（>6000 m）环境下深海声道（SOFAR）对低频声能的远距离束缚。',
      expect: '马里亚纳北侧深海区声道轴（Munk 剖面，轴 4500 m）上，鲸类低频鸣叫（60 Hz LFM）的声线绕轴折返、' +
        '不触及海面与海底（沿线真实水深 5850–7900 m）；150 km 处声道轴接收级仍保持有效（波导传播低衰减）；' +
        '声道轴之外的浅层（800 m）为影区；垂直切面呈典型的深海双叶声线族。',
      physics: '马里亚纳海沟区真实 GEBCO 水深 5800–8400 m（15″ 原始精度，沿线最小水深 5853 m）；Munk 剖面（轴 4500 m）；60 Hz 鲸类 LFM；射线模型。',
      build(st) {
        st.regionSampleKey = 'mariana_trench';
        st.region = clipAll('mariana_trench');
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'munk', { zMax: 11000, nz: 141, axis: 4500, B: 1200, eps: 0.0057 });
        st.env.month = 6; st.env.lat = 12.0; st.env.lon = 145.5;
        st.env.bottomType = 'clay'; st.env.windSpeed = 4; st.env.bottomDepth = 7000;
        // 声源置于区域西北深水角（当地 ~8400 m），向正东沿海槽走向传播（150 km 沿线最小水深 ~5850 m）
        const src = S.create('whale', { lon: 145.05, lat: 11.95, depth: 4500, sl: 175, freq: 60, bandwidth: 40, pulseWidth: 1.5, pri: 20 });
        st.sources = [src];
        const pAxis = offset({ lon: src.lon, lat: src.lat }, 150, 90);
        const pShallow = offset({ lon: src.lon, lat: src.lat }, 80, 90);
        st.receivers = [
          AR.create('point', { lon: pAxis.lon, lat: pAxis.lat, depth: 4500, nl: 55, dt: 5, name: '声道轴站 (150 km · 4500 m)' }),
          AR.create('point', { lon: pShallow.lon, lat: pShallow.lat, depth: 800, nl: 55, dt: 5, name: '浅层站 (80 km · 800 m)' })
        ];
        P.applyResolution(st.cfg, 'low');
        Object.assign(st.cfg, {
          model: 'ray', freq: 60, srcDepth: 4500, maxRange: 200000, zMax: 11000,
          angleSpanDeg: 12, nAngles: 600, dt: 0.08, nAzimuth: 6, coherence: true
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 175, nl: 55, di: 0, ts: 5, dt: 5, targetDepth: 4500 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'slice';
        st.view.zMin = 4400; st.view.zMax = 4600;
        st.project.name = '算例8 马里亚纳海沟超深海声道';
      }
    },
    {
      id: 'dongsha_towed_bearing',
      name: '算例 9 · 东沙陆坡拖曳阵方位估计',
      purpose: '验证拖曳线列阵对低频目标的常规波束形成（CBF）方位估计与方位-时间记录（BTR）。',
      expect: '24 元拖曳线列阵（1.5 m 阵元距）在 200 Hz 频段形成 ~11° 宽主瓣；' +
        'CBF 方位谱在目标真实方位（西南 ~214°）出现明显峰值（线阵左右舷模糊：镜像方位等功率），动态范围数 dB（200 Hz 下阵仅 4.6λ，旁瓣较高）；' +
        'BTR 方位-时间记录呈稳定亮带，方位跟踪与目标几何方位一致；' +
        '信号级接收波形与冲激响应反映陆坡多途结构。',
      physics: '东沙群岛陆坡真实 GEBCO 水深 890–1200 m（声源与阵均布于陆坡深水区）；气候态 SSP；核潜艇 200 Hz 辐射噪声；射线模型信号级 + CBF。',
      build(st) {
        st.regionSampleKey = 'dongsha_area';
        st.region = clipAll('dongsha_area');
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'climate', { zMax: 2000, nz: 81, month: 10, lat: 20.1 });
        st.env.month = 10; st.env.lat = 20.1; st.env.lon = 116.1;
        st.env.bottomType = 'silt'; st.env.windSpeed = 5; st.env.bottomDepth = 1200;
        // 目标（核潜艇）布于南部深水区（当地 ~1200 m），阵布于其东北 ~47 km 陆坡上（当地 ~890 m）
        const src = S.create('nuclear_sub', { lon: 116.00, lat: 19.90, depth: 150, sl: 155, freq: 200 });
        st.sources = [src];
        st.receivers = [
          AR.create('towed_single', {
            lon: 116.25, lat: 20.25, depth: 300, nElements: 24, spacing: 1.5,
            nl: 62, dt: 8, name: '拖曳线列阵（24 元 × 1.5 m）'
          })
        ];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 200, srcDepth: 150, maxRange: 80000, zMax: 2000,
          angleSpanDeg: 30, nAzimuth: 8, coherence: true, maxBounces: 20
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 155, nl: 62, di: 12, ts: 15, dt: 8, targetDepth: 150 });
        
        st.view.rxLib = 'towed_single'; st.view.plotMode = 'bearing';
        st.view.zMin = 145; st.view.zMax = 155;
        st.project.name = '算例9 东沙陆坡拖曳阵方位估计';
      }
    },
    {
      id: 'hainan_multi_station',
      name: '算例 10 · 南海多站联合警戒',
      purpose: '验证多接收站探测覆盖的空间合成：多站联合警戒区远大于单站，方位互补消除单站影区。',
      expect: '海南岛以南海域四个固定监测站围绕中心声源环形布放（东西南北各 ~60 km）；' +
        '单站覆盖受地形与传播影区限制；多站能量/检测域合成后警戒区显著扩大、环形闭合；' +
        '探测覆盖率统计（可探测/临界/影区）给出量化的多站增益。',
      physics: '海南岛南部陆坡真实 GEBCO 水深 200–1500 m；气候态 SSP；常规潜艇 250 Hz 辐射噪声；被动声呐方程多站合成。',
      build(st) {
        st.regionSampleKey = 'hainan_south';
        st.region = clipAll('hainan_south');
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'climate', { zMax: 1500, nz: 81, month: 4, lat: 18.0 });
        st.env.month = 4; st.env.lat = 18.0; st.env.lon = 109.5;
        st.env.bottomType = 'sand'; st.env.windSpeed = 5; st.env.bottomDepth = 1000;
        const src = S.create('diesel_sub', { lon: c.lon, lat: c.lat, depth: 80, sl: 150, freq: 250 });
        st.sources = [src];
        const st4 = [offset(c, 60, 90), offset(c, 60, 180), offset(c, 60, 270), offset(c, 60, 0)];
        st.receivers = st4.map((p, i) => AR.create('point', {
          lon: p.lon, lat: p.lat, depth: 300, nl: 62, dt: 8,
          name: '警戒站 ' + '东南西北'[i] + ' (60 km)'
        }));
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 250, srcDepth: 80, maxRange: 90000, zMax: 1500,
          angleSpanDeg: 35, nAzimuth: 16, coherence: true, maxBounces: 20
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 150, nl: 62, di: 3, ts: 10, dt: 8, targetDepth: 80 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'coverage';
        st.view.zMin = 75; st.view.zMax = 85;
        st.project.name = '算例10 南海多站联合警戒';
      }
    },
    {
      id: 'pearl_high_freq',
      name: '算例 11 · 珠江口高频短距传播',
      purpose: '验证高频声呐频段（20 kHz）上海水吸收与浅海多途的竞争性衰减：吸收主导的短距声场。',
      expect: '20 kHz 处 Thorp 吸收约 5 dB/km，3 km 路径仅吸收损失即 ~15 dB；' +
        '海豚 click（5 ms 宽）经浅海多途后波形出现 2–5 次可分辨的到达；' +
        'TL 场随距离快速抬升，高频声线族稀疏、反射角锐利；' +
        '与算例 1（1 kHz）对比可直观看出频率对传播距离的决定性影响。',
      physics: '珠江口外浅海真实 GEBCO 水深 20–80 m；负梯度 SSP；海豚 click 20 kHz（HFM 宽带）；射线模型信号级合成。',
      build(st) {
        st.regionSampleKey = 'pearl_river_estuary';
        // 只取南部开阔海域窗口（陆地在区域北部；区域中心 113E/22N 为珠江口岸线陆地）
        st.region = clipBox('pearl_river_estuary', 113.25, 114.00, 21.10, 21.70);
        const c = centerOf(st.region);
        st.env = E.defaultEnv();
        E.applyTemplate(st.env, 'negative', { zMax: 80, nz: 41 });
        st.env.month = 8; st.env.lat = 21.4; st.env.lon = 113.5;
        st.env.bottomType = 'silt'; st.env.windSpeed = 4; st.env.bottomDepth = 45;
        // 声源布于万山列岛以西开阔浅海（当地 ~35 m）
        const src = S.create('dolphin', { lon: 113.35, lat: 21.40, depth: 10, sl: 165, freq: 20000, bandwidth: 15000, pulseWidth: 0.005, pri: 0.1 });
        st.sources = [src];
        const s0 = { lon: src.lon, lat: src.lat };
        const p1 = offset(s0, 1.2, 90), p2 = offset(s0, 3.0, 90);
        st.receivers = [
          AR.create('point', { lon: p1.lon, lat: p1.lat, depth: 15, nl: 45, dt: 10, name: '近距站 (1.2 km)' }),
          AR.create('point', { lon: p2.lon, lat: p2.lat, depth: 20, nl: 45, dt: 10, name: '远距站 (3 km)' })
        ];
        P.applyResolution(st.cfg, 'mid');
        Object.assign(st.cfg, {
          model: 'ray', freq: 20000, srcDepth: 10, maxRange: 5000, zMax: 80,
          angleSpanDeg: 50, nAzimuth: 8, coherence: true, spreading: 'spherical', maxBounces: 8
        });
        Object.assign(st.sonar, { mode: 'passive', sl: 165, nl: 45, di: 10, ts: 5, dt: 10, targetDepth: 15 });
        
        st.view.rxLib = 'point'; st.view.plotMode = 'wave';
        st.view.zMin = 10; st.view.zMax = 50;
        st.project.name = '算例11 珠江口高频短距传播';
      }
    }
  ];
  EX.apply = function (id, st) {
    const e = EX.list.find(x => x.id === id);
    if (!e) throw new Error('算例不存在：' + id);
    e.build(st);
    st.cfg.env = st.env;
    // V2.5：布放位置与海洋深度严格匹配 —— 声源 / 接收单元一律钳制进当地水柱：
    // 不落海底以下（留 5% 底距）、不出海面以上；当地水深不足时按比例上浮，
    // 保证三维显示与「声源单元设置 / 接收单元设置」参数完全一致。
    const clampDepth = (o) => {
      if (!st.region || !isFinite(o.lon) || !isFinite(o.lat)) return;
      const bed = G.depthAt(st.region, o.lon, o.lat);
      if (!isFinite(bed) || bed <= 2) return;   // 无地形数据 / 陆地：不强行改
      const dMax = Math.max(2, bed * 0.95);
      // floor 而非 round：保证钳制结果严格 ≤ bed*0.95（round 可能向上进位越界）
      if (o.depth > dMax || o.depth < 1) o.depth = Math.max(1, Math.floor(U.clamp(o.depth, 1, dMax)));
    };
    (st.sources || []).forEach(clampDepth);
    (st.receivers || []).forEach(clampDepth);
    if (st.cfg && st.cfg.srcDepth !== undefined) {
      const s0 = st.sources && st.sources[0];
      if (s0) st.cfg.srcDepth = s0.depth;
    }
    // V1.3：算例换区后，多声源切面基准点随新区域中心复位（任何调用路径都生效）
    if (st.region && st.view) {
      st.view.multiBaseLon = +(((st.region.lonMin + st.region.lonMax) / 2).toFixed(3));
      st.view.multiBaseLat = +(((st.region.latMin + st.region.latMax) / 2).toFixed(3));
      // V1.4：地图红框（圈选框）必须跟随算例海域，否则地图上仍显示旧海域矩形
      st.selection = { type: 'rect', rect: [st.region.lonMin, st.region.latMin, st.region.lonMax, st.region.latMax] };
      st.view.lonMin = st.region.lonMin; st.view.lonMax = st.region.lonMax;
      st.view.latMin = st.region.latMin; st.view.latMax = st.region.latMax;
    }
    return e;
  };
  OAS.Examples = EX;

  /* ==================================================================== 帮助 */
  OAS.Help = {};
  OAS.Help.html = `
<h2>1. 软件定位与数据溯源</h2>
<p>本系统是<b>信号级、三维、基于真实海洋地理环境</b>的水声传播与声呐探测仿真平台。核心区别：
不仅输出传播损失热力图，而是保留<b>相位与时延</b>，输出每个监测点/阵元的<b>时域原始波形</b>。</p>
<p><b>地形数据</b>：GEBCO_2026 全球水深网格（15 弧秒）Bathymetry 层，经 GEBCO 官方子集服务
（CEDA 官方全网格 netCDF <code>GEBCO_2026.zip</code>，4.25 GB，全球 15″ 全分辨率）下载，
原始 netCDF 保存在工作区 <code>gebco2026_cache/</code>，抽点后三层离线内置于 <code>data/</code>。
<b>每个水深值都是 GEBCO 原始测点，系统不生成任何虚构地形。</b>
海岸线为 Natural Earth 1:110m / 1:10m Land（公有领域；V3.1 起精细环按缩放视野懒加载，首屏只解析粗环）。</p>
<p><b>离线限制</b>：离线双击即可使用全部内置真实数据——<b>136 个命名海域 15″ 原始精度</b>
（GEBCO_2026 全分辨率，按 10 个数据分卷懒加载）+ 亚太全境 30″ 全覆盖 + 全球 1′ 全覆盖，
世界地图上<b>圈选任意海区均可离线仿真</b>；亦可导入自备 GEBCO .asc / CSV 文件。
环境剖面为<b>可编辑的典型气候态/标准水声模板</b>，非实测数据；亦可一键加载内置
WOA23 真实气候态剖面（按位置与月份），或导入 CTD / Argo 实测剖面替换。</p>

<h2>2. 四种传播模型（物理机制各自独立）</h2>
<table><tr><th>模型</th><th>物理机制</th><th>适用频段</th><th>适用距离</th><th>局限</th></tr>
<tr><td>射线理论 BELLHOP</td><td>Hamilton 射线方程 RK4 积分 + Snell 折射 + 界面反射 + 射线管几何扩展 + 本征声线</td><td>500 Hz–100 kHz</td><td>0.1–数百 km</td><td>焦散需正则化；低频绕射精度下降</td></tr>
<tr><td>简正波 KRAKEN</td><td>Sturm-Liouville 本征值（Sturm 序列二分 + 反幂法）+ 模态叠加 + 海底吸收微扰</td><td>10–500 Hz</td><td>数十–数百 km，分层介质</td><td>要求水平不变/缓变；高频模态数骤增</td></tr>
<tr><td>抛物方程 RAM/SSF-PE</td><td>分裂步傅里叶解 Tappert 窄角 PE（绕射 + 折射 + 吸收 + 海绵海底层）</td><td>50 Hz–2 kHz</td><td>大范围水平变化海况</td><td>窄角近似；忽略反向散射</td></tr>
<tr><td>波数积分 FFP</td><td>水平波数域深度格林函数（复数三对角）+ FFT 反变换（快速场程序）</td><td>20 Hz–2 kHz</td><td>水平不变基准对照</td><td>仅水平不变环境</td></tr></table>
<p><b>N×2D 近似</b>：全场由若干方位扇区各自计算距离-深度切面构成（水平缓变假设），
每个方位的海底沿真实 GEBCO 地形取样。这是声呐预报的常规做法。</p>

<h2>3. 已实现的物理效应</h2>
<table><tr><th>效应</th><th>实现</th></tr>
<tr><td>声速折射</td><td>由 SSP 梯度 dc/dz 驱动 dp_z/dt = −(1/c)·dc/dz，正确复现声道轴、影区、会聚区</td></tr>
<tr><td>几何扩展</td><td>柱面 10log r / 球面 20log r，由射线管法向宽度 Δn 导出</td></tr>
<tr><td>海水吸收</td><td>Thorp(1967)：0.11f²/(1+f²) + 44f²/(4100+f²) + 2.75e−4f² + 0.003 dB/km（f 单位 kHz）</td></tr>
<tr><td>海面边界</td><td>压力释放面 R=−1（π 相移）+ Pierson-Moskowitz 风浪粗糙度 + Rayleigh 相干因子 exp(−2k_z²σ²)</td></tr>
<tr><td>海底边界</td><td>流体-流体界面压力反射系数 R=(m·sinθ−√(n²−cos²θ))/(m·sinθ+√(...))，含全内反射临界掠射角与相移；叠加底质吸收、反射损失底线与粗糙散射</td></tr>
<tr><td>多途</td><td>海面—海底多次反射形成到达结构，输出时延-幅度-相位</td></tr>
<tr><td>叠加</td><td>相干（复数叠加保留相位，阵列必需）/ 非相干（能量叠加）开关</td></tr></table>

<h2>4. 信号级仿真链路</h2>
<pre>发射波形 s(t): CW / LFM / HFM / BPSK / 爆炸 / 宽带噪声+线谱（实时合成）
        ↓
信道 H(f) = Σ_n A_n·exp[−i2πfτ_n + iΦ_n]   （本征声线；其它模型为多频场采样）
        ↓
X(f) = S(f)·H(f)  →  IFFT  →  p_recv(t) = p_1m·x(t)
        ↓
FFT / PSD / 1/3 倍频程 / STFT / 多途到达结构 / CBF 波束形成</pre>
<p>声源级 SL 单位 dB re 1 μPa·m，p_1m = 1 μPa × 10^(SL/20)。所有频谱与波形均由真实合成信号计算，
<b>不是人工预设模板</b>。阵列通道按各本征声线到达角施加阵元时延，再做常规波束形成 CBF
（心形阵元按波达方向与阵轴向夹角加权）；发射指向性 D(az) 计入 SPL 显示与到达幅度（V5.8）。
连续噪声源的辐射谱以「中心频率 ± 带宽/2」带通成型（V5.8），不再是与中心频率无关的低通噪声。
<b>多源信号叠加（V6.1）</b>：多个启用声源时，每个接收站的时域波形 / FFT 频谱 / PSD / STFT /
多途到达结构 / 阵列 CBF 方位谱均为<b>全部启用源在其位置处的真实叠加</b>——各源按自身声源级
定相对权重、各自以自己位置为圆心取样海底与底质，逐源经信道后时域求和（信道线性，叠加物理精确），
接收自噪声只加一次；无本征声线（影区）的源贡献为零且不干扰谱分析窗。
<b>使用噪声谱编辑器（V6.0）绑定谱后</b>：发射波形按编辑谱在 FFT 域成形（连续谱节点分段线性 + 线谱，
线谱 / 连续谱功率比与谱定义严格一致，经能量守恒审计），总声源级 SL 由谱积分
SL = 10·log10(∫10^(PSD/10)df + Σ10^(L/10)) 自动计算并在面板锁定。
全场计算频率与主声源中心频率双向同步（V5.8）——改任一处、另一处跟随，杜绝「改了频率、
TL 场不变」的参数断链。</p>

<h2>5. 声呐方程</h2>
<pre>被动：SL − TL − NL + DI ≥ DT      （潜艇噪声侦察）
主动：SL − 2TL + TS − NL + DI ≥ DT
SNR = 信号级 − (NL − DI)；SNR ≥ DT 判为可探测</pre>
<p>分区：✅ 可探测（SNR ≥ DT）、⚠️ 临界（DT−6 ≤ SNR &lt; DT）、❌ 不可探测（影区 / 衰减过大）。
DT 支持拖动实时重绘；多接收站按互易性以各站 TL 场给出联合警戒区。</p>

<h2>6. 参数释义与单位</h2>
<table><tr><th>参数</th><th>单位</th><th>说明</th></tr>
<tr><td>SL 声源级</td><td>dB re 1 μPa·m</td><td>距声源 1 m 处的声压级</td></tr>
<tr><td>TL 传播损失</td><td>dB</td><td>−20log₁₀|p(r)/p(1m)|</td></tr>
<tr><td>NL 噪声级</td><td>dB re 1 μPa</td><td>接收自噪声 + 环境噪声</td></tr>
<tr><td>DI 指向性指数 / AG 阵列增益</td><td>dB</td><td>由阵元数、间距与波长自动估算；接收面板人工设定 AG（&gt;0）时优先采用（V5.8）</td></tr>
<tr><td>DT 检测阈</td><td>dB</td><td>与虚警概率 Pfa 相关——Pfa 经 Albersheim 检测理论换算为有效检测阈，真实参与探测分区（V5.8）</td></tr>
<tr><td>TS 目标强度</td><td>dB</td><td>主动声呐目标反射强度</td></tr>
<tr><td>掠射角</td><td>°</td><td>声线与界面夹角（非与法线夹角）</td></tr>
<tr><td>SSP</td><td>m/s</td><td>声速剖面，由 Mackenzie(1981) 由 T/S/D 换算</td></tr></table>
<p>坐标约定：X 东向、Y 北向、<b>Z 深度向下为正</b>；长度 m / km，速度 m/s，航速 kn，频率 Hz。</p>

<h2>7. 11 个标准测试算例</h2>
${EX.list.map(e => `<h3>${e.name}</h3><p><b>目的</b>：${e.purpose}</p><p><b>物理配置</b>：${e.physics}</p><p><b>预期结果</b>：${e.expect}</p>`).join('')}

<h2>8. 性能与工程约束</h2>
<p>计算采用<b>主线程分片异步</b>调度（每个方位切面为一个 chunk，chunk 间让出事件循环），
保证长时间计算时进度显示可刷新、可随时终止、页面不卡死；四种传播模型均完整支持。
提供低 / 中 / 高三档网格精度（<code>OAS.Compute.performanceHint</code> 给出当前档位的网格与声线规模）。
V6.3 已删除从未接通的 WebWorker 预留通道，调度层只保留这一条真实路径。</p>
<p>远距离、高精度、大量阵元的精细计算耗时较长，建议先用低精度档位预览，再提高精度复核。</p>

<h2>9. 界面布局与主题</h2>
<p><b>双主题（默认暗色）</b>：顶栏右侧「☀ 亮色 / ☾ 暗色」分段开关可在两套完整配色间切换，
界面、二维图表（坐标轴 / 网格 / 曲线 / 地图海陆配色 / 掩膜斜纹）与三维场景（背景 / 雾 /
网格线 / 地形色调 / 海面透明度）同步切换，选择保存在浏览器本地，下次启动自动恢复。</p>
<p><b>标题栏（V5.2 精简）</b>：左侧为大号橙色版本号徽标（当前 V6.0），
<b>橙色主宣传语「老海出手必是精品，更多免费软件关注海疆智造公众抖音号，加老海微信索取」
与系统名同行、同一水平中线</b>（过宽时自动跑马灯滚动）；
顶栏只保留<b>「新建 / 保存方案 / 加载方案 / 标准算例 / 亮暗主题」</b>五组方案类按钮（V5.6 起「方案对比」已删除）；
点「新建」会<b>先弹窗挽留</b>——可选「保存方案并新建 / 不保存直接新建 / 取消」，防误点清空当前方案；
V5.2 起<b>「▶ 运行仿真 / ■ 终止计算 / 操作日志 / 帮助文档」四个高频按钮下移到左侧面板正下方的
左下角按钮区，两排两列</b>，贴近操作动线；「离线 GEBCO / 就绪 / 未命名项目」徽标 V5.1 已删除；
<b>左栏参数选项按类型动态显隐（V5.8）</b>——声源单元设置中「脉宽 / PRI / 信号形式」只在脉冲主动声源时出现、
「线谱相对级 / 线谱频率」只在连续噪声源时出现，「扇面宽度 / 指向倾斜」只在扇形（自定义）指向性时出现；
接收单元设置中「阵列几何与姿态 / 阵列增益 AG」只在阵列类接收端出现（单点监测接收机不显示阵列参数）；
<b>声源面板重构（V6.0）</b>——「分类 + 声源类型 + 新增声源」两级选择删除，改为「从声源库添加声源」
直添下拉（每个声源右侧带「＋ 新增」，排序：水下平台 → 水面舰船 → 人工声呐 → 生物声源 → 自定义声源，
同一声源可多次添加）；声源列表行内<b>●/○ 启用停用</b>（停用与删除的声源不进入仿真）、× 删除；
<b>参数表只在列表中选中某个声源后才出现</b>（再次点击已选行取消选中、下方收起）。
<b>噪声谱编辑器（V6.0）</b>——连续谱声源点击「噪声谱编辑器」弹出谱编辑版面：log f 轴连续谱
分段线性曲线<b>拖拽节点 / 整段抬升压低</b>、双击增删；线谱 ◆ 拖拽调声级；右侧实时显示
<b>总声源级 SL、连续谱 / 线谱总级、线谱功率占比、任意频段声级</b>；「螺旋桨（轴频+叶频谐波）/ 主机柴油机
（发火频率）/ 汽轮机减速齿轮（啮合频率）/ 辅机泵（叶频）」物理模板按转速、叶数、缸数、齿数一键生成线谱族；
应用后谱绑定声源、SL 由谱积分锁定、发射波形按谱成形。
<b>接收/声源面板精简（V6.2）</b>——声源面板删除「复制此声源 / 应用参数修改 / 批量导入 CSV / 导出 CSV / 加载潜艇辐射噪声模板」五个按钮，接收面板删除「批量导入 CSV / 导出 CSV / 应用参数修改 / 计算 CBF 方位谱」四个按钮：参数一改即写入模型（键入防抖 400 ms、失焦立即生效），无需确认按钮；CBF 方位谱统一在「信号处理设置 · 分析工具箱」出图。接收面板改为与声源面板同一套交互：「从接收单元库添加接收单元 ▾」直添下拉（每行右侧「＋ 新增」，排序 监测点 → 拖曳阵 → 平台阵 → 海底固定阵 → 小型阵，共 11 项），「接收站列表」改名「接收单元列表」，<b>点中某个接收单元才展开其参数表</b>，不点则只有占位说明。同类型多个单元（声源 / 接收单元）自动编号——潜艇1 / 潜艇2、单点监测接收机1 / 2，删除后序号自动重排，自定义名称不参与编号。
<b>多源叠加可视化（V6.2）</b>——多个声源同时仿真时，接收端波形是所有源在时域的直接相加：时域波形图同时画出「各源单独到达的波形（细彩线）+ 合成总波形（粗线）」，频谱图同时画出「分源谱（虚细线）+ 合成总谱（粗线）」，「信号处理设置」下方给出<b>各声源贡献表</b>（距离 / 首发时延 / 到达条数 / 该源自身接收级，色点与曲线同色），强弱源差几十 dB 也能逐源看清；多个接收单元各自独立出一路结果。而声场分析板块「单声源」模式显示的仍是<b>所选那一个声源</b>的辐射声场，不会被多源合成覆盖。
计算进行中「▶ 运行仿真」按钮转为「⏳ 计算中…」并暂时禁用，「■ 终止计算」同时亮起）。</p>
<p><b>单页大版面</b>：主工作区上段为<b>单页大版面</b>，中央<b>一次只显示一个板块</b>
（世界地图（选定仿真区域）· 三维地形（选择发射接收）· 声场分析（声场切面声线轨迹）· 海洋环境（查看全球海洋环境）），由版面顶部的<b>四个切换按钮</b>
（或快捷键 Alt+1 / 2 / 3 / 4）选择，被选中的板块<b>独占整个中央版面</b>；
下段为<b>同宽绘图区</b>（声场切面 / 波形 / 频谱等 8 类）。
中间横向分隔条可<b>上下拖拽</b>（0.42–0.86），默认 0.72 : 0.28，<b>双击恢复默认</b>。
运行仿真完成后自动切到声场分析板块；在世界地图按「✔ 确认仿真区域」后自动切到三维地形板块。
世界地图为<b>等经纬度 1:1 投影</b>（1° 经差与 1° 纬差像素相等，地理形状不拉伸），
放大到任意视野（全球 ~ 0.02°）海岸线均按视窗精确裁剪，不产生杂线与碎片。</p>
<p><b>海洋环境（查看全球海洋环境）· V5.0 新板块 · V5.3 精简交互</b>：离线内置 <b>WOA23</b> 温盐气候态
（1° 网格 × 57 层 × 12 月）与 <b>GODAS</b> 表层流（1° × 12 月），提供十大环境要素——
海表温度 SST / 海表盐度 SSS / 混合层深度 MLD / 0–300 m 平均温度 / 表层声速 c₀ /
声道轴深度（SOFAR）/ 温跃层深度 / 表层流速 / 相对涡度 / 涡动能 EKE。
两种展示方式：<b>填色等值图</b>（栅格云图 + Marching Squares 等值线 + 海岸线，陆地自动底衬）、
<b>矢量箭头图</b>（表层环流场，切换时自动补载当月流场）。
分布图支持<b>滚轮缩放</b>（以光标为中心）、<b>拖动平移</b>、<b>双击复位</b>，
悬停 HUD 显示光标处经纬度与要素值（精确到 0.01°），<b>单击取点</b>联动右侧卡片；
月份滑条切换 12 个月气候态，<b>▶ 播放</b>逐帧观看季节演变；点击全球图<b>取点</b>联动右侧
「垂向剖面」（T + 声速双曲线，V5.6 顶部加双色图例：<b>红线 = 温度（左轴）、蓝线 = 声速（右轴）</b>，
250 m 网格 + 深度刻度，纵坐标刻度完整显示）与「12 月时间序列」（季节折线，
月网格 + 数值刻度，全年数据后台自动补载）；
已确认仿真区域时地图叠加<b>黄色区域框</b>，「定位仿真海域」一键取点到区域中心。
色带区间按行业习惯截取（超出部分饱和着色，鼠标读数仍为真值）。</p>
<p><b>界面说明的查看方式（V3.2）</b>：左侧 8 个设置面板不再放常驻说明文字——各小节标题右侧的
「<b>ⓘ</b>」角标承载全部说明，<b>鼠标悬停即弹出浮窗、移开即消失</b>；参数标签 / 输入框的悬停提示同一样式。
打开软件默认载入「<b>东沙群岛附近陆坡</b>」海域，默认声源为<b>常规潜艇</b>（区域中心偏西 1/3）、
默认接收为<b>单点监测接收机</b>（区域中心偏东 1/3），全部参数可改；
<b>框选确认新区域后声源 / 接收自动重布放到新区西 / 东 1/3</b>（V4.0，不再挤在旧角点）。</p>
<p><b>世界地图（选定仿真区域）· V3.1 重做的交互</b>：进入软件<b>默认显示整幅世界地图</b>，
处于<b>「🖐 漫游」模式</b>——左键拖动平移、滚轮缩放（以鼠标为中心）；<b>地球是圆的</b>：
地图左右滑到边沿会无缝环绕接续（向右滑过太平洋即出现美洲），上下滑到南北极（±85°）即停。
要圈选海域，先点工具条「<b>▭ 框选</b>」进入选择模式，拖出矩形框后点
「<b>✔ 确认仿真区域</b>」，确认后自动回到手掌漫游模式。「＋ / −」缩放、「全球」一键回全球、
「定位所选」跳到仿真区域。红框即当前区域（V5.5 起经纬度四至与确认 / 清除按钮收进板块顶部工具行，地图画面无遮挡，区域范围与最大水深见左栏「当前区域信息」与底部状态栏）；
确认后声源、接收端自动收回区域内，地图自动定位到新海域。
启动性能（V3.1）：地形 42 MB 精细库与 8.3 MB 海岸线精细环全部改为按需分卷懒加载，
首屏只解析索引与 1:110m 粗环，<b>地图首帧 ~0.7 s</b>（V3.0 约 3.4 s），
单帧地图重绘 ~2–5 ms（V3.0 约 215 ms），漫游全程 60 fps。</p>
<p><b>三维地形（选择发射接收）· 声源/接收布放</b>：声源与接收端均以<b>象形模型</b>显示
（潜艇 / 水面舰 / AUV / ROV / 潜标 / 换能器 / 拖曳线列阵 / 面阵 / 圆柱阵 / 水听器等），
模型固定屏幕尺寸、不随地形缩放变化；提供<b>「俯视 / 正视 / 侧视 / 复位」四个标准视角</b>、
透视投影（V5.6 起固定透视，正交投影选项已删除）与垂直拉伸。<b>垂直拉伸 V3.1 起默认「自动」</b>：按所选区域的最大水深与
区域尺寸自动配置（使三维地形长宽高比例协调，水平最大边 ≈ 高度的 3~4 倍），换区域自动重算；
也可用「深度 ×」滑条手动调整后点「自动」恢复。
<b>鼠标操作（V5.1 起画面内不再常驻提示，统一在本帮助查看）</b>：
<b>左键拖拽旋转 · 右键平移 · 滚轮缩放</b>；<b>拖动模型 = 平移声源 / 接收（Alt+拖动 = 升降深度）</b>；
<b>Shift+左键放置标记</b>；「测距」开启后在海面依次点击测点，双击清除。
选中对象后可直接<b>拖动模型布放</b>（Alt+拖动升降深度），
经纬度 / 深度参数实时随动；拖动严格限制在仿真区域内，越界自动夹紧。
<b>删除（V3.1 新增）</b>：声源 / 接收单元列表每项带行内「×」按钮可删任意一个（可删到 0 个）；
在三维地形中<b>点选模型后按 Delete 键</b>即删，列表中点选后按 Delete 同样生效。
<b>海底图与精细网格（V5.2 新增，V5.6 均为可选择项）</b>：工具条「<b>海底图</b>」按钮显示 / 隐藏
彩色海底地形面；「<b>网格</b>」按钮在海底地形上叠加
<b>沿 GEBCO 高程网格铺贴的经纬网线</b>——每条网格线逐点跟随真实海底起伏（不是平面网格），
海山、陆坡、海沟的细节被网线勾出，地形显得更精细（V5.6 网格密度已加密 3 倍：DEM 网格 96→288、
网线约 170 条/方向）；再次点击关闭。<b>隐藏「海底图」+ 打开「网格」= 线框地形</b>，
只看地形骨架不看色块；两按钮均与声场分析板块的同名按钮<b>共用同一开关</b>，一处切换两处同步。</p>
<p><b>声场分析（声场切面声线轨迹）</b>：顶部工具条（V5.2 起<b>单行排布</b>——切面控制条与
「旋转 / 选择 / 平移」鼠标模式<b>并入同一行</b>，主体画面相应增高）左侧为
<b>「旋转 / 选择 / 平移」三种鼠标模式</b>与切面控制条（模式 / 声源 / 方位 / 平移 / 垂直·水平）；
右侧工具条提供<b>声场量下拉、「声线」与「模型对比」开关、「海底图」「网格」海底地形开关</b>及
<b>「俯视 / 正视 / 侧视 / 复位」四个标准视角、「测距」与「✕ 清除测距点」、「⤓ 导出当前视图 PNG」</b>。
<b>选择</b>在海面上点击拾取切面基准点，<b>平移</b>沿法向任意移动切面。
<b>鼠标操作（V5.1 起画面内不再常驻提示，统一在本帮助查看）</b>：
<b>左键拖拽旋转 · 右键平移 · 滚轮缩放</b>；「测距」开启后在海面依次点击测点，双击清除。
切面方位按 <b>1° 步进全向可选</b>（下拉框 000–359° 直选任意方位 + 滑块连续扫掠；V5.2 起
1° 微调与 90° 粗调四个小按钮已并入下拉 / 滑块，功能不减少、版面更紧凑）；
<b>「回源」（V5.2 修复）</b>：一键把切面放回<b>严格过声源</b>——垂直切面把法向偏移归零，
水平切面直接跳到声源深度（该水平面必然穿过声源）；旧版按「回源」会把切面镜像到声源另一侧，
声场分布对不上声源位置，已修正。
<b>切面始终贯穿整个仿真区域</b>——几何上把「基准点 + 方位」直线与区域矩形求交，
两端点严格落在区域边界上；平移到边界后再推会被拦下。
切面模式（单声源 TL / 多声源合成 SPL）、方位、区内范围与下方「声场切面」标签<b>实时联动</b>；
在下方剖面图上移动鼠标，声场分析板块中出现黄色光标球指示当前读数点的三维位置。
垂直 / 水平切面可一键切换（V2.4：水平分布只在三维核心视图显示，为区域平面热力图、
深度可调，且<b>被海底遮蔽处不显示声场颜色</b>；下栏声场切面图恒为垂直纵切面，画面比例不失真）。</p>
<p><b>声场显示量与声线叠加（V4.0）</b>：工具条「显示量」下拉一键切换
<b>传播损失 TL (dB)</b> / <b>声压级 SPL (dB re 1μPa) = 声源级 − TL</b>（同一颜色同一 TL，只平移刻度，
SPL 直接读"接收点有多响"）；「<b>声线</b>」按钮在切面热力图上<b>叠加本方位声线束</b>
（与切面方位同步，单声源且切面过源时显示），焦散与会聚区一目了然；
三维视图右侧常驻<b>颜色条</b>，标注当前显示量全称与上下限。
<b>垂直切面下缘贴真实地形</b>：逐列采样海底深度构建 128 段条带网格（海面直线 + 海底曲线），
纹理纵向按各列水深压缩，不再是矩形切面。</p>
<p><b>信号图框选放大（V4.0）</b>：时域波形 / 频谱·PSD / 多途到达图中<b>按住左键拖出矩形</b>
松开即放大到该窗口（纵向也框选时 Y 轴同步放大，可逐级放大）；
<b>双击图形</b>或点「⤢ 复位」恢复完整轴，各图放大状态独立保存。</p>
<p><b>计算流程：先全区域仿真，切面仅作观察（V2.1 明确并强化）</b>：
「▶ 运行仿真」（左下角按钮区）执行<b>信号级精细计算</b>（V5.2 起为唯一计算模式——
原「场级快速计算」仅出 TL 分布、不出波形，已删除）：先对<b>整个仿真区域</b>按 nAz 个方位
（低/中/高精度 = 12 / 24 / 36 个）逐一完成声场计算，
<b>每个方位使用沿该方位的真实 GEBCO 海底剖面</b>（区域内其他方向上的海山 / 海沟均参与各自方位的计算）；
垂直切面、水平切面与多声源合成 SPL 都只是<b>从这份全区域声场中按地理位置取样显示</b>——
切面上每个点的值取自「该点相对声源方位」上已算好的场，<b>而不是在切面平面内单独重算</b>。
因此旋转 / 平移切面不触发重新仿真，且平移后的切面各列对应不同方位的真实地形与声场；
切面方位角落在两个计算方位之间时按<b>声功率插值</b>平滑过渡（恰在计算方位上时为精确值）；
三维声线与切面方位同步，始终显示与切面最接近方位上的声线扇。</p>
<p><b>切面显示规则（物理约束）</b>：① 切面、剖面图均<b>严格限制在仿真区域内</b>，区域外不显示；
② 剖面图与三维切面均<b>绘出真实 GEBCO 海底地形线</b>，<b>海底以下按沉积层底色填充并加斜纹</b>，
不显示任何声场颜色（海底以下不是水体）；③ 超出声场计算距离的部分<b>不做外推</b>、显示为无数据；
④ 陆地格点不参与显示；⑤ <b>水平深度层声场只显示海水部分</b>——目标深度在海底之下的区域
（浅滩 / 岛礁 / 陆地）一律无色透明，探测覆盖图同样按此规则灰化（V2.4）。</p>
<p><b>绘图可读性</b>：坐标刻度按 1/2/2.5/5×10<sup>k</sup> 整齐步长生成并按像素宽度自动稀疏；
边距由刻度文字宽度反算；标注文字带底色光晕；字号 11.5–13px 随画布自适应。
辅助视图 A / B 点击绘图标签条右侧按钮弹出为可拖动浮动窗口（带 PNG 导出）。</p>
<p><b>离线水深数据库（三层架构 · V3.1 分卷懒加载）</b>：内置 <b>136 个命名海域</b>的 GEBCO_2026
<b>15″ 原始精度</b>真实水深网格（按海区分成 10 个数据分卷 <code>data/gebco-fine-g00..g09.js</code>，
启动只载 74 KB 索引，圈选到哪片海区自动补载对应分卷），
外加<b>亚太全境 30″ 全覆盖层</b>（60°E–180°E / 55°S–65°N，纬度分卷按需自动加载）与
<b>全球 1′ 基线层</b>（任意海区离线兜底）
（覆盖中国近海、东南亚、西太平洋岛弧与深海、日本海—鄂霍次克海、北太平洋、
大洋洲与南太平洋、南亚与印度洋），每个网格点均为原始测点最近邻抽点，<b>未插值、未编造</b>；
（zlib 压缩 + base64 Int16，pako 按需解码；大分卷只解码圈选窗口）；
原始全网格 netCDF（SHA256 见数据库 meta）保存在工作区缓存，溯源抽验点内置于数据库索引。
左侧面板可按海区分组 / 关键词筛选样本；圈选超出覆盖范围时给出相邻可用海域提示，
也可导入自备 GEBCO .asc / CSV。</p>
<p><b>计算范围自适应（V3.1 新增）</b>：声源距区域边界的最远距离超过「最大距离」设置时，
系统自动按<b>保持距离采样间隔不变、增加距离点数</b>的方式扩展计算范围（上限 4000 点），
保证声场铺满整个仿真区域——修改声源 / 监测点位置后再仿真，参数严格按新位置生效，
不再出现"只算一小块"的情况；仿真参数面板的「固定计算范围」开关可关闭此行为。</p>

<h2>10. 功能自检</h2>
<p>「仿真参数设置」标签提供一键物理自检，核验：等声速自由场几何扩展（柱面 10log₁₀r / 球面 20log₁₀r）、
SSP 驱动声线弯曲、Thorp 吸收频率依赖、海底反射掠射角依赖与临界角、被动声呐方程单调性与探测翻转、
Munk 声道声线束缚、信号级合成的非零多途输出。</p>

<h2>11. 交付物与目录</h2>
<table><tr><th>路径</th><th>说明</th></tr>
<tr><td><code>index.html</code></td><td>主程序，双击即可运行</td></tr>
<tr><td><code>docs/使用手册.md</code></td><td>完整使用手册（界面/物理模型/算例/FAQ）</td></tr>
<tr><td><code>docs/screenshots/</code></td><td>实机场景截图（世界地图 / 三维地形 / 声场分析切面 / 切面平移 / 多声源合成 / 水平切面 / 时域波形 / 地图放大检查）</td></tr>
<tr><td><code>examples/*.json</code></td><td>11 个标准测试算例的可加载方案（也可由顶栏「标准算例」直接载入）</td></tr>
<tr><td><code>examples/README.md</code></td><td>算例配置、理论预期与实算参考值</td></tr>
<tr><td><code>tools/selfcheck.js</code></td><td>命令行物理自检（<code>node tools/selfcheck.js</code>）</td></tr>
<tr><td><code>tools/make-examples.js</code></td><td>重新生成算例与参考值</td></tr>
<tr><td><code>tools/make-smoke.js</code></td><td>生成浏览器冒烟测试页（83 步断言）</td></tr>
<tr><td><code>tools/make-check.js</code></td><td>生成结构 / 尺寸自检页（布局与标题栏对齐）</td></tr>
<tr><td><code>tools/make-probe.js</code></td><td>生成切面几何数值探针页（区域裁剪 / 平移守卫）</td></tr>
<tr><td><code>tools/make-shot.js</code></td><td>生成实机截图场景页（?shot=1..10）</td></tr>
<tr><td><code>data/gebco-fine.js</code></td><td>离线水深数据库 · 精细层索引（136 个命名海域元数据 + 溯源记录，74 KB；数据在分卷中）</td></tr>
<tr><td><code>data/gebco-fine-g00..g09.js</code></td><td>精细层数据分卷（15″ 原始精度，按海区 10 卷，圈选时懒加载）</td></tr>
<tr><td><code>data/gebco-apac-b00..b11.js</code></td><td>亚太全覆盖层（30″，12 个纬度分卷，按需懒加载）</td></tr>
<tr><td><code>data/gebco-global.js</code></td><td>全球基线层（1′，按需懒加载）</td></tr>
<tr><td><code>data/coastline.js</code> / <code>data/coastline-fine.js</code></td><td>海岸线：1:110m 粗环（启动即载，67 KB）+ 1:10m 精细环（8.2 MB，缩放 ≤30° 时懒加载）</td></tr>
<tr><td><code>tools/build-gebco-db.py</code></td><td>从全网格 netCDF 重建三层离线数据库（<code>python tools/build-gebco-db.py</code>）</td></tr>
<tr><td><code>tools/build-coastline.py</code></td><td>重建 1:10m 海岸线（<code>python tools/build-coastline.py</code>）</td></tr>
<tr><td><code>tools/split-fine.js</code> / <code>tools/split-coast.js</code></td><td>把 42 MB 精细水深库 / 8.3 MB 海岸线拆成懒加载分卷（V3.1 启动性能优化）</td></tr>
<tr><td><code>tools/probe-perf.js</code></td><td>启动性能探针（首屏耗时 / 地图单帧重绘耗时）</td></tr></table>
`;

  /* ==================================================================== 自检 */
  const SC = {};
  function mkCfg(over) {
    const env = E.defaultEnv();
    Object.assign(env, over.env || {});
    if (over.profile) E.applyTemplate(env, over.profile.key, over.profile.opts || {});
    const c = P.defaultConfig();
    Object.assign(c, { model: 'ray', freq: 1000, srcDepth: 50, maxRange: 20000, zMax: 3000,
      nRange: 80, nDepth: 60, nAngles: 180, angleSpanDeg: 20, dt: 0.03, env, coherence: true,
      spreading: 'cylindrical', nAzimuth: 1, maxBounces: 40 }, over.cfg || {});
    return c;
  }
  function flatBathy(d) { return () => d; }
  function traceEnd(cfg, phi0, bathy, typeFn) {
    const rg = U.linspace(0, cfg.maxRange, 60);
    const ray = P.traceRay(cfg, phi0, bathy, typeFn, { rGrid: rg });
    return { z: ray.z[59], turns: ray.turns, nB: ray.nB[59], nS: ray.nS[59] };
  }

  SC.run = function () {
    const out = [];
    const add = (name, pass, detail, expect) => out.push({ name, pass, detail, expect });
    try {
      // ① 等声速自由场柱面扩展（本征声线幅度）
      const c1 = mkCfg({ profile: { key: 'isothermal', opts: { zMax: 3000, nz: 61 } },
        cfg: { maxRange: 20000, srcDepth: 1500, zMax: 3000, nDepth: 300, angleSpanDeg: 12, nAngles: 240, dt: 0.03 },
        env: { surfaceCalm: true, windSpeed: 0, bottomType: 'clay', absorptionFactor: 0 } });
      const rg = U.linspace(0, c1.maxRange, c1.nRange);
      const fan = P.buildRayFan(c1, flatBathy(3000), null, rg);
      const tlAt = (cc, R) => {
        const a = P.eigenrays(cc, fan, R, 1500);
        return { n: a.length, tl: a.length ? -20 * Math.log10(a[0].amp) : NaN };
      };
      const r10 = tlAt(c1, 10000), r2 = tlAt(c1, 2000);
      const cSph = Object.assign({}, c1, { spreading: 'spherical' });
      const rS = tlAt(cSph, 10000);
      const expectTL = 10 * Math.log10(10000);          // 柱面：40.00 dB
      const expectDif = 10 * Math.log10(10000 / 2000);  // 柱面距离依赖：6.99 dB
      const expectSph = 20 * Math.log10(10000);         // 球面：80.00 dB
      const okCyl = r10.n >= 1 && Math.abs(r10.tl - expectTL) < 2;
      const okDif = Math.abs((r10.tl - r2.tl) - expectDif) < 2;
      const okSph = rS.n >= 1 && Math.abs(rS.tl - expectSph) < 2;
      add('等声速自由场几何扩展 TL = 10log₁₀r（柱面）/ 20log₁₀r（球面）',
        okCyl && okDif && okSph,
        'R=10 km：柱面 TL=' + U.fmt(r10.tl, 2) + ' dB（理论 ' + U.fmt(expectTL, 2) +
        '），球面 TL=' + U.fmt(rS.tl, 2) + ' dB（理论 ' + U.fmt(expectSph, 2) +
        '）；R=2→10 km 增量 ' + U.fmt(r10.tl - r2.tl, 2) + ' dB（理论 ' + U.fmt(expectDif, 2) + '）',
        '柱面扩展幅度 ∝1/√r（TL=10log₁₀r），球面 ∝1/r（TL=20log₁₀r），容差 ±2 dB');
    } catch (e) { add('等声速自由场柱面扩展', false, String(e.message || e), '—'); }

    try {
      // ② SSP 梯度驱动声线弯曲
      const mk = key => mkCfg({ profile: { key, opts: { zMax: 3000, nz: 121 } },
        cfg: { maxRange: 12000, srcDepth: 1500, zMax: 3000, angleSpanDeg: 20 },
        env: { surfaceCalm: true, windSpeed: 0, absorptionFactor: 0 } });
      const zn = traceEnd(mk('negative'), 0.02, flatBathy(3000), null).z;
      const zp = traceEnd(mk('positive'), 0.02, flatBathy(3000), null).z;
      const zi = traceEnd(mk('isothermal'), 0.02, flatBathy(3000), null).z;
      add('声速剖面驱动声线弯曲方向',
        zn > zi + 20 && zp < zi - 5,
        '12 km 处深度：负梯度 ' + U.fmt(zn, 1) + ' m / 等声速 ' + U.fmt(zi, 1) + ' m / 正梯度 ' + U.fmt(zp, 1) + ' m',
        '负梯度声线向下弯（z 增大），正梯度向上弯（z 减小），等声速保持直线');
    } catch (e) { add('声速剖面驱动声线弯曲方向', false, String(e.message || e), '—'); }

    try {
      // ③ Thorp 吸收
      const a1 = E.thorpDBperKm(1000), a10 = E.thorpDBperKm(10000), a100 = E.thorpDBperKm(100000);
      const analytic = 0.11 * 1 / 2 + 44 / 4101 + 2.75e-4 + 0.003;
      add('Thorp 吸收公式与频率依赖',
        Math.abs(a1 - analytic) < 1e-9 && a10 > a1 && a100 > a10,
        'α(1k)=' + U.fmt(a1, 4) + ', α(10k)=' + U.fmt(a10, 4) + ', α(100k)=' + U.fmt(a100, 3) + ' dB/km',
        'α(1 kHz) 解析值 ' + U.fmt(analytic, 4) + ' dB/km，且随频率单调增大');
    } catch (e) { add('Thorp 吸收公式与频率依赖', false, String(e.message || e), '—'); }

    try {
      // ④ 海底反射损失随掠射角变化 + 全内反射临界角
      const env = E.defaultEnv();
      env.ssp = [{ z: 0, c: 1500 }, { z: 5000, c: 1500 }];
      env.bottomType = 'sand'; env.bottomDepth = 1000; env.absorptionFactor = 0;
      const lo = E.bottomReflection(U.deg2rad(2), 1000, env, 'sand');
      const hi = E.bottomReflection(U.deg2rad(55), 1000, env, 'sand');
      add('海底反射损失随掠射角变化（含临界角）',
        hi.lossDB > lo.lossDB + 2 && lo.criticalDeg > 0,
        '砂底：θ=2° 损失 ' + U.fmt(lo.lossDB, 2) + ' dB / θ=55° 损失 ' + U.fmt(hi.lossDB, 2) +
        ' dB，临界掠射角 ' + U.fmt(lo.criticalDeg, 1) + '°',
        '小掠射角近全反射（损失小），大掠射角透射损失大；存在全内反射临界角');
    } catch (e) { add('海底反射损失随掠射角变化', false, String(e.message || e), '—'); }

    try {
      // ⑤ 被动声呐方程单调性：SL−TL−NL+DI−DT 随 DT 单调下降并翻转探测结论；随 SL 上升
      const base = { mode: 'passive', sl: 145, tl: 80, nl: 62, di: 10, dt: 6 };
      const eq0 = OAS.Sonar.equation(base);
      const snr0 = eq0.snr;                       // SNR = SL−TL−NL+DI = 13 dB
      const sweep = [6, 8, 10, 12, 14, 16, 20].map(dt => OAS.Sonar.equation(Object.assign({}, base, { dt })));
      let mono = true;
      for (let i = 1; i < sweep.length; i++) if (sweep[i].excess >= sweep[i - 1].excess) mono = false;
      const flipIdx = sweep.findIndex(e => !e.detect);            // 首个不可探测的 DT
      const flipOk = flipIdx > 0 && sweep[flipIdx - 1].detect &&
        Math.abs(sweep[flipIdx].dt - snr0) <= 2 && sweep[sweep.length - 1].excess < 0;
      const eqSL = OAS.Sonar.equation(Object.assign({}, base, { sl: 160 }));
      const eqTL = OAS.Sonar.equation(Object.assign({}, base, { tl: 95 }));
      add('被动声呐方程 SL−TL−NL+DI ≥ DT 单调性与探测翻转',
        eq0.excess > 0 && mono && flipOk && eqSL.excess > eq0.excess && eqTL.excess < eq0.excess,
        'SNR(基准)=' + U.fmt(snr0, 1) + ' dB；DT 扫描裕量 ' + sweep.map(e => U.fmt(e.excess, 1)).join('/') +
        ' dB；DT=' + (flipIdx >= 0 ? sweep[flipIdx].dt : '—') + ' dB 起转为不可探测（SNR=' +
        U.fmt(snr0, 1) + '）；SL=160 时 ' + U.fmt(eqSL.excess, 1) + ' dB，TL=95 时 ' + U.fmt(eqTL.excess, 1) + ' dB',
        '裕量随 DT 单调下降并在 DT>SNR 处翻转为不可探测；SL↑ 裕量↑，TL↑ 裕量↓');
    } catch (e) { add('被动声呐方程单调性', false, String(e.message || e), '—'); }

    try {
      // ⑥ Munk 深海声道对声线的束缚（声道轴附近不触界面、多次折返）
      const cm = mkCfg({ profile: { key: 'munk', opts: { zMax: 5000, nz: 201, axis: 1000 } },
        cfg: { maxRange: 60000, srcDepth: 1000, zMax: 5000, dt: 0.04, maxBounces: 200 },
        env: { surfaceCalm: true, windSpeed: 0, absorptionFactor: 0, bottomType: 'clay' } });
      const r = traceEnd(cm, 0.03, flatBathy(5000), null);
      add('Munk 深海声道束缚声线（会聚区物理基础）',
        r.turns >= 1 && r.nB === 0 && r.nS === 0,
        '60 km 处：折射转向 ' + r.turns + ' 次，海底反射 ' + r.nB + ' 次，海面反射 ' + r.nS + ' 次，终点深度 ' + U.fmt(r.z, 0) + ' m',
        '声道轴附近发射的声线绕轴折返，不触及海面/海底，形成会聚区');
    } catch (e) { add('Munk 深海声道束缚声线', false, String(e.message || e), '—'); }

    try {
      // ⑦ 信号级合成：多途到达 + 非零波形 + 频谱
      const cs = mkCfg({ profile: { key: 'negative', opts: { zMax: 500, nz: 41 } },
        cfg: { maxRange: 8000, srcDepth: 30, zMax: 500, angleSpanDeg: 40, nAngles: 400 } });
      const rgs = U.linspace(0, cs.maxRange, cs.nRange);
      const fan2 = P.buildRayFan(cs, flatBathy(150), null, rgs);
      const arr2 = P.eigenrays(cs, fan2, 5000, 60);
      const src = S.create('sonar_lfm', { sl: 200, freq: 1000, bandwidth: 400, pulseWidth: 0.05 });
      const w = S.generateWaveform(src, 8000, 0.4);
      const ch = SG.channelFromArrivals(arr2, 8000, U.nextPow2(w.length), true);
      const sig = SG.synthesize(w, ch, src, { fs: 8000 });
      const an = SG.analyze(sig);
      let nonzero = 0; for (let i = 0; i < sig.signal.length; i++) if (Math.abs(sig.signal[i]) > 1e-12) nonzero++;
      add('信号级合成（真实多途卷积）',
        arr2.length >= 2 && nonzero > 100 && an.stft.mat.length > 0,
        '本征声线 ' + arr2.length + ' 条，非零样点 ' + nonzero + '，接收级 ' + U.fmt(an.levelDB, 1) + ' dB re 1μPa，STFT ' + an.stft.mat.length + ' 帧',
        '浅海多途 ≥2 条，输出非零时域波形与可分析时频图');
    } catch (e) { add('信号级合成', false, String(e.message || e), '—'); }

    return out;
  };
  SC.html = function (results) {
    const pass = results.filter(r => r.pass).length;
    return '<h2>物理功能自检报告</h2><p><b>' + pass + '/' + results.length + '</b> 项通过</p>' +
      '<table><tr><th>检查项</th><th>结果</th><th>实测 / 输出</th><th>理论预期</th></tr>' +
      results.map(r => '<tr><td>' + r.name + '</td><td style="color:' + (r.pass ? 'var(--ok)' : 'var(--danger)') + ';font-weight:bold">' +
        (r.pass ? '通过' : '未通过') + '</td><td>' + r.detail + '</td><td>' + r.expect + '</td></tr>').join('') +
      '</table><p class="mini">自检直接调用传播内核、环境模块与信号模块，不依赖界面渲染。</p>';
  };
  OAS.SelfCheck = SC;

})(window.OAS);
