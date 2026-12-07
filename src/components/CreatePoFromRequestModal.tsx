import React, { useMemo, useState } from 'react';
import { AttachmentItem, RecordRow } from '../types';
import { DEFAULT_EXCHANGE_RATE, parseNumberValue } from '../utils/currency';
import {
  PO_PAYMENT_STATUSES,
  PoPaymentStatus,
  findShipDestinationByName,
  findSupplierByName,
  formatIdrPayment,
} from '../utils/purchaseOrder';
import { processMultipleFileUploads } from '../utils/attachments';
import { AttachmentsModal } from './AttachmentsModal';

interface RequestGroup {
  requestId: string;
  date: string;
  department: string;
  status: string;
  priority: string;
  rows: RecordRow[];
  existingPoIds: string[];
}

interface PoDraftLine {
  selected: boolean;
  ItemID: string;
  ItemName: string;
  Qty: number | string;
  UoM: string;
  UnitPriceIDR: number | string;
  UnitPriceUSD: number | string;
  TotalPriceIDR: number;
  TotalPriceUSD: number;
  Remark: string;
}

interface CreatePoFromRequestModalProps {
  nextPoId: string;
  requests: RecordRow[];
  items: RecordRow[];
  existingPOs: RecordRow[];
  suppliers?: RecordRow[];
  shipDestinations?: RecordRow[];
  onClose: () => void;
  onGoToMaterialRequest: () => void;
  onGoToSuppliers?: () => void;
  onGoToShipDestinations?: () => void;
  onSave: (payload: {
    poId: string;
    requestId: string;
    date: string;
    supplier: string;
    placeOfDelivery: string;
    status: PoPaymentStatus;
    payment: string | number;
    remark: string;
    attachment: string;
    attachmentName: string;
    attachments: AttachmentItem[];
    lines: {
      ItemID: string;
      ItemName: string;
      Qty: number;
      UoM: string;
      UnitPriceIDR: number;
      UnitPriceUSD: number;
      TotalPriceIDR: string;
      TotalPriceUSD: string;
      Remark: string;
    }[];
  }) => void;
}

