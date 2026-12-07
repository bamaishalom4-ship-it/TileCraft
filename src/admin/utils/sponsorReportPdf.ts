import type {
  SponsorReportData,
  SponsorReportDailyPoint,
  SponsorReportPdfManualFields,
} from '../types';
import {
  computeClickRate,
  formatLagosHumanDate,
  formatPhotoTrackingNote,
  formatRatePercent,
} from '../../utils/sponsorReportUtils';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatShortDay(isoDay: string): string {
  const parts = isoDay.split('-');
  if (parts.length !== 3) return isoDay;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return `${months[Number(parts[1]) - 1] ?? parts[1]} ${Number(parts[2])}`;
}

function formatRangeLabel(range: SponsorReportData['range']): string {
  switch (range) {
    case '7d':
      return 'Last 7 days';
    case '30d':
      return 'Last 30 days';
    case 'this_month':
      return 'This month';
    case 'last_month':
      return 'Last month';
    case 'all':
      return 'All time';
  }
}

function buildTrendSvg(points: SponsorReportDailyPoint[]): string {
  const slice = points.slice(-30);
  const width = 680;
  const height = 132;
  const padLeft = 34;
  const padRight = 10;
  const padTop = 12;
  const padBottom = 24;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const hasActivity = slice.some((p) => p.impressions > 0 || p.clicks > 0);
  if (slice.length === 0 || !hasActivity) {
    return `<div class="chart-empty">No impression or click activity recorded in this date range.</div>`;
  }

  let maxVal = 1;
  for (const pt of slice) {
    maxVal = Math.max(maxVal, pt.impressions, pt.clicks);
  }
  const step = plotW / slice.length;
  const barW = Math.max(3, Math.min(12, Math.floor((step - 4) / 2)));

  const gridLines = [0, 0.5, 1]
    .map((ratio) => {
      const y = padTop + plotH * (1 - ratio);
      const val = Math.round(maxVal * ratio);
      return `
        <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" stroke="#31333A" stroke-width="1" />
        <text x="${padLeft - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#8A8D96" font-size="9">${val}</text>
      `;
    })
    .join('');

  const labelStep = Math.max(1, Math.ceil(slice.length / 7));
  const bars = slice
    .map((pt, idx) => {
      const groupX = padLeft + idx * step + Math.max(1, (step - barW * 2 - 2) / 2);
      const hImp = pt.impressions > 0 ? Math.max(2, (pt.impressions / maxVal) * plotH) : 0;
      const hClk = pt.clicks > 0 ? Math.max(2, (pt.clicks / maxVal) * plotH) : 0;
      const yImp = padTop + plotH - hImp;
      const yClk = padTop + plotH - hClk;
      const showLabel = idx === 0 || idx === slice.length - 1 || idx % labelStep === 0;
      const labelX = groupX + barW;
      return `
        ${hImp > 0 ? `<rect x="${groupX.toFixed(1)}" y="${yImp.toFixed(1)}" width="${barW}" height="${hImp.toFixed(1)}" rx="1.5" fill="#F27D16" />` : ''}
        ${hClk > 0 ? `<rect x="${(groupX + barW + 2).toFixed(1)}" y="${yClk.toFixed(1)}" width="${barW}" height="${hClk.toFixed(1)}" rx="1.5" fill="#32D583" />` : ''}
        ${showLabel ? `<text x="${labelX.toFixed(1)}" y="${height - 6}" text-anchor="middle" fill="#8A8D96" font-size="8.5">${escapeHtml(formatShortDay(pt.day))}</text>` : ''}
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="132" role="img" aria-label="Daily impressions and clicks trend chart">
      ${gridLines}
      ${bars}
    </svg>
  `;
}

/**
 * Builds a self-contained one-page A4 HTML document with strict `@page { size: A4 }`
 * print rules, zero external assets, zero PII, and Arcade Graphite styling.
 */
export function buildSponsorReportPdfHtml(
  report: SponsorReportData,
  brandName: string,
  manual: SponsorReportPdfManualFields
): string {
  const safeBrand = escapeHtml(brandName || report.sponsorName || 'Sponsor');
  const rangeTitle = `${formatRangeLabel(report.range)} · ${formatLagosHumanDate(report.dateFrom)} – ${formatLagosHumanDate(report.dateTo)} (Africa/Lagos)`;
  const totalClickRate = computeClickRate(report.totals.clicks, report.totals.impressions, 2);

  const placementRowsHtml = report.placementBreakdown
    .map((row) => {
      if (row.notTracked) {
        return `
          <tr>
            <td><strong>${escapeHtml(row.label)}</strong></td>
            <td class="muted">Not tracked</td>
            <td class="muted">Not tracked</td>
            <td class="muted">—</td>
          </tr>
        `;
      }
      const rowClickRate = computeClickRate(row.clicks, row.impressions, 2);
      const ctrCellClass = rowClickRate.status === 'ok' ? 'nowrap' : 'muted nowrap';
      return `
        <tr>
          <td><strong>${escapeHtml(row.label)}</strong>${row.configured ? '' : ' <span class="tag">Inactive</span>'}</td>
          <td class="nowrap">${(row.impressions ?? 0).toLocaleString()}</td>
          <td class="nowrap">${(row.clicks ?? 0).toLocaleString()}</td>
          <td class="${ctrCellClass}">${escapeHtml(rowClickRate.display)}</td>
        </tr>
      `;
    })
    .join('');

  const photo = report.photoEngagement;
  const photoTracked = photo.status !== 'not_tracked';
  const photoNote = formatPhotoTrackingNote(photo.status, photo.trackedFromDate);

  const duels = report.duelsOnSponsorPhotos;
  const duelsTracked = duels.status !== 'not_tracked';
  const duelsNote = formatPhotoTrackingNote(duels.status, duels.trackedFromDate);
  const racesStarted = duels.started ?? duels.created ?? 0;
  const racesFinished = Math.min(duels.finished ?? 0, racesStarted);

  const shares = report.sponsorShares;
  const sharesTracked = shares.status !== 'not_tracked';
  const sharesNote = formatPhotoTrackingNote(shares.status, shares.trackedFromDate);

  const photoPlacementHtml =
    photoTracked && photo.byPlacement.length > 0
      ? `<div class="sub-split">${photo.byPlacement
          .map(
            (bp) =>
              `<span class="chip">${escapeHtml(bp.label)}: ${bp.starts.toLocaleString()} starts · ${bp.solves.toLocaleString()} solves (${escapeHtml(formatRatePercent(bp.completionRate, 1))})</span>`
          )
          .join('')}</div>`
      : '';

  const igShares = manual.instagramShares.trim();
  const igSaves = manual.instagramSaves.trim();
  const cleanNotes = manual.notes.trim();
  const hasManualSocial = igShares.length > 0 || igSaves.length > 0;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>TileCraft Sponsor Report — ${safeBrand}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #141519;
      color: #F4F5F7;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 11px;
      line-height: 1.4;
    }
    .page {
      width: 190mm;
      min-height: 277mm;
      max-height: 277mm;
      margin: 0 auto;
      padding: 14px 16px 12px 16px;
      background: #141519;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #2C2F36;
      padding-bottom: 10px;
      margin-bottom: 10px;
    }
    .brand-eyebrow {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 2px;
      color: #F27D16;
      text-transform: uppercase;
    }
    .report-title {
      font-size: 20px;
      font-weight: 800;
      margin: 2px 0 2px 0;
      color: #FFFFFF;
    }
    .report-range {
      font-size: 11px;
      color: #B4B8C2;
    }
    .header-meta {
      text-align: right;
      font-size: 10px;
      color: #8A8D96;
    }
    .pill {
      display: inline-block;
      border: 1px solid #F27D16;
      color: #F27D16;
      background: #2C1D10;
      border-radius: 4px;
      padding: 2px 7px;
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.8px;
      margin-bottom: 4px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 10px;
    }
    .kpi-card {
      background: #1E2026;
      border: 1.5px solid #2E313A;
      border-radius: 6px;
      padding: 9px 10px;
    }
    .kpi-label {
      font-size: 9px;
      font-weight: 700;
      color: #9A9EA8;
      text-transform: uppercase;
      letter-spacing: 0.6px;
    }
    .kpi-val {
      font-size: 20px;
      font-weight: 800;
      color: #FFFFFF;
      margin-top: 2px;
    }
    .kpi-val.accent {
      color: #F27D16;
    }
    .kpi-val.note {
      font-size: 13px;
      font-weight: 700;
      font-style: italic;
      color: #B4B8C2;
      padding: 4px 0 3px 0;
    }
    .nowrap {
      white-space: nowrap;
    }
    .ig-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      margin-top: 7px;
    }
    .ig-box {
      background: #16181D;
      border: 1px solid #2B2E36;
      border-radius: 5px;
      padding: 5px 8px;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 6px;
    }
    .ig-box-label {
      font-size: 9px;
      font-weight: 700;
      color: #9A9EA8;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      white-space: nowrap;
    }
    .ig-box-val {
      font-size: 13px;
      font-weight: 800;
      color: #FFFFFF;
      white-space: nowrap;
    }
    .kpi-sub {
      font-size: 9px;
      color: #8A8D96;
      margin-top: 2px;
    }
    .card {
      background: #1E2026;
      border: 1.5px solid #2E313A;
      border-radius: 6px;
      padding: 10px 12px;
      margin-bottom: 9px;
      break-inside: avoid;
    }
    .card-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 6px;
    }
    .card-title {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 1px;
      text-transform: uppercase;
      color: #F4F5F7;
    }
    .card-note {
      font-size: 9.5px;
      color: #B4B8C2;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10.5px;
    }
    th {
      text-align: left;
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #8A8D96;
      border-bottom: 1px solid #2E313A;
      padding: 4px 6px;
    }
    td {
      padding: 5px 6px;
      border-bottom: 1px solid #262930;
      color: #F4F5F7;
    }
    tr:last-child td {
      border-bottom: none;
    }
    .muted {
      color: #8A8D96;
      font-style: italic;
    }
    .tag {
      display: inline-block;
      margin-left: 5px;
      font-size: 8.5px;
      color: #8A8D96;
      border: 1px solid #393D47;
      border-radius: 3px;
      padding: 0 4px;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1.5fr 1fr;
      gap: 9px;
      margin-bottom: 9px;
    }
    .two-col .card {
      margin-bottom: 0;
    }
    .mini-stats {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      margin-top: 4px;
    }
    .mini-box {
      background: #16181D;
      border: 1px solid #2B2E36;
      border-radius: 5px;
      padding: 7px 8px;
    }
    .mini-val {
      font-size: 15px;
      font-weight: 800;
      color: #FFFFFF;
      margin-top: 1px;
    }
    .sub-split {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 7px;
    }
    .chip {
      font-size: 9px;
      background: #16181D;
      border: 1px solid #2E313A;
      border-radius: 4px;
      padding: 2px 6px;
      color: #D2D5DD;
    }
    .legend {
      display: flex;
      gap: 12px;
      font-size: 9.5px;
      color: #B4B8C2;
    }
    .dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 2px;
      margin-right: 4px;
      vertical-align: middle;
    }
    .chart-empty {
      padding: 22px 10px;
      text-align: center;
      color: #8A8D96;
      font-style: italic;
      font-size: 10px;
    }
    .notes-box {
      white-space: pre-wrap;
      color: #E2E4EA;
      font-size: 10.5px;
      line-height: 1.45;
    }
    .footer {
      border-top: 1.5px solid #2C2F36;
      padding-top: 7px;
      margin-top: 6px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9.5px;
      color: #8A8D96;
    }
    .footer strong {
      color: #D2D5DD;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="content">
      <div class="header">
        <div>
          <div class="brand-eyebrow">TILECRAFT · SPONSOR PERFORMANCE REPORT</div>
          <div class="report-title">${safeBrand}</div>
          <div class="report-range">${escapeHtml(rangeTitle)}</div>
        </div>
        <div class="header-meta">
          <div class="pill">Privacy-Safe Telemetry</div>
          <div>Zero personal data · Aggregated counts only</div>
          <div>Generated ${escapeHtml(formatLagosHumanDate(report.dateTo))}</div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Impressions</div>
          <div class="kpi-val accent">${report.totals.impressions.toLocaleString()}</div>
          <div class="kpi-sub">Tracked placements</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Clicks</div>
          <div class="kpi-val">${report.totals.clicks.toLocaleString()}</div>
          <div class="kpi-sub">Sponsor link taps</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Click Rate (CTR)</div>
          <div class="kpi-val${totalClickRate.status === 'insufficient_data' ? ' note' : ''}">${escapeHtml(totalClickRate.display)}</div>
          <div class="kpi-sub">Unique sessions (clicks / impr.)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Daily Card Shares</div>
          <div class="kpi-val">${report.dailyShares.shares.toLocaleString()}</div>
          <div class="kpi-sub">${report.dailyShares.linkedDays} sponsor-linked ${report.dailyShares.linkedDays === 1 ? 'day' : 'days'}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title">Placement Breakdown</div>
          <div class="card-note">${report.placements.length} configured ${report.placements.length === 1 ? 'placement' : 'placements'}</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Placement</th>
              <th>Impressions</th>
              <th>Clicks</th>
              <th>Click Rate</th>
            </tr>
          </thead>
          <tbody>
            ${placementRowsHtml}
          </tbody>
        </table>
      </div>

      <div class="two-col">
        <div class="card">
          <div class="card-head">
            <div class="card-title">Sponsor Photo Plays</div>
            <div class="card-note">${escapeHtml(photoNote)}</div>
          </div>
          ${
            photoTracked
              ? `
            <div class="mini-stats">
              <div class="mini-box">
                <div class="kpi-label">Started</div>
                <div class="mini-val">${(photo.starts ?? 0).toLocaleString()}</div>
              </div>
              <div class="mini-box">
                <div class="kpi-label">Solved</div>
                <div class="mini-val">${(photo.solves ?? 0).toLocaleString()}</div>
              </div>
              <div class="mini-box">
                <div class="kpi-label">Completion</div>
                <div class="mini-val">${escapeHtml(formatRatePercent(photo.completionRate, 1))}</div>
              </div>
            </div>
            ${photoPlacementHtml}
          `
              : `<div class="muted" style="padding: 8px 0;">Not tracked — sponsor photo start/solve tracking was not active during this date range.</div>`
          }
        </div>

        <div class="card">
          <div class="card-head">
            <div class="card-title">Races &amp; Shares</div>
            <div class="card-note">${escapeHtml(duelsTracked ? duelsNote : sharesTracked ? sharesNote : 'Additional channels')}</div>
          </div>
          <table>
            <tbody>
              ${
                duelsTracked
                  ? `
                <tr>
                  <td>Races started (sponsor photos)</td>
                  <td class="nowrap" style="text-align:right;"><strong>${racesStarted.toLocaleString()}</strong></td>
                </tr>
                <tr>
                  <td>Races finished (sponsor photos)</td>
                  <td class="nowrap" style="text-align:right;"><strong>${racesFinished.toLocaleString()}</strong></td>
                </tr>
              `
                  : `
                <tr>
                  <td>Races on sponsor photos</td>
                  <td class="muted nowrap" style="text-align:right;">Not tracked</td>
                </tr>
              `
              }
              ${
                sharesTracked
                  ? `
                <tr>
                  <td>Sponsor shares (${escapeHtml(sharesNote)})</td>
                  <td class="nowrap" style="text-align:right;"><strong>${(shares.total ?? 0).toLocaleString()}</strong></td>
                </tr>
                ${shares.byType
                  .map(
                    (st) => `
                  <tr>
                    <td style="padding-left:12px;color:#B4B8C2;">${escapeHtml(st.label)}</td>
                    <td class="nowrap" style="text-align:right;">${st.shares.toLocaleString()}</td>
                  </tr>
                `
                  )
                  .join('')}
              `
                  : `
                <tr>
                  <td>Sponsor shares by type</td>
                  <td class="muted nowrap" style="text-align:right;">Not tracked</td>
                </tr>
              `
              }
            </tbody>
          </table>
          ${
            hasManualSocial
              ? `
            <div class="ig-grid">
              <div class="ig-box">
                <span class="ig-box-label">IG Shares</span>
                <span class="ig-box-val">${escapeHtml(igShares || '—')}</span>
              </div>
              <div class="ig-box">
                <span class="ig-box-label">IG Saves</span>
                <span class="ig-box-val">${escapeHtml(igSaves || '—')}</span>
              </div>
            </div>
          `
              : ''
          }
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title">Daily Trend (Impressions &amp; Clicks · Africa/Lagos)</div>
          <div class="legend">
            <span><i class="dot" style="background:#F27D16;"></i>Impressions</span>
            <span><i class="dot" style="background:#32D583;"></i>Clicks</span>
          </div>
        </div>
        ${buildTrendSvg(report.dailyTrend)}
      </div>

      ${
        cleanNotes
          ? `
        <div class="card">
          <div class="card-head">
            <div class="card-title">Notes &amp; Recommendations</div>
          </div>
          <div class="notes-box">${escapeHtml(cleanNotes)}</div>
        </div>
      `
          : ''
      }
    </div>

    <div class="footer">
      <strong>Report by TileCraft, a game by MadeByKubo</strong>
      <span>Africa/Lagos dates · Aggregated sponsor analytics</span>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Triggers a clean one-page A4 print/Save-as-PDF dialog using a hidden iframe
 * (no popup blocker, zero paid services, zero third-party dependencies).
 */
export function triggerSponsorReportPdfPrint(
  report: SponsorReportData,
  brandName: string,
  manual: SponsorReportPdfManualFields
): string {
  const html = buildSponsorReportPdfHtml(report, brandName, manual);
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return html;
  }

  // Expose last exported HTML on window for local QA / automated PDF rendering checks
  (window as unknown as Record<string, unknown>).__TILECRAFT_LAST_SPONSOR_PDF_HTML__ = html;

  const existing = document.getElementById('tilecraft-sponsor-pdf-frame');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  const iframe = document.createElement('iframe');
  iframe.id = 'tilecraft-sponsor-pdf-frame';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Ignore in headless print-disabled contexts
      }
    }, 150);
  }

  return html;
}
