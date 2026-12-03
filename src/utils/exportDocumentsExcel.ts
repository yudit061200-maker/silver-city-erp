import ExcelJS from 'exceljs';
import { CompanyHeader, DocHeader, RecordRow } from '../types';
import { DEFAULT_AUD_IDR_RATE, DEFAULT_EXCHANGE_RATE, convertIdrToAud, parseNumberValue } from './currency';
import {
  calculatePoFormTotals,
  findSavedDocHeader,
  normalizePoStatus,
} from './purchaseOrder';
import { normalizeDateStr } from './stock';

export type DocumentExportType = 'MaterialRequest' | 'PurchaseOrder';
export type DocumentPeriodMode = 'month' | 'year';

export interface AvailableDocumentPeriods {
  months: string[]; // YYYY-MM sorted newest first
  years: number[];  // YYYY sorted newest first
}

export interface DocumentExportSummary {
  docCount: number;
  lineItemCount: number;
  totalQty: number;
  totalValueIDR: number;
  totalValueUSD: number;
  totalValueAUD: number;
  totalPaymentIDR: number;
  totalBalanceIDR: number;
}

const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const MONTH_SHORT_EN = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const pad2 = (n: number) => String(n).padStart(2, '0');

const sanitizeWorksheetName = (rawName: string, usedNames: Set<string>): string => {
  const cleaned = rawName.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
  const base = (cleaned || 'Sheet').slice(0, 31);
  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }
  let suffix = 2;
  while (suffix < 100) {
    const candidate = `${base.slice(0, 31 - String(suffix).length - 1)} ${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
    suffix++;
  }
  return `Sheet ${Date.now()}`.slice(0, 31);
};

export function getAvailableDocumentPeriods(rows: RecordRow[]): AvailableDocumentPeriods {
  const monthSet = new Set<string>();
  const yearSet = new Set<number>();

  for (const r of rows) {
    const norm = normalizeDateStr(r.Date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) {
      monthSet.add(norm.slice(0, 7));
      const y = parseInt(norm.slice(0, 4), 10);
      if (Number.isFinite(y)) yearSet.add(y);
    }
  }

  const now = new Date();
  const curY = now.getFullYear();
  const curM = `${curY}-${pad2(now.getMonth() + 1)}`;
  monthSet.add(curM);
  yearSet.add(curY);

  return {
    months: Array.from(monthSet).sort((a, b) => b.localeCompare(a)),
    years: Array.from(yearSet).sort((a, b) => b - a),
  };
}

export function filterDocumentsByPeriod(
  rows: RecordRow[],
  periodMode: DocumentPeriodMode,
  selectedMonths: string[],
  selectedYears: number[]
): RecordRow[] {
  if (periodMode === 'month') {
    const monthSet = new Set(selectedMonths.filter((m) => /^\d{4}-\d{2}$/.test(m)));
    if (monthSet.size === 0) return [];
    return rows.filter((r) => {
      const norm = normalizeDateStr(r.Date);
      return norm.length >= 7 && monthSet.has(norm.slice(0, 7));
    });
  }

  const yearSet = new Set(selectedYears.filter((y) => Number.isFinite(y)));
  if (yearSet.size === 0) return [];
  return rows.filter((r) => {
    const norm = normalizeDateStr(r.Date);
    if (norm.length < 4) return false;
    const y = parseInt(norm.slice(0, 4), 10);
    return yearSet.has(y);
  });
}

export function formatDocumentPeriodLabel(
  periodMode: DocumentPeriodMode,
  selectedMonths: string[],
  selectedYears: number[]
): { display: string; fileTag: string } {
  if (periodMode === 'year') {
    const sorted = [...new Set(selectedYears)].sort((a, b) => a - b);
    if (sorted.length === 0) return { display: 'All Years', fileTag: 'All_Years' };
    if (sorted.length === 1) {
      return { display: `Year ${sorted[0]}`, fileTag: `Year_${sorted[0]}` };
    }
    if (sorted.length <= 3) {
      return {
        display: `Years ${sorted.join(', ')}`,
        fileTag: `Years_${sorted.join('_')}`,
      };
    }
    return {
      display: `Years ${sorted[0]} - ${sorted[sorted.length - 1]} (${sorted.length} yrs)`,
      fileTag: `Years_${sorted[0]}_to_${sorted[sorted.length - 1]}`,
    };
  }

  const sorted = [...new Set(selectedMonths)].sort((a, b) => a.localeCompare(b));
  if (sorted.length === 0) return { display: 'No Period', fileTag: 'Period' };
  if (sorted.length === 1) {
    const [y, m] = sorted[0].split('-');
    const mName = MONTH_NAMES_EN[parseInt(m, 10) - 1] || m;
    return { display: `${mName} ${y}`, fileTag: `${mName}_${y}` };
  }
  const labels = sorted.map((ym) => {
    const [y, m] = ym.split('-');
    return `${MONTH_SHORT_EN[parseInt(m, 10) - 1] || m} ${y}`;
  });
  if (sorted.length <= 3) {
    const allSameYear = sorted.every((ym) => ym.slice(0, 4) === sorted[0].slice(0, 4));
    if (allSameYear) {
      const y = sorted[0].slice(0, 4);
      const shortMonths = sorted.map((ym) => MONTH_SHORT_EN[parseInt(ym.slice(5, 7), 10) - 1] || ym.slice(5, 7));
      return {
        display: `${shortMonths.join(', ')} ${y}`,
        fileTag: `${shortMonths.join('_')}_${y}`,
      };
    }
    return {
      display: labels.join(', '),
      fileTag: labels.map((l) => l.replace(/\s+/g, '')).join('_'),
    };
  }
  return {
    display: `${labels[0]} – ${labels[labels.length - 1]} (${sorted.length} Months)`,
    fileTag: `${labels[0].replace(/\s+/g, '')}_to_${labels[labels.length - 1].replace(/\s+/g, '')}_${sorted.length}M`,
  };
}

const resolvePoRowPrices = (row: RecordRow, itemLookup: Map<string, RecordRow>) => {
  const qty = parseNumberValue(row.Qty);
  const normCode = String(row.ItemID || '').trim().toLowerCase();
  const matchedItem = normCode ? itemLookup.get(normCode) : undefined;

  let unitIDR = parseNumberValue(row.UnitPriceIDR);
  let unitUSD = parseNumberValue(row.UnitPriceUSD);

  if (unitIDR === 0 && unitUSD === 0 && matchedItem) {
    unitIDR = parseNumberValue(matchedItem.UnitPriceIDR);
    unitUSD = parseNumberValue(matchedItem.UnitPriceUSD);
  }
  if (unitIDR === 0 && unitUSD > 0) {
    unitIDR = Math.round(unitUSD * DEFAULT_EXCHANGE_RATE);
  } else if (unitUSD === 0 && unitIDR > 0) {
    unitUSD = parseFloat((unitIDR / DEFAULT_EXCHANGE_RATE).toFixed(2));
  }

  const explicitTotIDR = parseNumberValue(row.TotalPriceIDR);
  const explicitTotUSD = parseNumberValue(row.TotalPriceUSD);
  const totalIDR = explicitTotIDR > 0 ? explicitTotIDR : Math.round(qty * unitIDR);
  const totalUSD =
    explicitTotUSD > 0
      ? explicitTotUSD
      : parseFloat(((totalIDR > 0 && unitUSD === 0 ? totalIDR / DEFAULT_EXCHANGE_RATE : qty * unitUSD)).toFixed(2));

  return { qty, unitIDR, unitUSD, totalIDR, totalUSD };
};

const resolvePoPaymentAmount = (
  status: string,
  poRows: RecordRow[],
  grandTotalIDR: number
): number => {
  const normStatus = normalizePoStatus(status);
  if (normStatus === 'No Payment Yet') return 0;
  if (normStatus === 'Full Payment') return grandTotalIDR;
  // Down Payment: pick first non-zero manual Payment value on the PO rows
  for (const r of poRows) {
    const val = parseNumberValue(r.Payment);
    if (val > 0) return Math.round(val);
  }
  return 0;
};

export function getDocumentExportSummary({
  docType,
  rows,
  items = [],
  savedDocHeaders = {},
}: {
  docType: DocumentExportType;
  rows: RecordRow[];
  items?: RecordRow[];
  savedDocHeaders?: Record<string, DocHeader>;
}): DocumentExportSummary {
  const pk = docType === 'PurchaseOrder' ? 'POID' : 'RequestID';
  const grouped = new Map<string, RecordRow[]>();

  let totalQty = 0;
  rows.forEach((r, idx) => {
    totalQty += parseNumberValue(r.Qty);
    const id = String(r[pk] || '').trim() || `ROW-${idx + 1}`;
    const list = grouped.get(id) || [];
    list.push(r);
    grouped.set(id, list);
  });

  if (docType === 'MaterialRequest') {
    return {
      docCount: grouped.size,
      lineItemCount: rows.length,
      totalQty,
      totalValueIDR: 0,
      totalValueUSD: 0,
      totalValueAUD: 0,
      totalPaymentIDR: 0,
      totalBalanceIDR: 0,
    };
  }

  let totalValueIDR = 0;
  let totalValueUSD = 0;
  let totalValueAUD = 0;
  let totalPaymentIDR = 0;
  let totalBalanceIDR = 0;

  grouped.forEach((poRows, poId) => {
    const header = findSavedDocHeader(savedDocHeaders, poId);
    const totals = calculatePoFormTotals(poRows, header, items);
    const grandTotalIDR = totals.grandTotal;
    const grandTotalUSD = parseFloat((grandTotalIDR / DEFAULT_EXCHANGE_RATE).toFixed(2));
    const grandTotalAUD = convertIdrToAud(grandTotalIDR);
    const paymentIDR = resolvePoPaymentAmount(poRows[0]?.Status, poRows, grandTotalIDR);
    const balanceIDR = Math.max(0, grandTotalIDR - paymentIDR);

    totalValueIDR += grandTotalIDR;
    totalValueUSD += grandTotalUSD;
    totalValueAUD += grandTotalAUD;
    totalPaymentIDR += paymentIDR;
    totalBalanceIDR += balanceIDR;
  });

  return {
    docCount: grouped.size,
    lineItemCount: rows.length,
    totalQty,
    totalValueIDR,
    totalValueUSD: parseFloat(totalValueUSD.toFixed(2)),
    totalValueAUD: parseFloat(totalValueAUD.toFixed(2)),
    totalPaymentIDR,
    totalBalanceIDR,
  };
}

// =========================================================================
// Shared Excel styling palette (Clean Corporate Navy + Slate + Semantic Badges)
// =========================================================================
const fillNavyDark: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
const fillHeaderBlue: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
const fillSubBanner: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
const fillAmberAccent: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF59E0B' } };
const fillZebra: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
const fillWhite: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
const fillTotalRow: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };

const fillBadgeGreen: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
const fillBadgeAmber: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
const fillBadgeRose: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE4E6' } };
const fillBadgeSlate: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

const borderThinSlate: ExcelJS.Border = { style: 'thin', color: { argb: 'FFCBD5E1' } };
const borderMedNavy: ExcelJS.Border = { style: 'medium', color: { argb: 'FF1E293B' } };
const dataCellBorder: Partial<ExcelJS.Borders> = {
  top: borderThinSlate,
  bottom: borderThinSlate,
  left: borderThinSlate,
  right: borderThinSlate,
};

function applyBannerHeader(
  ws: ExcelJS.Worksheet,
  lastCol: number,
  title: string,
  subtitle: string
) {
  ws.mergeCells(1, 1, 1, lastCol);
  ws.getRow(1).height = 30;
  const titleCell = ws.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = fillNavyDark;
  titleCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };

  ws.mergeCells(2, 1, 2, lastCol);
  ws.getRow(2).height = 20;
  const subCell = ws.getCell(2, 1);
  subCell.value = subtitle;
  subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = fillSubBanner;
  subCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };

  // Thin amber accent stripe row 3
  ws.mergeCells(3, 1, 3, lastCol);
  ws.getRow(3).height = 5;
  const accentCell = ws.getCell(3, 1);
  accentCell.fill = fillAmberAccent;
}

function applyPriorityBadge(cell: ExcelJS.Cell, priority: string) {
  const p = String(priority || 'Normal').trim().toLowerCase();
  if (p === 'urgent') {
    cell.fill = fillBadgeRose;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF9F1239' } };
  } else if (p === 'high') {
    cell.fill = fillBadgeAmber;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF92400E' } };
  } else {
    cell.fill = fillBadgeGreen;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
  }
}

function applyMrqStatusBadge(cell: ExcelJS.Cell, status: string) {
  const s = String(status || '').trim().toLowerCase();
  if (s.includes('approv') || s === 'done' || s === 'completed') {
    cell.fill = fillBadgeGreen;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
  } else if (s.includes('cancel') || s.includes('reject')) {
    cell.fill = fillBadgeRose;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF9F1239' } };
  } else if (s.includes('pend') || s.includes('process')) {
    cell.fill = fillBadgeAmber;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF92400E' } };
  } else {
    cell.fill = fillBadgeSlate;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
  }
}

function applyPoStatusBadge(cell: ExcelJS.Cell, status: string) {
  const norm = normalizePoStatus(status);
  if (norm === 'Full Payment') {
    cell.fill = fillBadgeGreen;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
  } else if (norm === 'Down Payment') {
    cell.fill = fillBadgeAmber;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF92400E' } };
  } else {
    cell.fill = fillBadgeSlate;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF475569' } };
  }
}

async function downloadWorkbook(workbook: ExcelJS.Workbook, fileName: string): Promise<string> {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}

// =========================================================================
// MATERIAL REQUEST EXCEL EXPORT (2 Sheets: Detail + Summary per MRQ)
// =========================================================================
export interface ExportMaterialRequestExcelParams {
  requests: RecordRow[];
  savedDocHeaders?: Record<string, DocHeader>;
  companyHeader?: CompanyHeader;
  periodMode: DocumentPeriodMode;
  selectedMonths: string[];
  selectedYears: number[];
}

export async function exportMaterialRequestToExcel({
  requests,
  savedDocHeaders = {},
  companyHeader,
  periodMode,
  selectedMonths,
  selectedYears,
}: ExportMaterialRequestExcelParams): Promise<string> {
  const filteredRows = filterDocumentsByPeriod(
    requests,
    periodMode,
    selectedMonths,
    selectedYears
  );

  // Sort chronologically by Date asc, then RequestID asc
  const sortedRows = [...filteredRows].sort((a, b) => {
    const da = normalizeDateStr(a.Date);
    const db = normalizeDateStr(b.Date);
    return da.localeCompare(db) || String(a.RequestID || '').localeCompare(String(b.RequestID || ''));
  });

  const { display: periodDisplay, fileTag } = formatDocumentPeriodLabel(
    periodMode,
    selectedMonths,
    selectedYears
  );
  const companyName = (companyHeader?.companyName || 'PT. SILVER CITY DRILLING').toUpperCase();
  const exportTimestamp = new Date().toLocaleString('id-ID', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Group by RequestID for Summary sheet
  const grouped = new Map<string, RecordRow[]>();
  sortedRows.forEach((row, idx) => {
    const id = String(row.RequestID || '').trim() || `MRQ-${idx + 1}`;
    const list = grouped.get(id) || [];
    list.push(row);
    grouped.set(id, list);
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Silver City ERP';
  workbook.created = new Date();
  const usedSheetNames = new Set<string>();

  // -------------------------------------------------------------------------
  // SHEET 1: MRQ Detail (Itemized)
  // -------------------------------------------------------------------------
  const wsDetail = workbook.addWorksheet(
    sanitizeWorksheetName('MRQ Detail', usedSheetNames),
    { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] }
  );

  const detailCols = [
    { header: 'NO', width: 6 },
    { header: 'MRQ NO.', width: 16 },
    { header: 'DATE', width: 13 },
    { header: 'DEPARTMENT', width: 16 },
    { header: 'PRIORITY STATUS', width: 16 },
    { header: 'STATUS', width: 14 },
    { header: 'ITEM CODE', width: 16 },
    { header: 'DESCRIPTION FULL', width: 42 },
    { header: 'QTY', width: 10 },
    { header: 'UoM', width: 9 },
    { header: 'WELL / LOC.', width: 18 },
    { header: 'RIG NAME', width: 22 },
    { header: 'REMARK', width: 30 },
  ];

  detailCols.forEach((col, i) => {
    wsDetail.getColumn(i + 1).width = col.width;
  });

  applyBannerHeader(
    wsDetail,
    detailCols.length,
    `${companyName} — MATERIAL REQUEST REPORT (DETAIL)`,
    `Period: ${periodDisplay}  |  Total MRQ: ${grouped.size}  |  Total Line Items: ${sortedRows.length}  |  Exported: ${exportTimestamp}`
  );

  const hdrRow1 = wsDetail.getRow(4);
  hdrRow1.height = 26;
  detailCols.forEach((col, i) => {
    const cell = hdrRow1.getCell(i + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fillHeaderBlue;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: borderMedNavy,
      bottom: borderMedNavy,
      left: borderThinSlate,
      right: borderThinSlate,
    };
  });

  const detailDataStart = 5;
  sortedRows.forEach((row, idx) => {
    const rNum = detailDataStart + idx;
    const reqId = String(row.RequestID || '').trim();
    const header = findSavedDocHeader(savedDocHeaders, reqId);
    const priority = String(row.Priority || header?.Priority || 'Normal').trim() || 'Normal';
    const status = String(row.Status || 'Pending').trim();
    const dept = String(row.Department || header?.Department || '').trim();
    const qty = parseNumberValue(row.Qty);

    const exRow = wsDetail.getRow(rNum);
    exRow.height = 22;
    const rowFill = idx % 2 === 1 ? fillZebra : fillWhite;

    const values = [
      idx + 1,
      reqId,
      normalizeDateStr(row.Date) || String(row.Date || ''),
      dept,
      priority,
      status,
      String(row.ItemID || ''),
      String(row.ItemName || ''),
      qty,
      String(row.UoM || ''),
      String(header?.WellLoc || ''),
      String(header?.RigName || ''),
      String(row.Remark || header?.Remark || ''),
    ];

    values.forEach((val, cIdx) => {
      const colNum = cIdx + 1;
      const cell = exRow.getCell(colNum);
      cell.value = val;
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = rowFill;
      cell.border = dataCellBorder;

      const isLeft = [4, 8, 11, 12, 13].includes(colNum);
      cell.alignment = {
        horizontal: isLeft ? 'left' : 'center',
        vertical: 'middle',
        wrapText: [8, 13].includes(colNum),
      };

      if (colNum === 2) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
      } else if (colNum === 5) {
        applyPriorityBadge(cell, priority);
      } else if (colNum === 6) {
        applyMrqStatusBadge(cell, status);
      } else if (colNum === 7) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      } else if (colNum === 9) {
        cell.numFmt = '#,##0';
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      }
    });
  });

  if (sortedRows.length > 0) {
    const dataEnd = detailDataStart + sortedRows.length - 1;
    const totRowNum = dataEnd + 1;
    const totRow = wsDetail.getRow(totRowNum);
    totRow.height = 25;

    wsDetail.mergeCells(totRowNum, 1, totRowNum, 8);
    const lbl = totRow.getCell(1);
    lbl.value = `TOTAL (${grouped.size} MRQ DOCUMENTS  •  ${sortedRows.length} LINE ITEMS)`;
    lbl.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lbl.alignment = { horizontal: 'center', vertical: 'middle' };

    const qtyTotCell = totRow.getCell(9);
    qtyTotCell.value = { formula: `SUM(I${detailDataStart}:I${dataEnd})` };
    qtyTotCell.numFmt = '#,##0';
    qtyTotCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    qtyTotCell.alignment = { horizontal: 'center', vertical: 'middle' };

    for (let c = 1; c <= detailCols.length; c++) {
      const cell = totRow.getCell(c);
      cell.fill = fillTotalRow;
      cell.border = {
        top: borderMedNavy,
        bottom: borderMedNavy,
        left: borderThinSlate,
        right: borderThinSlate,
      };
    }
  }

  wsDetail.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: 4, column: detailCols.length },
  };
  wsDetail.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  // -------------------------------------------------------------------------
  // SHEET 2: Summary per MRQ (Document-level summary)
  // -------------------------------------------------------------------------
  const wsSummary = workbook.addWorksheet(
    sanitizeWorksheetName('Summary per MRQ', usedSheetNames),
    { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] }
  );

  const summaryCols = [
    { header: 'NO', width: 6 },
    { header: 'MRQ NO.', width: 16 },
    { header: 'DATE', width: 13 },
    { header: 'DEPARTMENT', width: 18 },
    { header: 'PRIORITY STATUS', width: 16 },
    { header: 'STATUS', width: 14 },
    { header: 'TOTAL ITEMS', width: 13 },
    { header: 'TOTAL QTY', width: 12 },
    { header: 'WELL / LOC.', width: 18 },
    { header: 'RIG NAME', width: 22 },
    { header: 'PREPARED BY', width: 18 },
    { header: 'APPROVED BY', width: 18 },
    { header: 'REMARK', width: 32 },
  ];

  summaryCols.forEach((col, i) => {
    wsSummary.getColumn(i + 1).width = col.width;
  });

  applyBannerHeader(
    wsSummary,
    summaryCols.length,
    `${companyName} — MATERIAL REQUEST SUMMARY BY DOCUMENT`,
    `Period: ${periodDisplay}  |  Total MRQ Documents: ${grouped.size}  |  Exported: ${exportTimestamp}`
  );

  const hdrRow2 = wsSummary.getRow(4);
  hdrRow2.height = 26;
  summaryCols.forEach((col, i) => {
    const cell = hdrRow2.getCell(i + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fillHeaderBlue;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: borderMedNavy,
      bottom: borderMedNavy,
      left: borderThinSlate,
      right: borderThinSlate,
    };
  });

  const sumStart = 5;
  let sumIdx = 0;
  grouped.forEach((docRows, reqId) => {
    const rNum = sumStart + sumIdx;
    const first = docRows[0];
    const header = findSavedDocHeader(savedDocHeaders, reqId);
    const priority = String(first?.Priority || header?.Priority || 'Normal').trim() || 'Normal';
    const status = String(first?.Status || 'Pending').trim();
    const dept = String(first?.Department || header?.Department || '').trim();
    const docTotalQty = docRows.reduce((acc, r) => acc + parseNumberValue(r.Qty), 0);
    const remarks = Array.from(
      new Set(
        [header?.Remark, ...docRows.map((r) => r.Remark)]
          .map((v) => String(v || '').trim())
          .filter(Boolean)
      )
    ).join('; ');

    const exRow = wsSummary.getRow(rNum);
    exRow.height = 22;
    const rowFill = sumIdx % 2 === 1 ? fillZebra : fillWhite;

    const values = [
      sumIdx + 1,
      reqId,
      normalizeDateStr(first?.Date) || String(first?.Date || ''),
      dept,
      priority,
      status,
      docRows.length,
      docTotalQty,
      String(header?.WellLoc || ''),
      String(header?.RigName || ''),
      String(header?.PreparedBy || ''),
      String(header?.ApprovedBy || ''),
      remarks,
    ];

    values.forEach((val, cIdx) => {
      const colNum = cIdx + 1;
      const cell = exRow.getCell(colNum);
      cell.value = val;
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = rowFill;
      cell.border = dataCellBorder;

      const isLeft = [4, 9, 10, 11, 12, 13].includes(colNum);
      cell.alignment = {
        horizontal: isLeft ? 'left' : 'center',
        vertical: 'middle',
        wrapText: colNum === 13,
      };

      if (colNum === 2) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
      } else if (colNum === 5) {
        applyPriorityBadge(cell, priority);
      } else if (colNum === 6) {
        applyMrqStatusBadge(cell, status);
      } else if (colNum === 7 || colNum === 8) {
        cell.numFmt = '#,##0';
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      }
    });

    sumIdx++;
  });

  if (grouped.size > 0) {
    const sumEnd = sumStart + grouped.size - 1;
    const totRowNum = sumEnd + 1;
    const totRow = wsSummary.getRow(totRowNum);
    totRow.height = 25;

    wsSummary.mergeCells(totRowNum, 1, totRowNum, 6);
    const lbl = totRow.getCell(1);
    lbl.value = `GRAND TOTAL (${grouped.size} MRQ DOCUMENTS)`;
    lbl.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lbl.alignment = { horizontal: 'center', vertical: 'middle' };

    const itemsTotCell = totRow.getCell(7);
    itemsTotCell.value = { formula: `SUM(G${sumStart}:G${sumEnd})` };
    itemsTotCell.numFmt = '#,##0';
    itemsTotCell.font = { name: 'Calibri', size: 10, bold: true };
    itemsTotCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const qtyTotCell = totRow.getCell(8);
    qtyTotCell.value = { formula: `SUM(H${sumStart}:H${sumEnd})` };
    qtyTotCell.numFmt = '#,##0';
    qtyTotCell.font = { name: 'Calibri', size: 10, bold: true };
    qtyTotCell.alignment = { horizontal: 'center', vertical: 'middle' };

    for (let c = 1; c <= summaryCols.length; c++) {
      const cell = totRow.getCell(c);
      cell.fill = fillTotalRow;
      cell.border = {
        top: borderMedNavy,
        bottom: borderMedNavy,
        left: borderThinSlate,
        right: borderThinSlate,
      };
    }
  }

  wsSummary.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: 4, column: summaryCols.length },
  };
  wsSummary.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  const fileName = `Material_Request_${fileTag}.xlsx`;
  return downloadWorkbook(workbook, fileName);
}

// =========================================================================
// PURCHASE ORDER EXCEL EXPORT (2 Sheets: PO Detail + Summary per PO)
// =========================================================================
export interface ExportPurchaseOrderExcelParams {
  purchaseOrders: RecordRow[];
  items?: RecordRow[];
  savedDocHeaders?: Record<string, DocHeader>;
  companyHeader?: CompanyHeader;
  periodMode: DocumentPeriodMode;
  selectedMonths: string[];
  selectedYears: number[];
}

export async function exportPurchaseOrderToExcel({
  purchaseOrders,
  items = [],
  savedDocHeaders = {},
  companyHeader,
  periodMode,
  selectedMonths,
  selectedYears,
}: ExportPurchaseOrderExcelParams): Promise<string> {
  const filteredRows = filterDocumentsByPeriod(
    purchaseOrders,
    periodMode,
    selectedMonths,
    selectedYears
  );

  // Sort chronologically by Date asc, then POID asc
  const sortedRows = [...filteredRows].sort((a, b) => {
    const da = normalizeDateStr(a.Date);
    const db = normalizeDateStr(b.Date);
    return da.localeCompare(db) || String(a.POID || '').localeCompare(String(b.POID || ''));
  });

  const itemLookup = new Map<string, RecordRow>();
  for (const item of items) {
    const normCode = String(item.ItemID || '').trim().toLowerCase();
    if (normCode) itemLookup.set(normCode, item);
  }

  const { display: periodDisplay, fileTag } = formatDocumentPeriodLabel(
    periodMode,
    selectedMonths,
    selectedYears
  );
  const companyName = (companyHeader?.companyName || 'PT. SILVER CITY DRILLING').toUpperCase();
  const exportTimestamp = new Date().toLocaleString('id-ID', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Group by POID for exact per-PO totals & payment resolution
  const grouped = new Map<string, RecordRow[]>();
  sortedRows.forEach((row, idx) => {
    const id = String(row.POID || '').trim() || `PO-${idx + 1}`;
    const list = grouped.get(id) || [];
    list.push(row);
    grouped.set(id, list);
  });

  const poMetaMap = new Map<
    string,
    {
      subtotal: number;
      discount: number;
      vat: number;
      grandTotalIDR: number;
      grandTotalUSD: number;
      grandTotalAUD: number;
      paymentStatus: string;
      paymentIDR: number;
      balanceIDR: number;
    }
  >();

  grouped.forEach((poRows, poId) => {
    const header = findSavedDocHeader(savedDocHeaders, poId);
    const totals = calculatePoFormTotals(poRows, header, items);
    const paymentStatus = normalizePoStatus(poRows[0]?.Status);
    const paymentIDR = resolvePoPaymentAmount(paymentStatus, poRows, totals.grandTotal);
    const balanceIDR = Math.max(0, totals.grandTotal - paymentIDR);
    poMetaMap.set(poId, {
      subtotal: Math.round(totals.subtotal),
      discount: Math.round(totals.discount),
      vat: Math.round(totals.vat),
      grandTotalIDR: totals.grandTotal,
      grandTotalUSD: parseFloat((totals.grandTotal / DEFAULT_EXCHANGE_RATE).toFixed(2)),
      grandTotalAUD: convertIdrToAud(totals.grandTotal),
      paymentStatus,
      paymentIDR,
      balanceIDR,
    });
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Silver City ERP';
  workbook.created = new Date();
  const usedSheetNames = new Set<string>();

  // -------------------------------------------------------------------------
  // SHEET 1: PO Detail (Itemized)
  // -------------------------------------------------------------------------
  const wsDetail = workbook.addWorksheet(
    sanitizeWorksheetName('PO Detail', usedSheetNames),
    { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] }
  );

  const detailCols = [
    { header: 'NO', width: 6 },
    { header: 'PO NO.', width: 16 },
    { header: 'MREQ NO.', width: 16 },
    { header: 'DATE', width: 13 },
    { header: 'VENDOR / SUPPLIER', width: 26 },
    { header: 'SHIP DESTINATION', width: 24 },
    { header: 'ITEM CODE', width: 16 },
    { header: 'DESCRIPTION FULL', width: 40 },
    { header: 'QTY', width: 10 },
    { header: 'UoM', width: 9 },
    { header: 'UNIT PRICE (IDR)', width: 18 },
    { header: 'TOTAL PRICE (IDR)', width: 20 },
    { header: 'UNIT PRICE (USD)', width: 16 },
    { header: 'TOTAL PRICE (USD)', width: 18 },
    { header: 'TOTAL PRICE (AUD)', width: 18 },
    { header: 'PAYMENT STATUS', width: 17 },
    { header: 'PO PAYMENT (IDR)', width: 20 },
    { header: 'QUOTATION NO.', width: 18 },
    { header: 'REMARK', width: 28 },
  ];

  detailCols.forEach((col, i) => {
    wsDetail.getColumn(i + 1).width = col.width;
  });

  applyBannerHeader(
    wsDetail,
    detailCols.length,
    `${companyName} — PURCHASE ORDER REPORT (DETAIL)`,
    `Period: ${periodDisplay}  |  Total PO: ${grouped.size}  |  Total Line Items: ${sortedRows.length}  |  Exported: ${exportTimestamp}`
  );

  const hdrRow1 = wsDetail.getRow(4);
  hdrRow1.height = 26;
  detailCols.forEach((col, i) => {
    const cell = hdrRow1.getCell(i + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fillHeaderBlue;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: borderMedNavy,
      bottom: borderMedNavy,
      left: borderThinSlate,
      right: borderThinSlate,
    };
  });

  const seenPoForPayment = new Set<string>();
  const detailStart = 5;

  sortedRows.forEach((row, idx) => {
    const rNum = detailStart + idx;
    const poId = String(row.POID || '').trim() || `PO-${idx + 1}`;
    const header = findSavedDocHeader(savedDocHeaders, poId);
    const meta = poMetaMap.get(poId);
    const { qty, unitIDR, unitUSD, totalIDR, totalUSD } = resolvePoRowPrices(row, itemLookup);

    const isFirstRowOfPo = !seenPoForPayment.has(poId);
    if (isFirstRowOfPo) seenPoForPayment.add(poId);

    const paymentStatus = meta?.paymentStatus || normalizePoStatus(row.Status);
    const displayPoPayment: number | null =
      isFirstRowOfPo && meta && meta.paymentStatus !== 'No Payment Yet'
        ? meta.paymentIDR
        : null;

    const exRow = wsDetail.getRow(rNum);
    exRow.height = 22;
    const rowFill = idx % 2 === 1 ? fillZebra : fillWhite;

    const values: any[] = [
      idx + 1,
      poId,
      String(row.RequestID || header?.MrqRef || ''),
      normalizeDateStr(row.Date) || String(row.Date || ''),
      String(row.Supplier || header?.VendorName || ''),
      String(row.PlaceOfDelivery || header?.ShipToName || ''),
      String(row.ItemID || ''),
      String(row.ItemName || ''),
      qty,
      String(row.UoM || ''),
      unitIDR,
      { formula: `I${rNum}*K${rNum}`, result: totalIDR },
      unitUSD,
      { formula: `I${rNum}*M${rNum}`, result: totalUSD },
      { formula: `ROUND(L${rNum}/${DEFAULT_AUD_IDR_RATE},2)`, result: convertIdrToAud(totalIDR) },
      paymentStatus,
      displayPoPayment,
      String(header?.Quotation === 'Penawaran Harga' ? '' : (header?.Quotation || header?.QuotationNo || '')),
      String(row.Remark || header?.Remark || ''),
    ];

    values.forEach((val, cIdx) => {
      const colNum = cIdx + 1;
      const cell = exRow.getCell(colNum);
      cell.value = val;
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = rowFill;
      cell.border = dataCellBorder;

      const isLeft = [5, 6, 8, 18, 19].includes(colNum);
      const isRight = [11, 12, 13, 14, 15, 17].includes(colNum);
      cell.alignment = {
        horizontal: isLeft ? 'left' : isRight ? 'right' : 'center',
        vertical: 'middle',
        wrapText: [5, 6, 8, 19].includes(colNum),
      };

      if (colNum === 2) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
      } else if (colNum === 3) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF475569' } };
      } else if (colNum === 7) {
        cell.font = { name: 'Calibri', size: 10, bold: true };
      } else if (colNum === 9) {
        cell.numFmt = '#,##0';
        cell.font = { name: 'Calibri', size: 10, bold: true };
      } else if (colNum === 11 || colNum === 12) {
        cell.numFmt = '"Rp "#,##0';
        if (colNum === 12) cell.font = { name: 'Calibri', size: 10, bold: true };
      } else if (colNum === 13 || colNum === 14) {
        cell.numFmt = '$#,##0.00';
        if (colNum === 14) cell.font = { name: 'Calibri', size: 10, bold: true };
      } else if (colNum === 15) {
        cell.numFmt = '"A$"#,##0.00';
        cell.font = { name: 'Calibri', size: 10, bold: true };
      } else if (colNum === 16) {
        applyPoStatusBadge(cell, paymentStatus);
      } else if (colNum === 17) {
        cell.numFmt = '"Rp "#,##0';
        if (displayPoPayment !== null) {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
        }
      }
    });
  });

  if (sortedRows.length > 0) {
    const dataEnd = detailStart + sortedRows.length - 1;
    const totRowNum = dataEnd + 1;
    const totRow = wsDetail.getRow(totRowNum);
    totRow.height = 25;

    wsDetail.mergeCells(totRowNum, 1, totRowNum, 8);
    const lbl = totRow.getCell(1);
    lbl.value = `TOTAL (${grouped.size} PURCHASE ORDERS  •  ${sortedRows.length} LINE ITEMS)`;
    lbl.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lbl.alignment = { horizontal: 'center', vertical: 'middle' };

    const cQty = totRow.getCell(9);
    cQty.value = { formula: `SUM(I${detailStart}:I${dataEnd})` };
    cQty.numFmt = '#,##0';
    cQty.font = { name: 'Calibri', size: 10, bold: true };
    cQty.alignment = { horizontal: 'center', vertical: 'middle' };

    const cTotIdr = totRow.getCell(12);
    cTotIdr.value = { formula: `SUM(L${detailStart}:L${dataEnd})` };
    cTotIdr.numFmt = '"Rp "#,##0';
    cTotIdr.font = { name: 'Calibri', size: 10, bold: true };
    cTotIdr.alignment = { horizontal: 'right', vertical: 'middle' };

    const cTotUsd = totRow.getCell(14);
    cTotUsd.value = { formula: `SUM(N${detailStart}:N${dataEnd})` };
    cTotUsd.numFmt = '$#,##0.00';
    cTotUsd.font = { name: 'Calibri', size: 10, bold: true };
    cTotUsd.alignment = { horizontal: 'right', vertical: 'middle' };

    const cTotAud = totRow.getCell(15);
    cTotAud.value = { formula: `SUM(O${detailStart}:O${dataEnd})` };
    cTotAud.numFmt = '"A$"#,##0.00';
    cTotAud.font = { name: 'Calibri', size: 10, bold: true };
    cTotAud.alignment = { horizontal: 'right', vertical: 'middle' };

    const cPay = totRow.getCell(17);
    cPay.value = { formula: `SUM(Q${detailStart}:Q${dataEnd})` };
    cPay.numFmt = '"Rp "#,##0';
    cPay.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
    cPay.alignment = { horizontal: 'right', vertical: 'middle' };

    for (let c = 1; c <= detailCols.length; c++) {
      const cell = totRow.getCell(c);
      cell.fill = fillTotalRow;
      cell.border = {
        top: borderMedNavy,
        bottom: borderMedNavy,
        left: borderThinSlate,
        right: borderThinSlate,
      };
    }
  }

  wsDetail.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: 4, column: detailCols.length },
  };
  wsDetail.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  // -------------------------------------------------------------------------
  // SHEET 2: Summary per PO (Accounting-ready per-document summary)
  // -------------------------------------------------------------------------
  const wsSummary = workbook.addWorksheet(
    sanitizeWorksheetName('Summary per PO', usedSheetNames),
    { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] }
  );

  const summaryCols = [
    { header: 'NO', width: 6 },
    { header: 'PO NO.', width: 16 },
    { header: 'MREQ NO.', width: 16 },
    { header: 'DATE', width: 13 },
    { header: 'VENDOR / SUPPLIER', width: 26 },
    { header: 'SHIP DESTINATION', width: 24 },
    { header: 'TOTAL ITEMS', width: 12 },
    { header: 'TOTAL QTY', width: 12 },
    { header: 'SUBTOTAL (IDR)', width: 19 },
    { header: 'DISCOUNT (IDR)', width: 16 },
    { header: 'VAT (IDR)', width: 16 },
    { header: 'GRAND TOTAL (IDR)', width: 20 },
    { header: 'GRAND TOTAL (USD)', width: 18 },
    { header: 'GRAND TOTAL (AUD)', width: 18 },
    { header: 'PAYMENT STATUS', width: 17 },
    { header: 'PAYMENT (IDR)', width: 20 },
    { header: 'BALANCE DUE (IDR)', width: 20 },
    { header: 'SHIPPING TERMS', width: 20 },
    { header: 'REMARK', width: 28 },
  ];

  summaryCols.forEach((col, i) => {
    wsSummary.getColumn(i + 1).width = col.width;
  });

  applyBannerHeader(
    wsSummary,
    summaryCols.length,
    `${companyName} — PURCHASE ORDER SUMMARY & PAYMENT REPORT`,
    `Period: ${periodDisplay}  |  Total PO Documents: ${grouped.size}  |  Exported: ${exportTimestamp}`
  );

  const hdrRow2 = wsSummary.getRow(4);
  hdrRow2.height = 26;
  summaryCols.forEach((col, i) => {
    const cell = hdrRow2.getCell(i + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fillHeaderBlue;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: borderMedNavy,
      bottom: borderMedNavy,
      left: borderThinSlate,
      right: borderThinSlate,
    };
  });

  const sumStart = 5;
  let sumIdx = 0;

  grouped.forEach((poRows, poId) => {
    const rNum = sumStart + sumIdx;
    const first = poRows[0];
    const header = findSavedDocHeader(savedDocHeaders, poId);
    const meta = poMetaMap.get(poId)!;
    const totalQty = poRows.reduce((acc, r) => acc + parseNumberValue(r.Qty), 0);
    const remarks = Array.from(
      new Set(
        [header?.Remark, ...poRows.map((r) => r.Remark)]
          .map((v) => String(v || '').trim())
          .filter(Boolean)
      )
    ).join('; ');

    const exRow = wsSummary.getRow(rNum);
    exRow.height = 22;
    const rowFill = sumIdx % 2 === 1 ? fillZebra : fillWhite;

    const values: any[] = [
      sumIdx + 1,
      poId,
      String(first?.RequestID || header?.MrqRef || ''),
      normalizeDateStr(first?.Date) || String(first?.Date || ''),
      String(first?.Supplier || header?.VendorName || ''),
      String(first?.PlaceOfDelivery || header?.ShipToName || ''),
      poRows.length,
      totalQty,
      meta.subtotal,
      meta.discount,
      meta.vat,
      { formula: `I${rNum}-J${rNum}+K${rNum}`, result: meta.grandTotalIDR },
      meta.grandTotalUSD,
      { formula: `ROUND(L${rNum}/${DEFAULT_AUD_IDR_RATE},2)`, result: meta.grandTotalAUD },
      meta.paymentStatus,
      meta.paymentStatus === 'No Payment Yet' ? 0 : meta.paymentIDR,
      { formula: `MAX(0,L${rNum}-P${rNum})`, result: meta.balanceIDR },
      String(header?.ShippingTerms || ''),
      remarks,
    ];

    values.forEach((val, cIdx) => {
      const colNum = cIdx + 1;
      const cell = exRow.getCell(colNum);
      cell.value = val;
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = rowFill;
      cell.border = dataCellBorder;

      const isLeft = [5, 6, 18, 19].includes(colNum);
      const isRight = [9, 10, 11, 12, 13, 14, 16, 17].includes(colNum);
      cell.alignment = {
        horizontal: isLeft ? 'left' : isRight ? 'right' : 'center',
        vertical: 'middle',
        wrapText: [5, 6, 18, 19].includes(colNum),
      };

      if (colNum === 2) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
      } else if (colNum === 7 || colNum === 8) {
        cell.numFmt = '#,##0';
        cell.font = { name: 'Calibri', size: 10, bold: true };
      } else if ([9, 10, 11, 12].includes(colNum)) {
        cell.numFmt = '"Rp "#,##0';
        if (colNum === 12) cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      } else if (colNum === 13) {
        cell.numFmt = '$#,##0.00';
      } else if (colNum === 14) {
        cell.numFmt = '"A$"#,##0.00';
      } else if (colNum === 15) {
        applyPoStatusBadge(cell, meta.paymentStatus);
      } else if (colNum === 16) {
        cell.numFmt = '"Rp "#,##0';
        if (meta.paymentIDR > 0) {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
        }
      } else if (colNum === 17) {
        cell.numFmt = '"Rp "#,##0';
        if (meta.balanceIDR > 0) {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFB45309' } };
        } else {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
        }
      }
    });

    sumIdx++;
  });

  if (grouped.size > 0) {
    const sumEnd = sumStart + grouped.size - 1;
    const totRowNum = sumEnd + 1;
    const totRow = wsSummary.getRow(totRowNum);
    totRow.height = 25;

    wsSummary.mergeCells(totRowNum, 1, totRowNum, 6);
    const lbl = totRow.getCell(1);
    lbl.value = `GRAND TOTAL (${grouped.size} PURCHASE ORDERS)`;
    lbl.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lbl.alignment = { horizontal: 'center', vertical: 'middle' };

    const sumColsConfig: { col: number; letter: string; fmt: string; align: 'center' | 'right'; color?: string }[] = [
      { col: 7, letter: 'G', fmt: '#,##0', align: 'center' },
      { col: 8, letter: 'H', fmt: '#,##0', align: 'center' },
      { col: 9, letter: 'I', fmt: '"Rp "#,##0', align: 'right' },
      { col: 10, letter: 'J', fmt: '"Rp "#,##0', align: 'right' },
      { col: 11, letter: 'K', fmt: '"Rp "#,##0', align: 'right' },
      { col: 12, letter: 'L', fmt: '"Rp "#,##0', align: 'right' },
      { col: 13, letter: 'M', fmt: '$#,##0.00', align: 'right' },
      { col: 14, letter: 'N', fmt: '"A$"#,##0.00', align: 'right' },
      { col: 16, letter: 'P', fmt: '"Rp "#,##0', align: 'right', color: 'FF065F46' },
      { col: 17, letter: 'Q', fmt: '"Rp "#,##0', align: 'right', color: 'FFB45309' },
    ];

    sumColsConfig.forEach(({ col, letter, fmt, align, color }) => {
      const cell = totRow.getCell(col);
      cell.value = { formula: `SUM(${letter}${sumStart}:${letter}${sumEnd})` };
      cell.numFmt = fmt;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: color || 'FF0F172A' } };
      cell.alignment = { horizontal: align, vertical: 'middle' };
    });

    for (let c = 1; c <= summaryCols.length; c++) {
      const cell = totRow.getCell(c);
      cell.fill = fillTotalRow;
      cell.border = {
        top: borderMedNavy,
        bottom: borderMedNavy,
        left: borderThinSlate,
        right: borderThinSlate,
      };
    }
  }

  wsSummary.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: 4, column: summaryCols.length },
  };
  wsSummary.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  const fileName = `Purchase_Order_${fileTag}.xlsx`;
  return downloadWorkbook(workbook, fileName);
}
