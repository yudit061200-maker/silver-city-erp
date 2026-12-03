export const DEFAULT_EXCHANGE_RATE = 16000; // Kurs standar: 1 USD = Rp 16.000
export const DEFAULT_AUD_IDR_RATE = 10500; // Kurs standar: 1 AUD = Rp 10.500

export const parseNumberValue = (val: any): number => {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (val === null || val === undefined || val === '') return 0;
  // Clean string from currency symbols like $, Rp, commas, whitespace
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
};

export const convertIdrToAud = (
  idr: number,
  audIdrRate: number = DEFAULT_AUD_IDR_RATE
): number => {
  const safeIdr = parseNumberValue(idr);
  if (!safeIdr || !audIdrRate) return 0;
  return parseFloat((safeIdr / audIdrRate).toFixed(2));
};

export const convertUsdToAud = (
  usd: number,
  usdIdrRate: number = DEFAULT_EXCHANGE_RATE,
  audIdrRate: number = DEFAULT_AUD_IDR_RATE
): number => {
  const safeUsd = parseNumberValue(usd);
  if (!safeUsd || !audIdrRate) return 0;
  return parseFloat(((safeUsd * usdIdrRate) / audIdrRate).toFixed(2));
};

export const formatAud = (val: number): string => {
  const num = parseNumberValue(val);
  return `A$${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

export const parseFlexiblePriceInput = (val: unknown): number | null => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (val === null || val === undefined) return null;
  const raw = String(val).trim();
  if (!raw) return null;

  // Strip currency prefixes and whitespace, keep digits, dot, comma, minus
  let cleaned = raw.replace(/[^0-9.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',' || cleaned === '-.') {
    return null;
  }

  const dotCount = (cleaned.match(/\./g) || []).length;
  const commaCount = (cleaned.match(/,/g) || []).length;

  if (dotCount > 1 && commaCount === 0) {
    // Indonesian thousands separator e.g. 1.200.000
    cleaned = cleaned.replace(/\./g, '');
  } else if (commaCount > 1 && dotCount === 0) {
    // US thousands separator e.g. 1,200,000
    cleaned = cleaned.replace(/,/g, '');
  } else if (commaCount === 1 && dotCount === 0) {
    const parts = cleaned.split(',');
    if (parts[1].length <= 2) {
      // Decimal comma e.g. 75,50
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      // Thousands comma e.g. 1,200
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (dotCount >= 1 && commaCount >= 1) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Indonesian/EU format e.g. 1.200.000,50
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format e.g. 1,200,000.50
      cleaned = cleaned.replace(/,/g, '');
    }
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
};

export const processPriceUpdates = (
  updates: Record<string, any>,
  currentRecord: Record<string, any>,
  exchangeRate: number = DEFAULT_EXCHANGE_RATE
): Record<string, any> => {
  const result = { ...currentRecord, ...updates };
  const isEmptyInput = (v: unknown) =>
    v === '' || v === null || v === undefined || String(v).trim() === '';
  const isPartialDecimal = (v: unknown) => {
    if (typeof v !== 'string') return false;
    const s = v.trim();
    return s === '-' || s === '.' || s === '-.' || s.endsWith('.') || /\.\d*0$/.test(s);
  };

  let explicitTotalEdited = false;

  // If UnitPriceUSD explicitly passed in updates or modified
  if ('UnitPriceUSD' in updates) {
    const raw = updates.UnitPriceUSD;
    if (isEmptyInput(raw)) {
      result.UnitPriceUSD = '';
      result.UnitPriceIDR = '';
      result.TotalPriceUSD = '';
      result.TotalPriceIDR = '';
      return result;
    }
    const parsedUsd = parseFlexiblePriceInput(raw);
    if (parsedUsd === null) {
      result.UnitPriceUSD = raw;
      return result;
    }
    result.UnitPriceUSD = isPartialDecimal(raw) ? raw : parsedUsd;
    result.UnitPriceIDR = Math.round(parsedUsd * exchangeRate);
  } else if ('UnitPriceIDR' in updates) {
    const raw = updates.UnitPriceIDR;
    if (isEmptyInput(raw)) {
      result.UnitPriceIDR = '';
      result.UnitPriceUSD = '';
      result.TotalPriceIDR = '';
      result.TotalPriceUSD = '';
      return result;
    }
    const parsedIdr = parseFlexiblePriceInput(raw);
    if (parsedIdr === null) {
      result.UnitPriceIDR = raw;
      return result;
    }
    result.UnitPriceIDR = isPartialDecimal(raw) ? raw : parsedIdr;
    result.UnitPriceUSD = parseFloat((parsedIdr / exchangeRate).toFixed(2));
  } else if ('TotalPriceUSD' in updates) {
    explicitTotalEdited = true;
    const raw = updates.TotalPriceUSD;
    if (isEmptyInput(raw)) {
      result.TotalPriceUSD = '';
      result.TotalPriceIDR = '';
      return result;
    }
    const parsedTotUsd = parseFlexiblePriceInput(raw);
    if (parsedTotUsd === null) {
      result.TotalPriceUSD = raw;
      return result;
    }
    result.TotalPriceUSD = isPartialDecimal(raw) ? raw : parsedTotUsd;
    result.TotalPriceIDR = Math.round(parsedTotUsd * exchangeRate);
  } else if ('TotalPriceIDR' in updates) {
    explicitTotalEdited = true;
    const raw = updates.TotalPriceIDR;
    if (isEmptyInput(raw)) {
      result.TotalPriceIDR = '';
      result.TotalPriceUSD = '';
      return result;
    }
    const parsedTotIdr = parseFlexiblePriceInput(raw);
    if (parsedTotIdr === null) {
      result.TotalPriceIDR = raw;
      return result;
    }
    result.TotalPriceIDR = isPartialDecimal(raw) ? raw : parsedTotIdr;
    result.TotalPriceUSD = parseFloat((parsedTotIdr / exchangeRate).toFixed(2));
  } else {
    // Auto-conversion if one side is missing or 0
    const usd = parseNumberValue(result.UnitPriceUSD);
    const idr = parseNumberValue(result.UnitPriceIDR);
    if (usd > 0 && (!idr || idr === 0)) {
      result.UnitPriceIDR = Math.round(usd * exchangeRate);
    } else if (idr > 0 && (!usd || usd === 0)) {
      result.UnitPriceUSD = parseFloat((idr / exchangeRate).toFixed(2));
    }
  }

  // Recalculate totals based on Qty unless TotalPrice was explicitly edited
  if (!explicitTotalEdited) {
    const qty = parseNumberValue(result.Qty);
    if (result.UnitPriceUSD !== undefined && !isEmptyInput(result.UnitPriceUSD)) {
      const uUsd = parseFlexiblePriceInput(result.UnitPriceUSD) ?? parseNumberValue(result.UnitPriceUSD);
      result.TotalPriceUSD = parseFloat((qty * uUsd).toFixed(2));
    }
    if (result.UnitPriceIDR !== undefined && !isEmptyInput(result.UnitPriceIDR)) {
      const uIdr = parseFlexiblePriceInput(result.UnitPriceIDR) ?? parseNumberValue(result.UnitPriceIDR);
      result.TotalPriceIDR = Math.round(qty * uIdr);
    }
  }

  return result;
};

