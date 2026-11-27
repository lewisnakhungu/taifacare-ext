import type { BatchOrderReceipt } from '../api/types';

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printPharmacySlip(receipt: BatchOrderReceipt, facilityName: string): void {
  const rows = receipt.items
    .filter((i) => !i.voided)
    .map(
      (i) => `
      <div class="item">
        <div class="item-name">${escapeHtml(i.drugName)}</div>
        <div class="item-meta">${escapeHtml(i.summary)}</div>
        <div class="item-qty">Dispense: ${escapeHtml(String(i.quantity))} ${escapeHtml(i.quantityUnits)} (${escapeHtml(i.orderNumber)})</div>
      </div>`,
    )
    .join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Pharmacy Runner Slip</title>
  <style>
    @page { size: 80mm auto; margin: 4mm; }
    body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #000; margin: 0; padding: 6px; width: 72mm; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .divider { border-top: 1px dashed #000; margin: 6px 0; }
    .item { margin: 6px 0; padding-bottom: 4px; border-bottom: 1px dotted #888; }
    .item-name { font-weight: 700; font-size: 12px; }
    .item-meta { font-size: 10px; margin-top: 2px; }
    .item-qty { font-weight: 700; margin-top: 2px; }
  </style>
</head>
<body>
  <div class="center bold">${escapeHtml(facilityName.toUpperCase())}</div>
  <div class="center">PHARMACY RUNNER SLIP</div>
  <div class="divider"></div>
  <div><span class="bold">Patient:</span> ${escapeHtml(receipt.patientName)}</div>
  <div><span class="bold">ID:</span> ${escapeHtml(receipt.patientIdentifier)}</div>
  <div><span class="bold">Ordered By:</span> ${escapeHtml(receipt.ordererName)}</div>
  <div><span class="bold">Date:</span> ${escapeHtml(new Date(receipt.timestamp).toLocaleString())}</div>
  <div class="divider"></div>
  ${rows}
  <div class="divider"></div>
  <div class="center">Verified in TaifaCare / OpenMRS</div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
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
