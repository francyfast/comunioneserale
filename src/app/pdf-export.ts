import { EVENT_LOCATION, SummaryGroup } from './models';

export interface PdfParticipantRow {
  name: string;
  familyTitle: string;
  isChild: boolean;
  vegetarian: boolean;
  intolerances: string[];
  notes: string;
}

export interface SummaryPdfPayload {
  group: SummaryGroup;
  groupTitle: string;
  rows: PdfParticipantRow[];
  stats: {
    totale: number;
    adulti: number;
    bambini: number;
    vegetariani: number;
    intolleranti: number;
  };
}

export interface GeneratedPdf {
  blob: Blob;
  filename: string;
  file: File;
}

function buildDietaryText(row: PdfParticipantRow): string {
  const parts: string[] = [];
  if (row.vegetarian) parts.push('Vegetariano');
  if (row.intolerances.length > 0) {
    parts.push(`No ${row.intolerances.join(', ')}`);
  }
  return parts.length > 0 ? parts.join('\n') : '—';
}

function formatDateIt(date: Date): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
}

function formatDateIso(date: Date): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${y}-${m}-${d}`;
}

export async function generateSummaryPdf(
  payload: SummaryPdfPayload,
): Promise<GeneratedPdf> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const now = new Date();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;

  const terracotta: [number, number, number] = [196, 101, 58];
  const darkText: [number, number, number] = [43, 33, 27];
  const mutedText: [number, number, number] = [110, 90, 79];
  const creamFill: [number, number, number] = [254, 246, 238];
  const zebraFill: [number, number, number] = [252, 247, 242];
  const borderLine: [number, number, number] = [232, 219, 208];
  const sageText: [number, number, number] = [47, 99, 72];
  const roseText: [number, number, number] = [168, 50, 45];
  const amberText: [number, number, number] = [154, 90, 23];

  // Top accent bar
  doc.setFillColor(...terracotta);
  doc.rect(0, 0, pageWidth, 4.5, 'F');

  // Header panel
  doc.setFillColor(...creamFill);
  doc.setDrawColor(...borderLine);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, 11, contentWidth, 26, 3.5, 3.5, 'FD');

  doc.setTextColor(...darkText);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.text('Prima Comunione', marginX + 6, 21.5);

  doc.setTextColor(...mutedText);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`17 Maggio · Ore 10:30 · ${EVENT_LOCATION.name}`, marginX + 6, 28);
  doc.setFontSize(8.5);
  doc.text(`Aggiornato il ${formatDateIt(now)}`, marginX + 6, 33);

  // Active group badge on right side of header
  const countText =
    payload.rows.length === 1 ? '1 nome' : `${payload.rows.length} nomi`;
  doc.setTextColor(...terracotta);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Elenco: ${payload.groupTitle}`, pageWidth - marginX - 6, 21, {
    align: 'right',
  });
  doc.setTextColor(...darkText);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(countText, pageWidth - marginX - 6, 29.5, { align: 'right' });

  // Compact stats row (5 boxes)
  const statItems: {
    key: SummaryGroup;
    label: string;
    value: number;
  }[] = [
    { key: 'totale', label: 'Totale', value: payload.stats.totale },
    { key: 'adulti', label: 'Adulti', value: payload.stats.adulti },
    { key: 'bambini', label: 'Bambini', value: payload.stats.bambini },
    { key: 'vegetariani', label: 'Vegetariani', value: payload.stats.vegetariani },
    { key: 'intolleranti', label: 'Intolleranti', value: payload.stats.intolleranti },
  ];

  const gap = 3;
  const boxW = (contentWidth - gap * (statItems.length - 1)) / statItems.length;
  const boxY = 42;
  const boxH = 15;

  statItems.forEach((stat, index) => {
    const x = marginX + index * (boxW + gap);
    const active = stat.key === payload.group;
    doc.setFillColor(...(active ? creamFill : ([255, 255, 255] as [number, number, number])));
    doc.setDrawColor(...(active ? terracotta : borderLine));
    doc.setLineWidth(active ? 0.6 : 0.3);
    doc.roundedRect(x, boxY, boxW, boxH, 2.5, 2.5, 'FD');

    doc.setTextColor(...(active ? terracotta : darkText));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(String(stat.value), x + boxW / 2, boxY + 7.2, { align: 'center' });

    doc.setTextColor(...mutedText);
    doc.setFont('helvetica', active ? 'bold' : 'normal');
    doc.setFontSize(7.5);
    doc.text(stat.label, x + boxW / 2, boxY + 12, { align: 'center' });
  });

  // Table rows
  const tableBody = payload.rows.map((row, idx) => [
    String(idx + 1),
    row.name,
    row.familyTitle || '—',
    row.isChild ? 'Bambino' : 'Adulto',
    buildDietaryText(row),
    row.notes.trim() || '—',
  ]);

  autoTable(doc, {
    startY: boxY + boxH + 6,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [
      ['#', 'Partecipante', 'Nucleo Familiare', 'Fascia', 'Preferenze / Intolleranze', 'Note'],
    ],
    body: tableBody,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: { top: 2.8, right: 2.8, bottom: 2.8, left: 2.8 },
      textColor: darkText,
      lineColor: borderLine,
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: terracotta,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      halign: 'left',
      cellPadding: { top: 3.2, right: 2.8, bottom: 3.2, left: 2.8 },
    },
    alternateRowStyles: {
      fillColor: zebraFill,
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center', textColor: mutedText },
      1: { cellWidth: 44, fontStyle: 'bold' },
      2: { cellWidth: 38 },
      3: { cellWidth: 21, halign: 'center' },
      4: { cellWidth: 38 },
      5: { cellWidth: 32, textColor: mutedText },
    },
    didParseCell: (data) => {
      if (data.section === 'head' && (data.column.index === 0 || data.column.index === 3)) {
        data.cell.styles.halign = 'center';
      }
      if (data.section === 'body' && data.column.index === 3) {
        const text = String(data.cell.raw ?? '');
        if (text === 'Bambino') {
          data.cell.styles.textColor = amberText;
          data.cell.styles.fontStyle = 'bold';
        }
      }
      if (data.section === 'body' && data.column.index === 4) {
        const text = String(data.cell.raw ?? '');
        if (text.includes('No ')) {
          data.cell.styles.textColor = roseText;
          data.cell.styles.fontStyle = 'bold';
        } else if (text.includes('Vegetariano')) {
          data.cell.styles.textColor = sageText;
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  // Footer with page numbers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...borderLine);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 11.5, pageWidth - marginX, pageHeight - 11.5);

    doc.setTextColor(...mutedText);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(
      `Prima Comunione · Elenco ${payload.groupTitle}`,
      marginX,
      pageHeight - 7,
    );
    doc.text(`Pagina ${p} di ${totalPages}`, pageWidth - marginX, pageHeight - 7, {
      align: 'right',
    });
  }

  const blob = doc.output('blob');
  const filename = `prima-comunione-${payload.group}-${formatDateIso(now)}.pdf`;
  const file = new File([blob], filename, { type: 'application/pdf' });

  return { blob, filename, file };
}
