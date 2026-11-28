/* ============================================================================
 * ui-panels.js —— 左侧控制面板（8 个标签页）
 * 所有输入框附单位与悬浮参数说明；参数 change 后写入 OAS.state 并触发 UI.A.onChange。
 * 面板只构建一次，refresh() 只同步参数值与重建动态列表，避免打断输入焦点。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util, E = OAS.Env, G = OAS.Geo, S = OAS.Source, AR = OAS.Array, P = OAS.Prop;
  const UI = OAS.UI = { st: null, A: {}, _rows: [], _lists: {}, _sel: { srcIdx: -1, rxIdx: -1 } };   // V7.4：默认不选中任何单元（不显示高亮环 / 坐标系，选中才出现）

  function state() { return UI.st || (UI.st = OAS.state); }
  function host(tab) { return document.getElementById('panel-' + tab); }
  /* V3.2：说明性文字不再常驻面板 —— 统一挂到小节标题右侧的「ⓘ」角标上，
   *       悬停弹浮窗、移开即消失（长段说明同时收录在「帮助文档」）。 */
  function addTip(el, html) {
    if (!el || !html) return el;
    const prev = el.getAttribute('data-tip');
    U.tip(el, prev ? prev + '<br>' + html : html);
    U.tipDot(el);
    return el;
  }
  function title(h, t, tip) {
    const el = U.el('h3', '', t);
    if (tip) addTip(el, tip);
    h.appendChild(el); return el;
  }
  function section(h, t, tip) {
    const el = U.el('h4', '', t);
    if (tip) addTip(el, tip);
    h.appendChild(el); return el;
  }
  /** 兼容旧调用：把说明挂到当前面板最近的标题上（不再渲染成常驻文字块） */
  function hint(h, t) {
    const hs = h.querySelectorAll('h4, h3');
    return addTip(hs.length ? hs[hs.length - 1] : null, t);
  }
  function setPath(o, path, v) {
    const ps = path.split('.'); let t = o;
    for (let i = 0; i < ps.length - 1; i++) t = t[ps[i]];
    t[ps[ps.length - 1]] = v;
  }
  function getPath(o, path) {
    const ps = path.split('.'); let t = o;
    for (const p of ps) { if (t === null || t === undefined) return undefined; t = t[p]; }
    return t;
  }
  function emit(k, v) { if (UI.A.onChange) UI.A.onChange(k, v); }
  /** V6.2：与绘图区一致的曲线配色（多源明细表的色点与频谱分源曲线同色）
   *  V6.4：统一走 Theme.srcColor —— 从 series[1] 起取色，series[0]==wave 色专留给合成总波形，
   *  时域波形 / 冲激响应 / 分源谱 / 本表色点四处处处同色且与总波形明显区分。 */
  function seriesColor(i) {
    if (OAS.Theme && OAS.Theme.srcColor) return OAS.Theme.srcColor(i);
    const ser = (OAS.Theme && OAS.Theme.tokens) ? OAS.Theme.tokens().series : ['#1b6ca8', '#c0392b', '#1e8449', '#8e44ad'];
    return ser[i % ser.length];
  }
  function row(h, spec) {
    const r = U.paramRow(spec); h.appendChild(r);
    UI._rows.push({ r, spec, path: spec.path });
    return r;
  }
  function btn(h, label, act, cls) {
    const b = U.el('button', 'btn ' + (cls || ''), label);
    b.onclick = () => { if (UI.A[act]) UI.A[act](b); else if (typeof act === 'function') act(b); };
    return b;
  }
  function btnRow(h, items) {
    const d = U.el('div', 'btn-row');
    for (const it of items) d.appendChild(typeof it === 'string' ? btn(h, it, it) : btn(h, it[0], it[1], it[2]));
    h.appendChild(d); return d;
  }
  function fileInput(accept, cb) {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.style.display = 'none';
    i.onchange = () => { const f = i.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => cb(rd.result, f.name); rd.readAsText(f); i.value = ''; };
    document.body.appendChild(i); i.click(); setTimeout(() => document.body.removeChild(i), 1000);
  }
  UI.fileInput = fileInput;

  function P_(path, label, unit, tip, extra) {
    return Object.assign({ path, label, unit, tip, type: 'number', value: getPath(state(), path),
      onchange: v => { setPath(state(), path, v); emit(path, v); } }, extra || {});
  }
  function Sel(path, label, options, tip) {
    return { path, label, type: 'select', options, value: getPath(state(), path), tip,
      onchange: v => { setPath(state(), path, v); emit(path, v); } };
  }
  function Chk(path, label, tip) {
    return { path, label, type: 'checkbox', value: !!getPath(state(), path), tip,
      onchange: v => { setPath(state(), path, v); emit(path, v); } };
  }

  /* --------------------------- V6.0：物理量参数行（直接显示绝对值） ---------------------------
   * env 多个内部参数以「倍率」存储（bottomLossFactor 等，乘在底质库基准值上）。
   * 用户要求界面直接给物理量 —— physRow 显示 get() 换算后的绝对值，
   * 编辑时 set() 反解回倍率写回状态，物理内核（propagation.js）完全不动。
   * UI.refresh 每次用 get() 重新同步显示（换底质类型后基准值变化即自动跟随）。 */
  UI._physRows = UI._physRows || [];
  function sEnv() { return state().env; }
  function fEnv(k) { const v = sEnv()[k]; return (v === undefined || v === null || !isFinite(v)) ? 1 : v; }
  function physRow(h, opt) {
    const r = U.paramRow({
      label: opt.label, unit: opt.unit, type: 'number',
      min: opt.min, max: opt.max, step: opt.step, value: opt.get(), tip: opt.tip,
      onchange: v => { opt.set(v); emit('env.phys', v); }
    });
    h.appendChild(r);
    UI._physRows.push({ r, opt });
    return r;
  }

  /* --------------------------- V5.8：条件显隐（参数选项按类型出现） ---------------------------
   * dynWrap(host, showFn)：包裹一组参数行 / 整个小节，showFn(state) 决定显示与否；
   * UI.refresh() 每次重算可见性 —— 声源类型（连续噪声 / 脉冲）、指向性图（全向 / 扇形）、
   * 接收端类型（单点 / 阵列）切换时，与之对应的参数才出现，无关参数不显示。 */
  UI._dyn = UI._dyn || [];
  function dynWrap(h, showFn) {
    const d = U.el('div'); d.className = 'dyn-group';
    h.appendChild(d);
    UI._dyn.push({ el: d, show: showFn });
    return d;
  }
  const isPulseSrc = s => s.view.srcType === 'pulse';
  const isSectorDir = s => s.view.srcDir === 'sector' || s.view.srcDir === 'custom';
  const isArrayRx = s => s.view.rxLib !== 'point';

  /* ==================================================================== 1 海域圈选 & 地形 */
  function buildGeo() {
    const h = host('geo'); h.innerHTML = '';
    // V3.2：地形数据溯源 / 圈选与确认 / 离线数据库说明全部收进标题悬浮提示（正文与帮助文档同源）
    title(h, '一、海区参数设置',
      '<b>地形数据溯源</b>：GEBCO_2026 全球水深网格（15″ 全分辨率，官方全网格 netCDF）。' +
      '每个网格点均为原始测点，<b>系统不生成任何虚构地形</b>。<br>' +
      '<b>圈选与确认</b>：在「世界地图」板块切换到 ▭ 框选模式拖出矩形范围，' +
      '点「✔ 确认仿真区域」即裁剪地形；🖐 漫游模式左键拖动可平移地图（东西向环绕）。<br>' +
      '<b>离线数据库</b>：' + G.offlineMessage().replace(/\n/g, '<br>'));
    section(h, '内置离线海域');
    const flt = U.el('div', 'mf-row'); h.appendChild(flt);
    const grp = document.createElement('select'); grp.id = 'sample-group';
    grp.innerHTML = '<option value="">全部海区</option>';
    const groups = [];
    for (const sm of G.listSamples()) if (sm.group && groups.indexOf(sm.group) < 0) groups.push(sm.group);
    for (const g of groups) { const o = document.createElement('option'); o.value = g; o.textContent = g; grp.appendChild(o); }
    const key = document.createElement('input'); key.id = 'sample-search'; key.placeholder = '搜索海域 / 特征…';
    key.style.cssText = 'flex:1;min-width:0;height:21px;border:1px solid var(--line);border-radius:2px;background:var(--input-bg);color:var(--ink);font-size:10px;padding:0 4px';
    flt.appendChild(grp); flt.appendChild(key);
    grp.onchange = () => { UI._sampleFilter = { group: grp.value, key: key.value.trim() }; UI.refresh(); };
    key.oninput = () => { UI._sampleFilter = { group: grp.value, key: key.value.trim() }; UI.refresh(); };
    const list = U.el('div', 'list'); h.appendChild(list); UI._lists.samples = list;
    btnRow(h, [['载入所选样本', 'loadSample', 'primary'], ['导出地形网格 CSV', 'exportGrid']]);
    section(h, '真实地形接入');
    const dr = U.el('div', 'btn-row');
    const bImp = btn(h, '导入 GEBCO 网格文件 (.asc / CSV)', 'importGebco');
    U.tip(bImp, '导入 ESRI ASCII Grid（GEBCO 官方下载的 .asc）或 <code>lon,lat,elevation</code> 三列 CSV，' +
      '即可接入自备真实海域网格。内置数据库已覆盖全球，一般无需导入。');
    const bOn = btn(h, '生成在线子集请求', 'onlineRequest');
    U.tip(bOn, '联网时生成 GEBCO 官方子集服务（Basket API）请求体，供用户自行提交下载。');
    dr.appendChild(bImp); dr.appendChild(bOn); h.appendChild(dr);
    section(h, '当前区域信息');
    const info = U.el('div', ''); h.appendChild(info); UI._lists.geoInfo = info;
    btnRow(h, [['在地图板块中定位所选', 'fitMapRegion']]);
  }

  /* ==================================================================== 2 海洋环境参数 */
  function buildEnv() {
    const h = host('env'); h.innerHTML = '';
    title(h, '二、环境参数设置');
    section(h, '时空参数');
    row(h, P_('env.month', '月份', '月', '1–12 月（默认 7 月）；开启下方「自动」后，改月份立即按当前位置重载 WOA23 剖面', { min: 1, max: 12, step: 1, onchange: v => { setPath(state(), 'env.month', v); emit('env.month', v); } }));
    row(h, Chk('env.autoWoa', '随海域 / 月份自动加载 WOA23', 'V5.0：确认新仿真区域或修改月份/纬度时，自动按「区域中心 + 月份」提取 WOA23 真实气候态剖面（1° 客观分析，1955–2022）替换典型模板；无需再手动点按钮'));
    row(h, P_('env.lat', '海域中心纬度', '°N', '用于季节温跃层与混合层深度的典型值', { min: -90, max: 90, step: 0.5 }));
    row(h, P_('env.lon', '海域中心经度', '°E', '记录用', { min: -180, max: 360, step: 0.5 }));
    section(h, '声速剖面 SSP', 'SSP 手动编辑：每行 <code>深度(m),声速(m/s)</code>，或直接编辑下方表格。' +
      '也可导入实测 CTD（深度,温度,盐度），系统经 Mackenzie(1981) 公式换算声速，保证 T–S–c 自洽。');
    row(h, Sel('env.template', '剖面模板', [
      { v: 'climate', t: E.templates.climate.name }, { v: 'munk', t: E.templates.munk.name },
      { v: 'deepChannel', t: E.templates.deepChannel.name }, { v: 'surfaceDuct', t: E.templates.surfaceDuct.name },
      { v: 'negative', t: E.templates.negative.name }, { v: 'positive', t: E.templates.positive.name },
      { v: 'isothermal', t: E.templates.isothermal.name }
    ], '选择后按当前月份/纬度与区域最大水深生成典型剖面'));
    const selDesc = U.el('div', 'mini'); h.appendChild(selDesc); UI._lists.envDesc = selDesc;
    section(h, 'WOA23 真实气候态水文数据库',
      'NOAA World Ocean Atlas 2023（1° 网格 · 57 标准深度层 · 月平均 1955–2022 客观分析场）。' +
      '按<b>当前仿真区域中心与月份</b>双线性插值提取真实温度/盐度剖面，经 Mackenzie(1981) 换算声速 —— 与实测 CTD 同链路。');
    btnRow(h, [['按位置与月份加载 WOA23 剖面', 'loadWoa', 'primary']]);
    const woaInfo = U.el('div', 'mini'); h.appendChild(woaInfo); UI._lists.woaInfo = woaInfo;
    btnRow(h, [['应用剖面模板', 'applyProfile', 'primary'], ['查看剖面曲线', 'showProfile'], ['导入实测 CTD / SSP CSV', 'importProfile']]);
    const ta = U.el('textarea', 'area'); ta.rows = 5; ta.id = 'ssp-editor'; h.appendChild(ta); UI._lists.sspEditor = ta;
    U.tip(ta, '手动 SSP：每行 <code>深度(m),声速(m/s)</code>；点「应用手动编辑的 SSP」生效。');
    btnRow(h, [['应用手动编辑的 SSP', 'applyManualSSP'], ['导出环境方案', 'exportEnv']]);
    section(h, '海底底质参数', '底质分区以归一化坐标 u,v∈[0,1] 定义矩形块，后添加的块覆盖先前的块。' +
      'V6.0 起直接显示/编辑<b>绝对物理量</b>（反射损失 dB、吸收 dB/波长、粗糙度 m），不再使用倍率。');
    row(h, Sel('env.bottomType', '默认底质', Object.keys(E.bottomTypes).map(k => ({ v: k, t: E.bottomTypes[k].name })), '决定声阻抗比、反射损失、散射与吸收；下方物理量以其基准值换算'));
    const btInfo = U.el('div', 'mini'); h.appendChild(btInfo); UI._lists.btInfo = btInfo;
    physRow(h, {
      label: '海底反射损失', unit: 'dB/次',
      tip: '单次海底界面反射的附加能量损失底线（Hamilton 沉积物参数的反射损失项）。0 = 无附加损失；' +
        '以当前默认底质的基准值换算（换底质后该值随底质基准自动变化），修正量同样作用于所有底质分区',
      min: 0, max: 15, step: 0.1, dec: 2,
      get: () => E.bottomTypes[sEnv().bottomType || 'sand'].lossFloor * fEnv('bottomLossFactor'),
      set: v => { sEnv().bottomLossFactor = v / Math.max(1e-6, E.bottomTypes[sEnv().bottomType || 'sand'].lossFloor); }
    });
    physRow(h, {
      label: '底质吸收', unit: 'dB/波长',
      tip: '沉积物内摩擦衰减：每传播一个波长的声能损失（Hamilton 典型值 0.2~0.6 dB/λ）。' +
        '以当前默认底质基准换算，修正量同样作用于所有底质分区',
      min: 0, max: 3, step: 0.05, dec: 2,
      get: () => E.bottomTypes[sEnv().bottomType || 'sand'].absDBperLambda * fEnv('bottomAbsFactor'),
      set: v => { sEnv().bottomAbsFactor = v / Math.max(1e-6, E.bottomTypes[sEnv().bottomType || 'sand'].absDBperLambda); }
    });
    physRow(h, {
      label: '海底粗糙度 σ', unit: 'm',
      tip: '海底界面 RMS 起伏高度（Rayleigh 粗糙散射参数，掠射角越低散射衰减越强）。' +
        '以当前默认底质基准换算，修正量同样作用于所有底质分区',
      min: 0, max: 2, step: 0.01, dec: 3,
      get: () => E.bottomTypes[sEnv().bottomType || 'sand'].rough * fEnv('bottomRoughFactor'),
      set: v => { sEnv().bottomRoughFactor = v / Math.max(1e-6, E.bottomTypes[sEnv().bottomType || 'sand'].rough); }
    });
    const zones = U.el('div', 'list'); h.appendChild(zones); UI._lists.zones = zones;
    btnRow(h, [['新增底质分区', 'addZone'], ['删除分区', 'delZone']]);
    section(h, '海面边界参数');
    row(h, P_('env.windSpeed', '海面风速 U₁₀', 'm/s', 'Pierson-Moskowitz：Hs≈0.0246U²，σ≈Hs/4', { min: 0, max: 30, step: 0.5 }));
    const wsInfo = U.el('div', 'mini'); h.appendChild(wsInfo); UI._lists.wsInfo = wsInfo;
    row(h, Chk('env.surfaceCalm', '海面平静（忽略粗糙度）', '勾选后海面按理想压力释放面处理'));
    physRow(h, {
      label: '海面附加反射损失', unit: 'dB',
      tip: '0 dB = 理想镜面海面（压力释放面）；增大表示油膜 / 冰层 / 表面气泡层等造成的<b>额外</b>海面反射损失，' +
        '叠加在风浪粗糙散射之上。V6.0 起以绝对 dB 显示（旧版为反射系数倍率）',
      min: 0, max: 40, step: 0.5, dec: 1,
      get: () => -20 * Math.log10(Math.max(1e-6, fEnv('surfaceReflFactor'))),
      set: v => { sEnv().surfaceReflFactor = Math.pow(10, -Math.max(0, v) / 20); }
    });
    section(h, '介质吸收 / 散射');
    physRow(h, {
      label: '海水吸收系数 α', unit: 'dB/km',
      tip: '显示<b>当前计算频率处</b>的总吸收系数（Thorp 公式：α=0.11f²/(1+f²)+44f²/(4100+f²)+2.75e-4f²+0.003 dB/km，f 单位 kHz）。' +
        '修改后其他频率按 Thorp 谱形等比缩放（如高盐 / 悬浮颗粒水体可整体上调）。V6.0 起以绝对 dB/km 显示（旧版为倍率）',
      min: 0, max: 60, step: 0.05, dec: 3,
      get: () => E.thorpDBperKm(state().cfg.freq) * fEnv('absorptionFactor'),
      set: v => { sEnv().absorptionFactor = v / Math.max(1e-6, E.thorpDBperKm(state().cfg.freq)); }
    });
    row(h, P_('env.volumeScatter', '体积散射附加', 'dB/km/kHz', '体积散射/海洋生物层附加衰减（深海散射层），随频率线性增强', { min: 0, max: 2, step: 0.01 }));
    const absInfo = U.el('div', 'mini'); h.appendChild(absInfo); UI._lists.absInfo = absInfo;
    /* ---------------- V6.7：海洋环境噪声（Wenz/Knudsen 谱 + 编辑器） ---------------- */
    section(h, '海洋环境噪声',
      '接收点本地的背景噪声场（不经传播）：风生噪声按海况（Knudsen 系数：1 kHz 处 44.5~70 dB re 1μPa²/Hz，'
      + '−17 dB/十倍距），低频叠加航运支（Wenz 航运谱线）。开启后在信号级计算中与接收自噪声独立叠加；'
      + '谱形可逐段调节（点「海洋噪声谱编辑器」）');
    row(h, Chk('env.noise.on', '接收信号叠加海洋环境噪声',
      '环境噪声在接收点处按谱生成（绝对声压标定，与传播无关）；与「接收自噪声」（接收单元设备噪声 NL）独立叠加'));
    const regenNoise = () => {
      const n = state().env.noise || (state().env.noise = E.defaultNoise());
      n.custom = false;
      n.spec = E.noisePresetSpec(n.seaState, n.shipping);
    };
    row(h, Object.assign(Sel('env.noise.seaState', '海况（风生噪声）', E.noiseSeaStates.map(t => ({ v: t.ss, t: t.label })),
      'Knudsen 模型：1 kHz 谱级 44.5(海况0)~70(海况6) dB，高频按 −17 dB/十倍距滚落；选择后重置为该海况预设谱（手动编辑过的谱会被覆盖）'),
      { onchange: v => { setPath(state(), 'env.noise.seaState', v); regenNoise(); emit('env.noise.seaState', v); } }));
    row(h, Object.assign(Sel('env.noise.shipping', '航运密度（低频噪声）',
      Object.keys(E.noiseShippingLabel).map(k => ({ v: k, t: E.noiseShippingLabel[k] })),
      'Wenz 航运谱线：100 Hz 处约 60（轻）~90 dB（重）视航运密度；与风生支能量叠加；选择后重置预设谱'),
      { onchange: v => { setPath(state(), 'env.noise.shipping', v); regenNoise(); emit('env.noise.shipping', v); } }));
    const nzInfo = U.el('div', 'mini'); h.appendChild(nzInfo); UI._lists.noiseInfo = nzInfo;
    btnRow(h, [['海洋噪声谱编辑器', 'editEnvNoise', 'primary']]);
  }

  /* ==================================================================== 3 声源管理 */
  /* V6.0：声源面板重构 ——
   * ① 删除「分类 + 声源类型 + 新增声源」两级选择，改为一个「从声源库添加」下拉，
   *    每个声源右侧带「＋ 新增」标志，点击即添加并进入下方声源列表；
   *    排序：水下平台 → 水面舰船 → 人工声呐 → 生物声源 → 自定义（无分类文字标签）；
   * ② 声源列表行内可 启用/停用（○/●）与 删除（×），停用与删除的声源不参与仿真；
   * ③ 参数表只在列表中选中某个声源后才出现（未选中时下方为空）。 */
  S.addOrder = ['diesel_sub', 'nuclear_sub', 'auv', 'rov', 'mooring',
    'cruise', 'cargo', 'research', 'destroyer', 'carrier',
    'sonar_cw', 'sonar_lfm', 'sonar_hfm', 'sonar_bpsk', 'explosive', 'transducer',
    'whale', 'dolphin', 'fish', 'custom'];

  function buildSrc() {
    const h = host('src'); h.innerHTML = '';
    title(h, '三、声源单元设置');
    section(h, '添加声源',
      '点开下拉，点击某一行（或其右侧「＋ 新增」）即把该声源加入下方列表，同一声源可多次添加。<br>' +
      '排序约定：水下平台（潜艇 / AUV / ROV / 潜标）→ 水面舰船 → 人工声呐声源 → 生物声源 → 自定义声源。');
    const wrap = U.el('div', 'src-add-wrap'); h.appendChild(wrap);
    const btnAdd = U.el('button', 'btn src-add-btn', '从声源库添加声源 ▾');
    const pop = U.el('div', 'src-add-pop');
    pop.style.display = 'none';          // 初始收起（点击按钮展开）
    wrap.appendChild(btnAdd); wrap.appendChild(pop);
    UI._lists.srcAddPop = pop; UI._lists.srcAddBtn = btnAdd;
    // 条目静态构建（声源库运行期不变）
    let lastCat = '';
    for (const key of S.addOrder) {
      const L = S.library[key]; if (!L) continue;
      if (lastCat && L.cat !== lastCat) pop.appendChild(U.el('div', 'src-add-sep'));
      lastCat = L.cat;
      const it = U.el('div', 'src-add-item');
      const nm = U.el('span', 'nm'); nm.textContent = L.name;
      const nt = U.el('span', 'nt'); nt.textContent = L.note || '';
      const chip = U.el('span', 'src-add-chip'); chip.textContent = '＋ 新增';
      it.appendChild(nm); it.appendChild(nt); it.appendChild(chip);
      it.title = (L.note || '') + ' ｜ 典型 SL ' + L.sl + ' dB re 1μPa·m';
      it.onclick = () => { pop.style.display = 'none'; if (UI.A.addSourceLib) UI.A.addSourceLib(key); };
      pop.appendChild(it);
    }
    btnAdd.onclick = ev => {
      ev.stopPropagation();
      const open = pop.style.display !== 'none';
      pop.style.display = open ? 'none' : '';
    };
    document.addEventListener('click', ev => {
      if (!wrap.contains(ev.target)) pop.style.display = 'none';
    });
    section(h, '声源列表',
      '点击行<b>选中</b>（再次点击取消选中）→ 下方展开该声源的参数表；<b>●/○</b> 启用 / 停用（停用的声源不进入仿真）；<b>×</b> 删除。<br>' +
      '同名类型自动编号（潜艇1 / 潜艇2 …），增删后序号自动重排。');
    const list = U.el('div', 'list'); h.appendChild(list); UI._lists.sources = list;
    // V6.0：未选中声源时的占位说明 + 参数表容器（选中才显示）
    const emp = U.el('div', 'mini src-empty',
      '尚未选中声源 —— 点击上方列表中的某个声源，此处显示其可调参数。');
    emp.id = 'src-empty';
    h.appendChild(emp); UI._lists.srcEmpty = emp;
    const form = U.el('div', 'src-form');
    form.id = 'src-form';
    h.appendChild(form); UI._lists.srcForm = form;
    buildSrcForm(form);
  }
  /** V6.0：单个声源的参数表（只在列表选中后可见） */
  function buildSrcForm(form) {
    const h = form;
    // V6.2：取消「应用参数修改」按钮 —— 参数行一改即写入模型并重绘，无需确认
    const live = U.el('div', 'mini live-hint', '参数修改<b>即时生效</b>：改完即写入仿真模型并联动三维标记 / 地图，无需再点确认按钮。');
    h.appendChild(live);
    section(h, '位置');
    hint(h, '<b>三维布放</b>：选中声源后（未选中时模型上不显示高亮环与坐标系），在「三维地形」板块中'
      + '直接拖动模型即可前后左右移动，<b>Alt+拖动</b>升降深度；选中后单元上出现三维拖拽坐标系'
      + '（红 = X 东向、蓝 = Y 北向、绿 = Z 深度），<b>拖某根轴只沿该轴移动</b>。'
      + '移动范围自动限制在仿真区域内（不出四周边界、不入海底、不出水面）；本页经度 / 纬度 / 深度参数随拖动实时联动。也可 Shift+左键放置。', 'ok');
    row(h, P_('view.srcLon', '经度', '°E', '可在三维场景中拖动模型或 Shift+左键放置', { min: -180, max: 360, step: 0.001 }));
    row(h, P_('view.srcLat', '纬度', '°N', '', { min: -90, max: 90, step: 0.001 }));
    row(h, P_('view.srcDepth', '深度', 'm', 'Z 向下为正', { min: 0, max: 11000, step: 1 }));
    // V6.3：删「匀速直线运动 / 航速」两个死参数（仿真链路无多普勒、无时变几何，改了结果不变）；
    //       艏向只决定三维模型朝向，如实标注为显示项。
    row(h, P_('view.srcHeading', '艏向（三维显示）', '°', '从正北顺时针；只决定三维模型朝向，不参与声场/信号计算', { min: 0, max: 360, step: 1 }));
    section(h, '声学参数');
    row(h, P_('view.srcSL', '声源级 SL', 'dB re 1μPa·m', '声源级，1 m 处参考声压；使用噪声谱编辑器后由谱积分自动计算（此栏只读）', { min: 60, max: 280, step: 1 }));
    row(h, Sel('view.srcType', '声源类型', [{ v: 'noise', t: '连续噪声源' }, { v: 'pulse', t: '脉冲主动声源' }], '潜艇 / 舰船辐射噪声属连续噪声源，重点体现线谱特征；下方参数选项随类型自动切换'));
    row(h, P_('view.srcFreq', '中心频率', 'Hz', '主声源时与「传播模型设置·中心频率」双向同步', { min: 5, max: 100000, step: 10 }));
    row(h, P_('view.srcBW', '带宽 / 噪声带宽', 'Hz', '连续谱以中心频率为带宽通带成型；脉冲源为调频带宽。使用噪声谱编辑器后，连续谱形状以编辑器为准', { min: 0, max: 50000, step: 10 }));
    // 脉冲源专属参数（连续噪声源不显示）
    const gPulse = dynWrap(h, isPulseSrc);
    row(gPulse, P_('view.srcPW', '脉宽', 's', '主动脉冲宽度', { min: 0.001, max: 10, step: 0.01 }));
    row(gPulse, P_('view.srcPRI', '重复周期 PRI', 's', '0 表示单脉冲', { min: 0, max: 60, step: 0.1 }));
    row(gPulse, Sel('view.srcWave', '信号形式', [{ v: 'CW', t: 'CW 等幅脉冲' }, { v: 'LFM', t: 'LFM 线性调频' }, { v: 'HFM', t: 'HFM 双曲调频' }, { v: 'BPSK', t: 'BPSK 伪随机编码' }, { v: 'EXP', t: '爆炸声源' }], '信号级仿真按此波形实时合成'));
    // 连续噪声源专属参数（脉冲源不显示）
    const gNoise = dynWrap(h, s => !isPulseSrc(s));
    // V6.0：噪声谱编辑器（软件灵魂）—— 连续谱声源的谱形/线谱/总声级
    btnRow(gNoise, [['噪声谱编辑器', 'editSpec', 'primary']]);
    const specInfo = U.el('div', 'mini'); gNoise.appendChild(specInfo); UI._lists.srcSpecInfo = specInfo;
    row(gNoise, P_('view.srcLineLevel', '线谱相对级', 'dB', '未使用噪声谱编辑器时的线谱相对幅度（编辑器中以绝对声级管理每条线谱）', { min: -40, max: 10, step: 1 }));
    const linesTa = U.el('textarea', 'area'); linesTa.rows = 2; linesTa.placeholder = '线谱频率，逗号分隔，如 5,10,20,50,100（使用噪声谱编辑器后由编辑器管理）'; gNoise.appendChild(linesTa); UI._lists.srcLines = linesTa;
    section(h, '发射指向性');
    row(h, Sel('view.srcDir', '指向性图', [{ v: 'omni', t: '全向' }, { v: 'cylinder', t: '圆柱指向性' }, { v: 'sector', t: '扇形指向性' }, { v: 'custom', t: '自定义指向性' }], '真实计入仿真：SPL 显示、信号级到达幅度均按 D(az) 加权'));
    const gSector = dynWrap(h, isSectorDir);
    row(gSector, P_('view.srcSector', '扇面宽度', '°', '扇形指向性 -3dB 波束宽度', { min: 5, max: 360, step: 5 }));
    row(gSector, P_('view.srcDirTilt', '指向倾斜', '°', '主瓣方位偏移', { min: -180, max: 180, step: 5 }));
    // V6.3：删「所属分组」——从未实现过分组管理，字段无人读取。
  }

  /* ==================================================================== 4 接收阵列 / 监测点 */
  /* V6.2：接收面板重构（与声源面板同一套交互）——
   * ① 取消「接收端类型（阵列库）」分类下拉，改为「从接收单元库添加接收单元 ▾」，
   *    每行右侧带「＋ 新增」标志，点击即添加并进入下方接收单元列表；
   * ② 「接收站列表」改名「接收单元列表」，行内 × 删除；点击行选中 → 下方才展开该
   *    接收单元的参数表（再次点击取消选中 → 参数表收起）；同名类型自动编号；
   * ③ 删除「批量导入 CSV / 导出 CSV / 应用参数修改 / 计算 CBF 方位谱」四个按钮
   *    （CBF 方位谱真实入口在「信号处理设置 · 方位谱 / 历程」，此处按钮只切图无反馈）。 */
  function buildRx() {
    const h = host('rx'); h.innerHTML = '';
    title(h, '四、接收单元设置',
      '接收单元决定「在哪里、用什么设备收」：单点监测接收机只出时域波形 / 传播损失 / 多途到达结构；' +
      '阵列类接收单元另有阵元数量、间距、航向、阵元指向性与阵列增益，并按波达方向合成各阵元信号（CBF 方位谱）。<br>' +
      '多个接收单元可同时参与仿真 —— 每路各自给出独立的接收波形、频谱与探测评估结果，' +
      '在绘图区「分析对象」下拉或本页列表中切换查看。');
    section(h, '添加接收单元',
      '点开下拉，点击某一行（或其右侧「＋ 新增」）即把该接收单元加入下方列表，同一型号可多次添加（自动编号）。<br>' +
      '排序约定：监测点 → 拖曳阵 → 平台阵 → 海底固定阵 → 小型阵。');
    const wrap = U.el('div', 'src-add-wrap'); h.appendChild(wrap);
    const btnAdd = U.el('button', 'btn src-add-btn', '从接收单元库添加接收单元 ▾');
    const pop = U.el('div', 'src-add-pop');
    pop.style.display = 'none';
    wrap.appendChild(btnAdd); wrap.appendChild(pop);
    UI._lists.rxAddPop = pop; UI._lists.rxAddBtn = btnAdd;
    let lastCat = '';
    for (const key of AR.addOrder) {
      const L = AR.library[key]; if (!L) continue;
      if (lastCat && L.cat !== lastCat) pop.appendChild(U.el('div', 'src-add-sep'));
      lastCat = L.cat;
      const it = U.el('div', 'src-add-item');
      const nm = U.el('span', 'nm'); nm.textContent = L.name;
      const nt = U.el('span', 'nt'); nt.textContent = L.note || '';
      const chip = U.el('span', 'src-add-chip'); chip.textContent = '＋ 新增';
      it.appendChild(nm); it.appendChild(nt); it.appendChild(chip);
      it.title = (L.note || '') + ' ｜ 阵元 ' + L.n + ' 个 · 间距 ' + L.spacing + ' m';
      it.setAttribute('data-rxkey', key);
      it.onclick = () => { pop.style.display = 'none'; if (UI.A.addReceiverLib) UI.A.addReceiverLib(key); };
      pop.appendChild(it);
    }
    btnAdd.onclick = ev => {
      ev.stopPropagation();
      pop.style.display = pop.style.display === 'none' ? '' : 'none';
    };
    document.addEventListener('click', ev => { if (!wrap.contains(ev.target)) pop.style.display = 'none'; });
    section(h, '接收单元列表',
      '点击行<b>选中</b>（再次点击取消选中）→ 下方展开该接收单元的参数表；<b>×</b> 删除。' +
      '多个接收单元同时参与仿真时，每路各出一套接收波形与频谱。');
    const list = U.el('div', 'list'); h.appendChild(list); UI._lists.receivers = list;
    const emp = U.el('div', 'mini src-empty',
      '尚未选中接收单元 —— 点击上方列表中的某个接收单元，此处显示其可调参数。');
    emp.id = 'rx-empty';
    h.appendChild(emp); UI._lists.rxEmpty = emp;
    const form = U.el('div', 'src-form');
    form.id = 'rx-form';
    h.appendChild(form); UI._lists.rxForm = form;
    buildRxForm(form);
  }
  /** V6.2：单个接收单元的参数表（只在列表选中后可见） */
  function buildRxForm(form) {
    const h = form;
    const live = U.el('div', 'mini live-hint', '参数修改<b>即时生效</b>：改完即写入仿真模型并联动三维标记 / 地图，无需再点确认按钮。');
    h.appendChild(live);
    const note = U.el('div', 'mini'); note.id = 'rx-lib-note'; h.appendChild(note); UI._lists.rxLibNote = note;
    section(h, '位置');
    hint(h, '<b>三维布放</b>：选中接收单元后（未选中时模型上不显示高亮环与坐标系），在「三维地形」板块中'
      + '直接拖动模型即可前后左右移动，<b>Alt+拖动</b>升降深度；选中后单元上出现三维拖拽坐标系'
      + '（红 = X 东向、蓝 = Y 北向、绿 = Z 深度），<b>拖某根轴只沿该轴移动</b>。'
      + '移动范围自动限制在仿真区域内（不出四周边界、不入海底、不出水面）；本页位置参数随拖动实时联动。', 'ok');
    row(h, P_('view.rxLon', '经度', '°E', '', { min: -180, max: 360, step: 0.001 }));
    row(h, P_('view.rxLat', '纬度', '°N', '', { min: -90, max: 90, step: 0.001 }));
    row(h, P_('view.rxDepth', '深度', 'm', '拖曳阵为拖曳深度', { min: 0, max: 11000, step: 1 }));
    // V5.8：阵列几何与姿态 —— 仅阵列类接收端显示（单点监测接收机无阵列参数）
    const gArr = dynWrap(h, isArrayRx);
    section(gArr, '阵列几何与姿态');
    row(gArr, P_('view.rxN', '阵元数量', '个', '', { min: 1, max: 256, step: 1 }));
    row(gArr, P_('view.rxSpacing', '阵元间距', 'm', '通常取 λ/2', { min: 0.01, max: 20, step: 0.05 }));
    row(gArr, P_('view.rxHeading', '阵列航向', '°', '从正北顺时针', { min: 0, max: 360, step: 1 }));
    row(gArr, P_('view.rxTilt', '阵列俯仰', '°', '', { min: -90, max: 90, step: 1 }));
    row(gArr, Sel('view.rxElDir', '阵元指向性', [{ v: 'omni', t: '全向' }, { v: 'cardioid', t: '心形' }], '心形阵元按波达方向与阵轴向夹角加权（V5.8 起真实计入多通道信号）'));
    // V6.3：删「阵列跟随平台运动」—— 平台不运动（声源运动参数已删），该开关从未生效
    section(h, '接收与检测参数');
    /* V6.6：接收灵敏度（声压 → 电压换算）。只用于显示换算，不参与任何传播 / 信号计算：
     *   电压 V = p[Pa] × 10⁶ × 10^(M/20)，M 以 dB re 1 V/μPa 计。
     *   M = −200 dB（典型压电陶瓷水听器）时 1 Pa → 100 μV。 */
    row(h, P_('view.rxSens', '接收灵敏度 M', 'dB re 1 V/μPa',
      '水听器灵敏度：1 μPa 声压产生的开路电压（dB re 1 V/μPa）。典型压电水听器 −190 ~ −215 dB；' +
      '若前放增益已折算进灵敏度，直接填设备标定值。把时域波形纵轴切到「V」时按此换算，不参与传播 / 检测计算。',
      { min: -260, max: -120, step: 1 }));
    // V5.8：阵列增益 —— 仅阵列类接收端显示（单点接收机无阵列增益）
    const gAG = dynWrap(h, isArrayRx);
    row(gAG, P_('view.rxAG', '阵列增益 AG', 'dB', '人工设定（>0 时探测评估优先采用，覆盖几何自动估算的 DI）', { min: 0, max: 40, step: 0.5 }));
    row(h, P_('view.rxNL', '接收自噪声级 NL', 'dB re 1μPa', '代入声呐方程', { min: 20, max: 120, step: 1 }));
    row(h, P_('view.rxDT', '检测阈 DT', 'dB', '代入声呐方程（自动模式下与评估参数联动）', { min: -10, max: 30, step: 0.5 }));
    row(h, P_('view.rxPfa', '虚警概率 Pfa', '', '经 Albersheim 检测理论换算为有效检测阈（V5.8 起真实参与探测判定；1e-4 为基准）', { min: 1e-8, max: 0.1, step: 1e-4 }));
  }

  /* ==================================================================== 5 传播模型设置 */
  function buildModel() {
    const h = host('model'); h.innerHTML = '';
    title(h, '五、传播模型设置');
    // V3.2：模型说明（名称/频段/距离/优缺点）由常驻文字块改为「模型选型」标题的悬浮提示
    const secPick = section(h, '模型选型');
    UI._lists.modelInfo = secPick;
    row(h, Sel('cfg.model', '传播模型', Object.keys(P.models).map(k => ({ v: k, t: P.models[k].short })), '四种模型的物理机制各自独立实现'));
    section(h, '基本计算参数');
    row(h, P_('cfg.freq', '中心频率', 'Hz', '全场声场计算频率，与主声源中心频率双向同步（改任一处，另一处跟随；V5.8）', { min: 5, max: 100000, step: 10 }));
    row(h, P_('cfg.srcDepth', '声源计算深度', 'm', '全场计算的参考声源深度', { min: 0, max: 11000, step: 1 }));
    row(h, P_('cfg.maxRange', '最大计算距离', 'm', '', { min: 1000, max: 500000, step: 1000 }));
    row(h, P_('cfg.zMax', '最大计算深度', 'm', '深度方向网格上限', { min: 100, max: 11000, step: 100 }));
    row(h, P_('cfg.angleSpanDeg', '发射角范围', '°', '± 角度范围，深海宜小、浅海宜大', { min: 3, max: 80, step: 1 }));
    row(h, P_('cfg.maxBounces', '最大反射次数', '次', '单条声线允许的海面+海底反射总数', { min: 5, max: 200, step: 1 }));
    section(h, '叠加与扩展');
    row(h, Chk('cfg.coherence', '相干叠加（保留相位）', '关闭则为非相干能量叠加；阵列接收必须用相干'));
    row(h, Sel('cfg.spreading', '几何扩展', [
      { v: 'cylindrical', t: '柱面扩展 10log r' },
      { v: 'spherical', t: '球面扩展 20log r' },
      { v: 'custom', t: '可调扩展 n·log r（介于两者，如 15log r）' }
    ], 'V8.1 起默认「可调扩展 15·log r」（介于柱面 10 与球面 20 之间的深浅水过渡经验值）。纯柱面只适合理想二维波导，会系统性低估远场损失；系数 n 可调，经射线通量标定作用于全部四种模型（简正波/PE/FFP 的绝对电平锚到射线通量，扩展随之）'));
    /* V6.7：可调几何扩展 n·log r 的系数 —— 只在「可调扩展」档显示 */
    const gSpread = dynWrap(h, s => s.cfg.spreading === 'custom');
    row(gSpread, P_('cfg.spreadN', '扩展系数 n', 'dB/十倍距', 'TL_spread = n·log₁₀r：10 = 柱面、20 = 球面、15 = 行业常用经验值（深浅水过渡）。范围 10~20', { min: 10, max: 20, step: 0.5 }));
    // V6.3：删「多声源相干叠加」开关 —— runSignal 从不读取它（独立声源不相干，恒为时域逐点相加）
    section(h, '模型专属参数');
    row(h, P_('cfg.nAngles', '声线数（射线）', '条', '', { min: 80, max: 2000, step: 20 }));
    row(h, P_('cfg.dt', '射线积分步长 dt', 's', 'RK4 时间步长，越小越精确越慢', { min: 0.005, max: 0.2, step: 0.005 }));
    row(h, P_('cfg.nMode', '简正波模态数', '阶', '模态数下限（自适应）：实际模态数由波导物理决定（≈2fH/c），系统自动按 1.02·k₀H/π 下限扩展并按物理截断；设定值高于物理需求时才逐阶增加', { min: 4, max: 60, step: 2 }));
    row(h, P_('cfg.nzFFT', 'PE 深度 FFT 点数', '点', '2 的幂为宜（仅抛物方程模型使用；FFP 已改为盒式模态精确谱分解，V5.3 起）', { min: 128, max: 2048, step: 128 }));
    section(h, '全场计算精度档位');
    row(h, Sel('cfg.resolution', '精度档位', [{ v: 'low', t: P.resolutionPresets.low.label }, { v: 'mid', t: P.resolutionPresets.mid.label }, { v: 'high', t: P.resolutionPresets.high.label }], '权衡速度与精度'));
    row(h, P_('cfg.nAzimuth', '方位扇区数', '个', 'N×2D 方位扇区，越多三维声场越平滑', { min: 4, max: 72, step: 2 }));
    section(h, '物理效应清单（本内核已实现）',
      '✓ 声速剖面梯度驱动的声线折射（声道 / 影区 / 会聚区）<br>' +
      '✓ 几何球面 / 柱面扩展损失<br>✓ Thorp 粘滞 + 硼酸 / 硫酸镁弛豫吸收<br>' +
      '✓ 海面压力释放反射 + 风浪粗糙散射（掠射角相关）<br>' +
      '✓ 海底流体界面反射系数（含全内反射临界角与相移）+ 底质吸收 / 粗糙散射<br>' +
      '✓ 海面—海底多次反射形成的多途到达结构<br>✓ 相干 / 非相干叠加开关<br>' +
      '✓ N×2D 真实 GEBCO 随距离变化海底<br><br>' +
      '<b>模型适用范围</b>：射线（中高频、浅/深海）、简正波（低频、远距离、分层）、' +
      'PE（大范围水平变化）、FFP（水平不变基准对照）。');
  }

  /* ==================================================================== 6 仿真计算 */
  function buildCalc() {
    const h = host('calc'); h.innerHTML = '';
    title(h, '六、仿真参数设置',
      'V5.2 起取消「计算模式」选择：运行仿真<b>一律执行信号级精细计算</b> —— 先算全场 N×2D 声场，' +
      '再由多途信道（本征声线时延 + 模型幅度谱）合成每个接收站 / 阵元的接收波形，相位与时延完整保留。' +
      '（原「场级快速计算」仅出 TL 分布、不出波形，已删除。）<br>' +
      '运行 / 终止按钮位于左侧面板底部的操作区。');
    // V3.2：当前精度 / 网格规模 / 耗时建议写入「计算结果」标题的悬浮提示
    UI._lists.perf = section(h, '计算结果');
    const res = U.el('div', ''); h.appendChild(res); UI._lists.calcResult = res;
    btnRow(h, [['保存结果方案', 'saveResult'], ['加载结果方案', 'loadResult'], ['清空结果', 'clearResult']]);
    section(h, '结果可视化开关');
    row(h, Chk('view.showRays', '显示声线轨迹', '仅射线模型；不同颜色区分直达/海面/海底/多次反射'));
    row(h, Chk('view.showVolume', '体渲染声场（切片堆叠）', '多层半透明水平切片近似三维体绘制'));
    row(h, P_('view.volumeLayers', '体渲染层数', '层', '', { min: 2, max: 12, step: 1 }));
    row(h, Sel('view.cmap', '色标', ['jet', 'turbo', 'viridis', 'inferno', 'parula', 'ocean', 'gray'], ''));
    row(h, P_('view.zMin', 'TL 色标下限', 'dB', '单声源传播损失 TL 的颜色条下限（多声源 SPL 自动按数据范围）', { min: 0, max: 160, step: 1 }));
    row(h, P_('view.zMax', 'TL 色标上限', 'dB', '单声源传播损失 TL 的颜色条上限（多声源 SPL 自动按数据范围）', { min: 0, max: 160, step: 1 }));
    section(h, '功能自检');
    btnRow(h, [['运行物理自检', 'selfCheck'], ['查看自检说明', 'selfCheckDoc']]);
    const chk = U.el('div', 'mini'); h.appendChild(chk); UI._lists.selfCheck = chk;
  }

  /* ==================================================================== 7 信号后处理 */
  function buildSig() {
    const h = host('sig'); h.innerHTML = '';
    title(h, '七、信号处理设置',
      '所有波形 / 频谱均由「传播仿真得到的信道冲激响应 × 实时合成发射信号」卷积产生，' +
      '不是人工预设模板。相干模式保留各本征声线的相位与时延。');
    section(h, '合成参数');
    row(h, Sel('view.sigRx', '分析对象（接收单元）', [], '时域波形 / 频谱 / 时频图 / 到达结构均针对所选接收单元；绘图区头部也有同名下拉'));
    row(h, P_('view.sigFs', '采样率', 'Hz', '须大于 2×(f₀+BW/2)', { min: 100, max: 200000, step: 100 }));
    row(h, P_('view.sigT', '发射时长', 's', '接收记录 = 发射时长 + 传播时延（t=0 与发射同步）', { min: 0.1, max: 20, step: 0.1 }));
    row(h, Chk('view.sigNoise', '叠加接收自噪声', '按 NL 加入带限高斯白噪声'));
    row(h, Chk('view.sigCoherent', '相干信道', '关闭则各多途非相干能量叠加'));
    btnRow(h, [['合成接收信号', 'synthSignal', 'primary'], ['显示信道冲激响应', 'showImpulse']]);
    section(h, '分析工具箱');
    btnRow(h, [['时域波形', 'showWave'], ['FFT 频谱', 'showSpectrum'], ['功率谱 PSD', 'showPSD'], ['1/3 倍频程谱', 'showThird']]);
    btnRow(h, [['STFT 时频图', 'showSTFT'], ['多途到达结构', 'showArrivals'], ['方位谱 / 历程', 'showBearing']]);
    section(h, '读数与导出');
    const rd = U.el('div', 'mini'); h.appendChild(rd); UI._lists.sigInfo = rd;
    // V6.2：多源合成明细 —— 每个启用声源对当前接收单元的贡献（距离 / 首发 / 接收级 / 谱线）
    const sc = U.el('div', 'sig-srcs'); h.appendChild(sc); UI._lists.sigSrcs = sc;
    btnRow(h, [['导出时域 CSV', 'exportSignal'], ['导出频谱 CSV', 'exportSpectrum'], ['导出到达结构 CSV', 'exportArrivals']]);
  }

  /* ==================================================================== 8 探测评估 */
  function buildSonar() {
    const h = host('sonar'); h.innerHTML = '';
    title(h, '八、评估参数设置（声呐探测效能）');
    section(h, '声呐方程');
    row(h, Sel('sonar.mode', '方程类型', [{ v: 'passive', t: '被动声呐：SL − TL − NL + DI ≥ DT' }, { v: 'active', t: '主动声呐：SL − 2TL + TS − NL + DI ≥ DT' }], '所有变量由仿真环境自动代入，亦可人工修正'));
    row(h, P_('sonar.sl', '声源级 SL', 'dB re 1μPa·m', '留空取所选声源 SL', { min: 0, max: 300, step: 1 }));
    row(h, P_('sonar.nl', '噪声级 NL', 'dB re 1μPa', '取接收站自噪声级', { min: 0, max: 140, step: 1 }));
    row(h, P_('sonar.di', '指向性指数 DI', 'dB', '可由阵列几何自动估算', { min: 0, max: 40, step: 0.5 }));
    row(h, P_('sonar.ts', '目标强度 TS', 'dB', '仅主动声呐使用', { min: -20, max: 60, step: 1 }));
    row(h, P_('sonar.tlOverride', 'TL 人工修正', 'dB', '叠加到仿真 TL 上（留 0 表示不修正）', { min: -40, max: 40, step: 0.5 }));
    row(h, P_('sonar.targetDepth', '目标深度', 'm', '取该深度（切面内为任意深度）的 TL 场做被探范围判定', { min: 0, max: 11000, step: 1 }));
    row(h, { path: 'sonar.dt', label: '检测阈 DT', unit: 'dB', value: 6, min: -10, max: 30, step: 0.25, type: 'range',
      tip: '拖动实时重绘被探范围（DT 越高，能探测到的范围越小）', onchange: v => { setPath(state(), 'sonar.dt', v); emit('sonar.dt', v); } });
    const dtOut = U.el('div', 'kv-line'); h.appendChild(dtOut); UI._lists.dtOut = dtOut;
    section(h, '被探范围判定',
      '以<b>声源为原点</b>逐点判断：把接收机放到该点，按声呐方程算它收到该声源的 SNR —— ' +
      '✅ 可探测（SNR ≥ DT，一般就是声源周围近处） · ⚠️ 临界（DT−6 ≤ SNR &lt; DT） · ❌ 不可探测（影区 / 衰减过大，多在远场）。' +
      '因此被探范围围绕声源、近处大远处小；目标深度在海底之下 / 陆地的格点按无效格处理。' +
      '多声源时逐个查看：板块③工具行「被探范围」浮层可切换声源。');
    row(h, P_('sonar.gridN', '范围网格', '点', '经纬网格边长（越大越细，计算略慢）', { min: 32, max: 200, step: 8 }));
    btnRow(h, [['计算被探范围', 'computeCoverage', 'primary'], ['计算 DI（阵列几何）', 'computeDI']]);
    section(h, '等值线与切换',
      'V7.4：被探范围<b>独立成图</b> —— 板块③工具行「被探范围」开启后，垂直 / 水平切面整幅切换为' +
      '被探范围图（不再叠加在声场分布上，两张图分开看），关闭即恢复 TL/SPL 声场分布；' +
      '配色改为<b>语义三色</b>：<b>红 = 可探测</b>（SNR ≥ DT）、<b>黄 = 临界</b>（DT−6 ≤ SNR &lt; DT）、' +
      '<b>绿 = 盲区</b>（SNR &lt; DT−6），三色之间跨 12 dB <b>平滑过渡</b>；' +
      '<b>黑色细实线</b>勾出两条分区界限（DT / DT−6），比白线醒目；右侧颜色条同步为三段语义图例；' +
      '板块③左上浮层可切换声源，并可直接拖动<b>「检测阈 DT」滑条</b>（与评估参数面板的 DT 双向同步）' +
      '实时对比不同阈值下的可探测范围。');
    btnRow(h, [['绘制等 TL 线', 'drawTLContours'], ['绘制等 SNR 线', 'drawSNRContours'], ['切换被探范围图', 'overlayCoverage']]);
    section(h, '统计与报告');
    const stat = U.el('div', ''); h.appendChild(stat); UI._lists.sonarStat = stat;
    btnRow(h, [['生成态势报告', 'report', 'primary'], ['导出报告 HTML', 'exportReport']]);
  }

  /* ==================================================================== 构建 / 刷新 */
  UI.build = function () {
    UI._rows = [];
    buildGeo(); buildEnv(); buildSrc(); buildRx(); buildModel(); buildCalc(); buildSig(); buildSonar();
    UI.refresh();
  };

  UI.refresh = function () {
    const s = state();
    // V5.8：条件显隐 —— 声源类型 / 指向性图 / 接收端类型切换对应的参数组
    if (UI._dyn) for (const d of UI._dyn) {
      try { d.el.style.display = d.show(s) ? '' : 'none'; }
      catch (e) { d.el.style.display = ''; }
    }
    // 同步参数行（V6.2：跳过正在编辑的输入框，避免回写打断「边输入边生效」）
    for (const it of UI._rows) {
      if (!it.path) continue;
      if (it.r._input && document.activeElement === it.r._input) continue;
      const v = getPath(s, it.path);
      if (v !== undefined) U.setParam(it.r, v);
    }
    // V6.0：物理量行同步（倍率 → 绝对值；正在输入的行跳过，避免打断）
    if (UI._physRows) for (const pr of UI._physRows) {
      const inp = pr.r._input;
      if (document.activeElement === inp) continue;
      try { const v = pr.opt.get(); if (isFinite(v)) U.setParam(pr.r, Math.round(v * 1000) / 1000); } catch (e) { }
    }
    // V6.0：底质基准信息行（物理量的换算基准，随底质类型变化）
    if (UI._lists.btInfo) {
      const bt = E.bottomTypes[s.env.bottomType || 'sand'] || E.bottomTypes.sand;
      UI._lists.btInfo.innerHTML = '当前底质 <b>' + bt.name + '</b>：ρ ' + bt.rho.toFixed(2) + ' g/cm³ · c ' + bt.c +
        ' m/s ｜ 基准值：反射损失 ' + bt.lossFloor.toFixed(1) + ' dB · 吸收 ' + bt.absDBperLambda.toFixed(2) +
        ' dB/λ · 粗糙度 ' + bt.rough.toFixed(2) + ' m';
    }
    // V6.0：风浪信息行（风速 → 有效波高与 RMS 粗糙度）
    if (UI._lists.wsInfo) {
      const w = s.env.windSpeed || 0;
      const hs = 0.0246 * w * w, sig = s.env.surfaceCalm ? 0 : hs / 4;
      UI._lists.wsInfo.innerHTML = 'U₁₀=' + U.fmt(w, 1) + ' m/s → 有效波高 Hs≈' + U.fmt(hs, 2) +
        ' m · 界面 RMS 粗糙度 σ≈' + U.fmt(sig, 3) + ' m（Pierson-Moskowitz）' + (s.env.surfaceCalm ? ' · <b>已按平静海面处理</b>' : '');
    }
    // V6.2：接收单元库说明由「接收单元列表」的选中态驱动（见下方 rxLibNote）
    // 内置样本列表（按海区分组 + 搜索过滤）
    if (UI._lists.samples) {
      const el = UI._lists.samples; el.innerHTML = '';
      const f = UI._sampleFilter || { group: '', key: '' };
      const all = G.listSamples();
      const hit = all.filter(sm =>
        (!f.group || sm.group === f.group) &&
        (!f.key || (sm.name + ' ' + (sm.note || '') + ' ' + (sm.group || '')).toLowerCase().indexOf(f.key.toLowerCase()) >= 0));
      let lastGroup = '';
      for (const sm of hit) {
        if (sm.group && sm.group !== lastGroup) {
          lastGroup = sm.group;
          const gh = U.el('div', 'list-head'); gh.textContent = sm.group; el.appendChild(gh);
        }
        const d = U.el('div', 'list-item' + (s.regionSampleKey === sm.id ? ' sel' : ''));
        d.innerHTML = '<span class="nm"></span><span class="badge">' + sm.bbox[0].toFixed(1) + '~' + sm.bbox[2].toFixed(1) + '°E</span>';
        d.querySelector('.nm').textContent = sm.name;
        d.title = (sm.group ? sm.group + ' ｜ ' : '') + (sm.note || '') +
          ' ｜ GEBCO_2026 15″ · 入库 ' + ((sm.res || 30) / 3600).toFixed(4) + '°' +
          (sm.maxDepth ? ' · 最大水深 ' + Math.round(sm.maxDepth) + ' m' : '');
        d.onclick = () => { s.regionSampleKey = sm.id; if (UI.A.onChange) UI.A.onChange('sample', sm.id); UI.refresh(); };
        el.appendChild(d);
      }
      if (!hit.length) el.innerHTML = '<div class="list-item mini">无匹配海域，请更换关键词或海区</div>';
      const st = U.el('div', 'mini');
      st.style.cssText = 'padding:4px 2px;font-size:9.5px;color:var(--muted)';
      st.textContent = '命名海域 ' + all.length + ' 个（15″ 原始精度）+ 亚太 30″ 全覆盖 + 全球 1′ 全覆盖 —— 全部离线可用';
      el.appendChild(st);
    }
    // 区域信息
    if (UI._lists.geoInfo) {
      const r = s.region;
      UI._lists.geoInfo.innerHTML = r ?
        '<div class="kv-line"><span>区域</span><b>' + r.name + '</b></div>' +
        '<div class="kv-line"><span>经纬度</span><b>' + r.lonMin.toFixed(3) + '~' + r.lonMax.toFixed(3) + '°E / ' + r.latMin.toFixed(3) + '~' + r.latMax.toFixed(3) + '°N</b></div>' +
        '<div class="kv-line"><span>网格</span><b>' + r.nx + ' × ' + r.ny + '</b></div>' +
        '<div class="kv-line"><span>水深范围</span><b>' + (r.stats ? r.stats.minDepth.toFixed(0) + '~' + r.stats.maxDepth.toFixed(0) : '—') + ' m</b></div>' +
        '<div class="kv-line"><span>溯源</span><b>GEBCO_2026</b></div>' :
        '<div class="mini">尚未选定海域。请先在上方选择内置样本并圈选。</div>';
    }
    // 环境说明
    if (UI._lists.envDesc) {
      if (s.env.profileOrigin === 'woa23') {
        UI._lists.envDesc.textContent = '当前 SSP 来自 WOA23 真实气候态（按区域中心与月份插值），非模板。';
      } else {
        const t = E.templates[s.env.template];
        UI._lists.envDesc.textContent = t ? t.desc : (s.env.template === 'woa23' ? '尚未加载 WOA23 —— 请点下方「按位置与月份加载 WOA23 剖面」。' : '');
      }
    }
    if (UI._lists.absInfo) {
      const f = s.cfg.freq;
      UI._lists.absInfo.innerHTML = 'Thorp 吸收 @ <b>' + U.fmt(f, 0) + ' Hz</b> = <b>' + U.fmt(E.absorptionDBperKm(f, s.env), 3) + ' dB/km</b>' +
        ' ｜ 声道轴 ' + U.fmt(E.channelAxis(s.env), 0) + ' m ｜ 表层 ' + U.fmt(s.env.ssp[0].c, 1) + ' m/s';
    }
    if (UI._lists.noiseInfo) {
      const n = s.env.noise || (s.env.noise = E.defaultNoise());
      const st = E.noiseSeaStates[Math.max(0, Math.min(6, Math.round(n.seaState || 0)))];
      UI._lists.noiseInfo.innerHTML = '当前谱：' + (n.custom ? '<b>手动编辑</b>（重选海况 / 航运将重置为预设）' :
        '海况 ' + n.seaState + ' 预设（' + st.label + '）') +
        ' ｜ 10 Hz~10 kHz 总噪声级 <b>' + U.fmt(E.noiseTotalLevel(n.spec), 1) + ' dB re 1μPa</b>' +
        ' ｜ 连续谱节点 ' + ((n.spec && n.spec.knots) || []).length + ' 个' +
        (n.on ? '' : ' ｜ <span style="color:var(--muted)">未开启叠加</span>');
    }
    // SSP 编辑器
    if (UI._lists.sspEditor && !UI._lists.sspEditor._dirty) {
      UI._lists.sspEditor.value = s.env.ssp.map(p => p.z.toFixed(1) + ',' + p.c.toFixed(2)).join('\n');
    }
    // 底质分区列表
    if (UI._lists.zones) {
      const el = UI._lists.zones; el.innerHTML = '';
      if (!s.env.bottomZones.length) el.innerHTML = '<div class="list-item mini">无分区，全区域使用默认底质</div>';
      s.env.bottomZones.forEach((z, i) => {
        const d = U.el('div', 'list-item' + (UI._sel.zoneIdx === i ? ' sel' : ''));
        d.innerHTML = '<span class="nm"></span><span class="badge on">' + (E.bottomTypes[z.type] || {}).name + '</span>';
        d.querySelector('.nm').textContent = '分区 ' + (i + 1) + '  u[' + z.u0.toFixed(2) + ',' + z.u1.toFixed(2) + '] v[' + z.v0.toFixed(2) + ',' + z.v1.toFixed(2) + ']';
        d.onclick = () => { UI._sel.zoneIdx = i; UI.refresh(); };
        el.appendChild(d);
      });
    }
    // 声源列表（V6.0：●/○ 启停开关 + 停用置灰；再次点击已选中行 = 取消选中 → 下方参数表收起）
    if (UI._lists.sources) {
      const el = UI._lists.sources; el.innerHTML = '';
      if (!s.sources.length) el.innerHTML = '<div class="list-item mini">无声源 —— 从上方「从声源库添加声源」下拉添加</div>';
      s.sources.forEach((src, i) => {
        const sel = UI._sel.srcIdx === i;
        const d = U.el('div', 'list-item' + (sel ? ' sel' : '') + (src.enabled ? '' : ' off'));
        // V6.0：启用 / 停用开关（停用的声源不进入仿真）
        const tg = U.el('span', 'item-tgl' + (src.enabled ? ' on' : ''));
        tg.textContent = src.enabled ? '●' : '○';
        tg.title = src.enabled ? '点击停用（停用后不参与仿真）' : '点击启用';
        tg.onclick = ev => { ev.stopPropagation(); if (UI.A.toggleSource) UI.A.toggleSource(i); };
        d.appendChild(tg);
        const nm = U.el('span', 'nm'); nm.textContent = src.name + ' (' + src.depth.toFixed(0) + ' m)';
        d.appendChild(nm);
        const bd = U.el('span', 'badge ' + (src.enabled ? 'on' : ''));
        bd.textContent = (src.enabled ? '' : '停用 · ') + U.fmt(src.sl, 0) + ' dB';
        d.appendChild(bd);
        d.onclick = () => {
          UI._sel.srcIdx = (UI._sel.srcIdx === i) ? -1 : i;   // V6.0：再次点击取消选中（按当前状态判断，防止重绘后节点陈旧）
          UI.refresh();
          if (UI._sel.srcIdx >= 0 && UI.A.onChange) UI.A.onChange('selectSource', i);
        };
        // V3.1：行内删除（任意声源可删，含最后一个）
        const xd = U.el('span', 'item-del'); xd.textContent = '×'; xd.title = '删除该声源';
        xd.onclick = ev => { ev.stopPropagation(); UI.A.delSource(i); };
        d.appendChild(xd);
        el.appendChild(d);
      });
    }
    // V6.0：参数表只在选中声源后显示；未选中显示占位说明
    if (UI._lists.srcForm && UI._lists.srcEmpty) {
      const has = UI._sel.srcIdx >= 0 && !!s.sources[UI._sel.srcIdx];
      UI._lists.srcForm.style.display = has ? '' : 'none';
      UI._lists.srcEmpty.style.display = has ? 'none' : '';
    }
    // V6.0：SL 行在谱绑定后只读；噪声谱信息行
    {
      const slRow = UI._rows.find(r => r.path === 'view.srcSL');
      const cur = s.sources[UI._sel.srcIdx];
      if (slRow) slRow.r._input.disabled = !!(cur && cur.spec);
      if (UI._lists.srcSpecInfo) {
        if (cur && cur.spec && cur.type === 'noise') {
          const sp = cur.spec;
          const ln = (sp.lines || []).filter(l => l.on !== false).length;
          UI._lists.srcSpecInfo.innerHTML = '✔ 谱已绑定：总声源级 <b>' + U.fmt(cur.sl, 1) + ' dB</b>（由谱积分自动计算）· 线谱 ' +
            ln + ' 条 · 连续谱节点 ' + (sp.knots || []).length + ' 个<br>' +
            '<span style="color:var(--muted)">发射波形按此谱成形；SL 栏已锁定，修改请进「噪声谱编辑器」。</span>';
        } else {
          UI._lists.srcSpecInfo.innerHTML = '尚未绑定噪声谱：当前连续谱为「中心频率 ± 带宽/2」的带通成型，线谱由下方频率表管理。<br>' +
            '<span style="color:var(--muted)">点击「噪声谱编辑器」可逐段调节谱形、添加螺旋桨 / 主机 / 汽轮机线谱，总声源级自动积分。</span>';
        }
      }
    }
    // V6.2：接收单元列表 —— 与声源列表同一套交互（选中式参数表 + 自动编号 + 行内删除）
    if (UI._lists.receivers) {
      const el = UI._lists.receivers; el.innerHTML = '';
      if (!s.receivers.length) el.innerHTML = '<div class="list-item mini">无接收单元 —— 从上方「从接收单元库添加接收单元」下拉添加</div>';
      s.receivers.forEach((r, i) => {
        const sel = UI._sel.rxIdx === i;
        const d = U.el('div', 'list-item' + (sel ? ' sel' : '') + (r.enabled === false ? ' off' : ''));
        const nm = U.el('span', 'nm'); nm.textContent = r.name;
        d.appendChild(nm);
        const bd = U.el('span', 'badge');
        bd.textContent = (r.type === 'point' ? '单点' : (r.nElements + ' 元阵'));
        d.appendChild(bd);
        const bd2 = U.el('span', 'badge'); bd2.textContent = U.fmt(r.depth, 0) + ' m';
        d.appendChild(bd2);
        d.onclick = () => {
          UI._sel.rxIdx = (UI._sel.rxIdx === i) ? -1 : i;   // 再次点击 = 取消选中 → 参数表收起
          UI.refresh();
          if (UI._sel.rxIdx >= 0 && UI.A.onChange) UI.A.onChange('selectReceiver', i);
        };
        const xd = U.el('span', 'item-del'); xd.textContent = '×'; xd.title = '删除该接收单元';
        xd.onclick = ev => { ev.stopPropagation(); UI.A.delReceiver(i); };
        d.appendChild(xd);
        el.appendChild(d);
      });
    }
    // V6.2：接收单元参数表只在列表选中后显示
    if (UI._lists.rxForm && UI._lists.rxEmpty) {
      const cur = s.receivers[UI._sel.rxIdx];
      const has = UI._sel.rxIdx >= 0 && !!cur;
      UI._lists.rxForm.style.display = has ? '' : 'none';
      UI._lists.rxEmpty.style.display = has ? 'none' : '';
      if (has && UI._lists.rxLibNote) {
        const L = AR.library[cur.arrayKey] || {};
        UI._lists.rxLibNote.innerHTML = '<b>' + cur.name + '</b> · 型号「' + (L.name || cur.arrayKey) + '」：' + (L.note || '') +
          '<br><span style="color:var(--muted)">' + (cur.type === 'point' ? '单点接收：只出时域波形 / TL / 多途到达结构' : '阵列接收：按波达方向合成 ' + cur.nElements + ' 个阵元信号，可做 CBF 方位谱') + '</span>';
      }
    }
    // 分析对象下拉
    const sigSel = UI._rows.find(r => r.path === 'view.sigRx');
    if (sigSel) {
      const names = s.receivers.map((r, i) => ({ v: i, t: r.name }));
      sigSel.r._input.innerHTML = '';
      for (const n of names) { const o = document.createElement('option'); o.value = n.v; o.textContent = n.t; sigSel.r._input.appendChild(o); }
      sigSel.r._input.value = String(s.view.sigRx);
    }
    // 模型说明（V3.2：写入「模型选型」标题的悬浮提示，不再占版面）
    if (UI._lists.modelInfo) {
      const m = P.models[s.cfg.model];
      U.tip(UI._lists.modelInfo, m ? '<b>' + m.name + '</b><br>适用频段：' + m.band +
        '<br>适用距离：' + m.range + '<br>优点：' + m.pros + '<br>局限：' + m.cons : '');
      U.tipDot(UI._lists.modelInfo);
    }
    // 性能提示（V3.2：写入标题的悬浮提示；V5.2 起挂在「计算结果」标题上）
    if (UI._lists.perf) U.tip(UI._lists.perf, OAS.Compute.performanceHint(s.cfg));
    // 计算结果
    if (UI._lists.calcResult) {
      const f = s.field;
      UI._lists.calcResult.innerHTML = f ?
        '<div class="kv-line"><span>模型</span><b>' + (P.models[f.model] || {}).short + '</b></div>' +
        '<div class="kv-line"><span>频率 / 距离</span><b>' + U.fmt(f.freq, 0) + ' Hz / ' + U.fmt(f.ranges[f.ranges.length - 1] / 1000, 1) + ' km</b></div>' +
        '<div class="kv-line"><span>网格</span><b>' + f.meta.nAz + ' × ' + f.meta.nR + ' × ' + f.meta.nZ + '</b></div>' +
        '<div class="kv-line"><span>耗时</span><b>' + U.fmt(f.meta.elapsedMS / 1000, 1) + ' s</b></div>' +
        '<div class="kv-line"><span>信号级结果</span><b>' + s.signalResults.length + ' 路</b></div>' :
        '<div class="mini">尚无计算结果</div>';
    }
    // DT 显示
    if (UI._lists.dtOut) UI._lists.dtOut.innerHTML = '<span>当前检测阈</span><b>DT = ' + U.fmt(s.sonar.dt, 2) + ' dB</b>';
    // 探测统计
    if (UI._lists.sonarStat) {
      const st = s.sonarStats;
      UI._lists.sonarStat.innerHTML = st ?
        '<div class="kv-line"><span>被探面积占比</span><b>' + U.fmt(st.coverage * 100, 1) + ' %</b></div>' +
        '<div class="kv-line"><span>最大探测距离</span><b>' + U.fmt(st.maxDetectRange / 1000, 1) + ' km</b></div>' +
        '<div class="kv-line"><span>TL 最小/最大/平均</span><b>' + U.fmt(st.tlMin, 0) + '/' + U.fmt(st.tlMax, 0) + '/' + U.fmt(st.tlMean, 1) + ' dB</b></div>' +
        '<div class="kv-line"><span>可探测 / 临界 / 不可</span><b>' + st.detectCells + ' / ' + st.criticalCells + ' / ' + st.undetectCells + '</b></div>' :
        '<div class="mini">尚未计算被探范围</div>';
    }
    // 信号信息（V6.2：明确写出参与合成的声源数量与名称）
    const sigRes = s.signalResults[s.view.sigRx];
    if (UI._lists.sigInfo) {
      const r = sigRes;
      const names = (r && r.parts) ? r.parts.map(p => p.name).join(' + ') : '';
      UI._lists.sigInfo.innerHTML = r ? '当前接收单元：<b>' + r.name + '</b> ｜ RMS ' + U.fmt(r.an.levelDB, 1) +
        ' dB re 1μPa ｜ 采样率 ' + U.fmt(r.sig.fs, 0) + ' Hz<br>' +
        (r.nSrc > 1
          ? '合成声源：<b>' + r.nSrc + ' 个</b>（' + names + '）—— 时域波形 / 频谱 / 到达结构均为多源叠加结果'
          : '合成声源：<b>1 个</b>（' + names + '）') :
        '<span class="mini">尚未合成信号</span>';
    }
    // V6.2：多源贡献明细表（距离 / 首发时延 / 到达条数 / 该源自身接收级）
    if (UI._lists.sigSrcs) {
      const el = UI._lists.sigSrcs;
      if (sigRes && sigRes.parts && sigRes.parts.length) {
        let html = '<div class="kv-head">各声源贡献（合成前独立计算）</div>';
        sigRes.parts.forEach((p, i) => {
          const lv = p.an && isFinite(p.an.levelDB) ? U.fmt(p.an.levelDB, 1) + ' dB' : '—';
          /* V6.5：把「为什么这个源的波形是平的 / 很弱」直接写在表上 ——
           * TL 是该源到该接收点的点传播损失；影区（射线模型无本征声线）与
           * 虚抵达（波动模型补的锚点）如实标注，不再让用户对着一条直线猜。 */
          const tlTxt = (p.tlPoint !== undefined && isFinite(p.tlPoint)) ? ' ｜ TL ' + U.fmt(p.tlPoint, 1) + ' dB' : '';
          const tag = p.shadow ? ' <b style="color:var(--danger)">影区·无到达</b>'
            : (p.synthetic ? ' <b title="射线几何找不到路径，已按模型 TL 补一条几何时延的抵达">*虚抵达</b>' : '');
          html += '<div class="kv-line"><span><i class="sw-dot" style="background:' + seriesColor(i) + '"></i>' + p.name + '</span><b>' +
            U.fmt(p.R / 1000, 1) + ' km ｜ τ₁ ' + U.fmt(p.tau1, 3) + ' s ｜ ' + p.arrivals.length + ' 条 ｜ ' + lv + tlTxt + tag + '</b></div>';
        });
        html += '<div class="mini" style="margin-top:3px">多个声源在接收端<b>时域逐点相加</b>（信道与阵列对源信号线性，物理精确）；' +
          '接收自噪声只加一次。频谱图中彩色细线为各源单独到达的谱，粗线为合成总谱；' +
          '「接收时域波形」标题栏的色块开关可分别显示 / 隐藏各源曲线与总波形（色点与上表一致）。</div>';
        el.innerHTML = html;
      } else {
        el.innerHTML = '';
      }
    }
    // 状态栏
    const setTxt = (id, t) => { const e = document.getElementById(id); if (e) e.textContent = t; };
    setTxt('st-region', '区域：' + (s.region ? s.region.name : '未选择'));
    setTxt('st-model', '模型：' + (P.models[s.cfg.model] || {}).short);
    setTxt('st-points', '声源 ' + s.sources.length + ' · 接收 ' + s.receivers.length);
  };

  UI.setTab = function (tab) {
    U.$$('#tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    U.$$('#panels .panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + tab));
  };
  UI.toast = function (msg, ms) {
    const t = document.getElementById('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(UI._toastT); UI._toastT = setTimeout(() => t.classList.remove('show'), ms || 3200);
  };
  UI.modal = function (titleText, bodyHTML, footHTML, onFoot) {
    const mask = document.getElementById('modal-mask');
    document.getElementById('modal-title').textContent = titleText;
    document.getElementById('modal-body').innerHTML = bodyHTML;
    const foot = document.getElementById('modal-foot');
    foot.innerHTML = footHTML || '<button class="btn" onclick="document.getElementById(\'modal-mask\').classList.remove(\'show\')">关闭</button>';
    mask.classList.add('show');
    if (onFoot) onFoot(foot);
    return foot;
  };
  UI.closeModal = () => document.getElementById('modal-mask').classList.remove('show');
  UI.getSel = () => UI._sel;
  /* V7.4：把某个参数（按 path）在左侧参数面板里的滑条同步到指定值 ——
   * 板块③浮层的「检测阈 DT」与评估面板的「检测阈 DT」是同一个变量，
   * 拖动浮层滑条时用本方法直接回写控件（不重建 DOM，避免打断拖动、丢掉焦点）。 */
  UI.syncRange = function (path, v) {
    const it = UI._rows.find(r => r.path === path);
    if (!it || !it.r._input) return false;
    const inp = it.r._input;
    if (document.activeElement === inp) return false;
    if (Math.abs(parseFloat(inp.value) - v) < 1e-9) return true;
    inp.value = String(v);
    const out = it.r.querySelector('.range-out');
    if (out) out.textContent = String(v);
    return true;
  };

})(window.OAS);
