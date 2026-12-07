import React, { useState, useEffect, useRef } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { AttachmentItem, RecordRow, TabName } from '../types';
import {
  getAttachmentFileMeta,
  isImageAttachment,
  processMultipleFileUploads,
} from '../utils/attachments';
import { AttachmentsModal } from './AttachmentsModal';
import { findMatchingItems } from '../utils/search';
import { extractRackFromQrText, groupItemsByRack } from '../utils/rackQr';
import { ISSUED_DEPARTMENTS } from '../utils/purchaseOrder';

interface QrScannerInputModalProps {
  activeTab: TabName;
  items: RecordRow[];
  onClose: () => void;
  onScanSuccess: (
    scannedItem: RecordRow,
    qty: number,
    deptOrSupplier: string,
    remark: string,
    attachment: string,
    attachmentName: string,
    attachments?: AttachmentItem[]
  ) => void;
}

export const QrScannerInputModal: React.FC<QrScannerInputModalProps> = ({
  activeTab,
  items,
  onClose,
  onScanSuccess
}) => {
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [qty, setQty] = useState<number>(1);
  const [deptOrSupplier, setDeptOrSupplier] = useState<string>('');
  const [remark, setRemark] = useState<string>('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [attachmentUploadError, setAttachmentUploadError] = useState<string | null>(null);
  const [isAttachmentsPopupOpen, setIsAttachmentsPopupOpen] = useState<boolean>(false);
  const [isScanning, setIsScanning] = useState<boolean>(true);
  const [manualCode, setManualCode] = useState<string>('');
  const [scannedMessage, setScannedMessage] = useState<string>('');
  const [scannedRackName, setScannedRackName] = useState<string | null>(null);

  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [cameraError, setCameraError] = useState<string>('');
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);

  const html5QrCodeRef = useRef<Html5Qrcode | null>(null);
  const qrRegionId = 'qr-input-scanner-region';

  // Default dept / supplier depending on activeTab
  useEffect(() => {
    if (activeTab === 'MaterialReceive') {
      setDeptOrSupplier('Baker Hughes Indonesia');
    } else {
      setDeptOrSupplier('Drilling');
    }
  }, [activeTab]);

  useEffect(() => {
    // Check available cameras
    Html5Qrcode.getCameras()
      .then((devices) => {
        if (devices && devices.length > 0) {
          setCameras(devices);
          setSelectedCameraId(devices[0].id);
        }
      })
      .catch((err) => {
        console.warn('Cannot enumerate camera devices:', err);
      });
  }, []);

  const stopCameraScanner = async () => {
    if (html5QrCodeRef.current) {
      try {
        if (html5QrCodeRef.current.isScanning) {
          await html5QrCodeRef.current.stop();
        }
        html5QrCodeRef.current.clear();
      } catch (e) {
        console.warn('Error stopping html5QrCode:', e);
      }
      html5QrCodeRef.current = null;
    }
    setIsCameraActive(false);
    setIsScanning(false);
  };

  const startCameraScanner = async (cameraIdOverride?: string) => {
    try {
      setCameraError('');
      if (html5QrCodeRef.current) {
        await stopCameraScanner();
      }

      const qrScanner = new Html5Qrcode(qrRegionId);
      html5QrCodeRef.current = qrScanner;

      let cameraConfig: any = { facingMode: 'environment' };
      if (cameraIdOverride) {
        cameraConfig = cameraIdOverride;
      } else if (selectedCameraId) {
        cameraConfig = selectedCameraId;
      }

      const scanConfig = {
        fps: 12,
        qrbox: { width: 220, height: 220 },
        aspectRatio: 1.333
      };

      const handleSuccess = (decodedText: string) => {
        handleCodeDetected(decodedText);
      };

      const handleFailure = () => {};

      try {
        await qrScanner.start(cameraConfig, scanConfig, handleSuccess, handleFailure);
        setIsCameraActive(true);
        setIsScanning(true);
      } catch (err1) {
        console.warn('Environment camera failed, trying front/user camera...', err1);
        try {
          await qrScanner.start({ facingMode: 'user' }, scanConfig, handleSuccess, handleFailure);
          setIsCameraActive(true);
          setIsScanning(true);
        } catch (err2) {
          console.warn('FacingMode camera failed, checking device list...', err2);
          const devices = await Html5Qrcode.getCameras();
          if (devices && devices.length > 0) {
            setCameras(devices);
            const fallbackId = devices[0].id;
            setSelectedCameraId(fallbackId);
            await qrScanner.start(fallbackId, scanConfig, handleSuccess, handleFailure);
            setIsCameraActive(true);
            setIsScanning(true);
          } else {
            throw new Error('Kamera tidak ditemukan atau akses ditolak oleh peramban/sistem.');
          }
        }
      }
    } catch (err: any) {
      console.error('Failed to start camera scanner:', err);
      setIsCameraActive(false);
      setIsScanning(false);
      setCameraError(err?.message || 'Gagal membuka kamera. Pastikan izin kamera telah diberikan.');
    }
  };

  useEffect(() => {
    if (isScanning) {
      startCameraScanner();
    } else {
      stopCameraScanner();
    }

    return () => {
      stopCameraScanner();
    };
  }, []);

  const handleCodeDetected = (scannedText: string) => {
    const cleaned = scannedText.trim();

    // Check if scanned QR is a Rack QR (?rack=... or RACK:...)
    const racks = groupItemsByRack(items);
    const detectedRack = extractRackFromQrText(cleaned, racks);
    if (detectedRack) {
      const rackGroup = racks.find(
        (r) => r.rackName.toLowerCase() === detectedRack.toLowerCase()
      );
      setScannedRackName(detectedRack);
      if (rackGroup && rackGroup.items.length > 0) {
        setScannedMessage(
          `QR Rak Terdeteksi: Rak ${detectedRack} (${rackGroup.items.length} barang) — silakan pilih barang di bawah`
        );
      } else {
        setScannedMessage(`QR Rak Terdeteksi: Rak ${detectedRack} (belum ada barang di rak ini)`);
      }
      return;
    }

    const itemIdCandidate = cleaned.includes('|') ? cleaned.split('|')[0].trim() : cleaned;

    const match = items.find(
      (item) =>
        String(item.ItemID).toLowerCase() === itemIdCandidate.toLowerCase() ||
        String(item.ItemID).toLowerCase() === cleaned.toLowerCase() ||
        String(item.ItemName).toLowerCase().includes(cleaned.toLowerCase())
    );

    if (match) {
      setScannedRackName(null);
      setSelectedItemId(match.ItemID);
      setScannedMessage(`QR Code Terdeteksi: ${match.ItemID} - ${match.ItemName}`);
    } else {
      setScannedMessage(`QR Scanned: "${cleaned}" (Item tidak ditemukan dalam database)`);
    }
  };

  const handleFileQrScan = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const tempScanner = new Html5Qrcode('qr-input-file-temp');
    tempScanner
      .scanFile(file, true)
      .then((decodedText) => {
        handleCodeDetected(decodedText);
      })
      .catch((err) => {
        alert('Tidak dapat membaca QR Code dari file foto. Pastikan QR code terlihat jelas.');
        console.error('QR file scan error:', err);
      });
  };

  const selectedItem = items.find(i => String(i.ItemID).toLowerCase() === String(selectedItemId).toLowerCase());

  const handleItemSelect = (item: RecordRow) => {
    setSelectedItemId(item.ItemID);
    setScannedMessage(`QR Code Selected: ${item.ItemID} - ${item.ItemName}`);
  };

  const matchingManualItems = manualCode.trim().length >= 2 ? findMatchingItems(items, manualCode, 8) : [];

  const handleManualSearch = (code: string) => {
    setManualCode(code);
    const exactMatch = items.find(i =>
      String(i.ItemID).toLowerCase() === code.trim().toLowerCase()
    );
    if (exactMatch) {
      setSelectedItemId(exactMatch.ItemID);
      setScannedMessage(`Pencarian Ditemukan: ${exactMatch.ItemID} - ${exactMatch.ItemName}`);
    } else if (code.trim().length >= 2) {
      const matches = findMatchingItems(items, code, 1);
      if (matches.length > 0) {
        setSelectedItemId(matches[0].ItemID);
        setScannedMessage(`Pencarian Ditemukan: ${matches[0].ItemID} - ${matches[0].ItemName}`);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) {
      alert('Pilih item terlebih dahulu melalui scan QR atau pencarian ID');
      return;
    }
    if (qty <= 0) {
      alert('Jumlah quantity harus lebih besar dari 0');
      return;
    }

    stopCameraScanner();
    onScanSuccess(
      selectedItem,
      qty,
      deptOrSupplier,
      remark,
      attachments[0]?.data || '',
      attachments[0]?.name || '',
      attachments
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
      <style>{`
        #qr-input-scanner-region video {
          width: 100% !important;
          height: 100% !important;
          max-height: 280px !important;
          object-fit: cover !important;
          border-radius: 0.75rem !important;
        }
        #qr-input-scanner-region {
          width: 100% !important;
          border: none !important;
        }
        #qr-input-scanner-region img {
          display: none !important;
        }
      `}</style>
      <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-100 my-8">
        
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex justify-between items-center">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-2xl bg-yellow-400 text-slate-900 flex items-center justify-center font-bold text-base shadow-xs">
              <i className="fa-solid fa-qrcode"></i>
            </div>
            <div>
              <h3 className="font-bold text-xs uppercase tracking-wider">
                Scan QR Code - {activeTab === 'MaterialReceive' ? 'Input Material Receive' : 'Input Material Issued'}
              </h3>
              <p className="text-[10px] text-yellow-400 font-semibold">
                Arahkan kamera ke label QR Code material untuk menginput data transaksi otomatis
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCameraScanner();
              onClose();
            }}
            className="text-slate-400 hover:text-white text-xl cursor-pointer px-2"
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Live Camera Scanner Box */}
          <div className="bg-slate-950 rounded-2xl p-3 text-white relative overflow-hidden flex flex-col items-center justify-center min-h-[260px] border-2 border-slate-800">
            <div id={qrRegionId} className="w-full h-full min-h-[220px]"></div>
            <div id="qr-input-file-temp" className="hidden"></div>

            {!isCameraActive && !cameraError && (
              <div className="p-6 text-center space-y-3 my-auto z-10">
                <div className="w-14 h-14 rounded-full bg-slate-800 border border-slate-700 text-yellow-400 flex items-center justify-center mx-auto text-2xl">
                  <i className="fa-solid fa-camera"></i>
                </div>
                <p className="text-xs text-slate-300 font-medium">
                  Klik tombol di bawah untuk mengaktifkan pemindai kamera
                </p>
                <button
                  type="button"
                  onClick={() => startCameraScanner()}
                  className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-black text-xs px-5 py-2.5 rounded-xl shadow-lg transition cursor-pointer inline-flex items-center gap-2"
                >
                  <i className="fa-solid fa-video"></i> Aktifkan Kamera Scanner
                </button>
              </div>
            )}

            {isCameraActive && (
              <div className="mt-2 flex items-center justify-between w-full px-2 z-10">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-full text-[10px] font-bold">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span> Live Camera Active
                </span>
                <button
                  type="button"
                  onClick={stopCameraScanner}
                  className="bg-rose-600/90 hover:bg-rose-700 text-white font-bold text-[11px] px-3 py-1 rounded-xl transition cursor-pointer shadow-md"
                >
                  <i className="fa-solid fa-stop mr-1"></i> Stop Kamera
                </button>
              </div>
            )}
          </div>

          {/* Camera Selector & Error Handling */}
          {cameraError && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs space-y-1">
              <p className="font-bold flex items-center gap-1.5 text-amber-800">
                <i className="fa-solid fa-triangle-exclamation text-amber-600"></i> Info Akses Kamera:
              </p>
              <p className="text-[11px] leading-relaxed">{cameraError}</p>
              <div className="pt-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => startCameraScanner()}
                  className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10px] rounded-lg cursor-pointer"
                >
                  Coba Lagi
                </button>
              </div>
            </div>
          )}

          {cameras.length > 1 && (
            <div className="flex items-center gap-2 text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-200">
              <label className="font-bold text-slate-700 shrink-0 flex items-center gap-1">
                <i className="fa-solid fa-camera-rotate text-yellow-600"></i> Pilih Kamera:
              </label>
              <select
                value={selectedCameraId}
                onChange={(e) => {
                  setSelectedCameraId(e.target.value);
                  startCameraScanner(e.target.value);
                }}
                className="w-full p-1.5 border border-slate-300 rounded-lg text-xs bg-white font-semibold text-slate-800 outline-none"
              >
                {cameras.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label || `Camera ${c.id}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Upload Foto QR Code & Scanned status badge */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1 border-t border-slate-100">
            <div>
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-xl border border-slate-200 cursor-pointer transition">
                <i className="fa-solid fa-file-image text-emerald-600"></i>
                <span>Upload Foto / Gambar QR Code</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileQrScan}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {scannedMessage && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-bold flex items-center gap-2">
              <i className="fa-solid fa-circle-check text-emerald-600 text-sm"></i>
              <span>{scannedMessage}</span>
            </div>
          )}

          {/* Scanned Rack Contents Quick Picker */}
          {scannedRackName && (() => {
            const rackItems = items.filter(
              (i) => String(i.Location || '').trim().toLowerCase() === scannedRackName.trim().toLowerCase()
            );
            return (
              <div className="p-3.5 bg-indigo-50 border border-indigo-200 rounded-2xl space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-indigo-900 flex items-center gap-1.5">
                    <i className="fa-solid fa-boxes-packing text-indigo-600"></i>
                    Daftar Barang di Rak {scannedRackName} ({rackItems.length} item)
                  </span>
                  <button
                    type="button"
                    onClick={() => setScannedRackName(null)}
                    className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                  >
                    Tutup Daftar Rak
                  </button>
                </div>
                {rackItems.length === 0 ? (
                  <p className="text-[11px] text-indigo-700 font-medium">
                    Tidak ada barang terdaftar di rak ini.
                  </p>
                ) : (
                  <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                    {rackItems.map((item, idx) => (
                      <button
                        key={`scanned-rack-item-${item.ItemID}-${idx}`}
                        type="button"
                        onClick={() => handleItemSelect(item)}
                        className={`w-full text-left px-3 py-2 rounded-xl text-xs transition flex items-center justify-between gap-2 cursor-pointer border ${
                          selectedItemId === item.ItemID
                            ? 'bg-yellow-400 text-slate-950 border-yellow-500 font-black'
                            : 'bg-white hover:bg-indigo-100/70 text-slate-800 border-indigo-100 font-semibold'
                        }`}
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-black text-blue-700 mr-2">{item.ItemID}</span>
                          <span>{item.ItemName}</span>
                        </div>
                        <span className="text-[10px] font-extrabold shrink-0">
                          {item.LastStock ?? 0} {item.UoM || 'Pcs'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Quick QR Code Preset Buttons for Testing */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              <i className="fa-solid fa-bolt text-yellow-500 mr-1"></i> Quick Test Item QR Scan:
            </label>
            <div className="flex flex-wrap gap-2">
              {items.slice(0, 5).map((item) => (
                <button
                  key={item.ItemID}
                  type="button"
                  onClick={() => handleItemSelect(item)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                    selectedItemId === item.ItemID
                      ? 'bg-yellow-400 text-slate-900 shadow-xs ring-2 ring-yellow-500/50'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  <i className="fa-solid fa-qrcode text-[10px] text-slate-500"></i>
                  <span>{item.ItemID}</span>
                  <span className="text-[10px] opacity-75 font-normal truncate max-w-[100px]">({item.ItemName})</span>
                </button>
              ))}
            </div>
          </div>

          {/* Manual Search & Item Selection */}
          <div className="space-y-1.5 relative">
            <label className="block text-xs font-extrabold text-slate-600 uppercase tracking-wide">
              Atau Cari Kode Item ID / Nama Item (ketik min. 2 karakter):
            </label>
            <div className="relative">
              <input
                type="text"
                value={manualCode}
                onChange={(e) => handleManualSearch(e.target.value)}
                placeholder="Ketik beberapa huruf/angka (misal: fil, 32.00, pump)..."
                className="w-full pl-9 pr-8 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 font-medium"
              />
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-3.5 text-slate-400 text-sm"></i>
              {manualCode && (
                <button
                  type="button"
                  onClick={() => setManualCode('')}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 px-1 text-sm cursor-pointer"
                  title="Clear search"
                >
                  &times;
                </button>
              )}
            </div>
            {manualCode.trim().length >= 2 && (
              <div className="border border-slate-200 rounded-xl bg-white shadow-md max-h-44 overflow-y-auto divide-y divide-slate-100">
                {matchingManualItems.length === 0 ? (
                  <div className="px-3 py-2.5 text-[11px] text-slate-400 font-medium">
                    Tidak ada item yang cocok dengan &quot;{manualCode}&quot;
                  </div>
                ) : (
                  matchingManualItems.map((item, idx) => (
                    <button
                      key={`qr-match-${item.ItemID}-${idx}`}
                      type="button"
                      onClick={() => {
                        handleItemSelect(item);
                        setManualCode(`${item.ItemID} - ${item.ItemName}`);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs hover:bg-yellow-50 transition flex items-center justify-between gap-2 cursor-pointer ${
                        selectedItemId === item.ItemID ? 'bg-yellow-50/80' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-black text-blue-700 mr-2">{item.ItemID}</span>
                        <span className="font-semibold text-slate-800 truncate">{item.ItemName}</span>
                      </div>
                      <span className="text-[10px] font-bold text-slate-500 shrink-0">
                        Stok: {item.LastStock || 0} {item.UoM || 'Pcs'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Selected Item Details Card */}
          {selectedItem && (
            <div className="p-4 bg-yellow-50/60 border border-yellow-200 rounded-2xl space-y-2">
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider bg-yellow-400 text-slate-900 px-2 py-0.5 rounded-md">
                    {selectedItem.ItemID}
                  </span>
                  <h4 className="font-bold text-sm text-slate-900 mt-1">{selectedItem.ItemName}</h4>
                </div>
                <div className="text-right text-xs">
                  <span className="text-slate-500 block text-[10px]">Lokasi: {selectedItem.Location || 'Gudang Utama'}</span>
                  <span className="font-black text-emerald-700">Stok: {selectedItem.LastStock || 0} {selectedItem.UoM || 'Pcs'}</span>
                </div>
              </div>
            </div>
          )}

          {/* Transaction Fields: Qty, Department/Supplier, Remark, Attachment */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-extrabold text-slate-600 uppercase tracking-wide mb-1.5">
                Jumlah Quantity ({selectedItem?.UoM || 'Pcs'})
              </label>
              <input
                type="number"
                min="1"
                value={qty}
                onChange={(e) => setQty(Number(e.target.value))}
                required
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-bold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-extrabold text-slate-600 uppercase tracking-wide mb-1.5">
                {activeTab === 'MaterialReceive' ? 'Pemasok / Supplier' : 'Departemen Peminta'}
              </label>
              {activeTab === 'MaterialIssued' ? (
                <select
                  value={(ISSUED_DEPARTMENTS as readonly string[]).includes(deptOrSupplier) ? deptOrSupplier : 'Drilling'}
                  onChange={(e) => setDeptOrSupplier(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-bold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 cursor-pointer"
                >
                  {ISSUED_DEPARTMENTS.map((dept) => (
                    <option key={dept} value={dept}>{dept}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={deptOrSupplier}
                  onChange={(e) => setDeptOrSupplier(e.target.value)}
                  required
                  placeholder={activeTab === 'MaterialReceive' ? 'Nama Supplier...' : 'Nama Departemen...'}
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50"
                />
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-extrabold text-slate-600 uppercase tracking-wide mb-1.5">
                Catatan / Keterangan
              </label>
              <input
                type="text"
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="contoh: Rig Silver City 20 Well Site A / Batch Pengiriman..."
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50"
              />
            </div>

            {/* Attachment Field */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-extrabold text-slate-600 uppercase tracking-wide mb-1.5">
                <i className="fa-solid fa-paperclip mr-1 text-slate-400"></i> Lampiran (Surat Jalan / Bukti • Bisa Pilih Banyak)
              </label>
              <div className="space-y-2">
                <input
                  type="file"
                  multiple
                  accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
                  id="qr-scan-attachment"
                  className="hidden"
                  onChange={(e) => {
                    const files = e.target.files;
                    if (files && files.length > 0) {
                      setAttachmentUploadError(null);
                      processMultipleFileUploads(files, (added, errors) => {
                        if (errors.length > 0) setAttachmentUploadError(errors[0]);
                        if (added.length > 0) {
                          setAttachments((prev) => [...prev, ...added]);
                        }
                      });
                      e.target.value = '';
                    }
                  }}
                />
                {attachments.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-2.5 rounded-xl text-xs font-bold text-emerald-800 dark:text-emerald-300 w-full">
                    <button
                      type="button"
                      onClick={() => setIsAttachmentsPopupOpen(true)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer hover:opacity-85 transition"
                      title="Klik untuk membuka semua lampiran"
                    >
                      {isImageAttachment(attachments[0]) ? (
                        <img
                          src={attachments[0].data}
                          alt={attachments[0].name}
                          className="w-9 h-9 object-cover rounded-lg border border-emerald-300 dark:border-emerald-700 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 flex items-center justify-center shrink-0">
                          <i className={`fa-solid ${getAttachmentFileMeta(attachments[0]).icon} text-emerald-600 text-sm`}></i>
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate max-w-[200px] text-slate-800 dark:text-slate-100 font-extrabold">
                          {attachments.length === 1
                            ? attachments[0].name
                            : `${attachments.length} File Lampiran`}
                        </p>
                        <p className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold">
                          Klik untuk lihat popup lampiran
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label
                        htmlFor="qr-scan-attachment"
                        className="text-[11px] bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 px-2.5 py-1.5 rounded-lg hover:bg-amber-200 cursor-pointer font-extrabold flex items-center gap-1"
                      >
                        <i className="fa-solid fa-plus text-[10px]"></i> Tambah
                      </label>
                      <button
                        type="button"
                        onClick={() => setIsAttachmentsPopupOpen(true)}
                        className="text-[11px] bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 px-2.5 py-1.5 rounded-lg hover:bg-indigo-200 cursor-pointer font-extrabold flex items-center gap-1"
                      >
                        <i className="fa-solid fa-folder-open text-[10px]"></i> Lihat ({attachments.length})
                      </button>
                    </div>
                  </div>
                ) : (
                  <label
                    htmlFor="qr-scan-attachment"
                    className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold cursor-pointer transition border border-slate-200 inline-flex items-center gap-2"
                  >
                    <i className="fa-solid fa-file-arrow-up"></i> Upload Surat Jalan / Bukti (Bisa Banyak File)
                  </label>
                )}
                {attachmentUploadError && (
                  <p className="text-[11px] font-bold text-rose-600 flex items-center gap-1.5">
                    <i className="fa-solid fa-circle-exclamation"></i>
                    <span>{attachmentUploadError}</span>
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex justify-end space-x-2.5 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                stopCameraScanner();
                onClose();
              }}
              className="px-5 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-sm font-bold hover:bg-slate-200 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!selectedItem}
              className="px-6 py-2.5 bg-yellow-400 text-slate-900 rounded-xl text-sm font-bold hover:bg-yellow-500 shadow-md shadow-yellow-400/20 transition cursor-pointer disabled:opacity-50 flex items-center gap-2"
            >
              <i className="fa-solid fa-circle-check"></i>
              Simpan Data Transaksi ({activeTab === 'MaterialReceive' ? 'Receive' : 'Issued'})
            </button>
          </div>
        </form>
      </div>

      {isAttachmentsPopupOpen && (
        <AttachmentsModal
          title={`Lampiran ${activeTab === 'MaterialReceive' ? 'Material Receive' : 'Material Issued'}`}
          subtitle={selectedItem ? `${selectedItem.ItemID} • ${selectedItem.ItemName}` : 'Draft QR Scanner'}
          attachments={attachments}
          canEdit={true}
          onClose={() => setIsAttachmentsPopupOpen(false)}
          onUpdateAttachments={(next) => setAttachments(next)}
          onError={(msg) => setAttachmentUploadError(msg)}
        />
      )}
    </div>
  );
};
