/* ============================================================================
 * compute-scheduler.js —— 分片异步计算调度层（V6.3 由 worker-bridge.js 精简而来）
 *
 * 为什么需要这一层：交付要求「双击 .html 即可运行」（file:// 协议）。浏览器在
 * file:// 下禁止 new Worker('local.js')、也禁止 fetch 本地文件，所以外部 Worker
 * 与 ES Module 都不可用。本层把全场计算按**方位**切成 chunk，chunk 之间
 * setTimeout(..., 0) 让出事件循环 —— 长算时页面保持可响应、进度可刷新、
 * 运行按钮可随时终止。
 *
 * V6.3 清理：删掉从未接通的 WebWorker 预留通道
 *   （mode='worker' / workerSupported / createBlobWorker / attachWorker /
 *     detachWorker / cancelAll 及 run() 里的 postMessage 分支）。
 *   这些接口没有任何调用方，却让「计算架构」看起来比实际复杂一倍。
 *   保留的对外接口只有两个：
 *     C.run(cfg, onProgress, onDone) -> {cancel(), promise}
 *     C.performanceHint(cfg) -> string
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util, P = OAS.Prop;
  const C = {};

  /**
   * 统一入口：异步计算全场。返回 handle {cancel(), promise}。
   * onProgress(ratio, text)；onDone(result | {cancelled:true} | {error})
   */
  C.run = function (cfg, onProgress, onDone) {
    let resolveP;
    const promise = new Promise(r => { resolveP = r; });
    const handle = { cancelled: false, promise, cancel() { this.cancelled = true; } };
    const finish = res => {
      resolveP(res);
      if (onDone) onDone(res);
    };

    const nAz = Math.max(1, cfg.nAzimuth || 1);
    const azimuths = U.linspace(0, 2 * Math.PI * (1 - 1 / nAz), nAz);
    const grids = P.makeGrids(cfg);
    const tl = [], fans = [];
    const t0 = Date.now();
    let a = 0;
    const buildResult = () => ({
      model: cfg.model, freq: cfg.freq, srcDepth: cfg.srcDepth,
      ranges: Array.from(grids.rGrid), depths: Array.from(grids.depthGrid),
      azimuths: Array.from(azimuths), tl, fans,
      coherence: cfg.coherence, spreading: cfg.spreading,
      meta: {
        elapsedMS: Date.now() - t0, nAz, nR: cfg.nRange, nZ: cfg.nDepth,
        resolution: cfg.resolution, engine: 'chunked-main-thread'
      }
    });

    function step() {
      if (handle.cancelled) { finish({ cancelled: true }); return; }
      if (a >= nAz) { finish(buildResult()); return; }
      const az = azimuths[a];
      try {
        const bathyFn = cfg.buildBathy ? cfg.buildBathy(az) : (() => cfg.env.bottomDepth || 1000);
        const typeFn = cfg.buildType ? cfg.buildType(az) : (() => cfg.env.bottomType || 'sand');
        const s = P.computeSlice(cfg, bathyFn, typeFn, a, nAz, grids,
          (p, txt) => { if (onProgress) onProgress((a + p) / nAz, txt); });
        tl.push(s.tl); fans.push(s.fan || null);
      } catch (err) {
        finish({ error: String((err && err.message) || err) }); return;
      }
      a++;
      if (onProgress) onProgress(a / nAz, '方位 ' + a + '/' + nAz + ' 完成');
      setTimeout(step, 0);   // 让出事件循环：进度刷新、按钮可点、页面不卡死
    }
    setTimeout(step, 0);
    return handle;
  };

  /** 性能提示（供界面悬停显示） */
  C.performanceHint = function (cfg) {
    const p = P.resolutionPresets[cfg.resolution] || P.resolutionPresets.mid;
    const cells = p.nRange * p.nDepth * p.nAzimuth;
    return '当前精度：' + p.label + ' ｜ 网格单元 ' + (cells / 1000).toFixed(0) + 'k ｜ ' +
      p.nAzimuth + ' 方位 × ' + p.nAngles + ' 声线。远距离 / 高精度 / 大量阵元会显著增加耗时，' +
      '可切换低精度档位或减小最大距离。计算以分片异步方式执行，页面保持可响应。';
  };

  OAS.Compute = C;
})(window.OAS);
