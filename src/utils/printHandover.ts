import type { HandoverPatientSummary } from '../api/types';

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printWardHandoverSheet(params: {
  facilityName: string;
  wardName: string;
  nurseName: string;
  summaries: HandoverPatientSummary[];
  handoverNotes: Record<string, string>;
}): void {
  const { facilityName, wardName, nurseName, summaries, handoverNotes } = params;

  const rows = summaries
    .map((s) => {
      const v = s.vitals;
      const vitalsText = v
        ? [
            v.systolicBp != null ? `BP ${v.systolicBp}/${v.diastolicBp ?? '?'}` : '',
            v.pulse != null ? `HR ${v.pulse}` : '',
            v.spo2 != null ? `SpO2 ${v.spo2}%` : '',
            v.temperature != null ? `T ${v.temperature}°C` : '',
            v.respiratoryRate != null ? `RR ${v.respiratoryRate}` : '',
          ]
            .filter(Boolean)
            .join(' • ') || 'No vitals recorded'
        : 'No vitals recorded';

      const abnLabs = s.labs
        .filter((l) => l.interpretation !== 'NORMAL' && l.interpretation !== 'UNKNOWN')
        .slice(0, 4)
        .map((l) => `${l.name}: ${l.value}${l.unit ? ' ' + l.unit : ''} (${l.interpretation})`)
        .join('; ');

      const meds = s.activeOrders
        .slice(0, 5)
        .map((o) => `${o.drugName} (${o.route} ${o.frequency})`)
        .join('; ');

      const rec = handoverNotes[s.patient.patientUuid] || '';

      return `<tr>
        <td><strong>${escapeHtml(s.patient.displayName)}</strong><br/>#${escapeHtml(s.patient.identifier)} • ${s.patient.age !== null ? `${s.patient.age}y` : 'Age?'} ${escapeHtml(s.patient.gender)}<br/><small>${escapeHtml(s.patient.locationName)}</small></td>
        <td>${escapeHtml(vitalsText)}${v?.alerts.length ? `<br/><strong style="color:#b91c1c">${escapeHtml(v.alerts.map((a) => a.label).join(', '))}</strong>` : ''}</td>
        <td>${escapeHtml(abnLabs || 'No abnormal labs')}</td>
        <td>${escapeHtml(meds || 'No active orders')}</td>
        <td>${escapeHtml(rec || '—')}</td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>SBAR Ward Shift Handover</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 10px; color: #0f172a; }
    h1 { font-size: 16px; margin: 0; }
    .meta { font-size: 11px; color: #475569; margin: 4px 0 12px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; text-transform: uppercase; font-size: 9px; letter-spacing: 0.04em; }
    tr:nth-child(even) { background: #f8fafc; }
  </style>
</head>
<body>
  <h1>${escapeHtml(facilityName)} — SBAR Nursing Shift Handover</h1>
  <div class="meta">Ward: <strong>${escapeHtml(wardName)}</strong> &nbsp;|&nbsp; Prepared By: <strong>${escapeHtml(nurseName)}</strong> &nbsp;|&nbsp; Printed: ${escapeHtml(new Date().toLocaleString())} &nbsp;|&nbsp; Total Patients: ${summaries.length}</div>
  <table>
    <thead>
      <tr>
        <th style="width:18%">S — Patient / Ward</th>
        <th style="width:20%">A — Vitals &amp; Flags</th>
        <th style="width:18%">A — Abnormal Labs</th>
        <th style="width:22%">B — Active Medications</th>
        <th style="width:22%">R — Handover Plan / Watch-List</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => iframe.remove(), 1500);
  }, 150);
}
