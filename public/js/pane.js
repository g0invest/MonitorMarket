// Un panel de gráfico: velas + volumen, leyenda OHLC, histórico infinito, vela en vivo, indicadores
// y repetición de velas (replay).
import { t as tr } from './i18n.js';
import {
  createChart, CandlestickSeries, HistogramSeries, LineSeries, AreaSeries, CrosshairMode, ColorType, LineStyle, LineType, PriceScaleMode,
} from '/vendor/lightweight-charts.mjs';
import { toChartTime, crosshairLabel, tickMark, TF_MS, tfLabel, countdown } from './time.js';
import { byId, getDef, defError, defaults, DEFAULT_SET } from './ind/registry.js';
import { IndicatorPrimitive, renderTable } from './ind/render.js';
import { openSettings, popMenu } from './settings.js';
import { DrawingLayer, copyText } from './drawings.js';
import { AlertLines } from './alerts.js';

export const THEME = {
  bg: '#131313',
  grid: 'rgba(255,255,255,0.035)',
  text: '#b2b5be',
  border: '#262626',
  up: '#089981',
  down: '#f23645',
  upVol: 'rgba(8,153,129,0.45)',
  downVol: 'rgba(242,54,69,0.45)',
  font: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
};

const HISTORY_TARGET = 5000; // velas que se cargan de entrada (calentamiento de indicadores, como TV)
const HTF_WARMUP = 400;      // velas extra del TF superior antes de la primera del chart

/** Ajustes del gráfico por defecto (Configuración → se guardan en data/state/settings.json). */
export const CHART_DEFAULTS = {
  upColor: '#089981', downColor: '#f23645', wickUp: '#089981', wickDown: '#f23645', borderVisible: false,
  lineColor: '#2962FF', lineWidth: 2,
  bg: '#131313', grid: true, crosshair: 'Normal', countdown: true, rightOffset: 12,
  // líneas de referencia (como TradingView): cierre del día anterior y máximo/mínimo del rango visible
  prevClose: false, prevCloseColor: '#787B86', prevCloseStyle: 'Discontinua',
  hiLo: false, hiLoColor: '#B2B5BE', hiLoStyle: 'Punteada',
  // etiqueta de cada línea: 'both' nombre y precio · 'name' solo «Máx/Mín/Cierre ant.» · 'price' solo el precio en la escala · 'none' solo la línea
  prevCloseLabel: 'both', hiLoLabel: 'both',
};
const REF_STYLE = { 'Sólida': LineStyle.Solid, 'Discontinua': LineStyle.Dashed, 'Punteada': LineStyle.Dotted };

