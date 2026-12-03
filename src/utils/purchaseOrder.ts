import { DocHeader, RecordRow } from '../types';
import { DEFAULT_EXCHANGE_RATE, parseNumberValue } from './currency';

export const PO_PAYMENT_STATUSES = [
  'No Payment Yet',
  'Down Payment',
  'Full Payment',
] as const;

export type PoPaymentStatus = (typeof PO_PAYMENT_STATUSES)[number];

export const ISSUED_DEPARTMENTS = [
  'Drilling',
  'Mechanic',
  'Electric',
  'Welder',
] as const;

export type IssuedDepartment = (typeof ISSUED_DEPARTMENTS)[number];

export const normalizePoStatus = (status: unknown): PoPaymentStatus => {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'full payment') return 'Full Payment';
  if (s === 'down payment') return 'Down Payment';
  return 'No Payment Yet';
};

export const normalizeIssuedDepartment = (dept: unknown): string => {
  const raw = String(dept || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase().replace(/^dept\.\s*/i, '').trim();
  if (lower === 'drilling' || lower.includes('drill')) return 'Drilling';
  if (lower === 'mechanic' || lower.includes('mech')) return 'Mechanic';
  if (lower === 'electric' || lower.includes('electr')) return 'Electric';
  if (lower === 'welder' || lower.includes('weld')) return 'Welder';
  return raw;
};

export const parseAmountOrPercent = (val: unknown, baseAmount: number): number => {
  if (val === undefined || val === null || val === '') return 0;
  const strVal = String(val).trim();
  if (strVal.endsWith('%')) {
    const pct = Number(strVal.replace('%', '').trim());
    return isNaN(pct) ? 0 : (pct / 100) * baseAmount;
  }
  const num = Number(strVal.replace(/[^0-9.-]+/g, ''));
  return isNaN(num) ? 0 : num;
};

export const findSavedDocHeader = (
  savedDocHeaders: Record<string, DocHeader>,
  docId: string
): DocHeader | undefined => {
  const cleanId = String(docId || '').trim();
  if (!cleanId) return undefined;
  if (savedDocHeaders[cleanId]) return savedDocHeaders[cleanId];
  const lower = cleanId.toLowerCase();
  const matchedKey = Object.keys(savedDocHeaders).find(
    (k) => k.trim().toLowerCase() === lower
  );
  return matchedKey ? savedDocHeaders[matchedKey] : undefined;
};

export const calculatePoFormTotals = (
  poRows: RecordRow[],
  docHeader?: DocHeader | null,
  items?: RecordRow[]
): { subtotal: number; discount: number; vat: number; grandTotal: number } => {
  let subtotal = 0;

  poRows.forEach((row) => {
    const hasContent =
      row.ItemID ||
      row.ItemName ||
      (row.Qty !== undefined && row.Qty !== '') ||
      (row.UnitPriceIDR !== undefined && row.UnitPriceIDR !== '') ||
      (row.TotalPriceIDR !== undefined && row.TotalPriceIDR !== '');
    if (!hasContent) return;

    const qty =
      row.Qty !== undefined && row.Qty !== '' ? parseNumberValue(row.Qty) : 1;
    let unitPrice = parseNumberValue(row.UnitPriceIDR);
    if (!unitPrice && items && row.ItemID) {
      const normCode = String(row.ItemID).trim().toLowerCase();
      const matchedItem = items.find(
        (i) => String(i.ItemID || '').trim().toLowerCase() === normCode
      );
      if (matchedItem) {
        unitPrice = parseNumberValue(matchedItem.UnitPriceIDR);
      }
    }

    const explicitTotal =
      row.TotalPriceIDR !== undefined && row.TotalPriceIDR !== ''
        ? parseNumberValue(row.TotalPriceIDR)
        : 0;
    const rowTotal = explicitTotal > 0 ? explicitTotal : qty * unitPrice;

    if (!isNaN(rowTotal)) {
      subtotal += rowTotal;
    }
  });

  const isUsdFixed = docHeader?.PriceCurrency === 'USD';
  const parseHeaderAdjustment = (val: unknown, baseAmount: number): number => {
    const strVal = String(val ?? '').trim();
    if (!strVal) return 0;
    if (strVal.endsWith('%')) return parseAmountOrPercent(val, baseAmount);
    const amount = parseAmountOrPercent(val, baseAmount);
    return isUsdFixed ? amount * DEFAULT_EXCHANGE_RATE : amount;
  };

  const discount = parseHeaderAdjustment(docHeader?.Discount, subtotal);
  const vat = parseHeaderAdjustment(docHeader?.Vat, subtotal - discount);
  const grandTotal = Math.round(subtotal - discount + vat);

  return { subtotal, discount, vat, grandTotal };
};

export const calculatePoGrandTotalById = (
  poid: string,
  allPoRows: RecordRow[],
  savedDocHeaders: Record<string, DocHeader>,
  fallbackRow?: RecordRow,
  items?: RecordRow[]
): number => {
  const cleanId = String(poid || '').trim();
  if (!cleanId) {
    return fallbackRow ? calculatePoFormTotals([fallbackRow], undefined, items).grandTotal : 0;
  }

  const lowerId = cleanId.toLowerCase();
  const matchedRows = allPoRows.filter(
    (r) => String(r.POID || '').trim().toLowerCase() === lowerId
  );
  const targetRows =
    matchedRows.length > 0 ? matchedRows : fallbackRow ? [fallbackRow] : [];
  const header = findSavedDocHeader(savedDocHeaders, cleanId);

  return calculatePoFormTotals(targetRows, header, items).grandTotal;
};

export const formatIdrPayment = (val: unknown): string => {
  if (val === undefined || val === null || String(val).trim() === '') return '';
  const num = parseNumberValue(val);
  if (isNaN(num)) return String(val);
  return `Rp ${Math.round(num).toLocaleString('id-ID')}`;
};

export const findSupplierByName = (
  suppliers: RecordRow[],
  name: unknown
): RecordRow | undefined => {
  const clean = String(name || '').trim().toLowerCase();
  if (!clean) return undefined;
  return suppliers.find(
    (s) => String(s?.SupplierName || '').trim().toLowerCase() === clean
  );
};

export const findShipDestinationByName = (
  shipDestinations: RecordRow[],
  name: unknown
): RecordRow | undefined => {
  const clean = String(name || '').trim().toLowerCase();
  if (!clean) return undefined;
  return shipDestinations.find(
    (d) => String(d?.DestinationName || '').trim().toLowerCase() === clean
  );
};

export const buildVendorHeaderFields = (
  supplierName: string,
  suppliers: RecordRow[],
  existing?: DocHeader | null
): Pick<
  DocHeader,
  'VendorName' | 'VendorAddress' | 'VendorCity' | 'VendorContact' | 'VendorPhone' | 'VendorEmail'
> => {
  const cleanName = String(supplierName || '').trim();
  const matched = findSupplierByName(suppliers, cleanName);
  if (matched) {
    return {
      VendorName: String(matched.SupplierName || cleanName),
      VendorAddress: String(matched.Address || ''),
      VendorCity: String(matched.City || ''),
      VendorContact: String(matched.ContactPerson || ''),
      VendorPhone: String(matched.Phone || ''),
      VendorEmail: String(matched.Email || ''),
    };
  }
  return {
    VendorName: cleanName || String(existing?.VendorName || ''),
    VendorAddress: String(existing?.VendorAddress || ''),
    VendorCity: String(existing?.VendorCity || ''),
    VendorContact: String(existing?.VendorContact || ''),
    VendorPhone: String(existing?.VendorPhone || ''),
    VendorEmail: String(existing?.VendorEmail || ''),
  };
};

export const buildShipToHeaderFields = (
  destinationName: string,
  shipDestinations: RecordRow[],
  existing?: DocHeader | null
): Pick<
  DocHeader,
  'ShipToName' | 'ShipToAddress' | 'ShipToContact' | 'ShipToPhone' | 'ShipToEmail'
> => {
  const cleanName = String(destinationName || '').trim();
  const matched = findShipDestinationByName(shipDestinations, cleanName);
  if (matched) {
    return {
      ShipToName: String(matched.DestinationName || cleanName),
      ShipToAddress: String(matched.Address || ''),
      ShipToContact: String(matched.ContactPerson || ''),
      ShipToPhone: String(matched.Phone || ''),
      ShipToEmail: String(matched.Email || ''),
    };
  }
  return {
    ShipToName: cleanName || String(existing?.ShipToName || ''),
    ShipToAddress: String(existing?.ShipToAddress || ''),
    ShipToContact: String(existing?.ShipToContact || ''),
    ShipToPhone: String(existing?.ShipToPhone || ''),
    ShipToEmail: String(existing?.ShipToEmail || ''),
  };
};

