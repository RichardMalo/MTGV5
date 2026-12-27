/**
 * True Stock Tracker — Interactive Retina Canvas Price & Volume Chart Engine
 *
 * Renders Line, Area, and OHLC Candlestick charts with synchronized Volume histogram,
 * optional Average Cost basis line, and zero-lag hover/touch crosshair scrubbing.
 */

import type { ChartPoint, ChartRange, ChartStyle, StockChartSeries } from '../core/types.js';
import { formatCompactNumber, formatPrice, formatSignedPercent } from '../core/format.js';
import { drawRoundedRect, stkFont, getChartColors, niceTicks } from './chart-utils.js';

export interface StockChartOptions {
  series: StockChartSeries;
  style: ChartStyle;
  avgCost: number | null;
  grahamValue?: number | null;
  onHover?: (info: StockChartHoverInfo | null) => void;
}

export interface StockChartHoverInfo {
  point: ChartPoint;
  dateLabel: string;
  changeAbs: number;
  changePct: number;
}

export function formatAxisDate(epochSec: number, range: ChartRange): string {
  const d = new Date(epochSec * 1000);
  if (range === '1d') {
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  if (range === '5d') {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  if (range === '1mo' || range === '3mo' || range === '6mo' || range === 'ytd') {
    return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' });
  }
  if (range === '1y') {
    return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function formatHoverDate(epochSec: number, range: ChartRange): string {
  const d = new Date(epochSec * 1000);
  if (range === '1d' || range === '5d') {
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

export class StockChartInstance {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private options: StockChartOptions;
  private hoverIndex: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private width = 0;
  private height = 0;

  constructor(container: HTMLElement, options: StockChartOptions) {
    this.container = container;
    this.options = options;

    this.container.innerHTML = '';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'stock-chart-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', `${options.series.symbol} historical price and volume chart`);
    this.container.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D Canvas context unavailable');
    this.ctx = ctx;

    this.bindEvents();
    this.render();
  }

  public update(options: StockChartOptions): void {
    this.options = options;
    this.hoverIndex = null;
    this.render();
  }

  public redraw(): void {
    this.render();
  }

  private touchStartX = 0;
  private touchStartY = 0;
  private touchScrubActive = false;
  private touchMovedVertically = false;
  private pointerDownActive = false;

  public isScrubbing(): boolean {
    return this.touchScrubActive || this.pointerDownActive || this.hoverIndex !== null;
  }

  public destroy(): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('touchmove', this.onTouchMoveGuard);
    document.removeEventListener('pointerdown', this.onOutsidePointerDown);
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('touchmove', this.onTouchMoveGuard, { passive: false });
    document.addEventListener('pointerdown', this.onOutsidePointerDown);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.render());
      this.resizeObserver.observe(this.container);
    }
  }

  private onTouchMoveGuard = (ev: TouchEvent): void => {
    if (this.touchScrubActive && ev.cancelable) {
      ev.preventDefault();
    }
  };

  private onOutsidePointerDown = (ev: PointerEvent): void => {
    if (this.hoverIndex !== null && ev.target instanceof Node && !this.canvas.contains(ev.target)) {
      this.clearHover();
    }
  };

  private onPointerDown = (ev: PointerEvent): void => {
    this.touchStartX = ev.clientX;
    this.touchStartY = ev.clientY;
    this.touchMovedVertically = false;
    this.pointerDownActive = true;
    if (ev.pointerType !== 'touch') {
      this.touchScrubActive = true;
      try {
        this.canvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore unsupported pointer capture
      }
      this.updateHoverFromClientX(ev.clientX);
    } else {
      // Wait for horizontal scrub or tap-without-scroll on pointerup so vertical page scroll never flashes the crosshair
      this.touchScrubActive = false;
    }
  };

  private onPointerUp = (ev: PointerEvent): void => {
    this.pointerDownActive = false;
    if (ev.pointerType === 'touch') {
      if (!this.touchScrubActive && !this.touchMovedVertically) {
        this.updateHoverFromClientX(ev.clientX);
      }
      this.touchScrubActive = false;
      return;
    }
    this.touchScrubActive = false;
    const rect = this.canvas.getBoundingClientRect();
    const inside =
      ev.clientX >= rect.left &&
      ev.clientX <= rect.right &&
      ev.clientY >= rect.top &&
      ev.clientY <= rect.bottom;
    if (!inside) {
      this.clearHover();
    }
  };

  private onPointerCancel = (): void => {
    this.pointerDownActive = false;
    this.touchScrubActive = false;
    this.touchMovedVertically = false;
    this.clearHover();
  };

  private getPlotGeometry() {
    const isNarrow = this.width < 420;
    const padLeft = isNarrow ? 6 : 10;
    const padRight = isNarrow ? 52 : 64;
    const padTop = 14;
    const padBottom = 26;
    const plotW = Math.max(40, this.width - padLeft - padRight);
    const totalPlotH = Math.max(80, this.height - padTop - padBottom);
    const volGap = 14;
    const volH = Math.round(totalPlotH * 0.21);
    const priceH = Math.max(40, totalPlotH - volH - volGap);
    const priceTop = padTop;
    const priceBottom = priceTop + priceH;
    const volTop = priceBottom + volGap;
    const volBottom = volTop + volH;
    return { padLeft, padRight, padTop, padBottom, plotW, priceTop, priceBottom, priceH, volTop, volBottom, volH };
  }

  private updateHoverFromClientX(clientX: number): void {
    const pts = this.options.series.points;
    if (pts.length < 2) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const { padLeft, plotW } = this.getPlotGeometry();
    const rel = Math.max(0, Math.min(1, (x - padLeft) / plotW));
    const idx = Math.round(rel * (pts.length - 1));
    if (idx !== this.hoverIndex) {
      this.hoverIndex = idx;
      this.render();
      if (this.options.onHover) {
        const pt = pts[idx];
        const baseline =
          (this.options.series.range === '1d' || this.options.series.range === 'ytd') &&
          this.options.series.previousClose &&
          this.options.series.previousClose > 0
            ? this.options.series.previousClose
            : pts[0].close;
        const changeAbs = pt.close - baseline;
        const changePct = baseline > 0 ? (changeAbs / baseline) * 100 : 0;
        this.options.onHover({
          point: pt,
          dateLabel: formatHoverDate(pt.time, this.options.series.range),
          changeAbs,
          changePct
        });
      }
    }
  }

  private onPointerMove = (ev: PointerEvent): void => {
    if (ev.pointerType === 'touch') {
      if (!this.touchScrubActive) {
        const dx = Math.abs(ev.clientX - this.touchStartX);
        const dy = Math.abs(ev.clientY - this.touchStartY);
        if (dy > dx && dy > 6) {
          this.touchMovedVertically = true;
          return;
        }
        if (dx > 6) {
          this.touchScrubActive = true;
          try {
            this.canvas.setPointerCapture(ev.pointerId);
          } catch {
            // ignore
          }
        } else {
          return;
        }
      }
    }
    this.updateHoverFromClientX(ev.clientX);
  };

  private clearHover(): void {
    if (this.hoverIndex !== null) {
      this.hoverIndex = null;
      this.render();
      this.options.onHover?.(null);
    }
  }

  private onPointerLeave = (ev?: PointerEvent): void => {
    // Touch devices emit pointerleave immediately after pointerup; keep touch readout pinned until outside tap
    if (ev?.pointerType === 'touch') return;
    this.pointerDownActive = false;
    this.touchScrubActive = false;
    this.clearHover();
  };

  private render(): void {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(220, Math.floor(rect.width || this.container.clientWidth || 540));
    const h = Math.max(190, Math.floor(rect.height || 280));
    this.width = w;
    this.height = h;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const colors = getChartColors();
    const { series, style, avgCost, grahamValue = null } = this.options;
    const pts = series.points;

    if (!pts || pts.length < 2) {
      ctx.fillStyle = colors.mutedColor;
      ctx.font = stkFont(13, 500);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Historical price series unavailable for this period.', w / 2, h / 2);
      return;
    }

    const g = this.getPlotGeometry();
    const firstClose =
      (series.range === '1d' || series.range === 'ytd') && series.previousClose && series.previousClose > 0
        ? series.previousClose
        : pts[0].close;
    const lastClose = pts[pts.length - 1].close;
    const isPositive = lastClose >= firstClose;
    const strokeColor = isPositive ? colors.upColor : colors.downColor;
    const areaTop = isPositive ? colors.upTop : colors.downTop;
    const areaBottom = isPositive ? colors.upBottom : colors.downBottom;

    // Price domain
    let minP = Number.POSITIVE_INFINITY;
    let maxP = Number.NEGATIVE_INFINITY;
    let maxVol = 0;
    for (const p of pts) {
      const lo = style === 'candle' ? p.low : p.close;
      const hi = style === 'candle' ? p.high : p.close;
      if (lo < minP) minP = lo;
      if (hi > maxP) maxP = hi;
      if (p.volume > maxVol) maxVol = p.volume;
    }
    if (series.range === '1d' && series.previousClose && series.previousClose > 0) {
      minP = Math.min(minP, series.previousClose);
      maxP = Math.max(maxP, series.previousClose);
    }

    const span = Math.max(maxP - minP, maxP * 0.006, 0.01);
    const domainMin = Math.max(0, minP - span * 0.08);
    const domainMax = maxP + span * 0.08;

    const xAt = (i: number) => g.padLeft + (i / (pts.length - 1)) * g.plotW;
    const yAt = (price: number) =>
      g.priceBottom - ((price - domainMin) / (domainMax - domainMin)) * g.priceH;

    // Horizontal gridlines & right-side price labels
    const ticks = niceTicks(domainMin, domainMax, 5);
    ctx.strokeStyle = colors.gridColor;
    ctx.lineWidth = 1;
    ctx.font = stkFont(11, 500);
    ctx.fillStyle = colors.mutedColor;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const t of ticks) {
      const y = Math.round(yAt(t)) + 0.5;
      if (y < g.priceTop - 4 || y > g.priceBottom + 4) continue;
      ctx.beginPath();
      ctx.moveTo(g.padLeft, y);
      ctx.lineTo(g.padLeft + g.plotW, y);
      ctx.stroke();

      // Avoid crowding the top volume axis label
      if (y > g.volTop - 10) continue;
      const label = t >= 1000 ? t.toFixed(0) : t >= 10 ? t.toFixed(2) : t.toFixed(3);
      ctx.fillText(label, w - 6, y, Math.max(24, g.padRight - 8));
    }

    // Subtle divider between price plot and volume plot
    ctx.strokeStyle = colors.gridColor;
    ctx.beginPath();
    ctx.moveTo(g.padLeft, Math.round(g.volBottom) + 0.5);
    ctx.lineTo(g.padLeft + g.plotW, Math.round(g.volBottom) + 0.5);
    ctx.stroke();

    // Previous close reference line on 1D
    if (series.range === '1d' && series.previousClose && series.previousClose > 0) {
      const py = Math.round(yAt(series.previousClose)) + 0.5;
      if (py >= g.priceTop && py <= g.priceBottom) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = colors.prevCloseColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(g.padLeft, py);
        ctx.lineTo(g.padLeft + g.plotW, py);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Volume histogram bars (bottom strip)
    if (maxVol > 0) {
      const barW = Math.max(1.5, Math.min(14, (g.plotW / pts.length) * 0.64));
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        if (pt.volume <= 0) continue;
        const prevClose = i > 0 ? pts[i - 1].close : pt.open;
        const barUp = pt.close >= prevClose;
        const bh = Math.max(1, (pt.volume / maxVol) * (g.volH - 2));
        const bx = xAt(i) - barW / 2;
        const by = g.volBottom - bh;
        ctx.fillStyle = this.hoverIndex === i ? (barUp ? colors.upColor : colors.downColor) : barUp ? colors.upVol : colors.downVol;
        ctx.fillRect(bx, by, barW, bh);
      }

      // Right-side volume scale max & 0 labels
      ctx.fillStyle = colors.mutedColor;
      ctx.font = stkFont(10, 500);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(formatCompactNumber(maxVol), w - 6, g.volTop);
      ctx.textBaseline = 'bottom';
      ctx.fillText('0', w - 6, g.volBottom);
    }

    // Main Price Series (Line / Area / Candle)
    if (style === 'candle') {
      const candleW = Math.max(2, Math.min(12, (g.plotW / pts.length) * 0.62));
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        const cx = xAt(i);
        const up = pt.close >= pt.open;
        const col = up ? colors.upColor : colors.downColor;
        const yHigh = yAt(pt.high);
        const yLow = yAt(pt.low);
        const yOpen = yAt(pt.open);
        const yClose = yAt(pt.close);

        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx, yHigh);
        ctx.lineTo(cx, yLow);
        ctx.stroke();

        const top = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
        ctx.fillStyle = col;
        ctx.fillRect(cx - candleW / 2, top, candleW, bodyH);
      }
    } else {
      // Gradient area fill (always subtle on area mode, ultra-faint on line mode)
      if (style === 'area') {
        const grad = ctx.createLinearGradient(0, g.priceTop, 0, g.priceBottom);
        grad.addColorStop(0, areaTop);
        grad.addColorStop(1, areaBottom);
        ctx.beginPath();
        ctx.moveTo(xAt(0), g.priceBottom);
        for (let i = 0; i < pts.length; i++) {
          ctx.lineTo(xAt(i), yAt(pts[i].close));
        }
        ctx.lineTo(xAt(pts.length - 1), g.priceBottom);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // Crisp main price line
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = xAt(i);
        const y = yAt(pts[i].close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Avg Cost dashed reference line (if within visible domain)
    let avgTagY: number | null = null;
    if (avgCost !== null && avgCost > domainMin && avgCost < domainMax) {
      const ay = Math.round(yAt(avgCost)) + 0.5;
      avgTagY = ay;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = colors.avgCostColor;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(g.padLeft, ay);
      ctx.lineTo(g.padLeft + g.plotW, ay);
      ctx.stroke();
      ctx.restore();

      const tagText = `Avg ${formatPrice(avgCost, series.currency)}`;
      ctx.font = stkFont(10, 600);
      const tw = ctx.measureText(tagText).width + 10;
      drawRoundedRect(ctx, g.padLeft + 4, ay - 9, tw, 18, 9);
      ctx.fillStyle = colors.avgCostColor;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tagText, g.padLeft + 9, ay + 0.5);
    }

    // Graham's Valuation dashed reference line (if within visible domain)
    if (grahamValue !== null && grahamValue > domainMin && grahamValue < domainMax) {
      const gy = Math.round(yAt(grahamValue)) + 0.5;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = colors.grahamColor;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(g.padLeft, gy);
      ctx.lineTo(g.padLeft + g.plotW, gy);
      ctx.stroke();
      ctx.restore();

      const gText = `Graham ${formatPrice(grahamValue, series.currency)}`;
      ctx.font = stkFont(10, 600);
      const gw = ctx.measureText(gText).width + 10;
      // Place tag on right side of plot if close vertically to Avg Cost pill, else left
      const nearAvg = avgTagY !== null && Math.abs(gy - avgTagY) < 22;
      const gx = nearAvg ? Math.max(g.padLeft + 4, g.padLeft + g.plotW - gw - 4) : g.padLeft + 4;
      drawRoundedRect(ctx, gx, gy - 9, gw, 18, 9);
      ctx.fillStyle = colors.grahamColor;
      ctx.fill();
      ctx.fillStyle = colors.grahamPillText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(gText, gx + 5, gy + 0.5);
    }

    // Bottom Date / Time Axis labels
    const labelCount = Math.max(3, Math.min(7, Math.floor(g.plotW / 85)));
    ctx.fillStyle = colors.mutedColor;
    ctx.font = stkFont(10.5, 500);
    ctx.textBaseline = 'top';
    for (let k = 0; k < labelCount; k++) {
      const idx = Math.round((k / (labelCount - 1)) * (pts.length - 1));
      const x = xAt(idx);
      const lbl = formatAxisDate(pts[idx].time, series.range);
      if (k === 0) ctx.textAlign = 'left';
      else if (k === labelCount - 1) ctx.textAlign = 'right';
      else ctx.textAlign = 'center';
      ctx.fillText(lbl, x, g.volBottom + 7);
    }

    // Interactive Crosshair & Focal Readout
    if (this.hoverIndex !== null && pts[this.hoverIndex]) {
      const pt = pts[this.hoverIndex];
      const hx = Math.round(xAt(this.hoverIndex)) + 0.5;
      const hy = Math.round(yAt(pt.close)) + 0.5;

      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = colors.crosshairColor;
      ctx.lineWidth = 1;
      // Vertical crosshair
      ctx.beginPath();
      ctx.moveTo(hx, g.priceTop);
      ctx.lineTo(hx, g.volBottom);
      ctx.stroke();
      // Horizontal crosshair
      ctx.beginPath();
      ctx.moveTo(g.padLeft, hy);
      ctx.lineTo(g.padLeft + g.plotW, hy);
      ctx.stroke();
      ctx.restore();

      // Glowing focal point
      ctx.beginPath();
      ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = colors.cardBg;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // Right-axis price pill
      const pTxt = pt.close >= 1000 ? pt.close.toFixed(1) : pt.close < 1 ? pt.close.toFixed(4) : pt.close.toFixed(2);
      ctx.font = stkFont(10.5, 600);
      const pillW = Math.min(g.padRight - 4, ctx.measureText(pTxt).width + 12);
      const pillX = g.padLeft + g.plotW + 3;
      const pillY = Math.max(g.priceTop, Math.min(g.priceBottom - 18, hy - 9));
      drawRoundedRect(ctx, pillX, pillY, pillW, 18, 4);
      ctx.fillStyle = colors.pillBg;
      ctx.fill();
      ctx.fillStyle = colors.pillText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pTxt, pillX + pillW / 2, pillY + 9.5, Math.max(20, pillW - 4));

      // Top-left floating hover pill inside plot
      const baseline = firstClose;
      const diffPct = baseline > 0 ? ((pt.close - baseline) / baseline) * 100 : 0;
      const isNarrow = this.width < 420;
      const hoverSummary = `${formatHoverDate(pt.time, series.range)} · ${formatPrice(pt.close, series.currency)} (${formatSignedPercent(diffPct)})`;
      ctx.font = stkFont(isNarrow ? 10 : 11, 600);
      const maxPillW = Math.max(120, g.plotW - 8);
      const boxW = Math.min(maxPillW, ctx.measureText(hoverSummary).width + 14);
      const boxX = Math.max(g.padLeft + 4, Math.min(g.padLeft + g.plotW - boxW - 4, hx - boxW / 2));
      drawRoundedRect(ctx, boxX, g.priceTop + 2, boxW, 21, 6);
      ctx.fillStyle = colors.pillBg;
      ctx.fill();
      ctx.fillStyle = colors.pillText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(hoverSummary, boxX + 7, g.priceTop + 12.5, boxW - 14);
    }
  }
}