export class ChartPane {
  static uid = 0;
  /**
   * @param {HTMLElement} root
   * @param {{symbol:string, tf:string, indicators?:any[]}} state
   * @param {{feed:any, meta:(s:string)=>any, onActivate:(p:ChartPane)=>void, onSymbolClick:(p:ChartPane)=>void, onTfClick:(p:ChartPane)=>void, onChange:()=>void}} ctx
   */
  constructor(root, state, ctx) {
    this.ctx = ctx;
    this.symbol = state.symbol;
    this.tf = state.tf;
    this.bars = [];
    this.pending = [];
    this.loadToken = 0;
    this.loadingOlder = false;
    this.exhausted = false;
    this.hoverIdx = null;
    this.barColors = [];
    this.htf = new Map(); // tf -> {bars, unsub, ready}
    this.inds = [];
    this.chartType = ['line', 'hollow'].includes(state.chartType) ? state.chartType : 'candles';
    this.logScale = !!state.logScale;
    this.mainSize = state.mainSize > 0 ? state.mainSize : 3; // proporción del panel de velas frente a cada indicador (1)
    this.volColors = { up: THEME.upVol, dn: THEME.downVol };

    this.el = document.createElement('div');
    this.el.className = 'pane';
    this.el.innerHTML = `
      <div class="legend">
        <div class="legend-row lg-main">
          <img class="lg-ico" alt="">
          <button class="lg-sym" title="Cambiar símbolo · clic derecho: opciones de la leyenda"></button>
          <span class="lg-dot">·</span>
          <button class="lg-tf" title="Cambiar temporalidad"></button>
          <span class="lg-dot">·</span>
          <span class="lg-ex">Binance</span>
          <span class="lg-mkt" data-notr hidden><i class="mk-dot"></i><span class="mk-txt"></span></span>
          <span class="lg-ohlc"></span>
        </div>
        <div class="lg-inds"></div>
      </div>
      <div class="chart"></div>
      <div class="ind-table" hidden></div>
      <div class="replay-cursor" hidden></div>
      <div class="replay-bar" hidden></div>
      <div class="pane-msg" hidden></div>
      <button class="sub-fold" hidden title="Plegar / desplegar este panel (se oculta sin quitar el indicador)"><svg viewBox="0 0 18 18" class="i-fold"><path d="M4 7l5 4 5-4"/><path d="M4 13.5h10"/></svg><svg viewBox="0 0 18 18" class="i-unfold"><path d="M4 11l5-4 5 4"/><path d="M4 4.5h10"/></svg></button>
      <div class="fold-tags"></div>
      <div class="pane-infos"></div>
      <button class="sub-max" hidden title="Expandir / restaurar este panel (doble clic)"><svg viewBox="0 0 18 18" class="i-exp"><path d="M3.5 7V3.5H7M11 3.5h3.5V7M14.5 11v3.5H11M7 14.5H3.5V11"/></svg><svg viewBox="0 0 18 18" class="i-col"><path d="M7 3.5V7H3.5M14.5 7H11V3.5M11 14.5V11h3.5M3.5 11H7v3.5"/></svg></button>
      <div class="pane-corner">
        <button class="go-live" hidden title="Ir al precio actual (tiempo real)"><svg viewBox="0 0 18 18"><path d="M4 4.5l4.5 4.5L4 13.5M9.5 4.5L14 9l-4.5 4.5"/></svg></button>
        <button class="pane-max" title="Expandir / restaurar este gráfico (Alt+clic)"><svg viewBox="0 0 18 18" class="i-exp"><path d="M10.5 3.5h4v4M14.5 3.5L10 8M7.5 14.5h-4v-4M3.5 14.5L8 10"/></svg><svg viewBox="0 0 18 18" class="i-col"><path d="M14 8h-4V4M10 8l4.5-4.5M4 10h4v4M8 10l-4.5 4.5"/></svg></button>
      </div>
      <button class="as-btn on" title="Escala automática del precio (también: doble clic en la escala)">A</button>`;
    root.append(this.el);
    // paneles estrechos (pantalla dividida, 4 gráficos): leyenda y tabla compactas para que no se monten
    this.sizeObs = new ResizeObserver(() => {
      const w = this.el.clientWidth;
      this.el.classList.toggle('narrow', w > 0 && w < 560);
      this.el.classList.toggle('tiny', w > 0 && w < 380);
      cancelAnimationFrame(this.foldRaf);
      this.foldRaf = requestAnimationFrame(() => { if (this.inds?.some((x) => x.collapsed)) this.applyPaneSizes(); else this.placePaneInfos(); this.placeCorner(); });
    });
    this.sizeObs.observe(this.el);

    this.$ = (sel) => this.el.querySelector(sel);
    this.$('.lg-sym').onclick = (e) => { e.stopPropagation(); ctx.onActivate(this); ctx.onSymbolClick(this); };
    this.$('.lg-tf').onclick = (e) => { e.stopPropagation(); ctx.onActivate(this); ctx.onTfClick(this); };
    this.$('.lg-main').addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); this.legendMenu(e.clientX, e.clientY); });
    this.applyLegendPrefs();
    this.onLegendPrefs = () => this.applyLegendPrefs();
    window.addEventListener('legend-prefs', this.onLegendPrefs);
    this.el.addEventListener('pointerdown', () => ctx.onActivate(this), true);
    // los separadores de paneles los arrastra la librería: al soltar, se guardan las proporciones
    this.el.addEventListener('pointerup', () => { if (this.chart.panes().length > 1) setTimeout(() => { this.capturePaneSizes(); this.placePaneInfos(); this.placeFoldTags(); }, 0); });

    this.chart = createChart(this.$('.chart'), {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: THEME.bg },
        textColor: THEME.text,
        fontFamily: THEME.font,
        fontSize: 11,
        attributionLogo: true, // requisito de la licencia de Lightweight Charts
        // separador entre el gráfico y los paneles de indicadores: casi invisible, como en TradingView
        panes: { separatorColor: 'rgba(255,255,255,0.07)', separatorHoverColor: 'rgba(255,255,255,0.18)', enableResize: true },
      },
      grid: { vertLines: { color: THEME.grid }, horzLines: { color: THEME.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#8a8a8a', style: LineStyle.Dashed, labelBackgroundColor: '#2e2e2e' },
        horzLine: { color: '#8a8a8a', style: LineStyle.Dashed, labelBackgroundColor: '#2e2e2e' },
      },
      rightPriceScale: { borderColor: THEME.border, scaleMargins: { top: 0.08, bottom: 0.2 } },
      timeScale: {
        borderColor: THEME.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 12,
        barSpacing: 7,
        tickMarkFormatter: tickMark,
      },
      localization: { timeFormatter: crosshairLabel, locale: (globalThis.CM_LOCALE || 'es-CO') },
    });

    this.volume = this.chart.addSeries(HistogramSeries, {
      priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false, visible: false,
    });
    this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: THEME.up, downColor: THEME.down, borderVisible: false,
      wickUpColor: THEME.up, wickDownColor: THEME.down,
    });
    this.line = this.chart.addSeries(LineSeries, {
      color: '#2962FF', lineWidth: 2, visible: false, priceLineVisible: true, lastValueVisible: true, crosshairMarkerVisible: true,
    });

    // Cuenta regresiva de la vela abierta, debajo de la etiqueta del último precio (como TradingView)
    const self = this;
    this.countdownPrim = {
      attached: ({ requestUpdate }) => { self.cdUpdate = requestUpdate; },
      detached: () => {},
      updateAllViews: () => {},
      paneViews: () => [],
      priceAxisViews: () => {
        const last = self.bars.at(-1);
        if (!last || !self.settings().countdown || self.replay) return [];
        const y = self.candles.priceToCoordinate(last.c);
        if (y === null) return [];
        const up = last.c >= last.o;
        const s = self.settings();
        const bg = self.chartType === 'line' ? s.lineColor : up ? s.upColor : s.downColor;
        const txt = countdown(last.t + TF_MS[self.tf] - Date.now());
        return [{ coordinate: () => y + 17, text: () => txt, textColor: () => '#FFFFFF', backColor: () => bg, visible: () => true, tickVisible: () => false }];
      },
    };
    this.candles.attachPrimitive(this.countdownPrim);
    // nombre de las líneas de referencia en modo «solo el nombre» (la librería oculta el título si no muestra el precio)
    this.refNames = [];
    this.refNamePrim = {
      attached: ({ requestUpdate }) => { self.refNameUpdate = requestUpdate; },
      detached: () => {},
      updateAllViews: () => {},
      paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
        for (const n of self.refNames) {
          const y = self.candles.priceToCoordinate(n.price);
          if (y === null || y < 0 || y > mediaSize.height) continue;
          g.font = `11px -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, sans-serif`;
          const w = g.measureText(n.title).width + 10, h = 16, x = mediaSize.width - w - 4;
          g.fillStyle = n.color; g.beginPath(); (g.roundRect ? g.roundRect(x, y - h / 2, w, h, 2) : g.rect(x, y - h / 2, w, h)); g.fill();
          const [r, gg, b] = n.color.startsWith('#') ? (n.color.slice(1).match(/[0-9a-f]{2}/gi) ?? ['78', '7B', '86']).map((v) => parseInt(v, 16)) : (n.color.match(/[\d.]+/g) ?? [120, 123, 134]).map(Number);
          g.fillStyle = (r * 299 + gg * 587 + b * 114) / 1000 > 150 ? '#000' : '#fff';
          g.textAlign = 'left'; g.textBaseline = 'middle';
          g.fillText(n.title, x + 5, y + 0.5);
        }
      }) }) }],
    };
    this.candles.attachPrimitive(this.refNamePrim);

    this.drawings = new DrawingLayer(this, ctx.drawApp);
    if (ctx.alerts?.()) this.alertLines = new AlertLines(this, ctx.alerts());
    if (ctx.agenda?.()) this.eventMarkers = ctx.agenda().attach(this);
    if (ctx.trading?.()) this.positionLines = ctx.trading().attach(this);

    // Repetición: elegir la vela de inicio con un clic
    const chartEl = this.$('.chart');
    chartEl.addEventListener('pointermove', (e) => {
      if (!this.replaySelecting) return;
      const r = chartEl.getBoundingClientRect();
      const c = this.$('.replay-cursor');
      c.hidden = false;
      c.style.left = `${e.clientX - r.left}px`;
    });
    chartEl.addEventListener('pointerdown', (e) => {
      if (!this.replaySelecting || e.button !== 0) return;
      e.stopPropagation(); e.preventDefault();
      const r = chartEl.getBoundingClientRect();
      const l = this.chart.timeScale().coordinateToLogical(e.clientX - r.left);
      const src = this.replay ? this.replay.full : this.bars;
      const idx = Math.max(10, Math.min(src.length - 2, Math.round(l ?? src.length - 2)));
      this.replaySelecting = false;
      this.$('.replay-cursor').hidden = true;
      this.el.classList.remove('replay-select');
      this.message(null);
      this.startReplay(idx);
    }, true);

    // Rueda sobre la escala de precios (derecha): estira / encoge el precio hacia arriba y abajo, como arrastrar la
    // escala (en el gráfico, la rueda sigue estirando / encogiendo el tiempo). Doble clic en la escala = automática.
    this.$('.chart').addEventListener('wheel', (e) => this.wheelPriceScale(e), { capture: true, passive: false });
    // botón «A» (esquina inferior derecha, bajo la escala de precios): escala automática sí / no, como TradingView.
    // Su estado se repasa tras cualquier gesto que pueda cambiarla (arrastrar la escala, rueda, doble clic).
    this.$('.as-btn').addEventListener('click', () => this.viewAction(() => this.setAutoScale(!this.isAutoScale())));
    for (const ev of ['pointerup', 'dblclick', 'wheel']) this.$('.chart').addEventListener(ev, () => setTimeout(() => this.syncAutoBtn(), 0), { passive: true });

    // Historial de ESTE gráfico (Ctrl+Z / Ctrl+Y). Cada gesto sobre el gráfico (arrastrar, rueda, escalas, doble clic)
    // es un paso: se fotografía la vista al empezar y al terminar; si cambió, se apunta. Los cambios de activo,
    // temporalidad e indicadores los apunta la app; los dibujos tienen el suyo (se mezclan por orden de tiempo).
    this.hist = { back: [], fwd: [], mute: 0, q: null };
    this.$('.chart').addEventListener('pointerdown', () => {
      this.viewBegin();
      const up = () => { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); this.viewEnd(); };
      addEventListener('pointerup', up, true);
      addEventListener('pointercancel', up, true);
    }, true);
    this.$('.chart').addEventListener('wheel', () => { this.viewBegin(); this.viewEnd(450); }, { capture: true, passive: true });

    // Doble clic: en el gráfico → expandir este gráfico (modo 2/4); en el panel de un indicador → expandir ese panel
    this.maxPane = null;
    this.el.addEventListener('dblclick', (e) => {
      const r = this.$('.chart').getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (x > r.width - this.chart.priceScale('right').width()) return; // escala de precios: la maneja el gráfico
      const panes = this.chart.panes();
      let acc = 0, idx = -1;
      for (let k = 0; k < panes.length; k++) { const h = panes[k].getHeight(); if (y >= acc && y < acc + h) { idx = k; break; } acc += h + 1; }
      if (idx < 0) return; // eje de tiempo
      // como en TradingView: doble clic en cualquier panel (también el de velas) lo expande / restaura;
      // sin paneles de indicadores, el doble clic expande el gráfico dentro de la cuadrícula (2/4)
      if (panes.length > 1) this.toggleMaxPane(idx);
      else this.ctx.onDblMain?.(this);
    });

    this.chart.subscribeCrosshairMove((p) => {
      const i = p.logical !== undefined && p.time !== undefined ? this.indexAtTime(p.time) : -1;
      this.hoverIdx = i >= 0 ? i : null;
      this.renderLegend();
      // solo el ratón real de ESTE gráfico se reparte a los demás (la cruceta puesta por sincronía no rebota)
      if (p.sourceEvent) {
        const price = p.point ? this.mainSeries().coordinateToPrice(p.point.y) : null;
        this.ctx.onCrosshair?.(this, i >= 0 ? { t: this.bars[i].t, price, symbol: this.symbol } : null);
      }
    });
    this.el.addEventListener('pointerleave', () => this.ctx.onCrosshair?.(this, null));
    this.el.addEventListener('pointerenter', () => this.clearSyncCrosshair()); // el ratón real manda (con su línea horizontal)
    // Botón «ir al precio actual» cuando se mira atrás en el histórico
    this.$('.go-live').onclick = (e) => { e.stopPropagation(); this.viewAction(() => this.chart.timeScale().scrollToRealTime(), 1100); };
    this.$('.pane-max').onclick = (e) => { e.stopPropagation(); this.ctx.onMaximize?.(this); };
    this.el.addEventListener('pointerenter', () => this.placeCorner());
    // botón «expandir este panel» (= doble clic) sobre el panel bajo el ratón
    this.el.addEventListener('pointermove', (e) => this.hoverSubPane(e));
    this.el.addEventListener('pointerleave', () => { this.$('.sub-max').hidden = true; this.$('.sub-fold').hidden = true; });
    this.$('.sub-fold').onclick = (e) => {
      e.stopPropagation();
      const b = this.$('.sub-fold');
      this.toggleFoldPane(Number(b.dataset.idx));
      b.hidden = true; this.$('.sub-max').hidden = true;
    };
    this.$('.sub-max').onclick = (e) => {
      e.stopPropagation();
      const b = this.$('.sub-max');
      this.toggleMaxPane(Number(b.dataset.idx));
      b.hidden = true; // se recoloca con el siguiente movimiento
    };
    this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => this.syncGoLive(r));
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(() => { if (this.settings().hiLo && !this.refRaf) this.refRaf = requestAnimationFrame(() => { this.refRaf = 0; this.refLines(); }); });
    this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (r && r.from < 40) this.loadOlder();
    });

    this.offResync = ctx.feed.onResync(() => this.refreshTail());
    // el ancho de la escala de precios cambia con los dígitos del precio: el botón «A» se recoloca (comparación barata)
    this.timer = setInterval(() => { this.renderCountdown(); this.placeCorner(); }, 1000);

    this.applySettings();
    for (const cfg of state.indicators ?? DEFAULT_SET()) this.addIndicator(cfg, false);
    this.load();
  }

  settings() { return this.ctx.settings?.() ?? CHART_DEFAULTS; }

  // ---------- Leyenda: clic derecho en el ticker ----------
  legendMenu(x, y) {
    const P = legendPrefs();
    const tg = (k, label) => ({ label: `${P[k] ? '☑' : '☐'} ${label}`, onClick: () => { P[k] = !P[k]; saveLegendPrefs(P); } });
    const m = this.ctx.meta(this.symbol);
    popMenu(x, y, [
      tg('ohlc', 'Valores de la vela (A · Máx · Mín · C)'),
      tg('change', 'Cambio de la vela'),
      tg('indicators', 'Indicadores en la leyenda'),
      tg('indValues', 'Valores de los indicadores'),
      tg('collapsed', 'Contraer indicadores (deja el volumen)'),
      '-',
      { label: '📋 Copiar ticker', onClick: () => copyText(m?.id ?? this.symbol, x, y) },
    ]);
  }
  applyLegendPrefs() {
    const P = legendPrefs();
    this.el.classList.toggle('no-ohlc', !P.ohlc);
    this.el.classList.toggle('no-change', !P.change);
    this.el.classList.toggle('no-inds', !P.indicators);
    this.el.classList.toggle('no-indvals', !P.indValues);
    this.el.classList.toggle('lg-collapsed', !!P.collapsed);
    const t = this.$('.lg-toggle');
    if (t) t.title = P.collapsed ? 'Mostrar los indicadores' : 'Contraer los indicadores (el volumen sigue visible)';
  }

  // ---------- Repetición de velas ----------
  /** Modo "elegir inicio": el siguiente clic en el gráfico fija la vela desde la que se repite. */
  startReplaySelect() {
    if (!this.bars.length) return;
    this.replaySelecting = true;
    this.el.classList.add('replay-select');
    this.message('Repetición: haz clic en la vela desde la que quieres empezar · clic derecho o Esc cancela');
  }
  cancelReplaySelect() {
    if (!this.replaySelecting) return false;
    this.replaySelecting = false;
    this.el.classList.remove('replay-select');
    this.$('.replay-cursor').hidden = true;
    this.message(null);
    return true;
  }

  startReplay(idx) {
    const full = this.replay ? this.replay.full : this.bars;
    this.stopTimer();
    this.replay = { full, idx, playing: false, speed: this.replay?.speed ?? 1, timer: null };
    this.bars = full.slice(0, idx + 1);
    this.barColors = [];
    this.setSeriesData();
    this.compute(true);
    this.chart.timeScale().scrollToRealTime();
    this.renderReplayBar();
    this.ctx.onReplay?.(this, 'start', this.bars.at(-1));
  }

  /** Avanza `n` velas. */
  replayStep(n = 1) {
    const r = this.replay;
    if (!r) return;
    for (let k = 0; k < n; k++) {
      if (r.idx >= r.full.length - 1) { this.replayPause(); this.renderReplayBar('Fin: ya estás en la vela actual'); return; }
      r.idx++;
      const b = r.full[r.idx];
      this.bars.push(b);
      const i = this.bars.length - 1;
      this.candles.update(this.toCandle(b, i));
      this.volume.update(this.toVol(b));
      this.line.update(this.toLine(b));
      this.ctx.onReplay?.(this, 'step', b);
    }
    this.compute(false);
    this.renderReplayBar();
  }
  replayPlay() {
    const r = this.replay;
    if (!r || r.playing) return;
    r.playing = true;
    r.timer = setInterval(() => this.replayStep(1), 1000 / r.speed);
    this.renderReplayBar();
  }
  replayPause() {
    const r = this.replay;
    if (!r) return;
    r.playing = false;
    this.stopTimer();
    this.renderReplayBar();
  }
  replayToggle() { if (this.replay?.playing) this.replayPause(); else this.replayPlay(); }
  setReplaySpeed(v) {
    if (!this.replay) return;
    this.replay.speed = v;
    if (this.replay.playing) { this.stopTimer(); this.replay.playing = false; this.replayPlay(); }
  }
  stopTimer() { if (this.replay?.timer) { clearInterval(this.replay.timer); this.replay.timer = null; } }

  /** Sale de la repetición y vuelve al tiempo real. */
  stopReplay(silent = false) {
    this.cancelReplaySelect();
    const r = this.replay;
    if (!r) return;
    this.stopTimer();
    this.replay = null;
    this.bars = r.full;
    this.barColors = [];
    this.$('.replay-bar').hidden = true;
    if (!silent) {
      this.setSeriesData();
      this.compute(true);
      this.chart.timeScale().scrollToRealTime();
    }
    this.ctx.onReplay?.(this, 'stop');
  }

  renderReplayBar(note) {
    const r = this.replay;
    const el = this.$('.replay-bar');
    if (!r) { el.hidden = true; return; }
    el.hidden = false;
    const b = this.bars.at(-1);
    const when = b ? new Date(b.t).toLocaleString((globalThis.CM_LOCALE || 'es-CO'), { hour12: false, day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    if (!el.dataset.built) {
      el.dataset.built = '1';
      el.innerHTML = `<span class="rp-badge">REPETICIÓN</span>
        <button data-r="pick" title="Elegir otra vela de inicio">⏮</button>
        <button data-r="play" title="Reproducir / pausar (Mayús+↓)"></button>
        <button data-r="step" title="Siguiente vela (Mayús+→)">⏭</button>
        <select data-r="speed" title="Velocidad">${[0.5, 1, 2, 3, 5, 10].map((v) => `<option value="${v}">${v} vela/s</option>`).join('')}</select>
        <span class="rp-when"></span><span class="rp-note"></span>
        <button data-r="exit" class="rp-exit" title="Volver al tiempo real">Salir ✕</button>`;
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      el.onclick = (e) => {
        const a = e.target.closest('button')?.dataset.r;
        if (a === 'pick') this.startReplaySelect();
        else if (a === 'play') this.replayToggle();
        else if (a === 'step') this.replayStep(1);
        else if (a === 'exit') this.stopReplay();
      };
      el.querySelector('[data-r=speed]').onchange = (e) => this.setReplaySpeed(Number(e.target.value));
    }
    el.querySelector('[data-r=play]').textContent = r.playing ? '⏸' : '▶';
    el.querySelector('[data-r=speed]').value = String(r.speed);
    el.querySelector('.rp-when').textContent = when;
    el.querySelector('.rp-note').textContent = note ?? '';
  }

  /** Series de otros TF para los indicadores; en la repetición, recortadas a la vela actual (sin ver el futuro). */
  seriesFor(key) {
    const src = this.htf.get(key)?.bars ?? null;
    if (!src || !this.replay) return src;
    const tf = key.includes('@') ? key.split('@').pop() : key;
    const last = this.bars.at(-1);
    if (!last) return src;
    const end = last.t + TF_MS[this.tf];
    const ms = TF_MS[tf];
    let lo = 0, hi = src.length;
    if (ms < TF_MS[this.tf]) { // TF inferior: velas que empezaron antes del cierre de la vela actual
      while (lo < hi) { const m = (lo + hi) >> 1; if (src[m].t < end) lo = m + 1; else hi = m; }
      return src.slice(0, lo);
    }
    // TF superior: velas ya cerradas + la vela en curso armada con las velas del gráfico
    while (lo < hi) { const m = (lo + hi) >> 1; if (src[m].t + ms <= end) lo = m + 1; else hi = m; }
    const out = src.slice(0, lo);
    if (key.includes('@')) return out; // otro símbolo: solo velas cerradas
    const start = Math.floor(last.t / ms) * ms;
    const parts = [];
    for (let k = this.bars.length - 1; k >= 0 && this.bars[k].t >= start; k--) parts.unshift(this.bars[k]);
    if (parts.length && (!out.length || out.at(-1).t < start)) {
      const p = { t: start, o: parts[0].o, h: -Infinity, l: Infinity, c: parts.at(-1).c, v: 0, qv: 0, n: 0, tbv: 0 };
      for (const x of parts) { p.h = Math.max(p.h, x.h); p.l = Math.min(p.l, x.l); p.v += x.v; p.tbv += x.tbv ?? 0; }
      out.push(p);
    }
    return out;
  }

  /** Expande / restaura un panel (indicador) dentro del gráfico. */
  syncGoLive(r = this.chart.timeScale().getVisibleLogicalRange()) {
    const b = this.$('.go-live');
    const n = this.bars.length;
    const away = !!r && n > 0 && r.to < n - 1 - 2; // la última vela quedó fuera por la derecha
    if (b.hidden === !away) return;
    b.hidden = !away;
    if (away) this.placeCorner();
  }

  hoverSubPane(e) {
    const b = this.$('.sub-max');
    const f = this.$('.sub-fold');
    const panes = this.chart.panes();
    if (panes.length < 2 || this.replaySelecting) { b.hidden = true; f.hidden = true; return; }
    if (e.target.closest?.('.sub-max, .sub-fold')) return;
    const r = this.$('.chart').getBoundingClientRect();
    const y = e.clientY - r.top;
    let acc = 0, idx = -1, h = 0;
    for (let k = 0; k < panes.length; k++) { h = panes[k].getHeight(); if (y >= acc && y < acc + h) { idx = k; break; } acc += h + 1; }
    const folded = idx > 0 && this.isFolded(idx);
    if (idx < 0 || (h < 40 && !folded) || e.clientX - r.left > r.width - this.chart.priceScale('right').width()) { b.hidden = true; f.hidden = true; return; }
    if (!b.hidden && Number(b.dataset.idx) === idx) return;
    b.dataset.idx = idx;
    f.dataset.idx = idx;
    const top = r.top - this.el.getBoundingClientRect().top;
    // velas: abajo a la derecha (arriba van las tablas de los indicadores) · indicadores: arriba a la derecha
    const yb = top + (idx === 0 ? acc + h - 34 : folded ? acc + Math.round((h - 22) / 2) : acc + 6);
    const right = this.chart.priceScale('right').width() + 8;
    b.style.top = `${yb}px`;
    b.style.right = `${right}px`;
    b.classList.toggle('is-max', this.maxPane === idx);
    b.classList.toggle('slim', folded);
    b.hidden = folded; // un panel plegado no se expande: primero se despliega
    // plegar / desplegar: solo paneles de indicadores, a la izquierda de «expandir»
    f.hidden = idx === 0;
    f.style.top = `${yb}px`;
    f.style.right = `${right + (folded ? 0 : 32)}px`;
    f.classList.toggle('is-folded', folded);
    f.classList.toggle('slim', folded);
  }

  /** ¿Está plegado el panel k? (todos sus indicadores plegados) */
  isFolded(k) { const list = this.inds.filter((x) => this.paneOf(x) === k); return list.length > 0 && list.every((x) => x.collapsed); }

  /** Pliega / despliega un panel de indicador: queda una franja con su nombre, sin quitar el indicador. */
  toggleFoldPane(k) {
    const list = this.inds.filter((x) => this.paneOf(x) === k);
    if (!list.length) return;
    const fold = !list.every((x) => x.collapsed);
    for (const x of list) { x.collapsed = fold; this.applyIndVisibility(x); }
    this.maxPane = null;
    this.applyPaneSizes();
    this.renderIndicatorLegend();
    this.compute(true); // al plegar se limpia lo dibujado; al desplegar se vuelve a calcular
    this.ctx.onChange?.();
  }

  /** Visibilidad real de las series de un indicador: oculto (ojo) o plegado. */
  applyIndVisibility(inst) {
    const on = inst.visible && !inst.collapsed;
    for (const [pid, s] of Object.entries(inst.series)) s.applyOptions({ visible: on && !inst.def.plots.find((p) => p.id === pid)?.hidden });
    if (inst.anchorData) inst.anchor.applyOptions({ visible: on });
    inst.paneSeries?.applyOptions({ visible: on });
  }

  /** Etiquetas «▸ RSI 14» sobre los paneles plegados (clic = desplegar). */
  placeFoldTags() {
    const box = this.$('.fold-tags');
    const panes = this.chart.panes();
    const html = [];
    let acc = 0;
    const top0 = this.$('.chart').getBoundingClientRect().top - this.el.getBoundingClientRect().top;
    for (let k = 0; k < panes.length; k++) {
      const h = panes[k].getHeight();
      if (k > 0 && this.maxPane === null && this.isFolded(k)) {
        const names = this.inds.filter((x) => this.paneOf(x) === k).map((x) => escHtml(x.def.shortTitle ?? x.def.title)).join(' · ');
        html.push(`<button class="fold-tag" data-k="${k}" style="top:${top0 + acc + Math.max(0, Math.round((h - 18) / 2))}px" title="Desplegar el panel"><svg viewBox="0 0 18 18"><path d="M7 4.5l4.5 4.5L7 13.5"/></svg><span>${names}</span></button>`);
      }
      acc += h + 1;
    }
    box.innerHTML = html.join('');
    box.onclick = (e) => { const t = e.target.closest('.fold-tag'); if (t) { e.stopPropagation(); this.toggleFoldPane(Number(t.dataset.k)); } };
    this.placePaneInfos();
  }

  /** Barras de estado fijas de los indicadores en panel propio (out.paneInfo), en una esquina de su panel. */
  placePaneInfos() {
    const box = this.$('.pane-infos');
    if (!box) return;
    const panes = this.chart.panes();
    const top0 = this.$('.chart').getBoundingClientRect().top - this.el.getBoundingClientRect().top;
    const psw = this.chart.priceScale('right').width();
    const html = [];
    for (const inst of this.inds) {
      const info = inst.out?.paneInfo;
      const k = this.paneOf(inst);
      if (!info || k <= 0 || k >= panes.length || !inst.visible || inst.collapsed) continue;
      if (this.maxPane !== null && this.maxPane !== k) continue;
      if (panes[k].getHeight() < 34) continue; // panel demasiado bajo: no tapa nada
      let acc = 0;
      for (let j = 0; j < k; j++) acc += panes[j].getHeight() + 1;
      const parts = info.items.map((it) => {
        const st = it.color ? ` style="color:${escHtml(it.color)}${it.chip ? `;border-color:${escHtml(it.color)}` : ''}"` : '';
        const cls = ['pi-it', it.bold ? 'b' : '', it.muted ? 'm' : '', it.warn ? 'w' : '', it.chip ? 'chip' : '', it.join ? 'j' : ''].filter(Boolean).join(' ');
        return `<span class="${cls}"${st}>${escHtml(it.text)}</span>`;
      }).join('');
      const pos = info.pos === 'right' ? `right:${psw + 6}px` : 'left:8px';
      html.push(`<div class="pane-info" style="top:${top0 + acc + 5}px;${pos};max-width:calc(100% - ${psw + 24}px)" title="${escHtml(info.tip ?? '')}">${parts}</div>`);
    }
    const next = html.join('');
    if (box.innerHTML !== next) box.innerHTML = next;
  }

  /** Esquina inferior derecha del gráfico (junto a las escalas): » y expandir; y el botón «A» en la esquina misma. */
  placeCorner() {
    if (!this.chart) return;
    const c = this.$('.pane-corner');
    const psw = this.chart.priceScale('right').width(), tsh = this.chart.timeScale().height();
    c.style.right = `${psw + 10}px`;
    c.style.bottom = `${tsh + 10}px`;
    const a = this.$('.as-btn');
    const w = `${Math.max(0, psw)}px`, h = `${Math.max(0, tsh)}px`;
    if (a.style.width !== w) a.style.width = w;
    if (a.style.height !== h) a.style.height = h;
    a.hidden = !psw || !tsh;
  }

  isAutoScale() { try { return this.chart.priceScale('right').options().autoScale !== false; } catch { return true; } }
  /** Escala automática en todos los paneles (velas e indicadores) o solo apagarla en el de las velas. */
  setAutoScale(on) {
    const panes = this.chart.panes();
    if (on) for (const pn of panes) { try { pn.priceScale('right').setAutoScale(true); } catch {} }
    else this.chart.priceScale('right').setAutoScale(false);
    this.syncAutoBtn();
  }
  syncAutoBtn() {
    const a = this.$('.as-btn');
    const on = this.isAutoScale();
    if (a.classList.contains('on') !== on) a.classList.toggle('on', on);
  }

  // ---------- Historial: vista y configuración del gráfico ----------
  /**
   * Foto de la vista: el rango de tiempo anclado a una vela (sigue valiendo aunque se cargue historia antigua por la
   * izquierda), la escala de precios de cada panel (automática o el rango manual) y el panel expandido.
   */
  viewSnap() {
    const n = this.bars.length;
    const r = this.chart.timeScale().getVisibleLogicalRange();
    let time = null;
    if (r && n) { const i = Math.max(0, Math.min(n - 1, Math.round(r.from))); time = { t: this.bars[i].t, d: r.from - i, w: r.to - r.from }; }
    const scales = this.chart.panes().map((pn, k) => {
      const ps = pn.priceScale('right');
      const o = ps.options();
      if (o.autoScale !== false) return { a: 1 };
      if (k === 0 && o.mode === PriceScaleMode.Logarithmic) { const e = this.priceEdges(); return e ? { lt: e.pT, lb: e.pB } : { a: 1 }; }
      const vr = ps.getVisibleRange();
      return vr && Number.isFinite(vr.from) && Number.isFinite(vr.to) ? { f: vr.from, t: vr.to } : { a: 1 };
    });
    return { sym: this.symbol, tf: this.tf, time, scales, max: this.maxPane ?? null };
  }
  /** Precios en los bordes del área útil del panel de velas (sirve también en escala logarítmica). */
  priceEdges() {
    const pn = this.chart.panes()[0];
    if (!pn) return null;
    const H = pn.getHeight();
    const m = this.chart.priceScale('right').options().scaleMargins ?? { top: 0.08, bottom: 0.2 };
    const yT = H * m.top, yB = H * (1 - m.bottom);
    const s = this.mainSeries();
    const pT = s.coordinateToPrice(yT), pB = s.coordinateToPrice(yB);
    return pT > 0 && pB > 0 && pT > pB ? { yT, yB, pT, pB } : null;
  }
  sameView(a, b) {
    if (!a || !b) return a === b;
    if (a.sym !== b.sym || a.tf !== b.tf || a.max !== b.max || !!a.time !== !!b.time || a.scales.length !== b.scales.length) return false;
    const near = (x, y, eps) => Math.abs(x - y) <= eps;
    if (a.time && !(a.time.t === b.time.t && near(a.time.d, b.time.d, 0.02) && near(a.time.w, b.time.w, 0.02))) return false;
    return a.scales.every((s, k) => {
      const q = b.scales[k];
      if (s.a || q.a) return !!s.a === !!q.a;
      if (s.lt !== undefined) return q.lt !== undefined && near(s.lt, q.lt, s.lt * 1e-5) && near(s.lb, q.lb, s.lb * 1e-5);
      const eps = Math.abs(s.t - s.f) * 1e-5;
      return q.f !== undefined && near(s.f, q.f, eps) && near(s.t, q.t, eps);
    });
  }
  /** Devuelve el gráfico a una foto de viewSnap() (solo si es del mismo activo y temporalidad). */
  applyView(v) {
    if (!v || v.sym !== this.symbol || v.tf !== this.tf) return;
    if (v.max !== (this.maxPane ?? null) && (v.max === null || v.max < this.chart.panes().length)) { this.maxPane = v.max; this.applyPaneSizes(); }
    if (v.time && this.bars.length) {
      // rango a partir de la vela ancla (se recalcula: si entra historia antigua por la izquierda, los índices se corren)
      const target = () => { const i = this.barIndexAt(v.time.t); return i < 0 ? null : { from: i + v.time.d, to: i + v.time.d + v.time.w }; };
      const first = target();
      if (first) {
        const ts = this.chart.timeScale();
        ts.setVisibleLogicalRange(first);
        // al repintar, la escala de precios puede cambiar de ancho (otros precios en pantalla, indicadores que terminan
        // de calcularse) y correr la vista: se reajusta durante ~2 s, salvo que el usuario ya esté moviendo el gráfico
        const tok = (this.viewFixTok = (this.viewFixTok ?? 0) + 1);
        let k = 0;
        const t0 = performance.now();
        const fix = () => {
          if (tok !== this.viewFixTok || this.vg || v.sym !== this.symbol || v.tf !== this.tf) return;
          const want = target(), r = ts.getVisibleLogicalRange();
          if (want && r && (Math.abs(r.from - want.from) > 0.01 || Math.abs(r.to - want.to) > 0.01)) ts.setVisibleLogicalRange(want);
          if (++k < 150 && performance.now() - t0 < 2200) requestAnimationFrame(fix);
        };
        requestAnimationFrame(fix);
      }
    }
    const panes = this.chart.panes();
    v.scales.forEach((s, k) => {
      const ps = panes[k]?.priceScale('right');
      if (!ps) return;
      const log = ps.options().mode === PriceScaleMode.Logarithmic;
      if (s.a) ps.setAutoScale(true);
      else if (s.lt !== undefined) { if (k === 0 && log) this.setLogEdges(s.lt, s.lb); else ps.setAutoScale(true); }
      else if (!log) ps.setVisibleRange({ from: s.f, to: s.t });
      else ps.setAutoScale(true);
    });
    this.syncAutoBtn();
  }
  setLogEdges(top, bottom) {
    const ps = this.chart.priceScale('right');
    const e = this.priceEdges();
    if (!e) { ps.setAutoScale(true); return; }
    const f = this.logFormula(ps, this.mainSeries(), e.yT, e.yB, e.pT, e.pB);
    if (f) ps.setVisibleRange({ from: Math.log10(bottom + f.c) + f.l, to: Math.log10(top + f.c) + f.l });
  }
  /** Índice de la última vela que empieza en `t` o antes (-1 si todas son posteriores). */
  barIndexAt(t) {
    let lo = 0, hi = this.bars.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.bars[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  }
  viewBegin() {
    if (!this.bars.length || this.replay) return;
    if (!this.vg) this.vg = { before: this.viewSnap() };
    clearTimeout(this.vg.timer);
  }
  /** Cierra el gesto un poco después (doble clic, inercia, animaciones) y apunta el paso si la vista cambió. */
  viewEnd(ms = 160) {
    if (!this.vg) return;
    clearTimeout(this.vg.timer);
    this.vg.timer = setTimeout(() => {
      const g = this.vg;
      this.vg = null;
      this.syncAutoBtn();
      if (!g || !this.bars.length || this.replay) return;
      const after = this.viewSnap();
      if (g.before.sym !== after.sym || g.before.tf !== after.tf || this.sameView(g.before, after)) return;
      this.ctx.onHistory?.(this, { k: 'view', from: g.before, to: after });
    }, ms);
  }
  /** Una acción de vista hecha por código (botón «A», », Alt+R): también es un paso del historial. */
  viewAction(fn, ms = 160) { this.viewBegin(); fn(); this.viewEnd(ms); }

  /** Configuración del gráfico que se puede deshacer: tipo de gráfico, escala log, indicadores y sus paneles. */
  cfgSnap() { return JSON.stringify({ c: this.chartType, l: !!this.logScale, t: this.template }); }
  applyCfg(json) {
    const c = JSON.parse(json);
    if (c.c !== this.chartType) { this.chartType = c.c; this.applyChartType(); }
    if (c.l !== !!this.logScale) { this.logScale = c.l; this.chart.applyOptions({ rightPriceScale: { mode: c.l ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal } }); }
    const cur = this.template;
    if (JSON.stringify(cur) === JSON.stringify(c.t)) return;
    const shape = (t) => JSON.stringify((t.indicators ?? []).map(({ size, ...x }) => x));
    if (shape(cur) === shape(c.t) && c.t.indicators.length === this.inds.length) {
      // solo cambiaron las proporciones de los paneles (arrastrar un separador): sin reconstruir los indicadores
      this.mainSize = c.t.mainSize > 0 ? c.t.mainSize : this.mainSize;
      c.t.indicators.forEach((x, k) => { if (x.size > 0) this.inds[k].size = x.size; });
      this.applyPaneSizes();
    } else this.applyTemplate(structuredClone(c.t));
  }
  /** Promesa que se cumple cuando llegan las primeras velas de la última carga (activo / temporalidad). */
  whenLoaded() { return this.loadedP ?? Promise.resolve(); }

  toggleMaxPane(idx) {
    const panes = this.chart.panes();
    if (panes.length < 2) return;
    this.maxPane = this.maxPane === idx ? null : idx;
    this.applyPaneSizes();
  }

  /** Índice del panel propio de un indicador (o -1 si va sobre las velas). */
  paneOf(inst) { const own = inst.paneSeries ?? inst.anchor; try { return own ? own.getPane().paneIndex() : -1; } catch { return -1; } }

  /** Aplica las proporciones guardadas (velas / cada indicador) o el panel expandido. */
  applyPaneSizes() {
    const panes = this.chart.panes();
    if (this.maxPane !== null && this.maxPane >= panes.length) this.maxPane = null;
    if (this.maxPane !== null) { panes.forEach((p, k) => p.setStretchFactor(k === this.maxPane ? 1 : 0.0001)); this.placeFoldTags(); return; }
    const folded = new Set();
    for (let k = 1; k < panes.length; k++) if (this.isFolded(k)) folded.add(k);
    let open = this.mainSize;
    for (const inst of this.inds) { const k = this.paneOf(inst); if (k > 0 && !folded.has(k)) open += inst.size ?? 1; }
    const FOLD_H = 24;
    const H = panes.reduce((a, p) => a + p.getHeight(), 0) || this.$('.chart').clientHeight;
    const fFold = (FOLD_H * open) / Math.max(60, H - FOLD_H * folded.size);
    panes[0]?.setStretchFactor(this.mainSize);
    for (const inst of this.inds) { const k = this.paneOf(inst); if (k > 0) panes[k]?.setStretchFactor(folded.has(k) ? fFold : inst.size ?? 1); }
    requestAnimationFrame(() => this.placeFoldTags());
  }

  /** Tras arrastrar un separador: guarda las nuevas proporciones (relativas, como TradingView). */
  capturePaneSizes() {
    if (this.maxPane !== null) return;
    const panes = this.chart.panes();
    if (panes.length < 2) return;
    const own = this.inds.map((x) => [x, this.paneOf(x)]).filter(([x, k]) => k > 0 && !x.collapsed); // los plegados no cuentan
    const f = panes.map((p) => p.getStretchFactor());
    const unit = own.length ? own.reduce((a, [, k]) => a + f[k], 0) / own.length : 1; // media de los indicadores = 1
    const r2 = (v) => Math.round(v * 1000) / 1000;
    const main = r2(f[0] / unit);
    let changed = Math.abs(main - this.mainSize) > 0.01;
    this.mainSize = main;
    for (const [x, k] of own) { const v = r2(f[k] / unit); if (Math.abs(v - (x.size ?? 1)) > 0.01) changed = true; x.size = v; }
    if (changed) this.ctx.onChange?.();
  }

  /** Configuración global del gráfico (colores, fondo, cuadrícula, cursor…). */
  applySettings() {
    const s = this.settings();
    this.chart.applyOptions({
      layout: { background: { type: ColorType.Solid, color: s.bg } },
      grid: { vertLines: { visible: s.grid }, horzLines: { visible: s.grid } },
      crosshair: { mode: s.crosshair === 'Imán' ? CrosshairMode.Magnet : CrosshairMode.Normal },
      rightPriceScale: { mode: this.logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal },
      timeScale: { rightOffset: s.rightOffset },
    });
    this.line.applyOptions({ color: s.lineColor, lineWidth: s.lineWidth });
    this.applyChartType();
    this.refLines();
  }

  setChartType(type) {
    this.chartType = ['line', 'hollow'].includes(type) ? type : 'candles';
    this.applyChartType();
    this.ctx.onChange?.();
  }

  applyChartType() {
    const s = this.settings();
    const line = this.chartType === 'line';
    const T = 'rgba(0,0,0,0)';
    this.candles.applyOptions(line
      ? { upColor: T, downColor: T, wickUpColor: T, wickDownColor: T, borderUpColor: T, borderDownColor: T, lastValueVisible: false, priceLineVisible: false }
      : this.chartType === 'hollow'
        ? { upColor: T, downColor: s.downColor, wickUpColor: s.wickUp, wickDownColor: s.wickDown, borderVisible: true, borderUpColor: s.upColor, borderDownColor: s.downColor, lastValueVisible: true, priceLineVisible: true }
        : { upColor: s.upColor, downColor: s.downColor, wickUpColor: s.wickUp, wickDownColor: s.wickDown, borderVisible: s.borderVisible, borderUpColor: s.upColor, borderDownColor: s.downColor, lastValueVisible: true, priceLineVisible: true });
    this.line.applyOptions({ visible: line });
    if (this.bars.length) this.setSeriesData();
  }

  toggleLogScale() {
    this.logScale = !this.logScale;
    this.chart.applyOptions({ rightPriceScale: { mode: this.logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal } });
    this.ctx.onChange?.();
  }

  /** Rueda del ratón sobre la escala de precios de cualquier panel: zoom vertical alrededor del centro. */
  wheelPriceScale(e) {
    if (e.ctrlKey || !e.deltaY) return;
    const box = this.$('.chart').getBoundingClientRect();
    const psw = this.chart.priceScale('right').width();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    if (psw <= 0 || x < box.width - psw || x > box.width) return;
    const panes = this.chart.panes();
    let acc = 0, idx = -1;
    for (let k = 0; k < panes.length; k++) { const h = panes[k].getHeight(); if (y >= acc && y < acc + h) { idx = k; break; } acc += h + 1; }
    if (idx < 0) return; // eje de tiempo: lo de siempre
    e.preventDefault();
    e.stopPropagation();
    this.viewBegin(); // foto ANTES del zoom (es un paso del historial)
    this.viewEnd(450);
    setTimeout(() => this.syncAutoBtn(), 0); // el zoom manual apaga la escala automática: el botón «A» lo refleja
    const ps = panes[idx].priceScale('right');
    // ruedas normales (~100 por paso) y touchpads (pasos pequeños): mismo gesto, misma sensación
    const dy = Math.max(-400, Math.min(400, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY));
    const k = Math.exp(dy * 0.0016); // hacia arriba = acercar (rango menor), hacia abajo = alejar
    if (ps.options().mode !== PriceScaleMode.Logarithmic) {
      const r = ps.getVisibleRange();
      if (!r || !(r.to > r.from)) return;
      const mid = (r.from + r.to) / 2, half = ((r.to - r.from) / 2) * k;
      if (!(half > 0) || !Number.isFinite(half)) return;
      ps.setVisibleRange({ from: mid - half, to: mid + half });
      return;
    }
    // Escala logarítmica (gráfico principal): la librería no devuelve el rango en este modo y lo recibe en sus unidades
    // internas (log10 con un desplazamiento que depende del activo). Se leen los precios en los bordes del área útil con
    // la serie y se usa la fórmula que reproduce exactamente la vista actual (se comprueba antes de aplicar el zoom).
    if (idx !== 0) return;
    const s = this.mainSeries();
    const H = panes[0].getHeight();
    const m = ps.options().scaleMargins ?? { top: 0.08, bottom: 0.2 };
    const yT = H * m.top, yB = H * (1 - m.bottom);
    const pT = s.coordinateToPrice(yT), pB = s.coordinateToPrice(yB);
    if (!(pT > 0 && pB > 0 && pT > pB)) return;
    const f = this.logFormula(ps, s, yT, yB, pT, pB);
    if (!f) return;
    const a = Math.log10(pB + f.c) + f.l, b = Math.log10(pT + f.c) + f.l;
    const mid = (a + b) / 2, half = ((b - a) / 2) * k;
    ps.setVisibleRange({ from: mid - half, to: mid + half });
  }
  logFormula(ps, s, yT, yB, pT, pB) {
    const toLog = (v, f) => Math.log10(v + f.c) + f.l;
    const ok = (f) => {
      ps.setVisibleRange({ from: toLog(pB, f), to: toLog(pT, f) });
      const qT = s.coordinateToPrice(yT), qB = s.coordinateToPrice(yB);
      return Math.abs(qT - pT) / pT < 5e-4 && Math.abs(qB - pB) / pB < 5e-4;
    };
    if (this.logF && ok(this.logF)) return this.logF;
    for (let d = 0; d <= 12; d++) {
      const l = 4 + d, f = { l, c: 10 ** -l };
      if (ok(f)) return (this.logF = f);
    }
    ps.setAutoScale(true); // no se pudo reproducir: vuelve a la escala automática
    return null;
  }

  resetView() {
    this.viewAction(() => {
      this.chart.timeScale().resetTimeScale();
      this.setAutoScale(true);
      this.chart.timeScale().scrollToRealTime();
    }, 1100);
  }

  /** Imagen de este gráfico (velas, indicadores, dibujos, título y tabla) para la captura. */
  shotCanvas() {
    // con la capa superior: dibujos, etiquetas de las líneas de referencia… (sin cruceta ni selección de dibujos)
    const D = this.drawings, sel = D?.selected, hov = D?.hoverId;
    if (D) { D.selected = null; D.hoverId = null; }
    let canvas;
    try { canvas = this.chart.takeScreenshot(true, false); } finally { if (D) { D.selected = sel; D.hoverId = hov; } }
    const g = canvas.getContext('2d');
    const meta = this.ctx.meta(this.symbol);
    const name = meta && this.ctx.display ? this.ctx.display(meta) : meta?.alias ? `${meta.alias}USDT.P` : `${this.symbol}.P`;
    g.font = `bold 13px ${THEME.font}`;
    g.fillStyle = '#d1d4dc';
    g.textBaseline = 'top';
    g.fillText(`${name} · ${tfLabel(this.tf)} · ${meta?.exchange ?? 'Binance'}`, 10, 8);
    const tb = this.$('.ind-table table');
    if (tb && !this.$('.ind-table').hidden) {
      const scale = canvas.width / this.el.clientWidth;
      const base = this.el.getBoundingClientRect();
      g.save();
      g.scale(scale, scale);
      for (const td of tb.querySelectorAll('td')) {
        const r = td.getBoundingClientRect();
        const cs = getComputedStyle(td);
        const x = r.left - base.left, y = r.top - base.top;
        if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') { g.fillStyle = cs.backgroundColor; g.fillRect(x, y, r.width, r.height); }
        g.strokeStyle = cs.borderTopColor; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, r.width, r.height);
        g.fillStyle = cs.color; g.font = `${cs.fontSize} ${THEME.font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(td.textContent, x + r.width / 2, y + r.height / 2);
      }
      g.restore();
    }
    canvas.shotName = name;
    return canvas;
  }

  get state() {
    return {
      symbol: this.symbol,
      tf: this.tf,
      chartType: this.chartType,
      logScale: this.logScale,
      mainSize: this.mainSize,
      indicators: this.inds.map((x) => ({ id: x.def.id, inputs: diff(x.inputs, defaults(x.def)), visible: x.visible, ...(this.paneOf(x) > 0 ? { size: x.size ?? 1, ...(x.collapsed ? { collapsed: true } : {}) } : {}) })),
    };
  }

  // otro activo u otra temporalidad: el precio vuelve a la escala automática (el rango manual del anterior no sirve)
  setSymbol(symbol) { if (symbol !== this.symbol) { this.stopReplay(true); this.symbol = symbol; this.setAutoScale(true); this.load(); this.ctx.onSymbolChange?.(this); this.alertLines?.refresh(); } }
  setTf(tf) { if (tf !== this.tf) { this.stopReplay(true); this.tf = tf; this.setAutoScale(true); this.load(); } }
  setActive(on) { this.el.classList.toggle('active', on); }

  mainSeries() { return this.chartType === 'line' ? this.line : this.candles; }

  /**
   * Cruceta sincronizada desde otro gráfico (como TradingView): misma fecha y hora en este gráfico, en la vela de esta
   * temporalidad que contiene ese instante. Con el mismo activo también se sincroniza el precio (línea horizontal);
   * con otro activo solo la línea vertical. info = null la quita.
   */
  syncCrosshair(info) {
    if (!info || !this.bars.length) return this.clearSyncCrosshair();
    let lo = 0, hi = this.bars.length - 1, k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.bars[mid].t <= info.t) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    // antes del histórico cargado: nada que marcar (más allá de la vela en curso se marca la última)
    if (k < 0) return this.clearSyncCrosshair();
    const key = (s) => String(s).replace(/^\w+:/, '').replace(/\.P$/, '');
    const same = key(info.symbol) === key(this.symbol) && Number.isFinite(info.price);
    if (this.syncHorz !== same) {
      this.syncHorz = same;
      this.chart.applyOptions({ crosshair: { horzLine: { visible: same, labelVisible: same } } });
    }
    this.synced = true;
    const b = this.bars[k];
    this.chart.setCrosshairPosition(same ? info.price : b.c, toChartTime(b.t), this.mainSeries());
  }
  clearSyncCrosshair() {
    if (!this.synced) return;
    this.synced = false;
    this.chart.clearCrosshairPosition();
    this.hoverIdx = null; // la leyenda vuelve a la última vela
    this.renderLegend();
    if (this.syncHorz === false) { this.syncHorz = true; this.chart.applyOptions({ crosshair: { horzLine: { visible: true, labelVisible: true } } }); }
  }

  indexAtTime(chartTime) {
    let lo = 0, hi = this.bars.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const t = toChartTime(this.bars[mid].t);
      if (t === chartTime) return mid;
      if (t < chartTime) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
  }

  toCandle(b, i) {
    const c = { time: toChartTime(b.t), open: b.o, high: b.h, low: b.l, close: b.c };
    const col = this.chartType !== 'line' ? this.barColors[i] : null;
    if (col) { c.color = this.chartType === 'hollow' && b.c >= b.o ? 'rgba(0,0,0,0)' : col; c.wickColor = col; c.borderColor = col; }
    return c;
  }
  toVol(b) { return { time: toChartTime(b.t), value: b.v, color: b.c >= b.o ? this.volColors.up : this.volColors.dn }; }
  toLine(b) { return { time: toChartTime(b.t), value: b.c }; }

  setSeriesData() {
    this.candles.setData(this.bars.map((b, i) => this.toCandle(b, i)));
    this.volume.setData(this.bars.map((b) => this.toVol(b)));
    this.line.setData(this.bars.map((b) => this.toLine(b)));
    this.refLines();
  }

  /** Cierre del día anterior (día UTC; en diario o superior, el cierre de la vela previa). */
  prevDayClose() {
    const B = this.bars;
    if (B.length < 2) return null;
    if ((TF_MS[this.tf] ?? 0) >= 864e5) return B[B.length - 2].c;
    const day = Math.floor(B[B.length - 1].t / 864e5);
    for (let i = B.length - 1; i >= 0; i--) if (Math.floor(B[i].t / 864e5) < day) return B[i].c;
    return null;
  }

  /** Líneas de referencia del gráfico: cierre del día anterior y máximo / mínimo de lo que se ve. */
  refLines() {
    const s = this.settings(), B = this.bars;
    const want = {};
    if (s.prevClose && B.length) { const pc = this.prevDayClose(); if (pc !== null) want.pc = { price: pc, color: s.prevCloseColor, lineStyle: REF_STYLE[s.prevCloseStyle] ?? LineStyle.Dashed, title: tr('Cierre ant.') }; }
    if (s.hiLo && B.length) {
      const r = this.chart.timeScale().getVisibleLogicalRange();
      const from = Math.max(0, Math.ceil(r?.from ?? 0)), to = Math.min(B.length - 1, Math.floor(r?.to ?? B.length - 1));
      let hi = -Infinity, lo = Infinity;
      for (let i = from; i <= to; i++) { if (B[i].h > hi) hi = B[i].h; if (B[i].l < lo) lo = B[i].l; }
      const st = REF_STYLE[s.hiLoStyle] ?? LineStyle.Dotted;
      if (hi > -Infinity) { want.hi = { price: hi, color: s.hiLoColor, lineStyle: st, title: tr('Máx') }; want.lo = { price: lo, color: s.hiLoColor, lineStyle: st, title: tr('Mín') }; }
    }
    this.refL ??= {};
    const mode = (k) => s[k] ?? 'both';
    const names = [];
    for (const k of ['pc', 'hi', 'lo']) {
      const w = want[k], cur = this.refL[k];
      if (!w) { if (cur) { this.candles.removePriceLine(cur); delete this.refL[k]; } continue; }
      const m = mode(k === 'pc' ? 'prevCloseLabel' : 'hiLoLabel');
      if (m === 'name') names.push({ price: w.price, title: w.title, color: w.color });
      const o = { ...w, lineWidth: 1, axisLabelVisible: m === 'both' || m === 'price', title: m === 'both' ? w.title : '' };
      if (cur) cur.applyOptions(o); else this.refL[k] = this.candles.createPriceLine(o);
    }
    if (names.length || this.refNames.length) { this.refNames = names; this.refNameUpdate?.(); }
  }

  // ---------- Datos ----------
  async load() {
    const token = ++this.loadToken;
    this.loadedRes?.(); // la carga anterior ya no llegará: quien la esperaba sigue (y comprueba el activo)
    this.loadedP = new Promise((r) => { this.loadedRes = r; });
    this.loadError = null;
    this.unsub?.();
    this.clearHtf();
    this.bars = [];
    this.barColors = [];
    this.pending = [];
    this.exhausted = false;
    this.loadingOlder = false;
    this.candles.setData([]);
    this.volume.setData([]);
    this.line.setData([]);
    this.drawings.setSymbol(this.symbol);
    this.inds.forEach((x) => this.clearIndicatorOutput(x));
    this.renderHeader();
    this.message('Cargando…');

    const meta = this.ctx.meta(this.symbol);
    const precision = meta?.precision ?? 2;
    this.candles.applyOptions({ priceFormat: { type: 'price', precision, minMove: meta?.tick ?? 10 ** -precision } });
    const nf = new Intl.NumberFormat((globalThis.CM_LOCALE || 'es-CO'), { minimumFractionDigits: precision, maximumFractionDigits: precision });
    this.chart.applyOptions({ localization: { priceFormatter: (x) => nf.format(x) } });
    this.precision = precision;

    this.unsub = this.ctx.feed.subscribe(this.symbol, this.tf, (bar) => this.onLive(bar));
    try {
      let bars = await this.ctx.feed.history(this.symbol, this.tf);
      if (token !== this.loadToken) return;
      this.bars = bars;
      this.setSeriesData();
      const queued = this.pending;
      this.pending = [];
      queued.forEach((b) => this.onLive(b));
      this.chart.timeScale().scrollToRealTime();
      this.message(bars.length ? null : 'Sin datos para este símbolo');
      this.renderLegend();
      this.loadedRes?.();
      this.loadedRes = null;

      // Calentamiento: más historia de una vez (sin redibujar página por página).
      if (this.inds.length) {
        while (this.bars.length < HISTORY_TARGET && !this.exhausted) {
          const first = this.bars[0].t;
          const older = (await this.ctx.feed.history(this.symbol, this.tf, first - 1)).filter((b) => b.t < first);
          if (token !== this.loadToken) return;
          if (!older.length) { this.exhausted = true; break; }
          this.bars = older.concat(this.bars);
        }
        this.setSeriesData();
      }
      await this.syncHtf(token);
      if (token !== this.loadToken) return;
      this.compute(true);
    } catch (e) {
      if (token === this.loadToken) { this.message(`Error: ${e.message}`); this.loadError = e.message; this.ctx.onHeader?.(this); this.loadedRes?.(); this.loadedRes = null; }
    }
  }

  async loadOlder() {
    if (this.loadingOlder || this.exhausted || !this.bars.length || this.replay) return;
    this.loadingOlder = true;
    const token = this.loadToken;
    const first = this.bars[0].t;
    try {
      const older = (await this.ctx.feed.history(this.symbol, this.tf, first - 1)).filter((b) => b.t < first);
      if (token !== this.loadToken) return;
      if (!older.length) { this.exhausted = true; return; }
      this.bars = older.concat(this.bars);
      this.barColors = new Array(older.length).fill(null).concat(this.barColors);
      this.setSeriesData();
      await this.syncHtf(token);
      if (token === this.loadToken) this.compute(true);
    } catch (e) {
      console.warn('histórico anterior:', e);
    } finally {
      if (token === this.loadToken) this.loadingOlder = false;
    }
  }

  async refreshTail() {
    if (!this.bars.length) return;
    const token = this.loadToken;
    try {
      const fresh = await this.ctx.feed.history(this.symbol, this.tf);
      if (token !== this.loadToken || !fresh.length) return;
      const cut = this.bars.findIndex((b) => b.t >= fresh[0].t);
      this.bars = (cut < 0 ? this.bars : this.bars.slice(0, cut)).concat(fresh);
      for (const [tf, h] of this.htf) {
        const f = await this.ctx.feed.history(this.symbol, tf);
        if (token !== this.loadToken) return;
        const k = h.bars.findIndex((b) => b.t >= f[0]?.t);
        h.bars = (k < 0 ? h.bars : h.bars.slice(0, k)).concat(f);
      }
      this.setSeriesData();
      this.compute(true);
    } catch (e) {
      console.warn('resync:', e);
    }
  }

  onLive(bar) {
    if (this.replay) { // durante la repetición, lo vivo se acumula aparte
      const f = this.replay.full, last = f.at(-1);
      if (last && bar.t === last.t) f[f.length - 1] = bar; else if (!last || bar.t > last.t) f.push(bar);
      return;
    }
    if (!this.bars.length) { this.pending.push(bar); return; }
    const last = this.bars.at(-1);
    if (bar.t < last.t) return;
    const isNew = bar.t > last.t;
    if (isNew) this.bars.push(bar); else this.bars[this.bars.length - 1] = bar;
    const i = this.bars.length - 1;
    this.candles.update(this.toCandle(bar, i));
    this.volume.update(this.toVol(bar));
    this.line.update(this.toLine(bar));
    if (isNew || this.refL?.hi) this.refLines();
    if (this.hoverIdx === null) this.renderLegend();
    this.scheduleCompute(isNew);
  }

  // ---------- Temporalidades superiores para request.security ----------
  neededTfs() {
    const s = new Set();
    for (const x of this.inds) for (const t of x.def.requiredTimeframes?.(x.inputs, this.tf) ?? []) s.add(t);
    return s;
  }

  clearHtf() {
    for (const h of this.htf.values()) h.unsub?.();
    this.htf.clear();
  }

  async syncHtf(token) {
    const need = this.neededTfs();
    for (const [tf, h] of this.htf) if (!need.has(tf)) { h.unsub?.(); this.htf.delete(tf); }
    if (!this.bars.length) return;
    const from = this.bars[0].t;
    for (const key of need) {
      // clave "4h" (mismo símbolo) o "TVC:DXY@1h" (otro símbolo, de request.security)
      const tf = key.includes('@') ? key.split('@').pop() : key;
      if (!TF_MS[tf]) continue;
      let sym = this.symbol;
      if (key.includes('@')) {
        sym = this.ctx.resolveSymbol?.(key.slice(0, key.lastIndexOf('@')));
        if (!sym) { if (!this.htf.has(key)) this.htf.set(key, { bars: [], failed: true }); continue; }
      }
      let h = this.htf.get(key);
      if (h?.failed) continue;
      if (!h) {
        h = { bars: [], pending: [], exhausted: false };
        this.htf.set(key, h);
        h.unsub = this.ctx.feed.subscribe(sym, tf, (bar) => {
          if (!h.bars.length) { h.pending.push(bar); return; }
          const last = h.bars.at(-1);
          if (bar.t < last.t) return;
          if (bar.t === last.t) h.bars[h.bars.length - 1] = bar; else h.bars.push(bar);
          this.scheduleCompute(false);
        });
        try { h.bars = await this.ctx.feed.history(sym, tf); } catch (e) { console.warn('request.security', key, e); h.failed = true; continue; }
        if (token !== this.loadToken) return;
        for (const b of h.pending) {
          const last = h.bars.at(-1);
          if (!last || b.t > last.t) h.bars.push(b); else if (b.t === last.t) h.bars[h.bars.length - 1] = b;
        }
        h.pending = [];
      }
      if (TF_MS[tf] < TF_MS[this.tf]) {
        // TF inferior (velas internas): desde el inicio del chart, con tope, en segundo plano
        this.backfillLower(tf, h, from, token, sym);
        continue;
      }
      const need0 = from - HTF_WARMUP * TF_MS[tf];
      while (h.bars.length && h.bars[0].t > need0 && !h.exhausted) {
        const first = h.bars[0].t;
        const older = (await this.ctx.feed.history(sym, tf, first - 1)).filter((b) => b.t < first);
        if (token !== this.loadToken) return;
        if (!older.length) { h.exhausted = true; break; }
        h.bars = older.concat(h.bars);
      }
    }
  }

  async backfillLower(tf, h, from, token, sym = this.symbol) {
    if (h.filling) return;
    h.filling = true;
    const cap = Math.max(...this.inds.map((x) => x.def.lowerTfMaxBars ?? 0), 20000);
    try {
      let pages = 0;
      while (h.bars.length && h.bars[0].t > from && h.bars.length < cap && !h.exhausted) {
        const first = h.bars[0].t;
        const older = (await this.ctx.feed.history(sym, tf, first - 1)).filter((b) => b.t < first);
        if (token !== this.loadToken) return;
        if (!older.length) { h.exhausted = true; break; }
        h.bars = older.concat(h.bars);
        if (++pages % 6 === 0) this.scheduleCompute(true);
      }
      if (pages) this.scheduleCompute(true);
    } catch (e) {
      console.warn('velas internas:', e);
    } finally {
      h.filling = false;
    }
  }

  // ---------- Indicadores ----------
  addIndicator(cfg, recompute = true) {
    const def = getDef(cfg.id);
    if (!def) { if (defError(cfg.id)) this.ctx.toast?.(`No se pudo cargar «${cfg.id}»: ${defError(cfg.id)}`); return null; }
    if (byId.has(cfg.id) && this.inds.some((x) => x.def.id === cfg.id)) return null; // los nativos, una vez por gráfico
    const inst = { uid: ++ChartPane.uid, def, inputs: { ...defaults(def), ...(cfg.inputs ?? {}) }, visible: cfg.visible !== false, series: {}, out: null, size: cfg.size > 0 ? cfg.size : 1, collapsed: def.overlay === false && !!cfg.collapsed };
    this.buildIndicatorSeries(inst);
    if (inst.collapsed) this.applyIndVisibility(inst);
    this.inds.push(inst);
    if (def.overlay === false) { this.applyPaneSizes(); if (inst.collapsed) requestAnimationFrame(() => this.applyPaneSizes()); }
    this.renderIndicatorLegend();
    if (recompute && this.bars.length) {
      this.syncHtf(this.loadToken).then(() => this.compute(true));
    }
    return inst;
  }

  /** Crea las series de LW de un indicador (plots, panel propio, primitiva de dibujos). */
  buildIndicatorSeries(inst) {
    const def = inst.def;
    const paneIndex = def.overlay === false ? this.chart.panes().length : 0;
    // Pine en panel propio: serie invisible que ancla el panel (fondos, líneas, hline aunque no haya plots)
    if (def.isPine && def.overlay === false && !def.paneCandles) {
      inst.anchor = this.chart.addSeries(LineSeries, { lineVisible: false, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: inst.visible, title: '' }, paneIndex);
      inst.anchorData = true;
    }
    for (const p of def.plots ?? []) {
      const inPane = def.overlay === false && p.pane;
      const common = {
        priceLineVisible: false, lastValueVisible: !p.noLastValue && !p.hidden, crosshairMarkerVisible: false, title: '', visible: inst.visible && !p.hidden,
        ...(inPane ? {} : { priceScaleId: p.priceScaleId ?? 'right' }),
        ...(p.format === 'volume' || (def.isPine && def.format === 'volume') ? { priceFormat: { type: 'volume' } } : {}),
        ...(def.isPine && def.precision !== undefined ? { priceFormat: { type: 'price', precision: def.precision, minMove: 10 ** -def.precision } } : {}),
      };
      const color = p.colorInput ? inst.inputs[p.colorInput] : p.color;
      const at = inPane ? paneIndex : 0;
      const s = p.type === 'histogram' ? this.chart.addSeries(HistogramSeries, { color, ...common }, at)
        : p.type === 'circles' ? this.chart.addSeries(LineSeries, { color, lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: p.radius ?? Math.max(2, (p.width ?? 1) + 1), ...common }, at)
          : p.type === 'area' ? this.chart.addSeries(AreaSeries, { lineColor: color, topColor: fade(color, 0.4), bottomColor: fade(color, 0), lineWidth: p.width ?? 1, ...common }, at)
            : this.chart.addSeries(LineSeries, { color, lineWidth: p.width, ...(p.step ? { lineType: LineType.WithSteps } : {}), ...common }, at);
      inst.series[p.id] = s;
      if (inPane && !inst.anchor) inst.anchor = s; // serie a la que se ancla el fondo (bgcolor) y las hline del panel
    }
    inst.primitive = new IndicatorPrimitive(() => this.bars, { autoscale: !!def.autoscale });
    if (def.overlay === false && def.paneCandles === false) {
      inst.anchor.attachPrimitive(inst.primitive);
    } else if (def.overlay === false) {
      inst.paneSeries = this.chart.addSeries(CandlestickSeries, {
        upColor: THEME.up, downColor: THEME.down, borderVisible: true, priceLineVisible: false,
        lastValueVisible: true, priceFormat: { type: 'volume' }, visible: inst.visible,
      }, paneIndex);
      inst.paneSeries.attachPrimitive(inst.primitive);
      inst.zero = null;
    } else {
      this.candles.attachPrimitive(inst.primitive);
    }
    inst.hlTarget = inst.paneSeries ?? inst.anchor ?? this.candles;
    if (def.overlay === false && !inst.paneSeries) {
      // las hline() van sobre el primer plot del panel: la serie ancla solo tiene huecos (sin valores) y LW no dibuja
      // líneas de precio en una serie vacía
      const first = (def.plots ?? []).find((p) => p.pane && !p.hidden && inst.series[p.id]);
      if (first) inst.hlTarget = inst.series[first.id];
      // y entran en la escala automática del panel (como en TradingView: el RSI siempre enseña sus 70/30)
      inst.hlTarget.applyOptions({
        autoscaleInfoProvider: (orig) => {
          const r = orig();
          const hs = inst.hlPrices;
          if (!hs?.length || !r?.priceRange) return r;
          return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...hs), maxValue: Math.max(r.priceRange.maxValue, ...hs) } };
        },
      });
    }
  }

  /** Busca una instancia por objeto, uid o id. */
  findInd(x) { return typeof x === 'object' ? (this.inds.includes(x) ? x : null) : this.inds.find((i) => i.uid === x || i.def.id === x) ?? null; }

  /** Vuelve a crear un indicador (p. ej. cuando cambia el código de un script de Pine). */
  reloadIndicator(id) {
    for (const inst of this.inds.filter((x) => x.def.id === id)) {
      const k = this.inds.indexOf(inst);
      const cfg = { id, inputs: diff(inst.inputs, defaults(inst.def)), visible: inst.visible, size: inst.size, collapsed: inst.collapsed };
      this.removeIndicator(inst, true);
      const n = this.addIndicator(cfg, false);
      if (n) { this.inds.splice(this.inds.indexOf(n), 1); this.inds.splice(k, 0, n); }
    }
    this.renderIndicatorLegend();
    if (this.bars.length) this.syncHtf(this.loadToken).then(() => this.compute(true));
  }

  removeIndicator(x, quiet = false) {
    const inst = this.findInd(x);
    if (!inst) return;
    const k = this.inds.indexOf(inst);
    const own = inst.paneSeries ?? inst.anchor;
    const idx = own ? own.getPane().paneIndex() : null;
    const before = this.chart.panes().length;
    if (!own) { this.candles.detachPrimitive(inst.primitive); (inst.hl ?? []).forEach((l) => this.candles.removePriceLine(l)); }
    for (const s of Object.values(inst.series)) this.chart.removeSeries(s);
    if (inst.paneSeries) this.chart.removeSeries(inst.paneSeries);
    if (inst.anchorData) this.chart.removeSeries(inst.anchor);
    // si la librería ya quitó el panel vacío no se toca (si no, se borraría el panel de otro indicador)
    try { if (idx && this.chart.panes().length === before && this.chart.panes()[idx]) this.chart.removePane(idx); } catch {}
    this.inds.splice(k, 1);
    this.applyPaneSizes();
    this.barColors = [];
    this.setSeriesData();
    this.$('.ind-table').hidden = true;
    if (quiet) return;
    this.renderIndicatorLegend();
    this.ctx.onChange();
    this.compute(true);
  }

  hasIndicator(id) { return this.inds.some((x) => x.def.id === id); }

  /** Plantilla de gráfico: indicadores (ajustes, visibilidad) y proporciones de sus paneles. */
  get template() { const st = this.state; return { mainSize: st.mainSize, indicators: st.indicators }; }
  applyTemplate(t) {
    for (const x of [...this.inds]) this.removeIndicator(x, true);
    this.maxPane = null;
    this.mainSize = t.mainSize > 0 ? t.mainSize : 3;
    for (const cfg of t.indicators ?? []) this.addIndicator(structuredClone(cfg), false);
    this.applyPaneSizes();
    if (this.bars.length) this.syncHtf(this.loadToken).then(() => this.compute(true));
    this.ctx.onChange();
  }

  clearIndicatorOutput(inst) {
    inst.out = null;
    for (const s of Object.values(inst.series)) s.setData([]);
    inst.paneSeries?.setData([]);
    (inst.hl ?? []).forEach((l) => inst.hlTarget.removePriceLine(l));
    inst.hl = null; inst.hlSig = null;
    inst.primitive.set(null);
  }

  // Vela nueva → casi al instante; ticks dentro de la misma vela → como mucho 2 veces por segundo.
  scheduleCompute(full) {
    this.computeFull = this.computeFull || full;
    if (this.computeTimer && !full) return;
    clearTimeout(this.computeTimer);
    this.computeTimer = setTimeout(() => {
      this.computeTimer = null;
      const f = this.computeFull;
      this.computeFull = false;
      this.compute(f);
    }, full ? 30 : Math.max(500, Math.min(3000, (this.lastComputeMs ?? 50) * 8)));
  }

  /** ¿Se ve el panel? (ventana minimizada o panel oculto al expandir otro → no se calcula, se marca pendiente). */
  isVisible() { return document.visibilityState === 'visible' && this.el.offsetParent !== null; }

  compute(full) {
    if (!this.bars.length) return;
    if (!this.isVisible()) { this.dirty = true; return; }
    this.dirty = false;
    const t0 = performance.now();
    let barColors = null;
    let table = null;
    let needSync = false;
    for (const inst of this.inds) {
      if (!inst.visible || inst.collapsed) { this.clearIndicatorOutput(inst); continue; }
      let out;
      try {
        const meta = this.ctx.meta(this.symbol);
        out = inst.def.compute({
          bars: this.bars, tf: this.tf, inputs: inst.inputs, symbol: this.symbol,
          mintick: meta?.tick ?? (this.precision !== undefined ? 10 ** -this.precision : undefined),
          series: (tf) => this.seriesFor(tf),
        });
        if (inst.error) { inst.error = null; this.renderIndicatorLegend(); }
      } catch (e) {
        console.error(inst.def.id, e);
        if (inst.error !== e.message) { inst.error = e.message; this.renderIndicatorLegend(); }
        continue;
      }
      if (out.needSeries?.length && out.needSeries.some((k) => !this.htf.has(k))) needSync = true;
      const prev = inst.out;
      inst.out = out;
      // plots
      for (const p of inst.def.plots ?? []) {
        const arr = out.plots[p.id];
        const s = inst.series[p.id];
        if (!arr || !s) continue;
        const cols = out.plotColors?.[p.id];
        const area = p.type === 'area';
        const ptc = cols ? (t, v, i) => { const o = pt(t, v); if (o.value !== undefined && cols[i]) { if (area) { o.lineColor = cols[i]; o.topColor = fade(cols[i], 0.4); o.bottomColor = fade(cols[i], 0); } else o.color = cols[i]; } return o; } : (t, v) => pt(t, v);
        if (p.colorInput) s.applyOptions({ color: inst.inputs[p.colorInput] });
        const base = out.baseColors?.[p.id];
        if (base && inst.baseCol?.[p.id] !== base) {
          (inst.baseCol ??= {})[p.id] = base;
          s.applyOptions(area ? { lineColor: base, topColor: fade(base, 0.4), bottomColor: fade(base, 0) } : { color: base });
        }
        if (!full && prev && prev.n === this.bars.length) {
          const i = this.bars.length - 1;
          if (!(p.bridge && !Number.isFinite(arr[i]))) s.update(ptc(this.bars[i].t, arr[i], i));
        } else if (p.bridge) {
          // plot.style_line de Pine: une los puntos saltando los na
          const data = [];
          for (let i = 0; i < this.bars.length; i++) if (Number.isFinite(arr[i])) data.push(ptc(this.bars[i].t, arr[i], i));
          s.setData(data);
        } else {
          s.setData(this.bars.map((b, i) => ptc(b.t, arr[i], i)));
        }
      }
      if (inst.anchorData && (full || !prev || prev.n !== this.bars.length)) inst.anchor.setData(this.bars.map((b) => ({ time: toChartTime(b.t) })));
      // hline() del script (umbrales) en el panel del indicador
      if (out.hlines && inst.hlTarget) {
        const sig = JSON.stringify(out.hlines);
        if (sig !== inst.hlSig) {
          (inst.hl ?? []).forEach((l) => inst.hlTarget.removePriceLine(l));
          const LS = { dotted: LineStyle.Dotted, dashed: LineStyle.Dashed, solid: LineStyle.Solid };
          inst.hl = out.hlines.map((h) => inst.hlTarget.createPriceLine({ price: h.price, color: h.color, lineStyle: LS[h.style] ?? LineStyle.Dotted, lineWidth: h.width ?? 1, axisLabelVisible: false }));
          inst.hlPrices = out.hlines.map((h) => h.price).filter(Number.isFinite);
          inst.hlSig = sig;
        }
      }
      if (out.pane && inst.paneSeries) {
        const pc = (b, c) => ({ time: toChartTime(b.t), open: c.o, high: c.h, low: c.l, close: c.c, color: c.color, borderColor: c.color, wickColor: c.wick });
        const cs = out.pane.candles;
        if (!full && prev && prev.n === this.bars.length) {
          const i = this.bars.length - 1;
          inst.paneSeries.update(pc(this.bars[i], cs[i]));
        } else {
          inst.paneSeries.setData(this.bars.map((b, i) => pc(b, cs[i])));
        }
        if (!inst.zero && out.pane.zeroLine) {
          inst.zero = inst.paneSeries.createPriceLine({ price: 0, color: out.pane.zeroLine, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false });
        }
      }
      if (out.volume) {
        const vc = { up: out.volume.up, dn: out.volume.dn };
        const changed = vc.up !== this.volColors.up || vc.dn !== this.volColors.dn;
        this.volColors = vc;
        this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 1 - out.volume.height / 100, bottom: 0 } });
        out.maColor = inst.inputs.maColor;
        if (changed || full) this.volume.setData(this.bars.map((b) => this.toVol(b)));
      }
      out.n = this.bars.length;
      inst.primitive.set(out);
      if (out.barColor) barColors = mergeColors(barColors, out.barColor);
      if (out.table) table = out.table;
    }
    // colores de vela (barcolor)
    const next = barColors ?? [];
    const changedAt = firstDiff(this.barColors, next, this.bars.length);
    this.barColors = next;
    if (changedAt >= 0) {
      if (changedAt >= this.bars.length - 1) {
        const i = this.bars.length - 1;
        this.candles.update(this.toCandle(this.bars[i], i));
      } else {
        this.candles.setData(this.bars.map((b, i) => this.toCandle(b, i)));
      }
    }
    const vol = this.inds.find((x) => x.def.id === 'volume');
    this.volume.applyOptions({ visible: !!(vol && vol.visible) });
    renderTable(this.$('.ind-table'), table, this.chart.priceScale('right').width());
    this.placePaneInfos();
    this.renderLegend();
    this.lastComputeMs = performance.now() - t0;
    // request.security pidió otra temporalidad / símbolo: se descarga y se recalcula
    if (needSync && !this.syncing) {
      this.syncing = true;
      const token = this.loadToken;
      this.syncHtf(token).then(() => { this.syncing = false; if (token === this.loadToken) this.compute(true); }, () => { this.syncing = false; });
    }
  }

  /** Al volver a verse, recalcula si quedó algo pendiente. */
  wake() { if (this.dirty) this.compute(true); }

  openIndicatorSettings(x) {
    const inst = this.findInd(x);
    if (!inst) return;
    openSettings(inst.def, inst.inputs, async (v) => {
      inst.inputs = v;
      await this.syncHtf(this.loadToken);
      this.compute(true);
      this.ctx.onChange();
    }, defaults(inst.def));
  }

  // ---------- UI ----------
  renderHeader() {
    const meta = this.ctx.meta(this.symbol);
    this.$('.lg-sym').textContent = meta && this.ctx.display ? this.ctx.display(meta) : meta?.alias ? `${meta.alias}USDT.P` : `${meta?.symbol ?? this.symbol}.P`;
    const ico = this.$('.lg-ico');
    if (meta && this.ctx.iconUrl) { ico.src = this.ctx.iconUrl(meta); ico.hidden = false; } else ico.hidden = true;
    this.$('.lg-sym').title = meta?.alias ? `${meta.alias} (${meta.exchange ?? 'Binance'}: ${meta.symbol})` : this.symbol;
    this.$('.lg-ex').textContent = meta?.exchange ?? 'Binance';
    this.$('.lg-tf').textContent = tfLabel(this.tf);
    document.title = `${this.$('.lg-sym').textContent} · ${tfLabel(this.tf)} — MonitorMarket`;
    this.ctx.onHeader?.(this); // estado del mercado (abierto / cerrado / no disponible) junto al activo
  }

  renderIndicatorLegend() {
    const box = this.$('.lg-inds');
    box.innerHTML = '';
    for (const inst of this.inds) {
      const row = document.createElement('div');
      row.className = 'legend-row lg-ind' + (inst.visible ? '' : ' off') + (inst.collapsed ? ' folded' : '') + (inst.error ? ' err' : '');
      row.innerHTML = `<span class="ind-name">${escHtml(inst.def.shortTitle ?? inst.def.title)}${legendArgs(inst)}</span>${inst.error ? `<span class="ind-err" title="${escHtml(inst.error)}">⚠ error</span>` : ''}<span class="ind-vals"></span>
        <span class="ind-btns">${inst.def.alertEvents?.length ? '<button data-a="alert" title="Crear alerta con este indicador">🔔</button>' : ''}${inst.def.overlay === false ? `<button data-a="fold" title="${inst.collapsed ? 'Desplegar el panel' : 'Plegar el panel (sin quitarlo)'}">${inst.collapsed ? '▸' : '▾'}</button>` : ''}<button data-a="eye" title="Mostrar / ocultar">${inst.visible ? '👁' : '◌'}</button><button data-a="cfg" title="Configuración">⚙</button><button data-a="del" title="Quitar">✕</button></span>`;
      row.querySelector('[data-a=alert]')?.addEventListener('click', (e) => { e.stopPropagation(); this.ctx.alerts?.()?.open({ kind: 'indicator', indicator: inst.def.id, inputs: { ...inst.inputs }, symbol: this.symbol, tf: this.tf, event: inst.def.alertEvents[0].id }); });
      row.querySelector('.ind-err')?.addEventListener('click', (e) => { e.stopPropagation(); this.ctx.showError?.(inst.def, inst.error); });
      row.querySelector('[data-a=eye]').onclick = (e) => {
        e.stopPropagation();
        inst.visible = !inst.visible;
        this.applyIndVisibility(inst);
        if (!inst.visible) { this.$('.ind-table').hidden = true; }
        this.renderIndicatorLegend();
        this.compute(true);
        this.ctx.onChange();
      };
      row.querySelector('[data-a=cfg]').onclick = (e) => { e.stopPropagation(); this.openIndicatorSettings(inst); };
      row.querySelector('[data-a=fold]')?.addEventListener('click', (e) => { e.stopPropagation(); const k = this.paneOf(inst); if (k > 0) this.toggleFoldPane(k); });
      row.querySelector('[data-a=del]').onclick = (e) => { e.stopPropagation(); this.removeIndicator(inst); };
      row.querySelector('.ind-name').ondblclick = (e) => { e.stopPropagation(); this.openIndicatorSettings(inst); };
      inst.legendVals = row.querySelector('.ind-vals');
      if (inst.def.id === 'volume') row.classList.add('keep'); // el volumen sigue visible con la leyenda contraída
      box.append(row);
    }
    // Contraer / expandir los indicadores de la leyenda (como la flecha de TradingView)
    const n = this.inds.filter((x) => x.def.id !== 'volume').length;
    if (n) {
      const t = document.createElement('button');
      t.className = 'lg-toggle';
      t.innerHTML = `<svg viewBox="0 0 18 18"><path d="M5 11l4-4 4 4"/></svg><span class="lg-n">${n}</span>`;
      t.onclick = (e) => { e.stopPropagation(); const P = legendPrefs(); P.collapsed = !P.collapsed; saveLegendPrefs(P); };
      box.append(t);
    }
    this.applyLegendPrefs();
  }

  renderLegend() {
    const i = this.hoverIdx ?? this.bars.length - 1;
    const b = this.bars[i];
    const el = this.$('.lg-ohlc');
    if (!b) { el.innerHTML = ''; return; }
    const prec = this.precision ?? 2;
    const nf = new Intl.NumberFormat((globalThis.CM_LOCALE || 'es-CO'), { minimumFractionDigits: prec, maximumFractionDigits: prec });
    const f = (x) => nf.format(x);
    const chg = b.c - b.o;
    const pct = b.o ? (chg / b.o) * 100 : 0;
    const cls = chg >= 0 ? 'up' : 'down';
    el.innerHTML = `<span class="lg-vals"><i>A</i><b class="${cls}">${f(b.o)}</b><i>Máx</i><b class="${cls}">${f(b.h)}</b><i>Mín</i><b class="${cls}">${f(b.l)}</b><i>C</i><b class="${cls}">${f(b.c)}</b></span><b class="lg-chg ${cls}">${chg >= 0 ? '+' : ''}${f(chg)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)</b>`;
    for (const inst of this.inds) {
      if (!inst.legendVals) continue;
      if (!inst.visible || !inst.out) { inst.legendVals.innerHTML = ''; continue; }
      if (inst.def.legend) { inst.legendVals.innerHTML = inst.def.legend(i, this.bars, inst.out, compact); continue; }
      inst.legendVals.innerHTML = (inst.def.plots ?? [])
        .map((p) => { const v = p.noLegend ? NaN : inst.out.plots[p.id]?.[i]; return Number.isFinite(v) ? `<b style="color:${inst.out.plotColors?.[p.id]?.[i] ?? p.color}">${f(v)}</b>` : ''; })
        .join('');
    }
  }

  renderCountdown() { this.cdUpdate?.(); }

  message(text) {
    const m = this.$('.pane-msg');
    m.hidden = !text;
    m.textContent = text ?? '';
  }

  destroy() {
    this.sizeObs?.disconnect();
    this.stopReplay(true);
    window.removeEventListener('legend-prefs', this.onLegendPrefs);
    this.eventMarkers?.destroy?.();
    this.positionLines?.destroy?.();
    clearInterval(this.timer);
    clearTimeout(this.computeTimer);
    this.unsub?.();
    this.clearHtf();
    this.offResync?.();
    this.drawings.destroy();
    this.loadToken++;
    this.chart.remove();
    this.el.remove();
  }
}

// Preferencias de la leyenda (comunes a todos los gráficos)
const LEGEND_DEFAULTS = { ohlc: true, change: true, indicators: true, indValues: true, collapsed: false };
function legendPrefs() { try { return { ...LEGEND_DEFAULTS, ...(JSON.parse(localStorage.getItem('cm.legend')) ?? {}) }; } catch { return { ...LEGEND_DEFAULTS }; } }
function saveLegendPrefs(p) { localStorage.setItem('cm.legend', JSON.stringify(p)); window.dispatchEvent(new Event('legend-prefs')); }

const pt = (t, v) => (Number.isFinite(v) ? { time: toChartTime(t), value: v } : { time: toChartTime(t) });
const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Color con otra opacidad (para el relleno de las áreas). */
function fade(c, a) {
  const m = /rgba?\(([^)]+)\)/.exec(c ?? '');
  if (m) { const [r, g, b, a0 = 1] = m[1].split(',').map(Number); return `rgba(${r},${g},${b},${+(a0 * a).toFixed(3)})`; }
  const h = /^#([0-9a-f]{6})/i.exec(c ?? '');
  if (h) { const v = parseInt(h[1], 16); return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`; }
  return c;
}
/** Valores principales de los inputs junto al nombre (como TradingView: "EMA 20 close"). */
function legendArgs(inst) {
  if (!inst.def.isPine) return '';
  const vals = (inst.def.inputs ?? []).filter((x) => x.id && ['int', 'float', 'string', 'timeframe'].includes(x.type) && !x.inline).slice(0, 3).map((x) => inst.inputs[x.id]).filter((v) => v !== '' && v !== undefined);
  return vals.length ? ` <span class="ind-args">${escHtml(vals.join(' '))}</span>` : '';
}

function mergeColors(a, b) {
  if (!a) return b.slice();
  for (let i = 0; i < b.length; i++) if (b[i]) a[i] = b[i];
  return a;
}

function firstDiff(a, b, n) {
  for (let i = 0; i < n; i++) if ((a[i] ?? null) !== (b[i] ?? null)) return i;
  return -1;
}

function diff(values, defs) {
  const out = {};
  for (const k of Object.keys(values)) if (values[k] !== defs[k]) out[k] = values[k];
  return out;
}

function compact(n) {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (n / 1e3).toFixed(2) + 'K';
  return n.toFixed(a < 10 ? 3 : 0);
}