export const CreatePoFromRequestModal: React.FC<CreatePoFromRequestModalProps> = ({
  nextPoId,
  requests,
  items,
  existingPOs,
  suppliers = [],
  shipDestinations = [],
  onClose,
  onGoToMaterialRequest,
  onGoToSuppliers,
  onGoToShipDestinations,
  onSave,
}) => {
  const [poId, setPoId] = useState<string>(nextPoId);
  const [date, setDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [selectedRequestId, setSelectedRequestId] = useState<string>('');
  const [requestSearch, setRequestSearch] = useState<string>('');
  const [supplier, setSupplier] = useState<string>('');
  const [isCustomSupplier, setIsCustomSupplier] = useState<boolean>(false);
  const [placeOfDelivery, setPlaceOfDelivery] = useState<string>('');
  const [isCustomDestination, setIsCustomDestination] = useState<boolean>(false);
  const [status, setStatus] = useState<PoPaymentStatus>('No Payment Yet');
  const [manualPayment, setManualPayment] = useState<string>('');
  const [remark, setRemark] = useState<string>('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [isAttachmentsPopupOpen, setIsAttachmentsPopupOpen] = useState<boolean>(false);
  const [lines, setLines] = useState<PoDraftLine[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const matchedSupplier = useMemo(
    () => findSupplierByName(suppliers, supplier),
    [suppliers, supplier]
  );
  const matchedDestination = useMemo(
    () => findShipDestinationByName(shipDestinations, placeOfDelivery),
    [shipDestinations, placeOfDelivery]
  );

  const requestGroups = useMemo<RequestGroup[]>(() => {
    const map = new Map<string, RequestGroup>();
    requests.forEach((req) => {
      const reqId = String(req.RequestID || '').trim();
      if (!reqId) return;
      const key = reqId.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          requestId: reqId,
          date: req.Date ? String(req.Date).split('T')[0] : '',
          department: String(req.Department || ''),
          status: String(req.Status || 'Pending'),
          priority: String(req.Priority || 'Normal'),
          rows: [],
          existingPoIds: [],
        });
      }
      map.get(key)!.rows.push(req);
    });

    // Cross-reference existing POs referencing each RequestID
    existingPOs.forEach((po) => {
      const refId = String(po.RequestID || po.MrqRef || po.MRQNo || '').trim().toLowerCase();
      const poCode = String(po.POID || '').trim();
      if (!refId || !poCode) return;
      const grp = map.get(refId);
      if (grp && !grp.existingPoIds.includes(poCode)) {
        grp.existingPoIds.push(poCode);
      }
    });

    return Array.from(map.values());
  }, [requests, existingPOs]);

  const filteredRequestGroups = useMemo(() => {
    const q = requestSearch.trim().toLowerCase();
    if (!q) return requestGroups;
    return requestGroups.filter((g) => {
      if (g.requestId.toLowerCase().includes(q)) return true;
      if (g.department.toLowerCase().includes(q)) return true;
      return g.rows.some(
        (r) =>
          String(r.ItemID || '').toLowerCase().includes(q) ||
          String(r.ItemName || '').toLowerCase().includes(q)
      );
    });
  }, [requestGroups, requestSearch]);

  const buildLinesFromRequest = (reqId: string) => {
    const grp = requestGroups.find(
      (g) => g.requestId.toLowerCase() === reqId.trim().toLowerCase()
    );
    if (!grp) {
      setLines([]);
      return;
    }

    const built: PoDraftLine[] = grp.rows
      .filter((r) => r.ItemID || r.ItemName)
      .map((r) => {
        const itemIdStr = String(r.ItemID || '').trim();
        const matchedItem = items.find(
          (i) =>
            (itemIdStr &&
              String(i.ItemID || '').trim().toLowerCase() === itemIdStr.toLowerCase()) ||
            (r.ItemName &&
              String(i.ItemName || '').trim().toLowerCase() ===
                String(r.ItemName || '').trim().toLowerCase())
        );

        const qty = parseNumberValue(r.Qty !== undefined && r.Qty !== '' ? r.Qty : 1) || 1;
        let unitIdr = parseNumberValue(matchedItem?.UnitPriceIDR);
        let unitUsd = parseNumberValue(matchedItem?.UnitPriceUSD);

        if (unitUsd > 0 && unitIdr === 0) {
          unitIdr = Math.round(unitUsd * DEFAULT_EXCHANGE_RATE);
        } else if (unitIdr > 0 && unitUsd === 0) {
          unitUsd = parseFloat((unitIdr / DEFAULT_EXCHANGE_RATE).toFixed(2));
        }

        return {
          selected: true,
          ItemID: itemIdStr || String(matchedItem?.ItemID || ''),
          ItemName: String(r.ItemName || matchedItem?.ItemName || ''),
          Qty: qty,
          UoM: String(r.UoM || matchedItem?.UoM || 'Pcs'),
          UnitPriceIDR: unitIdr,
          UnitPriceUSD: unitUsd,
          TotalPriceIDR: Math.round(qty * unitIdr),
          TotalPriceUSD: parseFloat((qty * unitUsd).toFixed(2)),
          Remark: String(r.Remark || ''),
        };
      });

    setLines(built);
  };

  const handleSelectRequest = (reqId: string) => {
    setSelectedRequestId(reqId);
    setErrorMsg('');
    buildLinesFromRequest(reqId);
  };

  const updateLine = (idx: number, field: keyof PoDraftLine, val: any) => {
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== idx) return line;
        const next: PoDraftLine = { ...line, [field]: val };

        const qty = parseNumberValue(next.Qty);
        if (field === 'UnitPriceIDR') {
          const idr = parseNumberValue(val);
          next.UnitPriceUSD = parseFloat((idr / DEFAULT_EXCHANGE_RATE).toFixed(2));
          next.TotalPriceIDR = Math.round(qty * idr);
          next.TotalPriceUSD = parseFloat((qty * parseNumberValue(next.UnitPriceUSD)).toFixed(2));
        } else if (field === 'UnitPriceUSD') {
          const usd = parseNumberValue(val);
          next.UnitPriceIDR = Math.round(usd * DEFAULT_EXCHANGE_RATE);
          next.TotalPriceUSD = parseFloat((qty * usd).toFixed(2));
          next.TotalPriceIDR = Math.round(qty * parseNumberValue(next.UnitPriceIDR));
        } else if (field === 'Qty') {
          const idr = parseNumberValue(next.UnitPriceIDR);
          const usd = parseNumberValue(next.UnitPriceUSD);
          next.TotalPriceIDR = Math.round(qty * idr);
          next.TotalPriceUSD = parseFloat((qty * usd).toFixed(2));
        }
        return next;
      })
    );
  };

  const selectedLines = useMemo(() => lines.filter((l) => l.selected), [lines]);
  const grandTotalIDR = useMemo(
    () => selectedLines.reduce((sum, l) => sum + (Number(l.TotalPriceIDR) || 0), 0),
    [selectedLines]
  );

  const handleStatusChange = (nextStatus: PoPaymentStatus) => {
    setStatus(nextStatus);
    if (nextStatus !== 'Down Payment') {
      setManualPayment('');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!poId.trim()) {
      setErrorMsg('Mohon isi Nomor PO terlebih dahulu.');
      return;
    }
    if (!selectedRequestId.trim()) {
      setErrorMsg('Mohon pilih Nomor Request (MREQ) terlebih dahulu.');
      return;
    }
    if (selectedLines.length === 0) {
      setErrorMsg('Pilih minimal 1 item dari Nomor Request tersebut.');
      return;
    }

    const paymentVal =
      status === 'No Payment Yet'
        ? ''
        : status === 'Full Payment'
        ? grandTotalIDR
        : manualPayment;

    onSave({
      poId: poId.trim(),
      requestId: selectedRequestId.trim(),
      date: date || new Date().toISOString().split('T')[0],
      supplier: supplier.trim(),
      placeOfDelivery: placeOfDelivery.trim(),
      status,
      payment: paymentVal,
      remark: remark.trim(),
      attachment: attachments[0]?.data || '',
      attachmentName: attachments[0]?.name || '',
      attachments,
      lines: selectedLines.map((l) => ({
        ItemID: l.ItemID,
        ItemName: l.ItemName,
        Qty: parseNumberValue(l.Qty) || 1,
        UoM: l.UoM || 'Pcs',
        UnitPriceIDR: parseNumberValue(l.UnitPriceIDR),
        UnitPriceUSD: parseNumberValue(l.UnitPriceUSD),
        TotalPriceIDR: String(Math.round(Number(l.TotalPriceIDR) || 0)),
        TotalPriceUSD: (Number(l.TotalPriceUSD) || 0).toFixed(2),
        Remark: l.Remark || remark.trim(),
      })),
    });
  };

  const isAllSelected = lines.length > 0 && lines.every((l) => l.selected);

  return (
    <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 z-50 animate-fadeIn">
      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-[96vw] xl:max-w-6xl w-full overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[93vh] text-slate-800 dark:text-slate-100">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 sm:px-6 py-4 flex justify-between items-center shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center text-lg font-bold shadow-xs">
              <i className="fa-solid fa-cart-shopping"></i>
            </div>
            <div>
              <h3 className="font-black text-sm sm:text-base uppercase tracking-wider text-white">
                Buat Purchase Order dari Material Request
              </h3>
              <p className="text-xs text-slate-400 font-medium">
                Item PO hanya diambil dari Nomor Request (MREQ) yang tersedia
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center text-xl cursor-pointer transition"
          >
            &times;
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-grow overflow-hidden">
          <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-grow custom-scrollbar">
            {requestGroups.length === 0 ? (
              <div className="py-12 px-6 text-center rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 space-y-3">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center text-2xl">
                  <i className="fa-solid fa-file-invoice"></i>
                </div>
                <h4 className="font-extrabold text-base text-slate-800 dark:text-white">
                  Belum Ada Data Material Request
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Untuk membuat Purchase Order, silakan buat data di tab Material Request terlebih dahulu agar nomor MREQ dan daftar itemnya bisa dipilih.
                </p>
                <button
                  type="button"
                  onClick={onGoToMaterialRequest}
                  className="px-5 py-2.5 bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs rounded-2xl shadow-md transition cursor-pointer inline-flex items-center gap-2"
                >
                  <i className="fa-solid fa-arrow-right"></i> Buka Tab Material Request
                </button>
              </div>
            ) : (
              <>
                {errorMsg && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
                    <i className="fa-solid fa-circle-exclamation"></i>
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Step 1: PO Header & Request Selector */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 bg-slate-50 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <div className="md:col-span-3 space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      No. PO *
                    </label>
                    <input
                      type="text"
                      value={poId}
                      onChange={(e) => setPoId(e.target.value)}
                      required
                      placeholder="PO-0001"
                      className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-black text-indigo-600 dark:text-indigo-400 bg-white dark:bg-slate-900 outline-none focus:ring-2 focus:ring-yellow-400"
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      Tanggal PO *
                    </label>
                    <input
                      type="date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      required
                      className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                    />
                  </div>

                  <div className="md:col-span-6 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        Pilih No. Request (MREQ) *
                      </label>
                      <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-800">
                        {requestGroups.length} No. Request tersedia
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-5 relative">
                        <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                        <input
                          type="text"
                          value={requestSearch}
                          onChange={(e) => setRequestSearch(e.target.value)}
                          placeholder="Cari MREQ / item..."
                          className="w-full pl-8 pr-3 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                        />
                      </div>
                      <select
                        value={selectedRequestId}
                        onChange={(e) => handleSelectRequest(e.target.value)}
                        required
                        className="sm:col-span-7 px-3.5 py-2.5 border-2 border-amber-400 dark:border-amber-500 rounded-xl text-sm font-black bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-yellow-400 cursor-pointer"
                      >
                        <option value="">-- Pilih Nomor Request (MREQ) --</option>
                        {filteredRequestGroups.map((g) => (
                          <option key={g.requestId} value={g.requestId}>
                            {g.requestId} • {g.rows.length} item
                            {g.department ? ` • ${g.department}` : ''}
                            {g.date ? ` (${g.date})` : ''}
                            {g.existingPoIds.length > 0
                              ? ` [PO: ${g.existingPoIds.join(', ')}]`
                              : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="md:col-span-6 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        <i className="fa-solid fa-building text-amber-500 mr-1"></i> Vendor Name (Supplier)
                      </label>
                      <div className="flex items-center gap-2">
                        {suppliers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setIsCustomSupplier((prev) => !prev)}
                            className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            {isCustomSupplier ? 'Pilih dari Tabel Suppliers' : 'Ketik Manual'}
                          </button>
                        )}
                        {onGoToSuppliers && (
                          <button
                            type="button"
                            onClick={onGoToSuppliers}
                            className="text-[10px] font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                          >
                            + Kelola Suppliers
                          </button>
                        )}
                      </div>
                    </div>
                    {suppliers.length > 0 && !isCustomSupplier ? (
                      <select
                        value={supplier}
                        onChange={(e) => setSupplier(e.target.value)}
                        className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400 cursor-pointer"
                      >
                        <option value="">-- Pilih Vendor Name (Auto-isi alamat & kontak) --</option>
                        {suppliers
                          .filter((s) => String(s.SupplierName || '').trim() !== '')
                          .map((s, idx) => (
                            <option key={`sup-opt-${idx}-${s.SupplierName}`} value={String(s.SupplierName).trim()}>
                              {s.SupplierName}{s.City ? ` — ${s.City}` : ''}
                            </option>
                          ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        list="suppliers-datalist"
                        value={supplier}
                        onChange={(e) => setSupplier(e.target.value)}
                        placeholder={suppliers.length === 0 ? 'Ketik nama vendor atau tambah di tab Suppliers...' : 'Ketik nama vendor...'}
                        className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                      />
                    )}
                    {matchedSupplier && (
                      <div className="p-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 space-y-0.5">
                        <div className="font-extrabold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                          <i className="fa-solid fa-circle-check text-[10px]"></i>
                          <span>Auto-isi Detail Vendor pada Form PO:</span>
                        </div>
                        <p className="truncate">
                          <span className="font-bold">Address:</span>{' '}
                          {[matchedSupplier.Address, matchedSupplier.City].filter(Boolean).join(', ') || '-'}
                        </p>
                        <p className="truncate">
                          <span className="font-bold">Contact:</span> {matchedSupplier.ContactPerson || '-'} •{' '}
                          <span className="font-bold">Phone:</span> {matchedSupplier.Phone || '-'} •{' '}
                          <span className="font-bold">Email:</span> {matchedSupplier.Email || '-'}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-6 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        <i className="fa-solid fa-map-location-dot text-amber-500 mr-1"></i> Ship Destination (Ship To)
                      </label>
                      <div className="flex items-center gap-2">
                        {shipDestinations.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setIsCustomDestination((prev) => !prev)}
                            className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            {isCustomDestination ? 'Pilih dari Ship Destination' : 'Ketik Manual'}
                          </button>
                        )}
                        {onGoToShipDestinations && (
                          <button
                            type="button"
                            onClick={onGoToShipDestinations}
                            className="text-[10px] font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                          >
                            + Kelola Destination
                          </button>
                        )}
                      </div>
                    </div>
                    {shipDestinations.length > 0 && !isCustomDestination ? (
                      <select
                        value={placeOfDelivery}
                        onChange={(e) => setPlaceOfDelivery(e.target.value)}
                        className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400 cursor-pointer"
                      >
                        <option value="">-- Pilih Ship Destination (Auto-isi alamat & kontak) --</option>
                        {shipDestinations
                          .filter((d) => String(d.DestinationName || '').trim() !== '')
                          .map((d, idx) => (
                            <option key={`dest-opt-${idx}-${d.DestinationName}`} value={String(d.DestinationName).trim()}>
                              {d.DestinationName}
                            </option>
                          ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        list="ship-destinations-datalist"
                        value={placeOfDelivery}
                        onChange={(e) => setPlaceOfDelivery(e.target.value)}
                        placeholder={shipDestinations.length === 0 ? 'Ketik tujuan kirim atau tambah di tab Ship Destination...' : 'Ketik lokasi pengiriman...'}
                        className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                      />
                    )}
                    {matchedDestination && (
                      <div className="p-2.5 rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-[11px] text-sky-900 dark:text-sky-200 space-y-0.5">
                        <div className="font-extrabold flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
                          <i className="fa-solid fa-circle-check text-[10px]"></i>
                          <span>Auto-isi Detail Ship To pada Form PO:</span>
                        </div>
                        <p className="truncate">
                          <span className="font-bold">Address:</span> {matchedDestination.Address || '-'}
                        </p>
                        <p className="truncate">
                          <span className="font-bold">Contact:</span> {matchedDestination.ContactPerson || '-'} •{' '}
                          <span className="font-bold">Phone:</span> {matchedDestination.Phone || '-'} •{' '}
                          <span className="font-bold">Email:</span> {matchedDestination.Email || '-'}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-4 space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      Status Payment
                    </label>
                    <select
                      value={status}
                      onChange={(e) => handleStatusChange(e.target.value as PoPaymentStatus)}
                      className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400 cursor-pointer"
                    >
                      {PO_PAYMENT_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-4 space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      Payment (Rp)
                    </label>
                    {status === 'No Payment Yet' ? (
                      <input
                        type="text"
                        value=""
                        disabled
                        placeholder="Kosong (No Payment Yet)"
                        className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold bg-slate-100 dark:bg-slate-800/60 text-slate-400 cursor-not-allowed"
                      />
                    ) : status === 'Full Payment' ? (
                      <div className="w-full px-3.5 py-2.5 border border-emerald-200 dark:border-emerald-800 rounded-xl text-sm font-black bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
                        <span>{formatIdrPayment(grandTotalIDR) || 'Rp 0'}</span>
                        <span className="text-[10px] font-bold opacity-80">Grand Total</span>
                      </div>
                    ) : (
                      <div className="relative flex items-center">
                        <span className="absolute left-3.5 text-xs font-extrabold text-amber-600">Rp</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={manualPayment}
                          onChange={(e) => setManualPayment(e.target.value)}
                          placeholder="Masukkan jumlah DP..."
                          className="w-full pl-9 pr-3.5 py-2.5 border border-amber-300 dark:border-amber-700 rounded-xl text-sm font-bold bg-amber-50/40 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-yellow-400"
                        />
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-4 space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      Remark Umum
                    </label>
                    <input
                      type="text"
                      value={remark}
                      onChange={(e) => setRemark(e.target.value)}
                      placeholder="Catatan tambahan PO..."
                      className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                    />
                  </div>

                  <div className="md:col-span-4 space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      Attachments (Opsional • Multi-File)
                    </label>
                    <div className="flex items-center gap-2">
                      <label className="flex-grow px-3 py-2.5 border border-dashed border-slate-300 dark:border-slate-600 hover:border-amber-400 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 cursor-pointer flex items-center justify-center gap-2 transition truncate">
                        <i className="fa-solid fa-paperclip text-amber-500"></i>
                        <span className="truncate">
                          {attachments.length > 0
                            ? `+ Tambah File (${attachments.length} terlampir)`
                            : 'Upload Lampiran PO (Bisa Banyak)'}
                        </span>
                        <input
                          type="file"
                          multiple
                          accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
                          className="hidden"
                          onChange={(e) => {
                            const files = e.target.files;
                            if (files && files.length > 0) {
                              processMultipleFileUploads(files, (added, errors) => {
                                if (errors.length > 0) setErrorMsg(errors[0]);
                                if (added.length > 0) {
                                  setAttachments((prev) => [...prev, ...added]);
                                }
                              });
                              e.target.value = '';
                            }
                          }}
                        />
                      </label>
                      {attachments.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setIsAttachmentsPopupOpen(true)}
                          className="px-3 py-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 text-xs font-extrabold cursor-pointer shrink-0 flex items-center gap-1.5"
                          title="Lihat semua lampiran PO"
                        >
                          <i className="fa-solid fa-folder-open"></i>
                          <span>{attachments.length}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Step 2: Items strictly loaded from selected Material Request */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h4 className="text-xs sm:text-sm font-black uppercase tracking-wide text-slate-800 dark:text-white">
                        Daftar Item dari Request
                      </h4>
                      {selectedRequestId && (
                        <span className="px-2.5 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-black">
                          No. MREQ: {selectedRequestId}
                        </span>
                      )}
                    </div>
                    {lines.length > 0 && (
                      <div className="flex items-center gap-3 text-xs font-bold">
                        <span className="text-slate-500 dark:text-slate-400">
                          Terpilih:{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {selectedLines.length} / {lines.length}
                          </strong>{' '}
                          item
                        </span>
                        <span className="px-3 py-1 rounded-xl bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 font-black">
                          Total: {formatIdrPayment(grandTotalIDR) || 'Rp 0'}
                        </span>
                      </div>
                    )}
                  </div>

                  {!selectedRequestId ? (
                    <div className="p-8 text-center rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/30 text-slate-500 dark:text-slate-400 text-xs font-semibold space-y-2">
                      <i className="fa-solid fa-hand-pointer text-2xl text-amber-400 block"></i>
                      <p>
                        Pilih <strong>No. Request (MREQ)</strong> di atas untuk memuat daftar item secara otomatis ke dalam Purchase Order.
                      </p>
                    </div>
                  ) : lines.length === 0 ? (
                    <div className="p-8 text-center rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/30 text-slate-500 text-xs font-semibold">
                      Tidak ada item yang ditemukan pada Nomor Request {selectedRequestId}.
                    </div>
                  ) : (
                    <div className="max-h-[42vh] overflow-auto border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs">
                      <table className="w-full min-w-[820px] text-left text-xs border-collapse">
                        <thead className="bg-slate-100 dark:bg-slate-800 uppercase text-[11px] text-slate-700 dark:text-slate-200 font-extrabold sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700">
                          <tr>
                            <th className="p-3 text-center w-12">
                              <input
                                type="checkbox"
                                checked={isAllSelected}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setLines((prev) => prev.map((l) => ({ ...l, selected: checked })));
                                }}
                                aria-label="Pilih semua item"
                                className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                              />
                            </th>
                            <th className="p-3 min-w-[115px]">ItemID</th>
                            <th className="p-3 min-w-[220px]">ItemName (dari MREQ)</th>
                            <th className="p-3 w-24 text-center">Qty</th>
                            <th className="p-3 w-20 text-center">UoM</th>
                            <th className="p-3 min-w-[140px]">Unit Price (IDR)</th>
                            <th className="p-3 min-w-[120px]">Unit Price (USD)</th>
                            <th className="p-3 min-w-[140px] text-right">Total (IDR)</th>
                            <th className="p-3 min-w-[160px]">Remark</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {lines.map((line, idx) => (
                            <tr
                              key={`po-req-line-${idx}-${line.ItemID}`}
                              className={`transition ${
                                line.selected
                                  ? 'bg-white dark:bg-slate-900 hover:bg-amber-50/40 dark:hover:bg-slate-800/50'
                                  : 'bg-slate-50/80 dark:bg-slate-900/40 opacity-50'
                              }`}
                            >
                              <td className="p-2.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={line.selected}
                                  onChange={(e) => updateLine(idx, 'selected', e.target.checked)}
                                  className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                                />
                              </td>
                              <td className="p-2.5 font-black text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                {line.ItemID || '-'}
                              </td>
                              <td className="p-2.5 font-semibold text-slate-800 dark:text-slate-100 whitespace-normal break-words">
                                {line.ItemName}
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  disabled={!line.selected}
                                  value={line.Qty}
                                  onChange={(e) => updateLine(idx, 'Qty', e.target.value)}
                                  className="w-full text-center border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-2 text-xs font-black bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-1 focus:ring-yellow-400"
                                />
                              </td>
                              <td className="p-2.5 text-center font-bold text-slate-600 dark:text-slate-300">
                                {line.UoM}
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  disabled={!line.selected}
                                  value={line.UnitPriceIDR}
                                  onChange={(e) => updateLine(idx, 'UnitPriceIDR', e.target.value)}
                                  placeholder="0"
                                  className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs font-bold text-blue-600 dark:text-blue-400 bg-slate-50 dark:bg-slate-800 outline-none focus:ring-1 focus:ring-yellow-400"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  disabled={!line.selected}
                                  value={line.UnitPriceUSD}
                                  onChange={(e) => updateLine(idx, 'UnitPriceUSD', e.target.value)}
                                  placeholder="0"
                                  className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-slate-50 dark:bg-slate-800 outline-none focus:ring-1 focus:ring-yellow-400"
                                />
                              </td>
                              <td className="p-2.5 text-right font-black text-slate-900 dark:text-white whitespace-nowrap">
                                {formatIdrPayment(line.TotalPriceIDR) || 'Rp 0'}
                              </td>
                              <td className="p-2">
                                <input
                                  type="text"
                                  disabled={!line.selected}
                                  value={line.Remark}
                                  onChange={(e) => updateLine(idx, 'Remark', e.target.value)}
                                  placeholder="Remark item..."
                                  className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-yellow-400"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-4 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              <i className="fa-solid fa-circle-info text-amber-500 mr-1.5"></i>
              No. MREQ akan otomatis tampil di form cetak Purchase Order.
            </div>
            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-bold hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!selectedRequestId || selectedLines.length === 0}
                className="px-6 py-2.5 rounded-2xl bg-amber-400 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-black text-xs sm:text-sm shadow-md shadow-amber-400/20 transition cursor-pointer flex items-center gap-2"
              >
                <i className="fa-solid fa-floppy-disk"></i>
                Simpan PO ({selectedLines.length} Item)
              </button>
            </div>
          </div>
        </form>
      </div>

      {isAttachmentsPopupOpen && (
        <AttachmentsModal
          title={`Lampiran ${poId || 'Purchase Order'}`}
          subtitle={selectedRequestId ? `Ref Request: ${selectedRequestId}` : 'Draft Purchase Order'}
          attachments={attachments}
          canEdit={true}
          onClose={() => setIsAttachmentsPopupOpen(false)}
          onUpdateAttachments={(next) => setAttachments(next)}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}
    </div>
  );
};
