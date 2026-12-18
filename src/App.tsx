import React, { useState, useEffect } from 'react';
import {
  TabName,
  UserSession,
  AttachmentItem,
  RecordRow,
  ToastItem,
  CompanyHeader,
  DocHeader,
  RequestComment,
  UserNotification,
  TAB_SCHEMAS,
  AccessMode,
  EditableModule,
  DEFAULT_COLUMN_LABELS
} from './types';
import {
  importedItems,
  importedRequests,
  importedPOs,
  importedReceives,
  importedIssued,
  importedUsers
} from './data/spreadsheetImport';

import { LoginModal } from './components/LoginModal';
import { processFileUpload } from './utils/fileUpload';
import { processPriceUpdates, parseNumberValue, parseFlexiblePriceInput, DEFAULT_EXCHANGE_RATE, convertIdrToAud, formatAud } from './utils/currency';
import { matchesSearchQuery } from './utils/search';
import { calculateIssuedStockOnHand } from './utils/stock';
import {
  ISSUED_DEPARTMENTS,
  PO_PAYMENT_STATUSES,
  PoPaymentStatus,
  buildShipToHeaderFields,
  buildVendorHeaderFields,
  calculatePoFormTotals,
  calculatePoGrandTotalById,
  findShipDestinationByName,
  findSupplierByName,
  formatIdrPayment,
  normalizeIssuedDepartment,
  normalizePoStatus
} from './utils/purchaseOrder';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { SingleRecordModal } from './components/SingleRecordModal';
import { MultiRecordModal } from './components/MultiRecordModal';
import { CreatePoFromRequestModal } from './components/CreatePoFromRequestModal';
import { DocBlueprintModal } from './components/DocBlueprintModal';
import { CustomHeadersModal } from './components/CustomHeadersModal';
import { ItemDetailsModal } from './components/ItemDetailsModal';
import { QrCodeModal } from './components/QrCodeModal';
import { LightboxModal } from './components/LightboxModal';
import { QrScannerInputModal } from './components/QrScannerInputModal';
import { ReorderNotificationModal } from './components/ReorderNotificationModal';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { SpreadsheetSyncModal } from './components/SpreadsheetSyncModal';
import { ExportInventoryExcelModal } from './components/ExportInventoryExcelModal';
import { ExportDocumentsExcelModal } from './components/ExportDocumentsExcelModal';
import { DocumentExportType } from './utils/exportDocumentsExcel';
import { UserPermissionsModal } from './components/UserPermissionsModal';
import { RackQrModal, RackQrModalMode } from './components/RackQrModal';
import { RequestCommentsModal } from './components/RequestCommentsModal';
import { MentionNotificationsModal } from './components/MentionNotificationsModal';
import { AttachmentsModal } from './components/AttachmentsModal';
import {
  areAttachmentListsEqual,
  buildAttachmentFields,
  getAttachmentFileMeta,
  getRowAttachments,
  isImageAttachment,
  processMultipleFileUploads,
} from './utils/attachments';
import { formatCommentPreviewText, normalizeUsername } from './utils/mentions';
import { getExistingCategories } from './utils/categories';
import { CategoryCombobox } from './components/CategoryCombobox';
import {
  ALL_EDITABLE_MODULES,
  buildPermissionFields,
  canEditTab,
  canManageSuperAdmin,
  canManageUsers,
  getLatestSheetEditInfo,
  getPermissionSummary,
  isPrimarySuperAdmin,
  isSuperAdminRecord,
  isViewOnlyAccount,
  resolveUserPermissions
} from './utils/permissions';
import { migrateStoreData, repairCorruptedPoUsdPrices, LATEST_DATA_VERSION } from './utils/migrateStore';
import { db, doc, getDocFromServer, onSnapshot } from './lib/firebase';
import {
  saveChunkedFirestore,
  loadChunkedFirestore,
  fetchFullStoreFromFirestore,
  purgeLocalStorageDataset,
  isQuotaExceededError,
  isFirestoreQuotaExceeded,
  resetFirestoreQuotaFlag,
  checkFirestoreWritable,
  probeFirestoreRecovery,
  getNextFirestoreQuotaResetMs,
  FIRESTORE_DATABASE_UPGRADE_URL
} from './lib/chunkedFirestore';

const initialItems: RecordRow[] = importedItems as any[];
const initialRequests: RecordRow[] = importedRequests as any[];
const initialPOs: RecordRow[] = importedPOs as any[];
const initialReceives: RecordRow[] = importedReceives as any[];
const initialIssued: RecordRow[] = importedIssued as any[];
const initialUsers: RecordRow[] = (importedUsers && importedUsers.length > 0) ? (importedUsers as any[]).map(u => ({
  ...u,
  Email: u.Email || (u.Username === 'yudit061200' ? 'yudit061200@gmail.com' : `${String(u.Username || '').toLowerCase()}@silvercitydrilling.co.id`)
})) : [
  { _rowIndex: 2, Username: 'admin', Email: 'admin@silvercitydrilling.co.id', Password: '123', Role: 'Admin', Fullname: 'System Admin' },
  { _rowIndex: 3, Username: 'operator', Email: 'operator@silvercitydrilling.co.id', Password: '123', Role: 'Operator', Fullname: 'Rig Material Man' }
];

export const syncAttachmentsForTab = (tab: TabName, data: RecordRow[]): RecordRow[] => {
  const primaryKey = (TAB_SCHEMAS[tab] || [])[0];
  if (!primaryKey) return data;

  const attachMap = new Map<string, AttachmentItem[]>();
  data.forEach(row => {
    const pkVal = row[primaryKey] ? String(row[primaryKey]).trim().toLowerCase() : '';
    const rowAtts = getRowAttachments(row);
    if (pkVal && rowAtts.length > 0) {
      const existing = attachMap.get(pkVal);
      if (!existing || rowAtts.length >= existing.length) {
        attachMap.set(pkVal, rowAtts);
      }
    }
  });

  if (attachMap.size === 0) return data;

  return data.map(row => {
    const pkVal = row[primaryKey] ? String(row[primaryKey]).trim().toLowerCase() : '';
    if (pkVal && attachMap.has(pkVal)) {
      const match = attachMap.get(pkVal)!;
      const current = getRowAttachments(row);
      const needsSync =
        !areAttachmentListsEqual(current, match) ||
        !Array.isArray(row.Attachments) ||
        row.Attachment !== (match[0]?.data || '') ||
        row.AttachmentName !== (match[0]?.name || '');
      if (needsSync) {
        return {
          ...row,
          ...buildAttachmentFields(match)
        };
      }
    }
    return row;
  });
};

export const safeSetLocalStorage = (_key: string, _val: any) => {
  // Legacy stub kept for backward compatibility; all data persists directly to Firebase Firestore
};

export default function App() {
  const [currentUser, setCurrentUser] = useState<UserSession | null>(() => {
    try {
      localStorage.removeItem('silverCityERP_session');
      const saved = sessionStorage.getItem('silverCityERP_session');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('silverCityERP_theme');
      if (saved) return saved === 'dark';
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch { return false; }
  });

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('silverCityERP_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('silverCityERP_theme', 'light');
    }
  }, [isDarkMode]);

  const toggleDarkMode = () => {
    setIsDarkMode(prev => !prev);
  };

  const [activeTab, setActiveTab] = useState<TabName>('Dashboard');
  const [currentViewMode, setCurrentViewMode] = useState<'list' | 'report'>('list');

  // Primary data states initialized directly with defaults; Firestore is the single source of truth
  const [items, setItems] = useState<RecordRow[]>(initialItems);
  const [requests, setRequests] = useState<RecordRow[]>(initialRequests);
  const [purchaseOrders, setPurchaseOrders] = useState<RecordRow[]>(initialPOs);
  const [receives, setReceives] = useState<RecordRow[]>(initialReceives);
  const [issued, setIssued] = useState<RecordRow[]>(initialIssued);
  const [users, setUsers] = useState<RecordRow[]>(initialUsers);
  const [suppliers, setSuppliers] = useState<RecordRow[]>([]);
  const [shipDestinations, setShipDestinations] = useState<RecordRow[]>([]);
  const [requestComments, setRequestComments] = useState<RequestComment[]>([]);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [activeCommentRequestId, setActiveCommentRequestId] = useState<string | null>(null);
  const [isMentionNotifModalOpen, setIsMentionNotifModalOpen] = useState<boolean>(false);

  const [companyHeader, setCompanyHeader] = useState<CompanyHeader>({
    companyName: 'PT. SILVER CITY DRILLING',
    supportOffice: 'SUPPORT OFFICE :',
    addressLine1: 'Block R, Kl. Saraswati No. 9A Blok R, Cipete Utara,',
    addressLine2: 'Kec. Kebayoran Baru, Kota Jakarta Selatan, D.K.I Jakarta 12150',
    phone: '(+61) 8 8952 2966',
    email: 'jakartaoffice@silvercitydrilling.co.id',
    logoUrl: 'https://static.wixstatic.com/media/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png/v1/fill/w_357,h_100,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png'
  });

  const [savedDocHeaders, setSavedDocHeaders] = useState<Record<string, any>>({});
  const [customColHeaders, setCustomColHeaders] = useState<Record<string, string>>({});
  const [isFirebaseConnected, setIsFirebaseConnected] = useState<boolean>(false);
  const [isSavingToFirestore, setIsSavingToFirestore] = useState<boolean>(false);
  const [isFirestoreQuotaBlocked, setIsFirestoreQuotaBlocked] = useState<boolean>(() => isFirestoreQuotaExceeded());
  const [isReconnectingFirestore, setIsReconnectingFirestore] = useState<boolean>(false);
  const [isQuotaBannerDismissed, setIsQuotaBannerDismissed] = useState<boolean>(false);
  const [isExportExcelModalOpen, setIsExportExcelModalOpen] = useState<boolean>(false);
  const [docExportExcelModalType, setDocExportExcelModalType] = useState<DocumentExportType | null>(null);
  const [isCreatePoModalOpen, setIsCreatePoModalOpen] = useState<boolean>(false);
  const [attachmentViewerTarget, setAttachmentViewerTarget] = useState<{
    tab: TabName;
    primaryKey: string;
    primaryVal: string;
    row: RecordRow;
  } | null>(null);
  const tableTopScrollRef = React.useRef<HTMLDivElement | null>(null);
  const tableTopScrollSpacerRef = React.useRef<HTMLDivElement | null>(null);
  const tableBodyScrollRef = React.useRef<HTMLDivElement | null>(null);
  const tableElRef = React.useRef<HTMLTableElement | null>(null);
  const isSyncingTableScrollRef = React.useRef<boolean>(false);
  const [hasTableHorizontalOverflow, setHasTableHorizontalOverflow] = useState<boolean>(false);
  const [revealedPasswordRows, setRevealedPasswordRows] = useState<Record<string, boolean>>({});
  const [permissionEditingUser, setPermissionEditingUser] = useState<RecordRow | null>(null);
  const [urlRackParam, setUrlRackParam] = useState<string | null>(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('rack');
      return param && param.trim() ? param.trim() : null;
    } catch {
      return null;
    }
  });
  const [isRackQrModalOpen, setIsRackQrModalOpen] = useState<boolean>(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('rack');
      return Boolean(param && param.trim());
    } catch {
      return false;
    }
  });
  const [rackQrModalMode, setRackQrModalMode] = useState<RackQrModalMode>(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('rack');
      return param && param.trim() ? 'view' : 'print';
    } catch {
      return 'print';
    }
  });
  const [rackQrSelectedName, setRackQrSelectedName] = useState<string | null>(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('rack');
      return param && param.trim() ? param.trim() : null;
    } catch {
      return null;
    }
  });

  const clearRackQueryParam = () => {
    setUrlRackParam(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('rack')) {
        url.searchParams.delete('rack');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history errors
    }
  };

  const openRackQrModal = (mode: RackQrModalMode = 'print', rackName?: string | null) => {
    flushPendingSync();
    setRackQrModalMode(mode);
    setRackQrSelectedName(rackName ?? null);
    setIsRackQrModalOpen(true);
  };

  const closeRackQrModal = () => {
    setIsRackQrModalOpen(false);
    clearRackQueryParam();
  };

  const currentUserRecord = currentUser
    ? users.find(
        (u) =>
          String(u.Username ?? u.username ?? '').trim().toLowerCase() ===
          String(currentUser.username || '').trim().toLowerCase()
      ) || null
    : null;
  const activeUserPermissions = resolveUserPermissions(currentUserRecord, currentUser);
  const isCurrentUserSuperAdmin = canManageSuperAdmin(activeUserPermissions, currentUser?.username);
  const existingCategories = React.useMemo(() => getExistingCategories(items), [items]);
  const canAccessUsers = canManageUsers(activeUserPermissions, currentUser?.username);
  const isAccountViewOnly = isViewOnlyAccount(activeUserPermissions, currentUser?.username);
  const canEditCurrentTab = canEditTab(activeTab, activeUserPermissions, currentUser?.username);
  const canEditItemList = canEditTab('ItemList', activeUserPermissions, currentUser?.username);
  const canEditMaterialRequest = canEditTab('MaterialRequest', activeUserPermissions, currentUser?.username);

  const getEditorStamp = () => {
    const now = new Date();
    const editorName = currentUser
      ? (currentUser.fullname &&
         currentUser.fullname.trim() !== '' &&
         currentUser.fullname.trim().toLowerCase() !== currentUser.username.trim().toLowerCase()
          ? `${currentUser.fullname.trim()} (${currentUser.username})`
          : currentUser.username)
      : 'System';
    const formattedAt = now.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
    return {
      UpdatedBy: editorName,
      UpdatedAt: formattedAt,
      UpdatedAtISO: now.toISOString()
    };
  };

  const getColLabel = (col: string) =>
    customColHeaders[col] ||
    (activeTab === 'PurchaseOrder' && col === 'RequestID' ? 'No. MREQ' : DEFAULT_COLUMN_LABELS[col]) ||
    col;

  const isFirestoreHydratedRef = React.useRef<boolean>(false);
  const latestAppliedUpdatedRef = React.useRef<number>(0);
  const lastModifiedLocalTsRef = React.useRef<number>(0);
  const hasUnsavedChangesRef = React.useRef<boolean>(false);
  const pendingSyncCountRef = React.useRef<number>(0);
  const hasShownQuotaToastRef = React.useRef<boolean>(false);
  const syncQueueRef = React.useRef<Promise<boolean>>(Promise.resolve(true));
  const syncDebounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingOverrideStoreRef = React.useRef<any>(undefined);
  const toastSeqRef = React.useRef<number>(0);
  const clientSessionIdRef = React.useRef<string>(
    `cli_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
  );
  const writeSeqRef = React.useRef<number>(0);
  const lastOwnWriteIdRef = React.useRef<string>('');
  const lastRemoteWriteIdRef = React.useRef<string>('');
  const lastLocalServerWriteIdRef = React.useRef<string>('');
  const isRefreshingFirestoreRef = React.useRef<boolean>(false);
  const isReconnectingFirestoreRef = React.useRef<boolean>(false);
  const firestoreReconnectAttemptRef = React.useRef<number>(0);
  const lastAutoProbeAtRef = React.useRef<number>(0);
  const resubscribeFirestoreRef = React.useRef<(() => void) | null>(null);
  const hasPendingFirestoreUploadRef = React.useRef<boolean>(false);
  const LOCAL_BACKUP_KEY = 'sc_offline_sync_backup';

  const knownNotifIdsRef = React.useRef<Set<string>>(new Set());
  const hasInitializedNotifsRef = React.useRef<boolean>(false);

  const latestStoreRef = React.useRef({
    items,
    requests,
    purchaseOrders,
    receives,
    issued,
    users,
    suppliers,
    shipDestinations,
    requestComments,
    notifications,
    companyHeader,
    savedDocHeaders,
    customColHeaders
  });

  useEffect(() => {
    latestStoreRef.current = {
      items,
      requests,
      purchaseOrders,
      receives,
      issued,
      users,
      suppliers,
      shipDestinations,
      requestComments,
      notifications,
      companyHeader,
      savedDocHeaders,
      customColHeaders
    };
  }, [items, requests, purchaseOrders, receives, issued, users, suppliers, shipDestinations, requestComments, notifications, companyHeader, savedDocHeaders, customColHeaders]);

  // Purge any stale legacy localStorage ERP data on mount
  useEffect(() => {
    purgeLocalStorageDataset();
  }, []);

  const notifyFirestoreQuotaExceeded = () => {
    setIsFirestoreQuotaBlocked(true);
    if (!hasShownQuotaToastRef.current) {
      hasShownQuotaToastRef.current = true;
      showToast(
        'Kuota harian gratis Firestore habis (resource-exhausted). Data tetap tersimpan di server aplikasi dan akan terhubung ulang otomatis saat kuota reset.',
        'error'
      );
    }
  };

  const applyHydratedStore = (rawStore: any) => {
    if (!rawStore) return;
    const store = migrateStoreData(rawStore);
    const storeTs = Number(store.lastUpdated) || 0;
    if (storeTs > latestAppliedUpdatedRef.current) {
      latestAppliedUpdatedRef.current = storeTs;
    }

    if (Array.isArray(store.items)) {
      setItems(store.items);
      latestStoreRef.current.items = store.items;
    }
    if (Array.isArray(store.requests)) {
      setRequests(store.requests);
      latestStoreRef.current.requests = store.requests;
    }
    if (Array.isArray(store.pos)) {
      setPurchaseOrders(store.pos);
      latestStoreRef.current.purchaseOrders = store.pos;
    }
    if (Array.isArray(store.receives)) {
      setReceives(store.receives);
      latestStoreRef.current.receives = store.receives;
    }
    if (Array.isArray(store.issued)) {
      setIssued(store.issued);
      latestStoreRef.current.issued = store.issued;
    }
    if (Array.isArray(store.users)) {
      setUsers(store.users);
      latestStoreRef.current.users = store.users;
    }
    if (Array.isArray(store.suppliers)) {
      setSuppliers(store.suppliers);
      latestStoreRef.current.suppliers = store.suppliers;
    }
    if (Array.isArray(store.shipDestinations)) {
      setShipDestinations(store.shipDestinations);
      latestStoreRef.current.shipDestinations = store.shipDestinations;
    }
    if (Array.isArray(store.requestComments)) {
      setRequestComments(store.requestComments);
      latestStoreRef.current.requestComments = store.requestComments;
    }
    if (Array.isArray(store.notifications)) {
      setNotifications(store.notifications);
      latestStoreRef.current.notifications = store.notifications;
    }
    if (store.companyHeader) {
      setCompanyHeader(store.companyHeader);
      latestStoreRef.current.companyHeader = store.companyHeader;
    }
    if (store.savedDocHeaders) {
      setSavedDocHeaders(store.savedDocHeaders);
      latestStoreRef.current.savedDocHeaders = store.savedDocHeaders;
    }
    if (store.customColHeaders) {
      setCustomColHeaders(store.customColHeaders);
      latestStoreRef.current.customColHeaders = store.customColHeaders;
    }
    isFirestoreHydratedRef.current = true;
  };

  const saveOfflineBackup = (storeObj: any) => {
    try {
      localStorage.setItem(
        LOCAL_BACKUP_KEY,
        JSON.stringify({ lastUpdated: storeObj.lastUpdated || Date.now(), store: storeObj })
      );
    } catch {
      // Ignore storage quota errors
    }
  };

  const clearOfflineBackup = () => {
    try {
      localStorage.removeItem(LOCAL_BACKUP_KEY);
    } catch {
      // Ignore
    }
  };

  const hasPendingLocalSync = () =>
    Boolean(syncDebounceTimerRef.current) ||
    pendingSyncCountRef.current > 0 ||
    hasUnsavedChangesRef.current;

  const executeSyncNow = async (overrideStore?: any) => {
    pendingSyncCountRef.current += 1;
    setIsSavingToFirestore(true);

    // Build from latestStoreRef.current so rapid sequential edits never overwrite newer state
    const baseStore: any = {
      items: latestStoreRef.current.items,
      requests: latestStoreRef.current.requests,
      pos: latestStoreRef.current.purchaseOrders,
      receives: latestStoreRef.current.receives,
      issued: latestStoreRef.current.issued,
      users: latestStoreRef.current.users,
      suppliers: latestStoreRef.current.suppliers,
      shipDestinations: latestStoreRef.current.shipDestinations,
      requestComments: latestStoreRef.current.requestComments,
      notifications: latestStoreRef.current.notifications,
      companyHeader: latestStoreRef.current.companyHeader,
      savedDocHeaders: latestStoreRef.current.savedDocHeaders,
      customColHeaders: latestStoreRef.current.customColHeaders,
    };

    const newTs = Math.max(Date.now(), latestAppliedUpdatedRef.current + 1);
    latestAppliedUpdatedRef.current = newTs;
    writeSeqRef.current += 1;
    const writeId = `${clientSessionIdRef.current}:${writeSeqRef.current}`;
    lastOwnWriteIdRef.current = writeId;

    const storeObj = {
      items: overrideStore?.items !== undefined ? overrideStore.items : baseStore.items,
      requests: overrideStore?.requests !== undefined ? overrideStore.requests : baseStore.requests,
      pos: overrideStore?.pos !== undefined ? overrideStore.pos : baseStore.pos,
      receives: overrideStore?.receives !== undefined ? overrideStore.receives : baseStore.receives,
      issued: overrideStore?.issued !== undefined ? overrideStore.issued : baseStore.issued,
      users: overrideStore?.users !== undefined ? overrideStore.users : baseStore.users,
      suppliers: overrideStore?.suppliers !== undefined ? overrideStore.suppliers : baseStore.suppliers,
      shipDestinations: overrideStore?.shipDestinations !== undefined ? overrideStore.shipDestinations : baseStore.shipDestinations,
      requestComments: overrideStore?.requestComments !== undefined ? overrideStore.requestComments : baseStore.requestComments,
      notifications: overrideStore?.notifications !== undefined ? overrideStore.notifications : baseStore.notifications,
      companyHeader: overrideStore?.companyHeader || baseStore.companyHeader,
      savedDocHeaders: overrideStore?.savedDocHeaders || baseStore.savedDocHeaders,
      customColHeaders: overrideStore?.customColHeaders || baseStore.customColHeaders,
      dataVersion: LATEST_DATA_VERSION,
      clientWriteId: writeId,
      lastUpdated: newTs
    };

    // Always keep local backup up-to-date until Firestore confirms persistence
    saveOfflineBackup(storeObj);

    // Notify other open tabs on the same browser immediately
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel('silvercity_erp_sync');
        bc.postMessage({ type: 'SYNC_UPDATE', timestamp: newTs, clientWriteId: writeId, store: storeObj });
        bc.close();
      }
    } catch {
      // Ignore broadcast errors
    }

    // Run local server (/api/sync) and Firestore writes IN PARALLEL so Firestore never waits on /api/sync
    let localOk = false;
    const localSyncPromise = fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ store: storeObj })
    })
      .then((res) => {
        localOk = res.ok;
        return res.ok;
      })
      .catch(() => false);

    let firestoreOk = false;
    const firestoreSyncPromise = (async () => {
      try {
        await saveChunkedFirestore(storeObj);
        firestoreOk = true;
        isFirestoreHydratedRef.current = true;
        hasPendingFirestoreUploadRef.current = false;
        firestoreReconnectAttemptRef.current = 0;
        setIsFirebaseConnected(true);
        setIsFirestoreQuotaBlocked(false);
        hasShownQuotaToastRef.current = false;
        if (lastModifiedLocalTsRef.current <= newTs && !syncDebounceTimerRef.current) {
          hasUnsavedChangesRef.current = false;
          clearOfflineBackup();
        }
      } catch (e) {
        if (isQuotaExceededError(e)) {
          hasPendingFirestoreUploadRef.current = true;
          notifyFirestoreQuotaExceeded();
        } else {
          console.error('Direct Firestore write error:', e);
        }
      }
    })();

    try {
      await Promise.allSettled([localSyncPromise, firestoreSyncPromise]);
      if (!firestoreOk && !localOk) {
        showToast('Gagal menyimpan ke server dan Firebase. Data tersimpan di backup browser.', 'error');
      } else if (!firestoreOk && !isFirestoreQuotaExceeded()) {
        showToast('Data tersimpan lokal, namun gagal sinkron ke Firebase (perangkat lain belum menerima update). Silakan coba lagi.', 'error');
      }
      return firestoreOk;
    } finally {
      pendingSyncCountRef.current = Math.max(0, pendingSyncCountRef.current - 1);
      if (!syncDebounceTimerRef.current && pendingSyncCountRef.current === 0) {
        setIsSavingToFirestore(false);
      }
    }
  };

  const enqueueSyncExecution = (overrideStore?: any): Promise<boolean> => {
    const run = syncQueueRef.current.then(() => executeSyncNow(overrideStore));
    syncQueueRef.current = run.catch(() => false);
    return run;
  };

  const flushPendingSync = (): Promise<boolean> => {
    if (!syncDebounceTimerRef.current) {
      return syncQueueRef.current;
    }
    clearTimeout(syncDebounceTimerRef.current);
    syncDebounceTimerRef.current = null;
    const override = pendingOverrideStoreRef.current;
    pendingOverrideStoreRef.current = undefined;
    return enqueueSyncExecution(override);
  };

  const pushSyncToServer = (overrideStore?: any, options?: { debounceMs?: number }): Promise<boolean> => {
    if (syncDebounceTimerRef.current) {
      clearTimeout(syncDebounceTimerRef.current);
      syncDebounceTimerRef.current = null;
    }

    if (options?.debounceMs && options.debounceMs > 0) {
      setIsSavingToFirestore(true);
      pendingOverrideStoreRef.current = overrideStore;
      return new Promise((resolve) => {
        syncDebounceTimerRef.current = setTimeout(() => {
          syncDebounceTimerRef.current = null;
          const override = pendingOverrideStoreRef.current;
          pendingOverrideStoreRef.current = undefined;
          enqueueSyncExecution(override).then(resolve).catch(() => resolve(false));
        }, options.debounceMs);
      });
    }

    pendingOverrideStoreRef.current = undefined;
    return enqueueSyncExecution(overrideStore);
  };

  const attemptFirestoreReconnect = async (options?: { manual?: boolean; silent?: boolean }): Promise<boolean> => {
    const manual = Boolean(options?.manual);
    if (isReconnectingFirestoreRef.current) return false;
    if (!manual && Date.now() - lastAutoProbeAtRef.current < 45_000) {
      return false;
    }

    isReconnectingFirestoreRef.current = true;
    setIsReconnectingFirestore(true);
    lastAutoProbeAtRef.current = Date.now();

    try {
      if (manual) {
        resetFirestoreQuotaFlag();
      }
      const probe = await probeFirestoreRecovery(manual);
      if (!probe.writable) {
        if (probe.reason === 'resource-exhausted') {
          setIsFirestoreQuotaBlocked(true);
          firestoreReconnectAttemptRef.current += 1;
          if (manual) {
            showToast(
              'Kuota harian Firestore masih habis. Aplikasi akan otomatis menghubungkan ulang begitu kuota reset.',
              'error'
            );
          }
        } else if (manual) {
          showToast('Koneksi ke Firebase sedang terganggu. Mencoba ulang otomatis...', 'error');
        }
        return false;
      }

      // Firestore is writable again! Restore live connection & sync any queued local edits
      firestoreReconnectAttemptRef.current = 0;
      setIsFirestoreQuotaBlocked(false);
      setIsQuotaBannerDismissed(false);
      hasShownQuotaToastRef.current = false;
      setIsFirebaseConnected(true);

      // Re-attach the real-time onSnapshot listener (which stops after a quota error)
      resubscribeFirestoreRef.current?.();

      // Reconcile local changes vs remote Firestore data
      let remoteStore: any = null;
      try {
        remoteStore = await fetchFullStoreFromFirestore();
      } catch (fetchErr) {
        if (isQuotaExceededError(fetchErr)) {
          setIsFirestoreQuotaBlocked(true);
          return false;
        }
      }

      const remoteTs = Number(remoteStore?.lastUpdated) || 0;
      const localTs = latestAppliedUpdatedRef.current;

      if (hasPendingFirestoreUploadRef.current || hasUnsavedChangesRef.current || localTs > remoteTs) {
        const synced = await pushSyncToServer();
        if (synced) {
          hasPendingFirestoreUploadRef.current = false;
        }
      } else if (remoteStore && remoteTs > localTs && !hasPendingLocalSync()) {
        applyHydratedStore(remoteStore);
      }

      if (!options?.silent) {
        showToast(
          manual
            ? 'Firebase Firestore kembali terhubung & data tersinkron!'
            : 'Firebase Firestore terhubung kembali secara otomatis! Semua data telah disinkronkan.'
        );
      }
      return true;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        setIsFirestoreQuotaBlocked(true);
      }
      return false;
    } finally {
      isReconnectingFirestoreRef.current = false;
      setIsReconnectingFirestore(false);
    }
  };

  // Real-time Firebase Firestore + local server synchronization
  useEffect(() => {
    let isMounted = true;

    const loadInitialData = async () => {
      let backupStore: any = null;
      try {
        const rawBackup = localStorage.getItem(LOCAL_BACKUP_KEY);
        if (rawBackup) {
          const parsed = JSON.parse(rawBackup);
          if (parsed?.store && Array.isArray(parsed.store.items)) {
            backupStore = parsed.store;
          }
        }
      } catch {
        // Ignore
      }

      let localServerStore: any = null;
      try {
        const res = await fetch('/api/sync');
        if (res.ok) {
          const json = await res.json();
          if (json?.store && Array.isArray(json.store.items)) {
            localServerStore = json.store;
          }
        }
      } catch {
        // Ignore local server fetch errors
      }

      let firestoreStore: any = null;
      try {
        firestoreStore = await fetchFullStoreFromFirestore();
      } catch (err) {
        if (isQuotaExceededError(err)) {
          setIsFirestoreQuotaBlocked(true);
        } else {
          console.warn("Initial Firestore fetch notice:", err);
        }
      }

      if (!isMounted) return;

      const candidates: Array<{ source: 'firestore' | 'local' | 'backup'; store: any; ts: number }> = [];
      if (firestoreStore) candidates.push({ source: 'firestore', store: firestoreStore, ts: Number(firestoreStore.lastUpdated) || 0 });
      if (localServerStore) candidates.push({ source: 'local', store: localServerStore, ts: Number(localServerStore.lastUpdated) || 0 });
      if (backupStore) candidates.push({ source: 'backup', store: backupStore, ts: Number(backupStore.lastUpdated) || 0 });

      if (firestoreStore?.clientWriteId) {
        lastRemoteWriteIdRef.current = String(firestoreStore.clientWriteId);
      }
      if (localServerStore?.clientWriteId) {
        lastLocalServerWriteIdRef.current = String(localServerStore.clientWriteId);
      }

      candidates.sort((a, b) => b.ts - a.ts);
      const newest = candidates[0];
      const firestoreTs = Number(firestoreStore?.lastUpdated) || 0;

      if (newest) {
        const hydratedNewest = migrateStoreData(newest.store);
        applyHydratedStore(hydratedNewest);
        if (firestoreStore) setIsFirebaseConnected(true);

        if (newest.source === 'firestore') {
          hasUnsavedChangesRef.current = false;
          clearOfflineBackup();
        } else if (newest.ts > firestoreTs) {
          // Local backup or local server has edits newer than Firestore: push them up right away
          hasUnsavedChangesRef.current = true;
          hasPendingFirestoreUploadRef.current = true;
          lastModifiedLocalTsRef.current = newest.ts;
          pushSyncToServer(hydratedNewest);
        }

        const localTs = Number(localServerStore?.lastUpdated) || 0;
        if (newest.source !== 'local' && newest.ts > localTs) {
          fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ store: hydratedNewest })
          }).catch(() => {});
        }
      }

      const probe = await probeFirestoreRecovery(false);
      if (isMounted) {
        if (!probe.writable && probe.reason === 'resource-exhausted') {
          setIsFirestoreQuotaBlocked(true);
        } else if (probe.writable) {
          setIsFirestoreQuotaBlocked(false);
        }
      }
    };

    loadInitialData();

    // 2. Real-time Firestore snapshot listener (re-subscribable on automatic quota recovery)
    let unsubscribeFirestore: (() => void) | null = null;
    const attachFirestoreListener = () => {
      if (!isMounted) return;
      if (unsubscribeFirestore) {
        try {
          unsubscribeFirestore();
        } catch {
          // Ignore unsubscribe errors
        }
        unsubscribeFirestore = null;
      }
      unsubscribeFirestore = onSnapshot(doc(db, 'erp', 'main_store'), async (snapshot) => {
        if (!isMounted) return;
        setIsFirebaseConnected(true);

        const isFromCache = snapshot.metadata.fromCache;

        if (!snapshot.exists()) {
        if (isFromCache || isFirestoreQuotaExceeded()) return;
        try {
          const serverCheck = await getDocFromServer(doc(db, 'erp', 'main_store'));
          if (serverCheck.exists()) {
            const s = await loadChunkedFirestore(serverCheck.data());
            if (isMounted && s && !hasPendingLocalSync()) {
              const sTs = Number(s.lastUpdated) || 0;
              if (sTs > latestAppliedUpdatedRef.current) {
                applyHydratedStore(s);
              }
            }
            return;
          }
        } catch (checkErr) {
          console.warn("Firestore server check notice (skipping seed to protect data):", checkErr);
          return;
        }

        // Confirmed missing on Firestore server: seed initial store once (unless quota exceeded)
        if (isFirestoreQuotaExceeded()) return;
        const initialStoreObj = {
          items: latestStoreRef.current.items,
          requests: latestStoreRef.current.requests,
          pos: latestStoreRef.current.purchaseOrders,
          receives: latestStoreRef.current.receives,
          issued: latestStoreRef.current.issued,
          users: latestStoreRef.current.users,
          suppliers: latestStoreRef.current.suppliers,
          shipDestinations: latestStoreRef.current.shipDestinations,
          requestComments: latestStoreRef.current.requestComments,
          notifications: latestStoreRef.current.notifications,
          companyHeader: latestStoreRef.current.companyHeader,
          savedDocHeaders: latestStoreRef.current.savedDocHeaders,
          customColHeaders: latestStoreRef.current.customColHeaders,
          dataVersion: LATEST_DATA_VERSION,
          lastUpdated: Date.now()
        };
        try {
          await saveChunkedFirestore(initialStoreObj);
          isFirestoreHydratedRef.current = true;
        } catch (err) {
          if (isQuotaExceededError(err)) {
            notifyFirestoreQuotaExceeded();
          } else {
            console.warn("Error seeding initial Firestore store:", err);
          }
        }
        return;
      }

      if (snapshot.metadata.hasPendingWrites) {
        return;
      }
      if (snapshot.metadata.fromCache && isFirestoreHydratedRef.current) {
        return;
      }

      const rawData = snapshot.data();
      if (rawData) {
        const remoteWriteId = typeof rawData.clientWriteId === 'string' ? rawData.clientWriteId : '';
        if (remoteWriteId && remoteWriteId === lastOwnWriteIdRef.current) {
          return;
        }
        const rawTs = Number(rawData.lastUpdated) || 0;
        // Fast reject older snapshots before touching bucket docs
        if (hasPendingLocalSync() || rawTs < latestAppliedUpdatedRef.current) {
          return;
        }
        const s = await loadChunkedFirestore(rawData);
        if (isMounted && s && !hasPendingLocalSync()) {
          const sTs = Number(s.lastUpdated) || 0;
          const isNewRemoteWrite = Boolean(remoteWriteId && remoteWriteId !== lastRemoteWriteIdRef.current);
          if (sTs > latestAppliedUpdatedRef.current || (isNewRemoteWrite && sTs >= latestAppliedUpdatedRef.current)) {
            if (remoteWriteId) lastRemoteWriteIdRef.current = remoteWriteId;
            applyHydratedStore(s);
          }
        }
      }
    }, (error) => {
      if (isQuotaExceededError(error)) {
        notifyFirestoreQuotaExceeded();
      } else {
        console.warn("Firestore snapshot listener notice:", error);
      }
    });
    };

    resubscribeFirestoreRef.current = attachFirestoreListener;
    attachFirestoreListener();

    const refreshFromFirestore = async () => {
      if (!isMounted || isRefreshingFirestoreRef.current || hasPendingLocalSync()) return;
      isRefreshingFirestoreRef.current = true;
      try {
        const s = await fetchFullStoreFromFirestore();
        if (!isMounted || !s || hasPendingLocalSync()) return;
        setIsFirebaseConnected(true);
        const remoteWriteId = typeof s.clientWriteId === 'string' ? s.clientWriteId : '';
        if (remoteWriteId && remoteWriteId === lastOwnWriteIdRef.current) return;
        const sTs = Number(s.lastUpdated) || 0;
        const isNewRemoteWrite = Boolean(remoteWriteId && remoteWriteId !== lastRemoteWriteIdRef.current);
        if (sTs > latestAppliedUpdatedRef.current || (isNewRemoteWrite && sTs >= latestAppliedUpdatedRef.current)) {
          if (remoteWriteId) lastRemoteWriteIdRef.current = remoteWriteId;
          applyHydratedStore(s);
        }
      } catch (err) {
        if (isQuotaExceededError(err)) {
          notifyFirestoreQuotaExceeded();
        }
      } finally {
        isRefreshingFirestoreRef.current = false;
      }
    };

    const refreshFromLocalServer = async () => {
      if (!isMounted || hasPendingLocalSync()) return;
      try {
        const verRes = await fetch('/api/sync/version', { cache: 'no-store' });
        if (!verRes.ok) return;
        const ver = await verRes.json();
        const srvTs = Number(ver?.lastUpdated) || 0;
        const remoteWriteId = typeof ver?.clientWriteId === 'string' ? ver.clientWriteId : '';
        if (remoteWriteId && remoteWriteId === lastOwnWriteIdRef.current) return;
        const isNewRemoteWrite = Boolean(remoteWriteId && remoteWriteId !== lastLocalServerWriteIdRef.current);
        if (srvTs > latestAppliedUpdatedRef.current || (isNewRemoteWrite && srvTs >= latestAppliedUpdatedRef.current)) {
          const fullRes = await fetch('/api/sync', { cache: 'no-store' });
          if (!fullRes.ok || !isMounted || hasPendingLocalSync()) return;
          const json = await fullRes.json();
          if (json?.store && Array.isArray(json.store.items)) {
            if (remoteWriteId) lastLocalServerWriteIdRef.current = remoteWriteId;
            applyHydratedStore(json.store);
          }
        }
      } catch {
        // Ignore transient local server polling errors
      }
    };

    const refreshAllSources = () => {
      refreshFromFirestore();
      refreshFromLocalServer();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSync();
      } else if (document.visibilityState === 'visible') {
        refreshAllSources();
      }
    };

    const handleWindowFocus = () => {
      refreshAllSources();
    };

    const localPollInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshFromLocalServer();
      }
    }, 4000);

    let bcChannel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bcChannel = new BroadcastChannel('silvercity_erp_sync');
        bcChannel.onmessage = (ev) => {
          if (!isMounted || !ev?.data || ev.data.type !== 'SYNC_UPDATE') return;
          const remoteWriteId = typeof ev.data.clientWriteId === 'string' ? ev.data.clientWriteId : '';
          if (remoteWriteId && remoteWriteId === lastOwnWriteIdRef.current) return;
          const msgTs = Number(ev.data.timestamp ?? ev.data.store?.lastUpdated) || 0;
          if (ev.data.store && !hasPendingLocalSync() && msgTs >= latestAppliedUpdatedRef.current) {
            if (remoteWriteId) lastRemoteWriteIdRef.current = remoteWriteId;
            applyHydratedStore(ev.data.store);
          }
        };
      }
    } catch {
      // Ignore BroadcastChannel errors
    }

    const flushOnUnload = () => {
      const hadTimer = Boolean(syncDebounceTimerRef.current);
      if (syncDebounceTimerRef.current) {
        clearTimeout(syncDebounceTimerRef.current);
        syncDebounceTimerRef.current = null;
        pendingOverrideStoreRef.current = undefined;
      }
      if (hadTimer || hasUnsavedChangesRef.current || pendingSyncCountRef.current > 0) {
        const newTs = Math.max(Date.now(), latestAppliedUpdatedRef.current + 1);
        latestAppliedUpdatedRef.current = newTs;
        lastModifiedLocalTsRef.current = newTs;
        writeSeqRef.current += 1;
        const writeId = `${clientSessionIdRef.current}:${writeSeqRef.current}`;
        lastOwnWriteIdRef.current = writeId;
        const payload = {
          items: latestStoreRef.current.items,
          requests: latestStoreRef.current.requests,
          pos: latestStoreRef.current.purchaseOrders,
          receives: latestStoreRef.current.receives,
          issued: latestStoreRef.current.issued,
          users: latestStoreRef.current.users,
          suppliers: latestStoreRef.current.suppliers,
          shipDestinations: latestStoreRef.current.shipDestinations,
          requestComments: latestStoreRef.current.requestComments,
          notifications: latestStoreRef.current.notifications,
          companyHeader: latestStoreRef.current.companyHeader,
          savedDocHeaders: latestStoreRef.current.savedDocHeaders,
          customColHeaders: latestStoreRef.current.customColHeaders,
          dataVersion: LATEST_DATA_VERSION,
          clientWriteId: writeId,
          lastUpdated: newTs
        };
        saveOfflineBackup(payload);
        try {
          saveChunkedFirestore(payload, { keepalive: true }).catch(() => {});
        } catch {
          // Ignore unload Firestore errors
        }
        try {
          // Full store JSON exceeds 64KB keepalive limit, so omit keepalive here to avoid silent browser rejection
          fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ store: payload })
          }).catch(() => {});
        } catch {
          // Ignore unload network errors
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('online', handleWindowFocus);
    window.addEventListener('pagehide', flushOnUnload);
    window.addEventListener('beforeunload', flushOnUnload);

    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('online', handleWindowFocus);
      window.removeEventListener('pagehide', flushOnUnload);
      window.removeEventListener('beforeunload', flushOnUnload);
      clearInterval(localPollInterval);
      if (bcChannel) {
        try { bcChannel.close(); } catch {}
      }
      if (syncDebounceTimerRef.current) {
        clearTimeout(syncDebounceTimerRef.current);
      }
      resubscribeFirestoreRef.current = null;
      if (unsubscribeFirestore) {
        try {
          unsubscribeFirestore();
        } catch {
          // Ignore unsubscribe errors
        }
      }
    };
  }, []);

  // Automatic Firestore reconnection when daily quota is exhausted (progressive backoff + Pacific midnight reset + tab/online wake)
  useEffect(() => {
    if (!isFirestoreQuotaBlocked) return;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const BACKOFF_STEPS_MS = [60_000, 120_000, 180_000, 300_000];

    const scheduleNextRetry = () => {
      if (cancelled) return;
      const attemptIdx = Math.min(firestoreReconnectAttemptRef.current, BACKOFF_STEPS_MS.length - 1);
      const backoffMs = BACKOFF_STEPS_MS[attemptIdx];
      const msUntilQuotaReset = Math.max(5_000, getNextFirestoreQuotaResetMs() - Date.now() + 5_000);
      const delayMs = Math.min(backoffMs, msUntilQuotaReset);

      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(async () => {
        if (cancelled) return;
        const ok = await attemptFirestoreReconnect({ manual: false });
        if (!ok && !cancelled) {
          scheduleNextRetry();
        }
      }, delayMs);
    };

    const handleWakeReconnect = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') return;
      attemptFirestoreReconnect({ manual: false }).then((ok) => {
        if (!ok && !cancelled) {
          scheduleNextRetry();
        }
      });
    };

    scheduleNextRetry();
    window.addEventListener('online', handleWakeReconnect);
    window.addEventListener('focus', handleWakeReconnect);
    document.addEventListener('visibilitychange', handleWakeReconnect);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener('online', handleWakeReconnect);
      window.removeEventListener('focus', handleWakeReconnect);
      document.removeEventListener('visibilitychange', handleWakeReconnect);
    };
  }, [isFirestoreQuotaBlocked]);

  const [filterColumn, setFilterColumn] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [sortCol, setSortCol] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Always start from largest to smallest whenever opening or switching a tab
  useEffect(() => {
    const pk = (TAB_SCHEMAS[activeTab] || [])[0] || '';
    setSortCol(pk);
    setSortDir('desc');
    setCurrentPage(1);
  }, [activeTab]);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [isSingleModalOpen, setIsSingleModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<RecordRow | null>(null);
  const [editingRowIndex, setEditingRowIndex] = useState<number | null>(null);
  const [editingOriginalRecord, setEditingOriginalRecord] = useState<RecordRow | null>(null);
  const [editingOriginalPrimaryKey, setEditingOriginalPrimaryKey] = useState<string>('');

  const [isMultiModalOpen, setIsMultiModalOpen] = useState(false);
  const [multiRows, setMultiRows] = useState<RecordRow[]>([]);

  // Interactive Delete & Batch Selection States
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [recordToDelete, setRecordToDelete] = useState<RecordRow | null>(null);
  const [deleteRowIndex, setDeleteRowIndex] = useState<number | null>(null);
  const [isBatchDelete, setIsBatchDelete] = useState(false);
  const [selectedRowIndices, setSelectedRowIndices] = useState<number[]>([]);

  // Spreadsheet Sync Modal State
  const [isSpreadsheetModalOpen, setIsSpreadsheetModalOpen] = useState(false);

  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printDocId, setPrintDocId] = useState('');
  const printDocIdRef = React.useRef('');
  const [printDocHeader, setPrintDocHeader] = useState<DocHeader>({});
  const [printDocItems, setPrintDocItems] = useState<RecordRow[]>([]);

  const [isItemDetailsModalOpen, setIsItemDetailsModalOpen] = useState(false);
  const [viewingItem, setViewingItem] = useState<RecordRow | null>(null);
  const [editingOriginalItemId, setEditingOriginalItemId] = useState<string>('');
  const [isEditingInDetails, setIsEditingInDetails] = useState(false);

  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [qrItem, setQrItem] = useState<RecordRow | null>(null);
  const [qrCopies, setQrCopies] = useState<number>(6);

  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState('');
  const [lightboxCaption, setLightboxCaption] = useState('');

  const [isQrScannerInputOpen, setIsQrScannerInputOpen] = useState(false);
  const [qrScanTargetRowIndex, setQrScanTargetRowIndex] = useState<number | null>(null);

  const [isColHeaderModalOpen, setIsColHeaderModalOpen] = useState(false);
  const [editingColHeaders, setEditingColHeaders] = useState<Record<string, string>>({});
  const [isHeaderEditMode, setIsHeaderEditMode] = useState(true);
  const [isReorderModalOpen, setIsReorderModalOpen] = useState(false);

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('sc_sidebar_width');
      return saved ? parseInt(saved, 10) : 288;
    } catch { return 288; }
  });

  useEffect(() => { safeSetLocalStorage('sc_sidebar_width', sidebarWidth.toString()); }, [sidebarWidth]);
  useEffect(() => { safeSetLocalStorage('sc_company_header', companyHeader); }, [companyHeader]);
  useEffect(() => { safeSetLocalStorage('sc_doc_headers', savedDocHeaders); }, [savedDocHeaders]);
  useEffect(() => { safeSetLocalStorage('sc_custom_col_headers', customColHeaders); }, [customColHeaders]);
  useEffect(() => { setSelectedRowIndices([]); }, [activeTab, searchTerm, filterColumn, sortCol, sortDir]);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    toastSeqRef.current += 1;
    const id = Date.now() * 1000 + (toastSeqRef.current % 1000);
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3000);
  };

  const handleSignUpUser = async (newUser: RecordRow): Promise<boolean> => {
    const targetEmail = String(newUser.Email || '').trim().toLowerCase();
    const targetUsername = String(newUser.Username || '').trim().toLowerCase();

    const exists = users.some(u => {
      const uEmail = String(u.Email ?? u.email ?? '').trim().toLowerCase();
      const uName = String(u.Username ?? u.username ?? '').trim().toLowerCase();
      return (targetEmail !== '' && uEmail === targetEmail) || (targetUsername !== '' && uName === targetUsername);
    });

    if (exists) {
      showToast('Username or Email is already registered in the database!', 'error');
      return false;
    }

    const maxRowIndex = users.reduce((max, u) => Math.max(max, u._rowIndex || 0), 1);
    const now = new Date();
    const createdUser: RecordRow = {
      ...newUser,
      _rowIndex: maxRowIndex + 1,
      UpdatedBy: newUser.UpdatedBy || 'Self-Registered',
      UpdatedAt: now.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }),
      UpdatedAtISO: now.toISOString()
    };

    const updatedUsers = [...users, createdUser];
    setUsers(updatedUsers);
    latestStoreRef.current.users = updatedUsers;
    await pushSyncToServer({ users: updatedUsers });
    return true;
  };

  const requireEditPermission = (tabToCheck: TabName = activeTab): boolean => {
    if (!canEditTab(tabToCheck, activeUserPermissions, currentUser?.username)) {
      const tabLabel = tabToCheck.replace(/([A-Z])/g, ' $1').trim();
      showToast(`Akses dibatasi: Akun Anda hanya memiliki izin lihat pada modul ${tabLabel}.`, 'error');
      return false;
    }
    return true;
  };

  const handleSaveUserPermissions = (
    targetRow: RecordRow,
    mode: AccessMode,
    editableTabs: EditableModule[]
  ) => {
    if (!requireEditPermission('Users')) return;
    const currentUsers = [...latestStoreRef.current.users];
    let targetIdx = currentUsers.indexOf(targetRow);
    if (targetIdx < 0) {
      const targetName = String(targetRow.Username ?? targetRow.username ?? '').trim().toLowerCase();
      targetIdx = currentUsers.findIndex(
        (u) => String(u.Username ?? u.username ?? '').trim().toLowerCase() === targetName
      );
    }
    if (targetIdx < 0) {
      setPermissionEditingUser(null);
      return;
    }

    const targetUser = currentUsers[targetIdx];
    const targetUsername = String(targetUser.Username ?? targetUser.username ?? '');
    const targetIsPrimary = isPrimarySuperAdmin(targetUsername);
    const targetWasSuper = isSuperAdminRecord(targetUser);

    if (!targetIsPrimary && (mode === 'super_admin' || targetWasSuper) && !isCurrentUserSuperAdmin) {
      showToast('Hanya Super Admin yang dapat menambahkan atau mengubah akun Super Admin.', 'error');
      setPermissionEditingUser(null);
      return;
    }

    const effectiveFields = targetIsPrimary
      ? buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES])
      : buildPermissionFields(mode, editableTabs);

    const updatedRole =
      !targetIsPrimary &&
      mode !== 'super_admin' &&
      String(targetUser.Role || '').trim().toLowerCase() === 'super admin'
        ? (mode === 'view_only' ? 'Viewer' : 'Admin')
        : targetUser.Role;

    currentUsers[targetIdx] = {
      ...targetUser,
      Role: updatedRole,
      ...effectiveFields,
      ...getEditorStamp()
    };

    updateDataForTab('Users', currentUsers);
    setPermissionEditingUser(null);
    showToast(`Izin akun "${targetUsername || 'User'}" berhasil diperbarui!`);
  };

  const handleLoginSuccess = (userObj: UserSession) => {
    setCurrentUser(userObj);
    sessionStorage.setItem('silverCityERP_session', JSON.stringify(userObj));
    showToast(`Welcome back, ${userObj.fullname || userObj.username}!`);
  };

  const handleLogout = () => {
    flushPendingSync();
    setCurrentUser(null);
    sessionStorage.removeItem('silverCityERP_session');
    localStorage.removeItem('silverCityERP_session');
    showToast('Logged out successfully.');
  };

  const getRawDataForTab = (tab: TabName): RecordRow[] => {
    switch (tab) {
      case 'ItemList': return items;
      case 'MaterialRequest': return requests;
      case 'PurchaseOrder': return purchaseOrders;
      case 'MaterialReceive': return receives;
      case 'MaterialIssued': return issued;
      case 'Suppliers': return suppliers;
      case 'ShipDestinations': return shipDestinations;
      case 'Users': return users;
      case 'Inventory': {
        return items.map(item => {
          const rawId = item.ItemID;
          const normItemId = String(rawId || '').trim().toLowerCase();
          
          const stockIn = parseNumberValue(item.BaseStockIn) + receives
            .filter(r => String(r.ItemID || '').trim().toLowerCase() === normItemId)
            .reduce((acc, curr) => acc + parseNumberValue(curr.Qty), 0);
            
          const stockOut = parseNumberValue(item.BaseStockOut) + issued
            .filter(i => String(i.ItemID || '').trim().toLowerCase() === normItemId)
            .reduce((acc, curr) => acc + parseNumberValue(curr.Qty), 0);
            
          const lastStock = parseNumberValue(item.LastStock ?? item.CurrentStock ?? item.Stock ?? item.Qty);
          const currentStock = lastStock + stockIn - stockOut;
          const minStock = parseNumberValue(item.MinStock);
          const status = currentStock <= minStock ? 'Need Order' : 'In Stock';
          
          let priceUSD = parseNumberValue(item.UnitPriceUSD);
          let priceIDR = parseNumberValue(item.UnitPriceIDR);
          
          if (priceUSD === 0 && priceIDR > 0) {
            priceUSD = parseFloat((priceIDR / DEFAULT_EXCHANGE_RATE).toFixed(2));
          } else if (priceIDR === 0 && priceUSD > 0) {
            priceIDR = Math.round(priceUSD * DEFAULT_EXCHANGE_RATE);
          }

          return {
            ...item,
            LastStock: lastStock,
            StockIn: stockIn,
            StockOut: stockOut,
            CurrentStock: currentStock,
            MinStock: minStock,
            Status: status,
            UnitPriceUSD: priceUSD,
            UnitPriceIDR: priceIDR,
            TotalPriceUSD: (currentStock * priceUSD).toFixed(2),
            TotalPriceAUD: convertIdrToAud(currentStock * priceIDR).toFixed(2),
            TotalPriceIDR: (currentStock * priceIDR).toFixed(0)
          };
        });
      }
      default: return [];
    }
  };

  const getLatestArrayForTab = (tab: TabName): RecordRow[] => {
    switch (tab) {
      case 'ItemList':
      case 'Inventory':
        return latestStoreRef.current.items;
      case 'MaterialRequest':
        return latestStoreRef.current.requests;
      case 'PurchaseOrder':
        return latestStoreRef.current.purchaseOrders;
      case 'MaterialReceive':
        return latestStoreRef.current.receives;
      case 'MaterialIssued':
        return latestStoreRef.current.issued;
      case 'Suppliers':
        return latestStoreRef.current.suppliers;
      case 'ShipDestinations':
        return latestStoreRef.current.shipDestinations;
      case 'Users':
        return latestStoreRef.current.users;
      default:
        return [];
    }
  };

  const updateDataForTab = (
    tab: TabName,
    updated: RecordRow[],
    syncOptions?: { debounceMs?: number }
  ) => {
    let newItems = latestStoreRef.current.items;
    let newRequests = latestStoreRef.current.requests;
    let newPOs = latestStoreRef.current.purchaseOrders;
    let newReceives = latestStoreRef.current.receives;
    let newIssued = latestStoreRef.current.issued;
    let newUsers = latestStoreRef.current.users;
    let newSuppliers = latestStoreRef.current.suppliers;
    let newShipDestinations = latestStoreRef.current.shipDestinations;

    switch (tab) {
      case 'ItemList':
      case 'Inventory':
        newItems = updated;
        setItems(updated);
        break;
      case 'MaterialRequest':
        newRequests = updated;
        setRequests(updated);
        break;
      case 'PurchaseOrder':
        newPOs = updated;
        setPurchaseOrders(updated);
        break;
      case 'MaterialReceive':
        newReceives = updated;
        setReceives(updated);
        break;
      case 'MaterialIssued':
        newIssued = updated;
        setIssued(updated);
        break;
      case 'Suppliers':
        newSuppliers = updated;
        setSuppliers(updated);
        break;
      case 'ShipDestinations':
        newShipDestinations = updated;
        setShipDestinations(updated);
        break;
      case 'Users':
        newUsers = updated;
        setUsers(updated);
        break;
      default:
        break;
    }

    latestStoreRef.current = {
      ...latestStoreRef.current,
      items: newItems,
      requests: newRequests,
      purchaseOrders: newPOs,
      receives: newReceives,
      issued: newIssued,
      users: newUsers,
      suppliers: newSuppliers,
      shipDestinations: newShipDestinations
    };

    const immediateTs = Math.max(Date.now(), latestAppliedUpdatedRef.current + 1);
    latestAppliedUpdatedRef.current = immediateTs;
    lastModifiedLocalTsRef.current = immediateTs;
    hasUnsavedChangesRef.current = true;
    saveOfflineBackup({
      items: newItems,
      requests: newRequests,
      pos: newPOs,
      receives: newReceives,
      issued: newIssued,
      users: newUsers,
      suppliers: newSuppliers,
      shipDestinations: newShipDestinations,
      requestComments: latestStoreRef.current.requestComments,
      notifications: latestStoreRef.current.notifications,
      companyHeader: latestStoreRef.current.companyHeader,
      savedDocHeaders: latestStoreRef.current.savedDocHeaders,
      customColHeaders: latestStoreRef.current.customColHeaders,
      dataVersion: LATEST_DATA_VERSION,
      lastUpdated: immediateTs
    });

    pushSyncToServer(
      {
        items: newItems,
        requests: newRequests,
        pos: newPOs,
        receives: newReceives,
        issued: newIssued,
        users: newUsers,
        suppliers: newSuppliers,
        shipDestinations: newShipDestinations
      },
      syncOptions
    );
  };

  const getDisplayColumns = (): string[] => {
    const original = TAB_SCHEMAS[activeTab] || [];
    if (
      currentViewMode === 'report' ||
      activeTab === 'Users' ||
      activeTab === 'Suppliers' ||
      activeTab === 'ShipDestinations'
    ) {
      return original;
    }
    if (activeTab === 'ItemList') return ['ItemID', 'ItemName', 'Category', 'Location', 'Photo', 'UpdatedBy'];
    if (activeTab === 'Inventory') return ['ItemID', 'ItemName', 'UoM', 'LastStock', 'StockIn', 'StockOut', 'CurrentStock', 'Status', 'Location', 'UpdatedBy'];
    
    if (['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab)) {
      const primary = original[0];
      const cols = [primary];
      if (original.includes('RequestID') && primary !== 'RequestID') cols.push('RequestID');
      if (original.includes('Date')) cols.push('Date');
      if (original.includes('ItemID')) cols.push('ItemID');
      if (original.includes('ItemName')) cols.push('ItemName');
      if (original.includes('Qty')) cols.push('Qty');
      if (original.includes('UoM')) cols.push('UoM');
      if (original.includes('Supplier')) cols.push('Supplier');
      if (original.includes('PlaceOfDelivery')) cols.push('PlaceOfDelivery');
      if (original.includes('Department')) cols.push('Department');
      if (original.includes('Status')) cols.push('Status');
      if (original.includes('Payment')) cols.push('Payment');
      if (original.includes('Priority')) cols.push('Priority');
      if (original.includes('Remark')) cols.push('Remark');
      if (original.includes('Attachment')) cols.push('Attachment');
      if (original.includes('UpdatedBy')) cols.push('UpdatedBy');
      return Array.from(new Set(cols.filter(c => original.includes(c))));
    }

    const primary = original[0] || 'ID';
    const cols = [primary];
    if (original.includes('Date')) cols.push('Date');
    if (original.includes('Status')) cols.push('Status');
    if (original.includes('Priority')) cols.push('Priority');
    if (original.includes('Remark')) cols.push('Remark');
    if (original.includes('Attachment')) cols.push('Attachment');
    if (original.includes('UpdatedBy')) cols.push('UpdatedBy');
    return Array.from(new Set(cols));
  };

  const rawData = getRawDataForTab(activeTab);
  
  const filteredData = rawData.filter(row => {
    if (!searchTerm.trim()) return true;
    const allSchemaCols = TAB_SCHEMAS[activeTab] || getDisplayColumns();
    const colsToSearch = filterColumn === 'all' ? allSchemaCols : [filterColumn];
    return matchesSearchQuery(row, searchTerm, colsToSearch);
  });

  if (sortCol) {
    filteredData.sort((a, b) => {
      const rawA = a[sortCol] !== undefined && a[sortCol] !== null ? a[sortCol] : '';
      const rawB = b[sortCol] !== undefined && b[sortCol] !== null ? b[sortCol] : '';
      const strA = String(rawA).trim();
      const strB = String(rawB).trim();
      const numA = Number(strA);
      const numB = Number(strB);

      let cmp = 0;
      if (strA !== '' && strB !== '' && !isNaN(numA) && !isNaN(numB)) {
        cmp = numA < numB ? -1 : numA > numB ? 1 : 0;
      } else {
        cmp = strA.localeCompare(strB, undefined, { numeric: true, sensitivity: 'base' });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }

  const totalEntries = filteredData.length;
  const maxPages = Math.ceil(totalEntries / rowsPerPage) || 1;
  const startIdx = (currentPage - 1) * rowsPerPage;
  const pageData = filteredData.slice(startIdx, startIdx + rowsPerPage);

  const isDocumentReportTab =
    currentViewMode === 'report' &&
    ['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab);

  const reportDocIds: string[] = [];
  if (isDocumentReportTab) {
    const pk = (TAB_SCHEMAS[activeTab] || [])[0];
    const seenIds = new Set<string>();
    filteredData.forEach((row) => {
      const rawId = String(row[pk] ?? '').trim();
      if (!rawId) return;
      const norm = rawId.toLowerCase();
      if (!seenIds.has(norm)) {
        seenIds.add(norm);
        reportDocIds.push(rawId);
      }
    });
  }
  const reportTotalDocs = reportDocIds.length;
  const reportRowsPerPage = Math.max(rowsPerPage, 20);
  const reportMaxPages = Math.ceil(reportTotalDocs / reportRowsPerPage) || 1;
  const reportStartIdx = (currentPage - 1) * reportRowsPerPage;
  const reportPageDocIds = reportDocIds.slice(reportStartIdx, reportStartIdx + reportRowsPerPage);

  useEffect(() => {
    const bodyEl = tableBodyScrollRef.current;
    const topEl = tableTopScrollRef.current;
    const spacerEl = tableTopScrollSpacerRef.current;
    const tblEl = tableElRef.current;
    if (!bodyEl || !topEl || !spacerEl) return;

    const updateTopScrollbar = () => {
      const maxScroll = Math.max(0, bodyEl.scrollWidth - bodyEl.clientWidth);
      const overflow = maxScroll > 2;
      setHasTableHorizontalOverflow(overflow);
      if (overflow) {
        const topWidth = topEl.clientWidth || bodyEl.clientWidth;
        spacerEl.style.width = `${topWidth + maxScroll}px`;
      } else {
        spacerEl.style.width = '0px';
      }
    };

    updateTopScrollbar();
    const rafId = window.requestAnimationFrame(updateTopScrollbar);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateTopScrollbar);
      observer.observe(bodyEl);
      if (tblEl) observer.observe(tblEl);
      observer.observe(topEl);
    }
    window.addEventListener('resize', updateTopScrollbar);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', updateTopScrollbar);
    };
  }, [activeTab, currentViewMode, pageData.length, rowsPerPage, customColHeaders]);

  useEffect(() => {
    if (tableBodyScrollRef.current) {
      tableBodyScrollRef.current.scrollTop = 0;
      tableBodyScrollRef.current.scrollLeft = 0;
    }
    if (tableTopScrollRef.current) {
      tableTopScrollRef.current.scrollLeft = 0;
    }
  }, [activeTab, currentPage, currentViewMode]);

  const canMultiDelete = canEditCurrentTab;
  const activeSheetLastEdit = getLatestSheetEditInfo(rawData);
  const pageRowIndices = pageData.map((_, i) => startIdx + i);
  const isAllPageSelected = pageRowIndices.length > 0 && pageRowIndices.every(idx => selectedRowIndices.includes(idx));
  const isAllFilteredSelected = filteredData.length > 0 && selectedRowIndices.length === filteredData.length;
  const selectedRecordsList = selectedRowIndices
    .map(idx => filteredData[idx])
    .filter((r): r is RecordRow => r !== undefined && r !== null);

  const toggleSelectRow = (actualRowIndex: number) => {
    setSelectedRowIndices(prev =>
      prev.includes(actualRowIndex)
        ? prev.filter(i => i !== actualRowIndex)
        : [...prev, actualRowIndex]
    );
  };

  const toggleSelectPage = () => {
    if (isAllPageSelected) {
      const pageSet = new Set(pageRowIndices);
      setSelectedRowIndices(prev => prev.filter(i => !pageSet.has(i)));
    } else {
      setSelectedRowIndices(prev => Array.from(new Set([...prev, ...pageRowIndices])));
    }
  };

  const selectAllFiltered = () => {
    setSelectedRowIndices(filteredData.map((_, idx) => idx));
  };

  const clearSelection = () => {
    setSelectedRowIndices([]);
  };

  const handleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const getNextSimpleDocId = (tab: TabName, list: RecordRow[]): string => {
    const prefix =
      tab === 'MaterialRequest' ? 'MRQ' :
      tab === 'PurchaseOrder' ? 'PO' :
      tab === 'MaterialReceive' ? 'MRR' :
      tab === 'MaterialIssued' ? 'MIS' : '';
    if (!prefix) return '';
    const primaryKey = (TAB_SCHEMAS[tab] || [])[0] || 'ID';
    let maxNum = 0;
    list.forEach(row => {
      const val = String(row[primaryKey] || '').trim();
      const m = val.match(/(?:^|-)(\d+)[A-Za-z]*$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    });
    return `${prefix}-${String(maxNum + 1).padStart(4, '0')}`;
  };

  const openSingleModal = (editRecord?: RecordRow, index?: number) => {
    flushPendingSync();
    if (!requireEditPermission()) return;
    if (!editRecord && activeTab === 'PurchaseOrder') {
      setIsCreatePoModalOpen(true);
      return;
    }
    if (editRecord) {
      const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0] || 'ID';
      setEditingOriginalRecord(editRecord);
      setEditingOriginalPrimaryKey(editRecord[primaryKey] ? String(editRecord[primaryKey]) : '');
      const clonedRecord = { ...editRecord };
      if (activeTab === 'PurchaseOrder') {
        const poStatus = normalizePoStatus(clonedRecord.Status);
        clonedRecord.Status = poStatus;
        if (poStatus === 'No Payment Yet') {
          clonedRecord.Payment = '';
        } else if (poStatus === 'Full Payment') {
          clonedRecord.Payment = calculatePoGrandTotalById(
            String(clonedRecord.POID || ''),
            latestStoreRef.current.purchaseOrders,
            savedDocHeaders,
            clonedRecord,
            latestStoreRef.current.items
          );
        }
      } else if (activeTab === 'MaterialIssued') {
        clonedRecord.Department = normalizeIssuedDepartment(clonedRecord.Department) || 'Drilling';
      }
      setEditingRecord(clonedRecord);
      setEditingRowIndex(index !== undefined ? index : null);
    } else {
      setEditingOriginalRecord(null);
      setEditingOriginalPrimaryKey('');
      const schema = TAB_SCHEMAS[activeTab] || [];
      const primaryKey = schema[0] || 'ID';
      const nextId = getNextSimpleDocId(activeTab, getRawDataForTab(activeTab));
      const stamp = getEditorStamp();

      const newObj: RecordRow = {};
      schema.forEach(col => {
        if (col === primaryKey) newObj[col] = nextId;
        else if (col === 'Date') newObj[col] = new Date().toISOString().split('T')[0];
        else if (col === 'Status' && activeTab === 'MaterialRequest') newObj[col] = 'Pending';
        else if (col === 'Status' && activeTab === 'PurchaseOrder') newObj[col] = 'No Payment Yet';
        else if (col === 'Payment' && activeTab === 'PurchaseOrder') newObj[col] = '';
        else if (col === 'Department' && activeTab === 'MaterialIssued') newObj[col] = 'Drilling';
        else if (col === 'Priority' && activeTab === 'MaterialRequest') newObj[col] = 'Normal';
        else if (col === 'UpdatedBy') newObj[col] = stamp.UpdatedBy;
        else if (col === 'Permissions') return;
        else newObj[col] = '';
      });
      if (activeTab === 'Users') {
        newObj.Role = 'Operator';
        newObj.AccessMode = 'view_only';
        newObj.EditableTabs = [];
      }
      newObj.UpdatedAt = stamp.UpdatedAt;
      newObj.UpdatedAtISO = stamp.UpdatedAtISO;
      setEditingRecord(newObj);
      setEditingRowIndex(null);
    }
    setIsSingleModalOpen(true);
  };

  const openAddSuperAdminModal = () => {
    flushPendingSync();
    if (!requireEditPermission('Users')) return;
    if (!isCurrentUserSuperAdmin) {
      showToast('Hanya Super Admin yang dapat menambahkan akun Super Admin baru.', 'error');
      return;
    }
    const stamp = getEditorStamp();
    setEditingOriginalRecord(null);
    setEditingOriginalPrimaryKey('');
    setEditingRecord({
      Username: '',
      Email: '',
      Password: '',
      Role: 'Super Admin',
      Fullname: '',
      ...buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES]),
      UpdatedBy: stamp.UpdatedBy,
      UpdatedAt: stamp.UpdatedAt,
      UpdatedAtISO: stamp.UpdatedAtISO,
    });
    setEditingRowIndex(null);
    setIsSingleModalOpen(true);
  };

  const handleSheetCellChange = (
    rowObjOrIndex: RecordRow | number,
    columnKeyOrObject: string | Record<string, any>,
    newValue?: any
  ) => {
    if (!requireEditPermission()) return;
    const currentData = [...getLatestArrayForTab(activeTab)];
    let targetIdx = -1;

    if (typeof rowObjOrIndex === 'object' && rowObjOrIndex !== null) {
      targetIdx = currentData.indexOf(rowObjOrIndex);
      if (targetIdx < 0) {
        targetIdx = currentData.findIndex(r => matchRecord(r, rowObjOrIndex, activeTab));
      }
    } else if (typeof rowObjOrIndex === 'number') {
      targetIdx = rowObjOrIndex;
    }

    if (targetIdx < 0 || targetIdx >= currentData.length) return;

    const updates = typeof columnKeyOrObject === 'object' && columnKeyOrObject !== null
      ? columnKeyOrObject
      : { [String(columnKeyOrObject)]: newValue };

    const prevRow = currentData[targetIdx];
    let row = { ...prevRow, ...updates };

    if (activeTab === 'Users' && 'Role' in updates) {
      const targetUserName = String(prevRow.Username ?? prevRow.username ?? '');
      const prevWasSuper = isSuperAdminRecord(prevRow);
      const nextIsSuper = String(updates.Role || '').trim().toLowerCase() === 'super admin';
      if (isPrimarySuperAdmin(targetUserName)) {
        showToast('Role akun Super Admin Utama tidak dapat diubah.', 'error');
        return;
      }
      if ((nextIsSuper || prevWasSuper) && !isCurrentUserSuperAdmin) {
        showToast('Hanya Super Admin yang dapat mengubah status Super Admin.', 'error');
        return;
      }
      if (nextIsSuper) {
        Object.assign(row, buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES]));
      } else if (prevWasSuper) {
        Object.assign(row, buildPermissionFields('full_edit', [...ALL_EDITABLE_MODULES]));
      }
    }

    if ('ItemID' in updates) {
      const itemVal = updates['ItemID'];
      const match = latestStoreRef.current.items.find(i => String(i.ItemID).toLowerCase() === String(itemVal).toLowerCase());
      if (match) {
        row.ItemName = match.ItemName || row.ItemName || '';
        if (row.UnitPriceUSD !== undefined) row.UnitPriceUSD = match.UnitPriceUSD || 0;
        if (row.UnitPriceIDR !== undefined) row.UnitPriceIDR = match.UnitPriceIDR || 0;
        if (row.UoM !== undefined) row.UoM = match.UoM || 'Pcs';
      }
    } else if ('ItemName' in updates) {
      const nameVal = updates['ItemName'];
      const match = latestStoreRef.current.items.find(i => String(i.ItemName).toLowerCase() === String(nameVal).toLowerCase());
      if (match) {
        if (activeTab !== 'ItemList' && activeTab !== 'Inventory') {
          row.ItemID = match.ItemID || row.ItemID || '';
        }
        if (row.UnitPriceUSD !== undefined) row.UnitPriceUSD = match.UnitPriceUSD || 0;
        if (row.UnitPriceIDR !== undefined) row.UnitPriceIDR = match.UnitPriceIDR || 0;
        if (row.UoM !== undefined) row.UoM = match.UoM || 'Pcs';
      }
    }

    row = processPriceUpdates(updates, row);
    Object.assign(row, getEditorStamp());

    currentData[targetIdx] = row;

    if (activeTab === 'PurchaseOrder') {
      const poidStr = String(row.POID || '').trim();
      const lowerPoid = poidStr.toLowerCase();
      const prevStatus = normalizePoStatus(prevRow.Status);
      const nextStatus = 'Status' in updates ? normalizePoStatus(updates.Status) : prevStatus;

      if ('Status' in updates) {
        row.Status = nextStatus;
        if (nextStatus === 'No Payment Yet') {
          row.Payment = '';
        } else if (nextStatus === 'Full Payment') {
          row.Payment = calculatePoGrandTotalById(
            poidStr,
            currentData,
            savedDocHeaders,
            row,
            latestStoreRef.current.items
          );
        } else if (nextStatus === 'Down Payment') {
          row.Payment = prevStatus === 'Down Payment' ? (prevRow.Payment ?? '') : '';
        }
        currentData[targetIdx] = row;

        if (poidStr) {
          currentData.forEach((r, idx) => {
            if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
              currentData[idx] = {
                ...currentData[idx],
                Status: row.Status,
                Payment: row.Payment
              };
            }
          });
        }
      } else if ('Payment' in updates) {
        if (nextStatus === 'Down Payment') {
          if (poidStr) {
            currentData.forEach((r, idx) => {
              if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
                currentData[idx] = {
                  ...currentData[idx],
                  Status: 'Down Payment',
                  Payment: row.Payment
                };
              }
            });
          }
        } else if (nextStatus === 'No Payment Yet') {
          row.Payment = '';
          currentData[targetIdx] = row;
        }
      } else if (
        'Qty' in updates ||
        'UnitPriceIDR' in updates ||
        'UnitPriceUSD' in updates ||
        'ItemID' in updates ||
        'ItemName' in updates ||
        'POID' in updates
      ) {
        if (nextStatus === 'Full Payment') {
          const recalcGrandTotal = calculatePoGrandTotalById(
            poidStr,
            currentData,
            savedDocHeaders,
            row,
            latestStoreRef.current.items
          );
          row.Payment = recalcGrandTotal;
          currentData[targetIdx] = row;
          if (poidStr) {
            currentData.forEach((r, idx) => {
              if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
                currentData[idx] = {
                  ...currentData[idx],
                  Status: 'Full Payment',
                  Payment: recalcGrandTotal
                };
              }
            });
          }
        }
      }

      if (('Supplier' in updates || 'PlaceOfDelivery' in updates) && poidStr) {
        const nextSup = String(row.Supplier || '').trim();
        const nextDest = String(row.PlaceOfDelivery || '').trim();
        currentData.forEach((r, idx) => {
          if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
            currentData[idx] = {
              ...currentData[idx],
              ...('Supplier' in updates ? { Supplier: nextSup } : {}),
              ...('PlaceOfDelivery' in updates ? { PlaceOfDelivery: nextDest } : {}),
            };
          }
        });
        const existingHdr = latestStoreRef.current.savedDocHeaders[poidStr] || {};
        const nextHdr: Record<string, any> = {
          ...existingHdr,
          ...('Supplier' in updates
            ? buildVendorHeaderFields(nextSup, latestStoreRef.current.suppliers, existingHdr)
            : {}),
          ...('PlaceOfDelivery' in updates
            ? buildShipToHeaderFields(nextDest, latestStoreRef.current.shipDestinations, existingHdr)
            : {}),
        };
        const updatedDocHeaders = {
          ...latestStoreRef.current.savedDocHeaders,
          [poidStr]: nextHdr,
        };
        setSavedDocHeaders(updatedDocHeaders);
        latestStoreRef.current.savedDocHeaders = updatedDocHeaders;
      }
    }

    const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0];
    const primaryVal = primaryKey && row[primaryKey] ? String(row[primaryKey]).trim() : '';

    if (primaryKey && primaryVal) {
      if ('Attachments' in updates || 'Attachment' in updates || 'AttachmentName' in updates) {
        const nextAtts = 'Attachments' in updates
          ? getRowAttachments({ Attachments: updates.Attachments })
          : getRowAttachments({
              Attachment: updates.Attachment !== undefined ? updates.Attachment : row.Attachment,
              AttachmentName: updates.AttachmentName !== undefined ? updates.AttachmentName : row.AttachmentName,
            });
        const attFields = buildAttachmentFields(nextAtts);
        currentData.forEach((r, idx) => {
          if (r[primaryKey] && String(r[primaryKey]).trim().toLowerCase() === primaryVal.toLowerCase()) {
            currentData[idx] = {
              ...currentData[idx],
              ...attFields
            };
          }
        });
      } else if (primaryKey in updates) {
        const existingWithAttach = currentData.find(
          r => r[primaryKey] && String(r[primaryKey]).trim().toLowerCase() === primaryVal.toLowerCase() && getRowAttachments(r).length > 0
        );
        if (existingWithAttach) {
          currentData[targetIdx] = {
            ...currentData[targetIdx],
            ...buildAttachmentFields(getRowAttachments(existingWithAttach))
          };
        }
      }
    }

    const isDiscreteSelect =
      'Status' in updates ||
      'Priority' in updates ||
      'Role' in updates ||
      'AccessMode' in updates ||
      'EditableTabs' in updates ||
      'Attachments' in updates ||
      'Attachment' in updates ||
      'Photo' in updates ||
      'Date' in updates ||
      ('Department' in updates && activeTab === 'MaterialIssued');
    updateDataForTab(activeTab, currentData, isDiscreteSelect ? undefined : { debounceMs: 400 });
  };

  const promptDeleteRow = (globalRowIndex: number, rowObj?: RecordRow) => {
    flushPendingSync();
    if (!requireEditPermission()) return;
    const item = rowObj || filteredData[globalRowIndex] || getRawDataForTab(activeTab)[globalRowIndex];
    if (activeTab === 'Users' && item) {
      const targetUsername = String(item.Username ?? item.username ?? '');
      if (isPrimarySuperAdmin(targetUsername)) {
        showToast('Akun Super Admin Utama (yudit061200) tidak dapat dihapus.', 'error');
        return;
      }
      if (isSuperAdminRecord(item) && !isCurrentUserSuperAdmin) {
        showToast('Hanya sesama Super Admin yang dapat menghapus akun Super Admin.', 'error');
        return;
      }
    }
    setRecordToDelete(item || null);
    setDeleteRowIndex(globalRowIndex);
    setIsBatchDelete(false);
    setIsDeleteModalOpen(true);
  };

  const matchRecord = (a: RecordRow, b: RecordRow, tab: TabName): boolean => {
    if (!a || !b) return false;
    if (a === b) return true;

    // Check primary key for current tab
    const primaryKey = (TAB_SCHEMAS[tab] || [])[0] || 'ItemID';
    const pkA = a[primaryKey];
    const pkB = b[primaryKey];
    if (pkA !== undefined && pkA !== null && String(pkA).trim() !== '' &&
        pkB !== undefined && pkB !== null && String(pkB).trim() !== '') {
      if (String(pkA).trim().toLowerCase() === String(pkB).trim().toLowerCase()) {
        if (['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(tab)) {
          const itemA = String(a.ItemID || a.ItemName || '').trim().toLowerCase();
          const itemB = String(b.ItemID || b.ItemName || '').trim().toLowerCase();
          const qtyA = String(a.Qty ?? '');
          const qtyB = String(b.Qty ?? '');
          return itemA === itemB && qtyA === qtyB;
        }
        return true;
      }
      return false;
    }

    // Check ItemID specifically if present
    if (a.ItemID !== undefined && a.ItemID !== null && String(a.ItemID).trim() !== '' &&
        b.ItemID !== undefined && b.ItemID !== null && String(b.ItemID).trim() !== '') {
      if (String(a.ItemID).trim().toLowerCase() === String(b.ItemID).trim().toLowerCase()) {
        return true;
      }
    }

    // Check _rowIndex
    if (a._rowIndex !== undefined && a._rowIndex !== null &&
        b._rowIndex !== undefined && b._rowIndex !== null) {
      if (Number(a._rowIndex) === Number(b._rowIndex)) {
        return true;
      }
    }

    // Check ItemName
    if (a.ItemName !== undefined && a.ItemName !== null && String(a.ItemName).trim() !== '' &&
        b.ItemName !== undefined && b.ItemName !== null && String(b.ItemName).trim() !== '') {
      if (String(a.ItemName).trim().toLowerCase() === String(b.ItemName).trim().toLowerCase()) {
        return true;
      }
    }

    return false;
  };

  const confirmDeleteSingleRow = () => {
    if (!requireEditPermission()) {
      setIsDeleteModalOpen(false);
      return;
    }
    const targetItem = recordToDelete || (deleteRowIndex !== null ? filteredData[deleteRowIndex] : null);

    if (!targetItem) {
      setIsDeleteModalOpen(false);
      setRecordToDelete(null);
      setDeleteRowIndex(null);
      return;
    }

    if (activeTab === 'Users') {
      const targetUsername = String(targetItem.Username ?? targetItem.username ?? '');
      if (isPrimarySuperAdmin(targetUsername)) {
        showToast('Akun Super Admin Utama (yudit061200) tidak dapat dihapus.', 'error');
        setIsDeleteModalOpen(false);
        setRecordToDelete(null);
        setDeleteRowIndex(null);
        return;
      }
      if (isSuperAdminRecord(targetItem) && !isCurrentUserSuperAdmin) {
        showToast('Hanya sesama Super Admin yang dapat menghapus akun Super Admin.', 'error');
        setIsDeleteModalOpen(false);
        setRecordToDelete(null);
        setDeleteRowIndex(null);
        return;
      }
    }

    const targetTab = (activeTab === 'Inventory') ? 'ItemList' : activeTab;
    const currentList = getRawDataForTab(targetTab);
    const hasExactRef = currentList.includes(targetItem);
    const updatedList = hasExactRef
      ? currentList.filter(item => item !== targetItem)
      : currentList.filter(item => !matchRecord(item, targetItem, targetTab));

    updateDataForTab(targetTab, updatedList);

    const remainingCount = Math.max(0, filteredData.length - 1);
    const newMaxPages = Math.max(1, Math.ceil(remainingCount / rowsPerPage));
    if (currentPage > newMaxPages) {
      setCurrentPage(newMaxPages);
    }

    showToast('Record deleted successfully!');
    setSelectedRowIndices([]);
    setIsDeleteModalOpen(false);
    setRecordToDelete(null);
    setDeleteRowIndex(null);
  };

  const promptBatchDelete = () => {
    flushPendingSync();
    if (!requireEditPermission()) return;
    if (activeTab === 'Inventory') return;
    if (selectedRowIndices.length === 0) {
      showToast('Pilih minimal 1 data terlebih dahulu untuk dihapus', 'error');
      return;
    }
    setIsBatchDelete(true);
    setRecordToDelete(null);
    setIsDeleteModalOpen(true);
  };

  const confirmBatchDelete = () => {
    if (!requireEditPermission()) {
      setIsDeleteModalOpen(false);
      return;
    }
    const selectedRecords = selectedRowIndices
      .map(idx => filteredData[idx])
      .filter((r): r is RecordRow => r !== undefined && r !== null)
      .filter(r => {
        if (activeTab !== 'Users') return true;
        if (isPrimarySuperAdmin(String(r.Username ?? r.username ?? ''))) return false;
        if (isSuperAdminRecord(r) && !isCurrentUserSuperAdmin) return false;
        return true;
      });

    if (selectedRecords.length === 0) {
      setSelectedRowIndices([]);
      setIsDeleteModalOpen(false);
      return;
    }

    const targetTab = (activeTab === 'Inventory') ? 'ItemList' : activeTab;
    const currentList = getRawDataForTab(targetTab);
    const selectedSet = new Set(selectedRecords);
    const updatedList = currentList.filter(item =>
      !selectedRecords.some(sel => (currentList.includes(sel) ? item === sel : matchRecord(item, sel, targetTab))) &&
      !selectedSet.has(item)
    );

    updateDataForTab(targetTab, updatedList);

    const remainingCount = Math.max(0, filteredData.length - selectedRecords.length);
    const newMaxPages = Math.max(1, Math.ceil(remainingCount / rowsPerPage));
    if (currentPage > newMaxPages) {
      setCurrentPage(newMaxPages);
    }

    showToast(`${selectedRecords.length} data berhasil dihapus sekaligus!`);
    setSelectedRowIndices([]);
    setIsDeleteModalOpen(false);
  };

  const handleExportCSV = () => {
    const data = getRawDataForTab(activeTab);
    const cols = getDisplayColumns();
    if (data.length === 0) {
      showToast('No data to export', 'error');
      return;
    }
    const header = cols.map(c => `"${getColLabel(c).replace(/"/g, '""')}"`).join(',');
    const rows = data.map(row =>
      cols.map(c => {
        if (c === 'Permissions') {
          const summary = getPermissionSummary(resolveUserPermissions(row), String(row.Username ?? row.username ?? ''));
          return `"${summary.label.replace(/"/g, '""')}"`;
        }
        if (activeTab === 'PurchaseOrder' && c === 'Status') {
          return `"${normalizePoStatus(row[c]).replace(/"/g, '""')}"`;
        }
        if (activeTab === 'PurchaseOrder' && c === 'Payment') {
          const poStatus = normalizePoStatus(row.Status);
          if (poStatus === 'No Payment Yet') return '""';
          if (poStatus === 'Full Payment') {
            const grandTotal = calculatePoGrandTotalById(String(row.POID || ''), data, savedDocHeaders, row, items);
            return `"${String(grandTotal).replace(/"/g, '""')}"`;
          }
          return `"${String(row[c] ?? '').replace(/"/g, '""')}"`;
        }
        return `"${String(row[c] || '').replace(/"/g, '""')}"`;
      }).join(',')
    );
    const csvContent = "data:text/csv;charset=utf-8," + [header, ...rows].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `${activeTab}_Sheet.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Sheet data exported to CSV successfully!');
  };

  const handleSingleFieldChange = (fieldOrObj: string | Record<string, any>, val?: any) => {
    setEditingRecord(prev => {
      if (!prev) return prev;
      const updates = typeof fieldOrObj === 'object' && fieldOrObj !== null ? fieldOrObj : { [String(fieldOrObj)]: val };
      let updated = { ...prev, ...updates };

      if ('ItemID' in updates) {
        const itemVal = updates['ItemID'];
        const match = items.find(i => String(i.ItemID).toLowerCase() === String(itemVal).toLowerCase());
        if (match) {
          updated.ItemName = match.ItemName || '';
          if (updated.UnitPriceUSD !== undefined) updated.UnitPriceUSD = match.UnitPriceUSD || 0;
          if (updated.UnitPriceIDR !== undefined) updated.UnitPriceIDR = match.UnitPriceIDR || 0;
          if (updated.UoM !== undefined) updated.UoM = match.UoM || 'Pcs';
        }
      } else if ('ItemName' in updates) {
        const nameVal = updates['ItemName'];
        const match = items.find(i => String(i.ItemName).toLowerCase() === String(nameVal).toLowerCase());
        if (match) {
          if (activeTab !== 'ItemList' && activeTab !== 'Inventory') {
            updated.ItemID = match.ItemID || '';
          }
          if (updated.UnitPriceUSD !== undefined) updated.UnitPriceUSD = match.UnitPriceUSD || 0;
          if (updated.UnitPriceIDR !== undefined) updated.UnitPriceIDR = match.UnitPriceIDR || 0;
          if (updated.UoM !== undefined) updated.UoM = match.UoM || 'Pcs';
        }
      }

      updated = processPriceUpdates(updates, updated);

      if (activeTab === 'PurchaseOrder') {
        const prevStatus = normalizePoStatus(prev.Status);
        const nextStatus = 'Status' in updates ? normalizePoStatus(updates.Status) : prevStatus;
        const poidStr = String(updated.POID || '').trim();

        const buildSimulatedPoList = () => {
          const existingList = latestStoreRef.current.purchaseOrders;
          if (editingOriginalRecord) {
            const origIdx = existingList.indexOf(editingOriginalRecord);
            if (origIdx >= 0) {
              return existingList.map((r, i) => (i === origIdx ? updated : r));
            }
          }
          return [updated, ...existingList];
        };

        if ('Status' in updates) {
          updated.Status = nextStatus;
          if (nextStatus === 'No Payment Yet') {
            updated.Payment = '';
          } else if (nextStatus === 'Full Payment') {
            updated.Payment = calculatePoGrandTotalById(
              poidStr,
              buildSimulatedPoList(),
              savedDocHeaders,
              updated,
              items
            );
          } else if (nextStatus === 'Down Payment') {
            updated.Payment = prevStatus === 'Down Payment' ? (prev.Payment ?? '') : '';
          }
        } else if (
          nextStatus === 'Full Payment' &&
          ('Qty' in updates || 'UnitPriceIDR' in updates || 'UnitPriceUSD' in updates || 'ItemID' in updates || 'ItemName' in updates || 'POID' in updates)
        ) {
          updated.Payment = calculatePoGrandTotalById(
            poidStr,
            buildSimulatedPoList(),
            savedDocHeaders,
            updated,
            items
          );
        } else if (nextStatus === 'No Payment Yet') {
          updated.Payment = '';
        }
      }

      return updated;
    });
  };

  const handleSaveSingleRecord = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    if (!requireEditPermission()) return;

    const currentData = [...getLatestArrayForTab(activeTab)];
    const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0] || 'ID';
    const recordToSave = { ...editingRecord };
    (['UnitPriceUSD', 'UnitPriceIDR', 'TotalPriceUSD', 'TotalPriceIDR'] as const).forEach((priceKey) => {
      if (priceKey in recordToSave) {
        const parsed = parseFlexiblePriceInput(recordToSave[priceKey]);
        recordToSave[priceKey] =
          parsed === null
            ? 0
            : priceKey.endsWith('USD')
            ? parseFloat(parsed.toFixed(2))
            : Math.round(parsed);
      }
    });
    if (activeTab === 'ItemList' || activeTab === 'Inventory') {
      if (recordToSave.LastStock !== undefined && recordToSave.LastStock !== '') {
        recordToSave.LastStock = parseNumberValue(recordToSave.LastStock);
      }
      if (recordToSave.MinStock !== undefined && recordToSave.MinStock !== '') {
        recordToSave.MinStock = parseNumberValue(recordToSave.MinStock);
      }
    }
    const isCreatingNew = editingOriginalRecord === null && editingRowIndex === null;

    if (!recordToSave[primaryKey] || String(recordToSave[primaryKey]).trim() === '') {
      showToast(`Mohon isi ${primaryKey} terlebih dahulu!`, 'error');
      return;
    }
    if (activeTab === 'ItemList' && (!recordToSave.ItemName || String(recordToSave.ItemName).trim() === '')) {
      showToast('Mohon isi ItemName terlebih dahulu!', 'error');
      return;
    }
    if (activeTab === 'Users' && (!recordToSave.Password || String(recordToSave.Password).trim() === '')) {
      showToast('Mohon isi Password terlebih dahulu!', 'error');
      return;
    }

    if (activeTab === 'Users') {
      const targetUserName = String(recordToSave.Username ?? recordToSave.username ?? '');
      const wantsSuper = isSuperAdminRecord(recordToSave);
      const wasSuper = editingOriginalRecord ? isSuperAdminRecord(editingOriginalRecord) : false;
      if (isPrimarySuperAdmin(targetUserName)) {
        Object.assign(recordToSave, buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES]));
      } else if ((wantsSuper || wasSuper) && !isCurrentUserSuperAdmin) {
        showToast('Hanya Super Admin yang dapat menambahkan atau mengubah akun Super Admin.', 'error');
        return;
      } else if (wantsSuper) {
        Object.assign(recordToSave, buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES]));
      } else if (String(recordToSave.Role || '').trim().toLowerCase() === 'super admin') {
        Object.assign(recordToSave, buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES]));
      } else {
        recordToSave.IsSuperAdmin = false;
      }
    }
    delete recordToSave.Permissions;
    Object.assign(recordToSave, getEditorStamp());

    const primaryVal = recordToSave[primaryKey];
    let targetIdx = -1;

    if (!isCreatingNew) {
      // EDIT MODE: Update the exact target record
      if (editingOriginalRecord) {
        targetIdx = currentData.indexOf(editingOriginalRecord);
        if (targetIdx < 0) {
          targetIdx = currentData.findIndex(r => matchRecord(r, editingOriginalRecord, activeTab));
        }
      }
      const isSingleRowTab =
        activeTab === 'ItemList' ||
        activeTab === 'Inventory' ||
        activeTab === 'Users' ||
        activeTab === 'Suppliers' ||
        activeTab === 'ShipDestinations';
      if (targetIdx < 0 && isSingleRowTab && editingOriginalPrimaryKey) {
        targetIdx = currentData.findIndex(r =>
          r[primaryKey] && String(r[primaryKey]).trim().toLowerCase() === String(editingOriginalPrimaryKey).trim().toLowerCase()
        );
      }
      if (targetIdx < 0 && isSingleRowTab && primaryVal) {
        targetIdx = currentData.findIndex(r =>
          r[primaryKey] && String(r[primaryKey]).trim().toLowerCase() === String(primaryVal).trim().toLowerCase()
        );
      }
    }

    if (targetIdx >= 0) {
      currentData[targetIdx] = recordToSave;
    } else {
      currentData.unshift(recordToSave);
    }

    if (activeTab === 'PurchaseOrder') {
      const poStatus = normalizePoStatus(recordToSave.Status);
      const poidStr = String(recordToSave.POID || '').trim();
      const lowerPoid = poidStr.toLowerCase();
      recordToSave.Status = poStatus;
      if (poStatus === 'No Payment Yet') {
        recordToSave.Payment = '';
      } else if (poStatus === 'Full Payment') {
        recordToSave.Payment = calculatePoGrandTotalById(
          poidStr,
          currentData,
          savedDocHeaders,
          recordToSave,
          latestStoreRef.current.items
        );
      }
      if (poidStr) {
        const nextSup = String(recordToSave.Supplier || '').trim();
        const nextDest = String(recordToSave.PlaceOfDelivery || '').trim();
        currentData.forEach((r, idx) => {
          if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
            currentData[idx] = {
              ...currentData[idx],
              Status: recordToSave.Status,
              Payment: recordToSave.Payment,
              Supplier: nextSup || currentData[idx].Supplier,
              PlaceOfDelivery: nextDest || currentData[idx].PlaceOfDelivery,
            };
          }
        });
        const existingHdr = latestStoreRef.current.savedDocHeaders[poidStr] || {};
        const updatedDocHeaders = {
          ...latestStoreRef.current.savedDocHeaders,
          [poidStr]: {
            ...existingHdr,
            ...buildVendorHeaderFields(nextSup, latestStoreRef.current.suppliers, existingHdr),
            ...buildShipToHeaderFields(nextDest, latestStoreRef.current.shipDestinations, existingHdr),
          },
        };
        setSavedDocHeaders(updatedDocHeaders);
        latestStoreRef.current.savedDocHeaders = updatedDocHeaders;
      }
    }

    if (primaryKey && recordToSave[primaryKey] && (TAB_SCHEMAS[activeTab] || []).includes('Attachment')) {
      const savedAtts = getRowAttachments(recordToSave);
      if (!isCreatingNew || savedAtts.length > 0) {
        const attFields = buildAttachmentFields(savedAtts);
        const pkValStr = String(recordToSave[primaryKey]).trim().toLowerCase();
        currentData.forEach((r, idx) => {
          if (r[primaryKey] && String(r[primaryKey]).trim().toLowerCase() === pkValStr) {
            currentData[idx] = {
              ...currentData[idx],
              ...attFields
            };
          }
        });
      }
    }

    updateDataForTab(activeTab, currentData);
    setIsSingleModalOpen(false);
    setEditingOriginalRecord(null);
    setEditingOriginalPrimaryKey('');
    setEditingRecord(null);
    setEditingRowIndex(null);
    showToast(isCreatingNew ? 'Data baru berhasil ditambahkan!' : 'Data berhasil diperbarui!');
  };

  const openMultiModal = () => {
    flushPendingSync();
    if (!requireEditPermission()) return;
    if (activeTab === 'PurchaseOrder') {
      setIsCreatePoModalOpen(true);
      return;
    }
    const schema = TAB_SCHEMAS[activeTab] || [];
    const primaryKey = schema[0] || 'ID';
    const nextId = getNextSimpleDocId(activeTab, getRawDataForTab(activeTab));
    const stamp = getEditorStamp();
    const newRow: RecordRow = {};
    schema.forEach(col => {
      if (col === primaryKey && nextId) newRow[col] = nextId;
      else if (col === 'Date') newRow[col] = new Date().toISOString().split('T')[0];
      else if (col === 'Department' && activeTab === 'MaterialIssued') newRow[col] = 'Drilling';
      else if (col === 'Priority') newRow[col] = 'Normal';
      else if (col === 'UpdatedBy') newRow[col] = stamp.UpdatedBy;
      else if (col === 'Permissions') return;
      else newRow[col] = '';
    });
    if (activeTab === 'Users') {
      newRow.Role = 'Operator';
      newRow.AccessMode = 'view_only';
      newRow.EditableTabs = [];
    }
    setMultiRows([newRow]);
    setIsMultiModalOpen(true);
  };

  const addMultiRow = () => {
    const schema = TAB_SCHEMAS[activeTab] || [];
    const primaryKey = schema[0] || 'ID';
    const fallbackId = getNextSimpleDocId(activeTab, getRawDataForTab(activeTab));
    const today = new Date().toISOString().split('T')[0];
    const stamp = getEditorStamp();

    setMultiRows(prev => {
      const currentId = prev.length > 0 && prev[0][primaryKey]
        ? String(prev[0][primaryKey])
        : fallbackId;
      const firstRowDate = prev.length > 0 && prev[0].Date !== undefined && String(prev[0].Date).trim() !== ''
        ? String(prev[0].Date)
        : today;
      const firstRowPoStatus =
        activeTab === 'PurchaseOrder' && prev.length > 0
          ? normalizePoStatus(prev[0].Status)
          : 'No Payment Yet';
      const firstRowPoPayment =
        activeTab === 'PurchaseOrder' && prev.length > 0
          ? (firstRowPoStatus === 'No Payment Yet' ? '' : (prev[0].Payment ?? ''))
          : '';

      const newRow: RecordRow = {};
      schema.forEach(col => {
        if (col === primaryKey && currentId) newRow[col] = currentId;
        else if (col === 'Date') newRow[col] = firstRowDate;
        else if (col === 'Status' && activeTab === 'PurchaseOrder') newRow[col] = firstRowPoStatus;
        else if (col === 'Payment' && activeTab === 'PurchaseOrder') newRow[col] = firstRowPoPayment;
        else if (col === 'Department' && activeTab === 'MaterialIssued') newRow[col] = 'Drilling';
        else if (col === 'Priority') newRow[col] = 'Normal';
        else if (col === 'UpdatedBy') newRow[col] = stamp.UpdatedBy;
        else if (col === 'Permissions') return;
        else newRow[col] = '';
      });
      if (activeTab === 'Users') {
        newRow.Role = 'Operator';
        newRow.AccessMode = 'view_only';
        newRow.EditableTabs = [];
      }
      return [...prev, newRow];
    });
  };

  const handleMultiRowChange = (index: number, fieldOrObj: string | Record<string, any>, val?: any) => {
    setMultiRows(prev => {
      const copy = [...prev];
      const prevFirstDate = prev[0]?.Date ?? '';
      const prevRow = copy[index] || {};
      const updates = typeof fieldOrObj === 'object' && fieldOrObj !== null ? fieldOrObj : { [String(fieldOrObj)]: val };
      let row = { ...prevRow, ...updates };

      if ('ItemID' in updates) {
        const itemVal = updates['ItemID'];
        const match = items.find(i => String(i.ItemID).toLowerCase() === String(itemVal).toLowerCase());
        if (match) {
          row.ItemName = match.ItemName || '';
          if (row.UnitPriceUSD !== undefined) row.UnitPriceUSD = match.UnitPriceUSD || 0;
          if (row.UnitPriceIDR !== undefined) row.UnitPriceIDR = match.UnitPriceIDR || 0;
          if (row.UoM !== undefined) row.UoM = match.UoM || 'Pcs';
        }
      }

      row = processPriceUpdates(updates, row);

      copy[index] = row;

      if (activeTab === 'PurchaseOrder') {
        const poidStr = String(row.POID || '').trim();
        const lowerPoid = poidStr.toLowerCase();
        const prevStatus = normalizePoStatus(prevRow.Status);
        const nextStatus = 'Status' in updates ? normalizePoStatus(updates.Status) : prevStatus;
        const combinedPoPool = [...copy, ...latestStoreRef.current.purchaseOrders];

        if ('Status' in updates) {
          row.Status = nextStatus;
          if (nextStatus === 'No Payment Yet') {
            row.Payment = '';
          } else if (nextStatus === 'Full Payment') {
            row.Payment = calculatePoGrandTotalById(poidStr, combinedPoPool, savedDocHeaders, row, items);
          } else if (nextStatus === 'Down Payment') {
            row.Payment = prevStatus === 'Down Payment' ? (prevRow.Payment ?? '') : '';
          }
          copy[index] = row;
          if (poidStr) {
            copy.forEach((r, idx) => {
              if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
                copy[idx] = { ...copy[idx], Status: row.Status, Payment: row.Payment };
              }
            });
          }
        } else if ('Payment' in updates) {
          if (nextStatus === 'Down Payment') {
            if (poidStr) {
              copy.forEach((r, idx) => {
                if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
                  copy[idx] = { ...copy[idx], Status: 'Down Payment', Payment: row.Payment };
                }
              });
            }
          } else if (nextStatus === 'No Payment Yet') {
            row.Payment = '';
            copy[index] = row;
          }
        } else if (
          'Qty' in updates ||
          'UnitPriceIDR' in updates ||
          'UnitPriceUSD' in updates ||
          'ItemID' in updates ||
          'ItemName' in updates ||
          'POID' in updates
        ) {
          if (nextStatus === 'Full Payment') {
            const recalcGrandTotal = calculatePoGrandTotalById(poidStr, combinedPoPool, savedDocHeaders, row, items);
            row.Payment = recalcGrandTotal;
            copy[index] = row;
            if (poidStr) {
              copy.forEach((r, idx) => {
                if (String(r.POID || '').trim().toLowerCase() === lowerPoid) {
                  copy[idx] = { ...copy[idx], Status: 'Full Payment', Payment: recalcGrandTotal };
                }
              });
            }
          }
        }
      }

      // When changing Date on the first row, sync subsequent rows to follow the first row's date
      if (index === 0 && 'Date' in updates) {
        const nextFirstDate = updates.Date ?? '';
        for (let idx = 1; idx < copy.length; idx++) {
          const existingDate = copy[idx]?.Date ?? '';
          if (existingDate === '' || existingDate === prevFirstDate) {
            copy[idx] = { ...copy[idx], Date: nextFirstDate };
          }
        }
      }

      const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0];
      const primaryVal = primaryKey && row[primaryKey] ? String(row[primaryKey]).trim() : '';

      if (primaryKey && primaryVal) {
        if ('Attachments' in updates || 'Attachment' in updates || 'AttachmentName' in updates) {
          const nextAtts = 'Attachments' in updates
            ? getRowAttachments({ Attachments: updates.Attachments })
            : getRowAttachments({
                Attachment: updates.Attachment !== undefined ? updates.Attachment : row.Attachment,
                AttachmentName: updates.AttachmentName !== undefined ? updates.AttachmentName : row.AttachmentName,
              });
          const attFields = buildAttachmentFields(nextAtts);
          copy.forEach((r, idx) => {
            if (r[primaryKey] && String(r[primaryKey]).trim().toLowerCase() === primaryVal.toLowerCase()) {
              copy[idx] = {
                ...copy[idx],
                ...attFields
              };
            }
          });
        }
      }

      return copy;
    });
  };

  const saveMultiRecords = () => {
    if (!requireEditPermission()) return;
    const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0] || 'ID';
    const validRows = multiRows.filter(r => r[primaryKey] || r.ItemName || r.ItemID || r.Username);
    if (validRows.length === 0) {
      showToast('Mohon masukkan minimal 1 baris data yang valid', 'error');
      return;
    }

    const missingPk = validRows.find(r => !r[primaryKey] || String(r[primaryKey]).trim() === '');
    if (missingPk) {
      showToast(`Mohon lengkapi ${primaryKey} pada setiap baris!`, 'error');
      return;
    }

    const currentData = [...getRawDataForTab(activeTab)];
    const stamp = getEditorStamp();

    const processedRows = validRows.map((r) => {
      const copy: RecordRow = { ...r, ...stamp };
      delete copy.Permissions;
      if (activeTab === 'PurchaseOrder') {
        copy.Status = normalizePoStatus(copy.Status);
        if (copy.Status === 'No Payment Yet') {
          copy.Payment = '';
        }
      } else if (activeTab === 'MaterialIssued') {
        copy.Department = normalizeIssuedDepartment(copy.Department) || 'Drilling';
      }
      if (activeTab === 'Users') {
        const targetUserName = String(copy.Username ?? copy.username ?? '');
        if (isPrimarySuperAdmin(targetUserName)) {
          Object.assign(copy, buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES]));
        } else if (isSuperAdminRecord(copy)) {
          if (isCurrentUserSuperAdmin) {
            Object.assign(copy, buildPermissionFields('super_admin', [...ALL_EDITABLE_MODULES]));
          } else {
            copy.Role = 'Admin';
            Object.assign(copy, buildPermissionFields('full_edit', [...ALL_EDITABLE_MODULES]));
          }
        }
      }
      return copy;
    });

    const combined = [...processedRows, ...currentData];
    if (activeTab === 'PurchaseOrder') {
      const touchedPoids = new Set(
        processedRows.map(r => String(r.POID || '').trim().toLowerCase()).filter(Boolean)
      );
      touchedPoids.forEach(lowerPoid => {
        const sample = processedRows.find(r => String(r.POID || '').trim().toLowerCase() === lowerPoid);
        if (!sample) return;
        const poStatus = normalizePoStatus(sample.Status);
        const poPayment =
          poStatus === 'No Payment Yet'
            ? ''
            : poStatus === 'Full Payment'
            ? calculatePoGrandTotalById(String(sample.POID || ''), combined, savedDocHeaders, sample, items)
            : (sample.Payment ?? '');
        combined.forEach((row, idx) => {
          if (String(row.POID || '').trim().toLowerCase() === lowerPoid) {
            combined[idx] = { ...combined[idx], Status: poStatus, Payment: poPayment };
          }
        });
      });
    }
    const syncedCombined = syncAttachmentsForTab(activeTab, combined);
    updateDataForTab(activeTab, syncedCombined);
    setIsMultiModalOpen(false);
    showToast(`${processedRows.length} data baru berhasil disimpan!`);
  };

  const handleSavePoFromRequest = (payload: {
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
    attachments?: AttachmentItem[];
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
  }) => {
    if (!requireEditPermission('PurchaseOrder')) return;
    const stamp = getEditorStamp();
    const existingHdr = savedDocHeaders[payload.poId] || {};
    const vendorFields = buildVendorHeaderFields(
      payload.supplier,
      latestStoreRef.current.suppliers,
      existingHdr
    );
    const shipToFields = buildShipToHeaderFields(
      payload.placeOfDelivery,
      latestStoreRef.current.shipDestinations,
      existingHdr
    );
    const updatedDocHeaders = {
      ...savedDocHeaders,
      [payload.poId]: {
        ...existingHdr,
        DocTitle: 'PURCHASE ORDER',
        RequestID: payload.poId,
        DocNoLabel: 'PO No.',
        MrqRef: payload.requestId,
        Date: payload.date,
        ...vendorFields,
        ...shipToFields,
        Quotation: existingHdr.Quotation === 'Penawaran Harga' ? '' : (existingHdr.Quotation || ''),
        ...stamp
      }
    };
    setSavedDocHeaders(updatedDocHeaders);
    latestStoreRef.current.savedDocHeaders = updatedDocHeaders;

    const poAttFields = buildAttachmentFields(
      payload.attachments && payload.attachments.length > 0
        ? payload.attachments
        : getRowAttachments({ Attachment: payload.attachment, AttachmentName: payload.attachmentName })
    );

    const newRows: RecordRow[] = payload.lines.map((line) => ({
      POID: payload.poId,
      RequestID: payload.requestId,
      Date: payload.date,
      ItemID: line.ItemID,
      ItemName: line.ItemName,
      Qty: line.Qty,
      UoM: line.UoM,
      UnitPriceIDR: line.UnitPriceIDR,
      UnitPriceUSD: line.UnitPriceUSD,
      TotalPriceIDR: line.TotalPriceIDR,
      TotalPriceUSD: line.TotalPriceUSD,
      Supplier: payload.supplier,
      PlaceOfDelivery: payload.placeOfDelivery,
      Status: payload.status,
      Payment: payload.status === 'No Payment Yet' ? '' : payload.payment,
      Remark: line.Remark || payload.remark,
      ...poAttFields,
      ...stamp
    }));

    const combined = [...newRows, ...getLatestArrayForTab('PurchaseOrder')];
    const lowerPoid = payload.poId.trim().toLowerCase();
    const finalPayment =
      payload.status === 'No Payment Yet'
        ? ''
        : payload.status === 'Full Payment'
        ? calculatePoGrandTotalById(payload.poId, combined, updatedDocHeaders, newRows[0], latestStoreRef.current.items)
        : payload.payment;

    const normalizedCombined = combined.map((row) =>
      String(row.POID || '').trim().toLowerCase() === lowerPoid
        ? {
            ...row,
            RequestID: row.RequestID || payload.requestId,
            Status: payload.status,
            Payment: finalPayment
          }
        : row
    );

    const syncedCombined = syncAttachmentsForTab('PurchaseOrder', normalizedCombined);
    updateDataForTab('PurchaseOrder', syncedCombined);
    setIsCreatePoModalOpen(false);
    showToast(`Purchase Order ${payload.poId} dari ${payload.requestId} (${newRows.length} item) berhasil disimpan!`);
  };

  const handleQrScanSuccess = (
    scannedItem: RecordRow,
    qty: number,
    deptOrSupplier: string,
    remark: string,
    attachment: string,
    attachmentName: string,
    attachments?: AttachmentItem[]
  ) => {
    setIsQrScannerInputOpen(false);
    if (!requireEditPermission()) return;

    const incomingAttachments =
      attachments && attachments.length > 0
        ? attachments
        : getRowAttachments({ Attachment: attachment, AttachmentName: attachmentName });

    const priceInfo = processPriceUpdates({}, {
      UnitPriceUSD: scannedItem.UnitPriceUSD || 0,
      UnitPriceIDR: scannedItem.UnitPriceIDR || 0,
      Qty: qty
    });

    // If modal was open
    if (isSingleModalOpen && editingRecord) {
      setEditingRecord(prev => {
        if (!prev) return null;
        const updated: RecordRow = {
          ...prev,
          ItemID: scannedItem.ItemID,
          ItemName: scannedItem.ItemName,
          Qty: qty,
          UoM: scannedItem.UoM || 'Pcs',
          UnitPriceUSD: priceInfo.UnitPriceUSD,
          UnitPriceIDR: priceInfo.UnitPriceIDR,
          TotalPriceUSD: priceInfo.TotalPriceUSD,
          TotalPriceIDR: priceInfo.TotalPriceIDR,
        };
        if (activeTab === 'MaterialReceive') updated.Supplier = deptOrSupplier;
        if (activeTab === 'MaterialIssued') updated.Department = deptOrSupplier;
        if (remark) updated.Remark = remark;
        if (incomingAttachments.length > 0) {
          const mergedAtts = [...getRowAttachments(prev), ...incomingAttachments];
          Object.assign(updated, buildAttachmentFields(mergedAtts));
        }
        return updated;
      });
      showToast(`Item ${scannedItem.ItemID} filled into form!`);
      return;
    }

    if (isMultiModalOpen) {
      if (qrScanTargetRowIndex !== null && qrScanTargetRowIndex >= 0) {
        setMultiRows(prev => {
          const copy = [...prev];
          const r = { ...copy[qrScanTargetRowIndex] };
          r.ItemID = scannedItem.ItemID;
          r.ItemName = scannedItem.ItemName;
          r.Qty = qty;
          r.UoM = scannedItem.UoM || 'Pcs';
          r.UnitPriceUSD = priceInfo.UnitPriceUSD;
          r.UnitPriceIDR = priceInfo.UnitPriceIDR;
          r.TotalPriceUSD = priceInfo.TotalPriceUSD;
          r.TotalPriceIDR = priceInfo.TotalPriceIDR;
          if (activeTab === 'MaterialReceive') r.Supplier = deptOrSupplier;
          if (activeTab === 'MaterialIssued') r.Department = deptOrSupplier;
          if (remark) r.Remark = remark;
          if (incomingAttachments.length > 0) {
            const mergedAtts = [...getRowAttachments(r), ...incomingAttachments];
            Object.assign(r, buildAttachmentFields(mergedAtts));
          }
          copy[qrScanTargetRowIndex] = r;
          return copy;
        });
        showToast(`Item ${scannedItem.ItemID} inserted into row #${qrScanTargetRowIndex + 1}!`);
      } else {
        const schema = TAB_SCHEMAS[activeTab] || [];
        const primaryKey = schema[0] || 'ID';
        const fallbackId = getNextSimpleDocId(activeTab, getRawDataForTab(activeTab));
        const today = new Date().toISOString().split('T')[0];
        const stamp = getEditorStamp();

        setMultiRows(prev => {
          const currentId = prev.length > 0 && prev[0][primaryKey]
            ? String(prev[0][primaryKey])
            : fallbackId;
          const firstRowDate = prev.length > 0 && prev[0].Date !== undefined && String(prev[0].Date).trim() !== ''
            ? String(prev[0].Date)
            : today;

          const newRow: RecordRow = {};
          schema.forEach(col => {
            if (col === primaryKey && currentId) newRow[col] = currentId;
            else if (col === 'Date') newRow[col] = firstRowDate;
            else if (col === 'Priority') newRow[col] = 'Normal';
            else if (col === 'UpdatedBy') newRow[col] = stamp.UpdatedBy;
            else newRow[col] = '';
          });
          newRow.ItemID = scannedItem.ItemID;
          newRow.ItemName = scannedItem.ItemName;
          newRow.Qty = qty;
          newRow.UoM = scannedItem.UoM || 'Pcs';
          newRow.UnitPriceUSD = priceInfo.UnitPriceUSD;
          newRow.UnitPriceIDR = priceInfo.UnitPriceIDR;
          newRow.TotalPriceUSD = priceInfo.TotalPriceUSD;
          newRow.TotalPriceIDR = priceInfo.TotalPriceIDR;
          if (activeTab === 'MaterialReceive') newRow.Supplier = deptOrSupplier;
          if (activeTab === 'MaterialIssued') newRow.Department = deptOrSupplier;
          if (remark) newRow.Remark = remark;
          if (incomingAttachments.length > 0) {
            Object.assign(newRow, buildAttachmentFields(incomingAttachments));
          }
          return [...prev, newRow];
        });
        showToast(`Item ${scannedItem.ItemID} added to multi-input table!`);
      }
      return;
    }

    // Direct input from main tab view
    const dateStr = new Date().toISOString().split('T')[0];
    const currentData = [...getRawDataForTab(activeTab)];
    const newDocId = getNextSimpleDocId(activeTab, currentData) ||
      (activeTab === 'MaterialReceive' ? 'MRR-0001' : 'MIS-0001');

    const newRecord: RecordRow = {
      Date: dateStr,
      ItemID: scannedItem.ItemID,
      ItemName: scannedItem.ItemName,
      Qty: qty,
      UoM: scannedItem.UoM || 'Pcs',
      UnitPriceUSD: priceInfo.UnitPriceUSD,
      UnitPriceIDR: priceInfo.UnitPriceIDR,
      TotalPriceUSD: priceInfo.TotalPriceUSD,
      TotalPriceIDR: priceInfo.TotalPriceIDR,
      Remark: remark || 'Input via QR Code Scanner',
      ...buildAttachmentFields(incomingAttachments),
      ...getEditorStamp()
    };

    if (activeTab === 'MaterialReceive') {
      newRecord.ReceiveID = newDocId;
      newRecord.Supplier = deptOrSupplier || 'Baker Hughes Indonesia';
    } else {
      newRecord.IssueID = newDocId;
      newRecord.Department = deptOrSupplier || 'Drilling';
    }

    const syncedData = syncAttachmentsForTab(activeTab, [newRecord, ...currentData]);
    updateDataForTab(activeTab, syncedData);
    showToast(`${activeTab === 'MaterialReceive' ? 'Receive' : 'Issued'} entry (${newDocId}) saved successfully!`);
  };

  const openPrintModal = (id?: string) => {
    flushPendingSync();
    const schema = TAB_SCHEMAS[activeTab] || [];
    const primaryKey = schema[0];
    const raw = getRawDataForTab(activeTab);
    const targetId = id || (raw.length > 0 ? String(raw[0][primaryKey] || 'DOC-001') : 'DOC-001');

    printDocIdRef.current = targetId;
    setPrintDocId(targetId);
    const matched = raw.filter(r => String(r[primaryKey]) === String(targetId));

    if (matched.length > 0) {
      const main = matched[0];
      const docTypeTitle = activeTab === 'PurchaseOrder'
        ? 'PURCHASE ORDER'
        : activeTab === 'MaterialReceive'
        ? 'MATERIAL RECEIVE REPORT'
        : activeTab === 'MaterialIssued'
        ? 'MATERIAL ISSUED SLIP'
        : activeTab === 'ItemList'
        ? 'MATERIAL SPECIFICATION & REQUISITION'
        : 'MATERIAL REQUEST';

      const existingHeader = savedDocHeaders[targetId];

      const latestMatchedEdit = getLatestSheetEditInfo(matched);
      const resolvedVendorName = String(
        (existingHeader && existingHeader.VendorName) || main.VendorName || main.Supplier || ''
      ).trim();
      const resolvedShipToName = String(
        (existingHeader && existingHeader.ShipToName) || main.ShipToName || main.PlaceOfDelivery || ''
      ).trim();
      const matchedSup = activeTab === 'PurchaseOrder' ? findSupplierByName(suppliers, resolvedVendorName) : undefined;
      const matchedDest = activeTab === 'PurchaseOrder' ? findShipDestinationByName(shipDestinations, resolvedShipToName) : undefined;

      const initialHeader = existingHeader ? {
        ...existingHeader,
        DocTitle: activeTab === 'MaterialReceive' ? 'MATERIAL RECEIVE REPORT' : existingHeader.DocTitle,
        DocNoLabel: activeTab === 'MaterialReceive' && (!existingHeader.DocNoLabel || existingHeader.DocNoLabel === 'Doc No.') ? 'MRR No.' : existingHeader.DocNoLabel,
        MrqRef: existingHeader.MrqRef || (activeTab === 'PurchaseOrder' ? main.RequestID : '') || main.MrqRef || main.MRQNo || '',
        VendorName: existingHeader.VendorName || main.VendorName || main.Supplier || '',
        VendorAddress: existingHeader.VendorAddress || matchedSup?.Address || '',
        VendorCity: existingHeader.VendorCity || matchedSup?.City || '',
        VendorContact: existingHeader.VendorContact || matchedSup?.ContactPerson || '',
        VendorPhone: existingHeader.VendorPhone || matchedSup?.Phone || '',
        VendorEmail: existingHeader.VendorEmail || matchedSup?.Email || '',
        ShipToName: existingHeader.ShipToName || main.ShipToName || main.PlaceOfDelivery || '',
        ShipToAddress: existingHeader.ShipToAddress || matchedDest?.Address || '',
        ShipToContact: existingHeader.ShipToContact || matchedDest?.ContactPerson || '',
        ShipToPhone: existingHeader.ShipToPhone || matchedDest?.Phone || '',
        ShipToEmail: existingHeader.ShipToEmail || matchedDest?.Email || '',
        ApprovedBy: (activeTab === 'MaterialRequest' && (existingHeader.ApprovedBy === 'Ashley Moggy' || !existingHeader.ApprovedBy))
          ? 'General Manager'
          : (existingHeader.ApprovedBy || (activeTab === 'MaterialReceive' ? '' : 'General Manager')),
        Quotation: existingHeader.Quotation === 'Penawaran Harga' ? '' : (existingHeader.Quotation || ''),
        PriceCurrency: existingHeader.PriceCurrency === 'USD' ? 'USD' : 'IDR',
        Priority: existingHeader.Priority || main.Priority || 'Normal',
        NeededFor: existingHeader.NeededFor || main.NeededFor || '',
        UpdatedBy: existingHeader.UpdatedBy || latestMatchedEdit?.updatedBy || main.UpdatedBy || '',
        UpdatedAt: existingHeader.UpdatedAt || latestMatchedEdit?.updatedAt || main.UpdatedAt || ''
      } : {
        DocTitle: docTypeTitle,
        RequestID: targetId,
        DocNoLabel: activeTab === 'PurchaseOrder' ? 'PO No.' : activeTab === 'MaterialReceive' ? 'MRR No.' : activeTab === 'MaterialIssued' ? 'MIS No.' : activeTab === 'ItemList' ? 'Item Code' : 'MRQ No.',
        Date: main.Date ? String(main.Date).split('T')[0] : new Date().toISOString().split('T')[0],
        WellLoc: main.WellLoc || main.Location || 'YARD - PAMANUKAN',
        RigName: main.RigName || 'RIG SCD#20',
        Department: main.Department || 'DRILLING',
        Client: main.Client || 'PT. Pertamina EP',
        Project: main.Project || '',
        Priority: main.Priority || 'Normal',
        NeededFor: main.NeededFor || '',
        PurchaseBy: main.PurchaseBy || main.Supplier || 'Client / Company',
        Remark: main.Remark || 'Rig Site Operations',
        UserBy: main.UserBy || main.Department || 'WAREHOUSE RIG SCD #20',
        RecvdPostedBy: main.RecvdPostedBy || 'WAREHOUSE RIG SCD #20',
        Supplier: main.Supplier || main.VendorName || '',
        MrqRef: (activeTab === 'PurchaseOrder' ? main.RequestID : '') || main.MrqRef || main.MRQNo || '',
        PoNo: main.PoNo || main.PONO || '',
        MainGroup: main.MainGroup || '',
        PreparedBy: main.PreparedBy || 'Material Man',
        ReceivedByName: activeTab === 'MaterialReceive' ? '' : (main.ReceivedByName || main.UserBy || ''),
        ReceivedByTitle: main.ReceivedByTitle || 'MATERIAL MAN',
        ApprovedByName: activeTab === 'MaterialReceive' ? '' : (main.ApprovedByName || main.ApprovedBy || 'General Manager'),
        ApprovedByTitle: main.ApprovedByTitle || (activeTab === 'MaterialReceive' ? 'RIG MANAGER' : 'GENERAL MANAGER'),
        AcknowledgedBy: main.AcknowledgedBy || 'Rig Manager',
        ApprovedBy: activeTab === 'MaterialReceive' ? '' : (main.ApprovedBy || 'General Manager'),
        // Purchase Order defaults matching standard document (Quotation empty for manual input)
        Quotation: main.Quotation === 'Penawaran Harga' ? '' : (main.Quotation || ''),
        PriceCurrency: 'IDR',
        VendorName: main.VendorName || main.Supplier || '',
        VendorAddress: main.VendorAddress || matchedSup?.Address || '',
        VendorCity: main.VendorCity || matchedSup?.City || '',
        VendorContact: main.VendorContact || matchedSup?.ContactPerson || '',
        VendorPhone: main.VendorPhone || matchedSup?.Phone || '',
        VendorEmail: main.VendorEmail || matchedSup?.Email || '',
        ShipToName: main.ShipToName || main.PlaceOfDelivery || '',
        ShipToAddress: main.ShipToAddress || matchedDest?.Address || '',
        ShipToContact: main.ShipToContact || matchedDest?.ContactPerson || '',
        ShipToPhone: main.ShipToPhone || matchedDest?.Phone || '',
        ShipToEmail: main.ShipToEmail || matchedDest?.Email || '',
        Requisitioner: main.Requisitioner || '',
        ShipVia: main.ShipVia || '',
        Fob: main.Fob || '',
        ShippingTerms: main.ShippingTerms || '',
        UpdatedBy: latestMatchedEdit?.updatedBy || main.UpdatedBy || '',
        UpdatedAt: latestMatchedEdit?.updatedAt || main.UpdatedAt || ''
      };

      setPrintDocHeader(initialHeader);

      const effectiveMatchedRows =
        activeTab === 'PurchaseOrder'
          ? repairCorruptedPoUsdPrices(matched).pos
          : matched;

      const docRows: RecordRow[] = effectiveMatchedRows.map(r => {
        const itemCode = r.ItemID || targetId;
        const matchedItem = items.find(i => String(i.ItemID || '').trim().toLowerCase() === String(itemCode || '').trim().toLowerCase());
        const uom = r.UoM || (matchedItem ? matchedItem.UoM : 'ea');
        const qty = (r.Qty !== undefined && r.Qty !== '') ? r.Qty : 1;
        const numQty = parseNumberValue(qty);

        const hasOwnIdr = r.UnitPriceIDR !== undefined && r.UnitPriceIDR !== null && String(r.UnitPriceIDR).trim() !== '';
        const hasOwnUsd = r.UnitPriceUSD !== undefined && r.UnitPriceUSD !== null && String(r.UnitPriceUSD).trim() !== '';
        const hasAnyOwnPriceField = r.UnitPriceIDR !== undefined || r.UnitPriceUSD !== undefined;

        const rawUnitIDR = hasOwnIdr
          ? parseNumberValue(r.UnitPriceIDR)
          : (!hasAnyOwnPriceField && matchedItem ? parseNumberValue(matchedItem.UnitPriceIDR) : 0);
        const rawUnitUSD = hasOwnUsd
          ? parseNumberValue(r.UnitPriceUSD)
          : (!hasAnyOwnPriceField && matchedItem ? parseNumberValue(matchedItem.UnitPriceUSD) : 0);

        const unitPriceIDR = rawUnitIDR > 0 ? rawUnitIDR : (rawUnitUSD > 0 ? Math.round(rawUnitUSD * DEFAULT_EXCHANGE_RATE) : 0);
        const unitPriceUSD = rawUnitUSD > 0 ? rawUnitUSD : (unitPriceIDR > 0 ? parseFloat((unitPriceIDR / DEFAULT_EXCHANGE_RATE).toFixed(2)) : 0);
        const explicitTotalIDR = r.TotalPriceIDR !== undefined && r.TotalPriceIDR !== '' ? parseNumberValue(r.TotalPriceIDR) : 0;
        const explicitTotalUSD = r.TotalPriceUSD !== undefined && r.TotalPriceUSD !== '' ? parseNumberValue(r.TotalPriceUSD) : 0;
        const totalPriceIDR = explicitTotalIDR > 0 ? explicitTotalIDR : Math.round(numQty * unitPriceIDR);
        const totalPriceUSD = explicitTotalUSD > 0 ? explicitTotalUSD : parseFloat((numQty * unitPriceUSD).toFixed(2));

        return {
          Qty: qty,
          ItemID: itemCode,
          ItemName: r.ItemName || (matchedItem ? matchedItem.ItemName : r.Remark || 'Material Equipment'),
          UoM: uom,
          UnitPriceIDR: unitPriceIDR,
          TotalPriceIDR: totalPriceIDR,
          UnitPriceUSD: unitPriceUSD,
          TotalPriceUSD: totalPriceUSD,
          Stock: r.Stock !== undefined ? parseNumberValue(r.Stock) : (r.CurrentStock !== undefined ? parseNumberValue(r.CurrentStock) : ''),
          Department: r.Department || main.Department || '',
          Date: r.Date || initialHeader.Date || '',
          Priority: r.Priority || initialHeader.Priority || 'Normal',
          Remark: r.Remark || '',
          Attachment: r.Attachment,
          AttachmentName: r.AttachmentName,
          Attachments: r.Attachments
        };
      });

      docRows.forEach((row, idx) => {
        const itemCode = row.ItemID;
        const matchedItem = items.find(i => String(i.ItemID || '').trim().toLowerCase() === String(itemCode || '').trim().toLowerCase());
        if (matchedItem) {
          if (activeTab === 'MaterialIssued') {
            row.Stock = calculateIssuedStockOnHand({
              itemCode,
              targetDate: row.Date || initialHeader.Date,
              targetDocId: targetId,
              currentRowQty: row.Qty,
              rowIndexInDoc: idx,
              docItems: docRows,
              items,
              receives,
              issued,
            });
          } else {
            const normCode = String(itemCode || '').trim().toLowerCase();
            const stockIn = parseNumberValue(matchedItem.BaseStockIn) + receives.filter(rcv => String(rcv.ItemID || '').trim().toLowerCase() === normCode).reduce((acc, curr) => acc + parseNumberValue(curr.Qty), 0);
            const stockOut = parseNumberValue(matchedItem.BaseStockOut) + issued.filter(iss => String(iss.ItemID || '').trim().toLowerCase() === normCode).reduce((acc, curr) => acc + parseNumberValue(curr.Qty), 0);
            const lastStock = parseNumberValue(matchedItem.LastStock ?? matchedItem.CurrentStock ?? matchedItem.Stock);
            row.Stock = lastStock + stockIn - stockOut;
          }
        }
      });

      if (activeTab !== 'MaterialIssued') {
        for (let i = matched.length; i < 8; i++) {
          docRows.push({ Qty: '', ItemID: '', ItemName: '', UoM: '', UnitPriceIDR: '', TotalPriceIDR: '', UnitPriceUSD: '', TotalPriceUSD: '', Stock: '' });
        }
      }
      setPrintDocItems(docRows);
    } else {
      setPrintDocHeader({
        DocTitle: 'FORM MATERIAL DOCUMENT',
        RequestID: targetId,
        DocNoLabel: 'Doc No.',
        Date: new Date().toISOString().split('T')[0],
        WellLoc: 'Well - 05',
        RigName: 'Rig Silver City 20',
        Department: 'Mechanic',
        Client: 'PT. Pertamina EP',
        Project: 'Offshore & Onshore',
        Priority: 'Normal',
        PurchaseBy: 'Client / Company',
        Remark: 'Rig Site Operations',
        UserBy: 'Mechanic',
        PreparedBy: 'Material Man',
        AcknowledgedBy: 'Rig Manager',
        ApprovedBy: 'General Manager'
      });
      const docRows: RecordRow[] = [];
      for (let i = 0; i < 8; i++) {
        docRows.push({ Qty: '', ItemID: '', ItemName: '', UoM: '' });
      }
      setPrintDocItems(docRows);
    }
    setIsHeaderEditMode(canEditCurrentTab);
    setIsPrintModalOpen(true);
  };

  const handleSaveDocForm = (options?: {
    silent?: boolean;
    closeAfter?: boolean;
    header?: DocHeader;
    items?: RecordRow[];
    company?: CompanyHeader;
    toastMessage?: string;
  }) => {
    const activeDocId = printDocIdRef.current || printDocId;
    if (!activeDocId) return;
    if (!canEditCurrentTab) {
      if (!options?.silent) {
        requireEditPermission();
      }
      return;
    }

    const sourceHeader = options?.header ?? printDocHeader;
    const sourceItems = options?.items ?? printDocItems;
    const sourceCompany = options?.company ?? companyHeader;

    const stamp = getEditorStamp();
    const effectiveDocId = String(sourceHeader.RequestID || activeDocId).trim() || activeDocId;
    const stampedHeader: DocHeader = {
      ...sourceHeader,
      RequestID: effectiveDocId,
      ...stamp
    };
    const updatedDocHeaders = {
      ...latestStoreRef.current.savedDocHeaders,
      [effectiveDocId]: stampedHeader
    };
    if (!options?.closeAfter) {
      setPrintDocHeader(prev => ({
        ...prev,
        RequestID: effectiveDocId,
        ...stamp
      }));
    }
    setSavedDocHeaders(updatedDocHeaders);
    latestStoreRef.current.savedDocHeaders = updatedDocHeaders;
    latestStoreRef.current.companyHeader = sourceCompany;

    const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0];
    const currentData = getRawDataForTab(activeTab);
    const validDocItems = sourceItems.filter(i => i.ItemID || i.ItemName || (i.Qty !== undefined && i.Qty !== ''));
    const syncOptions = options?.closeAfter ? { debounceMs: 0 } : undefined;

    if (validDocItems.length > 0 && primaryKey) {
      const existingIdx = currentData.findIndex(r => String(r[primaryKey]) === String(activeDocId));
      const matchedDocRows = currentData.filter(r => String(r[primaryKey]) === String(activeDocId));
      const otherRecords = currentData.filter(r => String(r[primaryKey]) !== String(activeDocId));
      const firstMatched = matchedDocRows[0];

      // Only carry forward document-level metadata from firstMatched — NEVER item-specific fields
      // like UnitPriceUSD, UnitPriceIDR, TotalPriceUSD, TotalPriceIDR, Qty, ItemID, ItemName, UoM, Stock.
      const docLevelDefaults: RecordRow = firstMatched
        ? {
            ...(firstMatched.Supplier !== undefined ? { Supplier: firstMatched.Supplier } : {}),
            ...(firstMatched.PlaceOfDelivery !== undefined ? { PlaceOfDelivery: firstMatched.PlaceOfDelivery } : {}),
            ...(firstMatched.Status !== undefined ? { Status: firstMatched.Status } : {}),
            ...(firstMatched.Payment !== undefined ? { Payment: firstMatched.Payment } : {}),
            ...(firstMatched.RequestID !== undefined ? { RequestID: firstMatched.RequestID } : {}),
            ...(firstMatched.MrqRef !== undefined ? { MrqRef: firstMatched.MrqRef } : {}),
            ...(firstMatched.PoNo !== undefined ? { PoNo: firstMatched.PoNo } : {}),
          }
        : {};

      const isPoUsdForm = activeTab === 'PurchaseOrder' && stampedHeader.PriceCurrency === 'USD';

      const updatedDocRecords: RecordRow[] = validDocItems.map((item, idx) => {
        const ownPriorRow = matchedDocRows[idx];
        const attSourceRow = ownPriorRow || firstMatched;
        const baseRec: RecordRow = {
          ...docLevelDefaults,
          ...(attSourceRow && getRowAttachments(attSourceRow).length > 0
            ? buildAttachmentFields(getRowAttachments(attSourceRow))
            : {}),
          ...item,
          [primaryKey]: effectiveDocId,
          Date: sourceHeader.Date || ownPriorRow?.Date || firstMatched?.Date || new Date().toISOString().split('T')[0],
          Department: item.Department || sourceHeader.Department || ownPriorRow?.Department || firstMatched?.Department || 'Mechanic',
          WellLoc: sourceHeader.WellLoc || ownPriorRow?.WellLoc || firstMatched?.WellLoc || '',
          RigName: sourceHeader.RigName || ownPriorRow?.RigName || firstMatched?.RigName || '',
          Priority: item.Priority || sourceHeader.Priority || ownPriorRow?.Priority || firstMatched?.Priority || 'Normal',
          Remark: item.Remark || sourceHeader.Remark || ownPriorRow?.Remark || firstMatched?.Remark || '',
          ...stamp
        };

        if (activeTab === 'PurchaseOrder') {
          const parsedQty = parseFlexiblePriceInput(item.Qty);
          const numQty = parsedQty ?? 0;
          const parsedUnitUsd = parseFlexiblePriceInput(item.UnitPriceUSD);
          const parsedUnitIdr = parseFlexiblePriceInput(item.UnitPriceIDR);
          const parsedTotalUsd = parseFlexiblePriceInput(item.TotalPriceUSD);
          const parsedTotalIdr = parseFlexiblePriceInput(item.TotalPriceIDR);

          if (isPoUsdForm) {
            const finalUnitUsd = parsedUnitUsd !== null ? parseFloat(parsedUnitUsd.toFixed(2)) : 0;
            const finalUnitIdr = Math.round(finalUnitUsd * DEFAULT_EXCHANGE_RATE);
            const finalTotalUsd =
              parsedTotalUsd !== null
                ? parseFloat(parsedTotalUsd.toFixed(2))
                : parseFloat((numQty * finalUnitUsd).toFixed(2));
            const finalTotalIdr = Math.round(finalTotalUsd * DEFAULT_EXCHANGE_RATE);
            baseRec.Qty = parsedQty !== null ? parsedQty : item.Qty;
            baseRec.UnitPriceUSD = finalUnitUsd;
            baseRec.UnitPriceIDR = finalUnitIdr;
            baseRec.TotalPriceUSD = finalTotalUsd;
            baseRec.TotalPriceIDR = finalTotalIdr;
          } else {
            const finalUnitIdr = parsedUnitIdr !== null ? Math.round(parsedUnitIdr) : 0;
            const finalUnitUsd = parseFloat((finalUnitIdr / DEFAULT_EXCHANGE_RATE).toFixed(2));
            const finalTotalIdr =
              parsedTotalIdr !== null
                ? Math.round(parsedTotalIdr)
                : Math.round(numQty * finalUnitIdr);
            const finalTotalUsd = parseFloat((finalTotalIdr / DEFAULT_EXCHANGE_RATE).toFixed(2));
            baseRec.Qty = parsedQty !== null ? parsedQty : item.Qty;
            baseRec.UnitPriceIDR = finalUnitIdr;
            baseRec.UnitPriceUSD = finalUnitUsd;
            baseRec.TotalPriceIDR = finalTotalIdr;
            baseRec.TotalPriceUSD = finalTotalUsd;
          }
        }

        return baseRec;
      });

      if (activeTab === 'PurchaseOrder') {
        const poStatus = normalizePoStatus(firstMatched?.Status);
        const poPayment =
          poStatus === 'No Payment Yet'
            ? ''
            : poStatus === 'Full Payment'
            ? calculatePoFormTotals(updatedDocRecords, stampedHeader, items).grandTotal
            : (firstMatched?.Payment ?? '');
        const syncedMreq = String(sourceHeader.MrqRef || firstMatched?.RequestID || '').trim();
        const syncedSupplier = String(sourceHeader.VendorName || firstMatched?.Supplier || '').trim();
        const syncedDest = String(sourceHeader.ShipToName || firstMatched?.PlaceOfDelivery || '').trim();
        updatedDocRecords.forEach((rec) => {
          rec.RequestID = syncedMreq;
          if (syncedSupplier) rec.Supplier = syncedSupplier;
          if (syncedDest) rec.PlaceOfDelivery = syncedDest;
          rec.Status = poStatus;
          rec.Payment = poPayment;
        });
      }

      if (existingIdx >= 0) {
        const insertAt = Math.min(existingIdx, otherRecords.length);
        const nextData = [
          ...otherRecords.slice(0, insertAt),
          ...updatedDocRecords,
          ...otherRecords.slice(insertAt)
        ];
        updateDataForTab(activeTab, nextData, syncOptions);
      } else {
        updateDataForTab(activeTab, [...updatedDocRecords, ...otherRecords], syncOptions);
      }
    } else {
      const matchedForHeaderOnly = currentData.filter(r => String(r[primaryKey]) === String(activeDocId));
      const poFullGrandTotal =
        activeTab === 'PurchaseOrder'
          ? calculatePoFormTotals(matchedForHeaderOnly, stampedHeader, items).grandTotal
          : 0;
      const updatedData = currentData.map(r => {
        if (String(r[primaryKey]) === String(activeDocId)) {
          const nextRow: RecordRow = {
            ...r,
            [primaryKey]: effectiveDocId,
            Date: sourceHeader.Date || r.Date,
            Department: sourceHeader.Department || r.Department,
            Priority: sourceHeader.Priority || r.Priority,
            Remark: sourceHeader.Remark || r.Remark,
            ...stamp
          };
          if (activeTab === 'PurchaseOrder') {
            const poStatus = normalizePoStatus(r.Status);
            nextRow.RequestID = String(sourceHeader.MrqRef || r.RequestID || '').trim();
            if (sourceHeader.VendorName) nextRow.Supplier = String(sourceHeader.VendorName).trim();
            if (sourceHeader.ShipToName) nextRow.PlaceOfDelivery = String(sourceHeader.ShipToName).trim();
            nextRow.Status = poStatus;
            if (poStatus === 'No Payment Yet') nextRow.Payment = '';
            else if (poStatus === 'Full Payment') nextRow.Payment = poFullGrandTotal;
          }
          return nextRow;
        }
        return r;
      });
      updateDataForTab(activeTab, updatedData, syncOptions);
    }

    if (effectiveDocId !== activeDocId) {
      printDocIdRef.current = effectiveDocId;
      setPrintDocId(effectiveDocId);
    }
    if (!options?.silent) {
      showToast(options?.toastMessage || 'Form Header & Document saved successfully!');
    }
    if (options?.closeAfter) {
      setIsPrintModalOpen(false);
    }
  };

  const handleSaveColHeaders = (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireEditPermission()) return;
    const updated = {
      ...customColHeaders,
      ...editingColHeaders
    };
    setCustomColHeaders(updated);
    latestStoreRef.current.customColHeaders = updated;
    pushSyncToServer({ customColHeaders: updated });
    setIsColHeaderModalOpen(false);
    showToast('Column headers updated successfully!');
  };

  const openItemDetails = (itemId: string) => {
    flushPendingSync();
    const invMatch = getRawDataForTab('Inventory').find(i => String(i.ItemID).toLowerCase() === String(itemId).toLowerCase());
    const match = invMatch || items.find(i => String(i.ItemID).toLowerCase() === String(itemId).toLowerCase());
    if (match) {
      setViewingItem({ ...match });
      setEditingOriginalItemId(String(match.ItemID));
      setIsEditingInDetails(false);
      setIsItemDetailsModalOpen(true);
    } else {
      showToast('Item details not found', 'error');
    }
  };

  const handleSaveItemDetailsInline = (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingItem) return;
    if (!requireEditPermission('ItemList')) return;
    if (!viewingItem.ItemID || String(viewingItem.ItemID).trim() === '') {
      showToast('Mohon isi ItemID terlebih dahulu!', 'error');
      return;
    }
    if (!viewingItem.ItemName || String(viewingItem.ItemName).trim() === '') {
      showToast('Mohon isi ItemName terlebih dahulu!', 'error');
      return;
    }
    const { StockIn: _si, StockOut: _so, CurrentStock: _cs, TotalPriceUSD: _tu, TotalPriceAUD: _ta, TotalPriceIDR: _ti, Status: _st, ...cleanItem } = viewingItem;
    cleanItem.LastStock = parseNumberValue(cleanItem.LastStock);
    cleanItem.MinStock = parseNumberValue(cleanItem.MinStock);
    cleanItem.UnitPriceUSD = parseNumberValue(cleanItem.UnitPriceUSD);
    cleanItem.UnitPriceIDR = parseNumberValue(cleanItem.UnitPriceIDR);
    Object.assign(cleanItem, getEditorStamp());
    const orig = editingOriginalItemId || cleanItem.ItemID;
    const currentItems = [...latestStoreRef.current.items];
    const existingIdx = currentItems.findIndex(i => String(i.ItemID).toLowerCase() === String(orig).toLowerCase());

    let updatedItems: RecordRow[];
    if (existingIdx >= 0) {
      currentItems[existingIdx] = cleanItem;
      updatedItems = currentItems;
    } else {
      updatedItems = [cleanItem, ...currentItems];
    }

    updateDataForTab('ItemList', updatedItems);
    const updatedCurrentStock = parseNumberValue(cleanItem.LastStock) + parseNumberValue(viewingItem.StockIn) - parseNumberValue(viewingItem.StockOut);
    setViewingItem({ ...viewingItem, ...cleanItem, CurrentStock: updatedCurrentStock });
    setIsEditingInDetails(false);
    showToast('Item updated successfully!');
  };

  const openQrModal = (item: RecordRow) => {
    setQrItem(item);
    setQrCopies(6);
    setIsQrModalOpen(true);
  };

  const openSpreadsheetModal = () => {
    setIsSpreadsheetModalOpen(true);
  };

  const handlePullSync = async (customUrl?: string) => {
    try {
      if (customUrl) {
        const resp = await fetch(customUrl);
        if (resp.ok) {
          const csvText = await resp.text();
          const lines = csvText.split('\n').filter(l => l.trim().length > 0);
          if (lines.length > 1) {
            const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
            const parsedRecords: RecordRow[] = lines.slice(1).map((line, rIdx) => {
              const cells = line.split(',').map(c => c.trim().replace(/^"|"$/g, ''));
              const rowObj: RecordRow = { _rowIndex: rIdx + 2 };
              headers.forEach((h, cIdx) => {
                rowObj[h] = cells[cIdx] || '';
              });
              return rowObj;
            });
            if (parsedRecords.length > 0) {
              const itemMap = new Map<string, RecordRow>();
              latestStoreRef.current.items.forEach(p => {
                if (p.ItemID) itemMap.set(String(p.ItemID).toLowerCase(), p);
              });
              const stamp = getEditorStamp();
              parsedRecords.forEach(rec => {
                const key = rec.ItemID ? String(rec.ItemID).toLowerCase() : null;
                if (key) {
                  itemMap.set(key, { ...(itemMap.get(key) || {}), ...rec, ...stamp });
                } else {
                  itemMap.set(`_custom_${Math.random()}`, { ...rec, ...stamp });
                }
              });
              const updatedItems = Array.from(itemMap.values());
              setItems(updatedItems);
              latestStoreRef.current.items = updatedItems;
              await pushSyncToServer({ items: updatedItems });
              showToast(`Google Sheets CSV synchronized (${parsedRecords.length} records updated)!`);
              return;
            }
          }
        }
      }

      // 1. Direct fetch from Firebase Firestore
      const firestoreStore = await fetchFullStoreFromFirestore();
      if (firestoreStore) {
        applyHydratedStore(firestoreStore);
        setIsFirebaseConnected(true);
        showToast('Data refreshed directly from Firebase Firestore!');
        return;
      }
      showToast('Firebase Firestore data is already up to date.');
    } catch {
      showToast('Failed to sync with Firebase Firestore.', 'error');
    }
  };

  const handlePushSync = async () => {
    try {
      await pushSyncToServer();
      if (isFirestoreQuotaExceeded()) {
        showToast('Tersimpan di server lokal. Kuota tulis harian Firestore sedang habis.', 'error');
      } else {
        showToast('ERP data synchronized across all devices successfully!');
      }
    } catch {
      showToast('Offline sync using local cache', 'error');
    }
  };

  const handleExportAllSheetsCSV = () => {
    handleExportCSV();
  };

  const inventoryItems = getRawDataForTab('Inventory');
  const itemsNeedingOrder = inventoryItems.filter(item => {
    const cur = parseNumberValue(item.CurrentStock);
    const min = parseNumberValue(item.MinStock);
    return cur <= min;
  });

  const handleCreateSingleRequestFromReorder = (item: RecordRow) => {
    if (!requireEditPermission('MaterialRequest')) return;
    setIsReorderModalOpen(false);
    setActiveTab('MaterialRequest');
    const cur = parseNumberValue(item.CurrentStock);
    const min = parseNumberValue(item.MinStock);
    const deficit = Math.max(1, min - cur);
    const stamp = getEditorStamp();

    const nextReqId = getNextSimpleDocId('MaterialRequest', requests);
    const schema = TAB_SCHEMAS['MaterialRequest'] || [];
    const newObj: RecordRow = {};
    schema.forEach(col => {
      if (col === 'RequestID') newObj[col] = nextReqId;
      else if (col === 'Date') newObj[col] = new Date().toISOString().split('T')[0];
      else if (col === 'Status') newObj[col] = 'Pending';
      else if (col === 'Priority') newObj[col] = 'Urgent';
      else if (col === 'ItemID') newObj[col] = item.ItemID || '';
      else if (col === 'ItemName') newObj[col] = item.ItemName || '';
      else if (col === 'Qty') newObj[col] = deficit;
      else if (col === 'UoM') newObj[col] = item.UoM || 'Pcs';
      else if (col === 'Remark') newObj[col] = 'Auto-reorder requirement (Stok <= Min Stock)';
      else if (col === 'Department') newObj[col] = 'Purchasing';
      else if (col === 'UpdatedBy') newObj[col] = stamp.UpdatedBy;
      else newObj[col] = '';
    });
    newObj.UpdatedAt = stamp.UpdatedAt;
    newObj.UpdatedAtISO = stamp.UpdatedAtISO;

    setEditingRecord(newObj);
    setEditingRowIndex(null);
    setIsSingleModalOpen(true);
    showToast(`Material Request form prepared for ${item.ItemName}`);
  };

  const handleCreateBatchRequestFromReorder = (orderItems: RecordRow[]) => {
    if (!requireEditPermission('MaterialRequest')) return;
    setIsReorderModalOpen(false);
    setActiveTab('MaterialRequest');
    const today = new Date().toISOString().split('T')[0];
    const nextReqId = getNextSimpleDocId('MaterialRequest', requests);
    const stamp = getEditorStamp();

    const rows = orderItems.map(item => {
      const cur = Number(item.CurrentStock) || 0;
      const min = Number(item.MinStock) || 0;
      const deficit = Math.max(1, min - cur);

      return {
        RequestID: nextReqId,
        Date: today,
        Department: 'Purchasing',
        Priority: 'Urgent',
        Status: 'Pending',
        ItemID: item.ItemID || '',
        ItemName: item.ItemName || '',
        Qty: deficit,
        UoM: item.UoM || 'Pcs',
        Remark: 'Auto-reorder (Batch Need Order)',
        ...stamp
      };
    });

    setMultiRows(rows.length > 0 ? rows : [{ RequestID: nextReqId, Date: today, Department: 'Purchasing', Priority: 'Normal', ...stamp }]);
    setIsMultiModalOpen(true);
    showToast(`${orderItems.length} items prepared in Multi-Record Material Request!`);
  };

  // --- Request Comments & @Mention Notifications ---
  const currentNormUsername = normalizeUsername(currentUser?.username);

  const myMentionNotifications = React.useMemo(() => {
    if (!currentNormUsername) return [];
    return notifications.filter(
      (n) => normalizeUsername(n.targetUsername) === currentNormUsername
    );
  }, [notifications, currentNormUsername]);

  const unreadMentionCount = React.useMemo(
    () => myMentionNotifications.filter((n) => !n.read).length,
    [myMentionNotifications]
  );

  // Reset known notification tracking when switching accounts
  useEffect(() => {
    knownNotifIdsRef.current = new Set(myMentionNotifications.map((n) => n.id));
    hasInitializedNotifsRef.current = Boolean(currentNormUsername && isFirestoreHydratedRef.current);
  }, [currentNormUsername]);

  // Show live toast immediately when another user mentions the logged-in user
  useEffect(() => {
    if (!currentNormUsername) return;
    if (!hasInitializedNotifsRef.current) {
      if (isFirestoreHydratedRef.current || notifications.length > 0) {
        knownNotifIdsRef.current = new Set(myMentionNotifications.map((n) => n.id));
        hasInitializedNotifsRef.current = true;
      }
      return;
    }

    const newlyArrived = myMentionNotifications.filter(
      (n) => !n.read && !knownNotifIdsRef.current.has(n.id)
    );
    myMentionNotifications.forEach((n) => knownNotifIdsRef.current.add(n.id));

    newlyArrived.slice(0, 3).forEach((n) => {
      const preview = n.message.length > 60 ? `${n.message.slice(0, 60)}...` : n.message;
      showToast(`${n.fromFullname || n.fromUsername} menyebut Anda di ${n.requestId}: "${preview}"`);
    });
  }, [myMentionNotifications, currentNormUsername, notifications.length]);

  const getCommentsForRequestId = (reqId: string): RequestComment[] => {
    const norm = String(reqId || '').trim().toLowerCase();
    if (!norm) return [];
    return requestComments.filter(
      (c) => String(c.requestId || '').trim().toLowerCase() === norm
    );
  };

  const syncCommentsAndNotifications = (
    nextComments: RequestComment[],
    nextNotifications: UserNotification[]
  ) => {
    const trimmedComments = nextComments.slice(-500);
    const trimmedNotifications = nextNotifications.slice(-300);
    setRequestComments(trimmedComments);
    setNotifications(trimmedNotifications);
    latestStoreRef.current.requestComments = trimmedComments;
    latestStoreRef.current.notifications = trimmedNotifications;
    hasUnsavedChangesRef.current = true;
    pushSyncToServer(
      {
        requestComments: trimmedComments,
        notifications: trimmedNotifications,
      },
      { debounceMs: 0 }
    );
  };

  const handleOpenRequestComments = (reqId: string) => {
    const cleanId = String(reqId || '').trim();
    if (!cleanId) return;
    setActiveCommentRequestId(cleanId);

    // Automatically mark unread mentions on this Request for the current user as read
    if (currentNormUsername) {
      const targetNorm = cleanId.toLowerCase();
      let changed = false;
      const nextNotifs = latestStoreRef.current.notifications.map((n) => {
        if (
          !n.read &&
          normalizeUsername(n.targetUsername) === currentNormUsername &&
          String(n.requestId || '').trim().toLowerCase() === targetNorm
        ) {
          changed = true;
          return { ...n, read: true };
        }
        return n;
      });
      if (changed) {
        syncCommentsAndNotifications(latestStoreRef.current.requestComments, nextNotifs);
      }
    }
  };

  const handleAddRequestComment = (
    reqId: string,
    text: string,
    mentions: string[]
  ) => {
    if (!currentUser) return;
    const cleanReqId = String(reqId || '').trim();
    const cleanText = String(text || '').trim().slice(0, 1500);
    if (!cleanReqId || !cleanText) return;

    const now = new Date();
    const formattedAt = now.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    const commentId = `cmt_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`;
    const authorNorm = normalizeUsername(currentUser.username);
    const uniqueMentions = Array.from(
      new Set((mentions || []).map((m) => normalizeUsername(m)).filter(Boolean))
    );

    const newComment: RequestComment = {
      id: commentId,
      requestId: cleanReqId,
      authorUsername: currentUser.username,
      authorFullname: currentUser.fullname || currentUser.username,
      authorRole: currentUser.role || '',
      text: cleanText,
      mentions: uniqueMentions,
      createdAt: formattedAt,
      createdAtISO: now.toISOString(),
    };

    const newNotifs: UserNotification[] = uniqueMentions
      .filter((targetNorm) => targetNorm !== authorNorm)
      .map((targetNorm) => ({
        id: `ntf_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}_${targetNorm}`,
        type: 'mention',
        targetUsername: targetNorm,
        fromUsername: currentUser.username,
        fromFullname: currentUser.fullname || currentUser.username,
        requestId: cleanReqId,
        commentId,
        message: formatCommentPreviewText(cleanText).slice(0, 280),
        createdAt: formattedAt,
        createdAtISO: now.toISOString(),
        read: false,
      }));

    const nextComments = [...latestStoreRef.current.requestComments, newComment];
    const nextNotifications = [...latestStoreRef.current.notifications, ...newNotifs];
    syncCommentsAndNotifications(nextComments, nextNotifications);

    if (newNotifs.length > 0) {
      showToast(`Komentar terkirim & notifikasi dikirim ke ${newNotifs.length} user!`);
    } else {
      showToast('Komentar berhasil ditambahkan!');
    }
  };

  const handleDeleteRequestComment = (commentId: string) => {
    const nextComments = latestStoreRef.current.requestComments.filter(
      (c) => c.id !== commentId
    );
    const nextNotifications = latestStoreRef.current.notifications.filter(
      (n) => n.commentId !== commentId
    );
    syncCommentsAndNotifications(nextComments, nextNotifications);
    showToast('Komentar dihapus.');
  };

  const handleOpenMentionNotification = (notif: UserNotification) => {
    const nextNotifs = latestStoreRef.current.notifications.map((n) =>
      n.id === notif.id ? { ...n, read: true } : n
    );
    syncCommentsAndNotifications(latestStoreRef.current.requestComments, nextNotifs);
    setIsMentionNotifModalOpen(false);
    setActiveTab('MaterialRequest');
    setActiveCommentRequestId(notif.requestId);
  };

  const handleMarkAllMentionsRead = () => {
    if (!currentNormUsername) return;
    let changed = false;
    const nextNotifs = latestStoreRef.current.notifications.map((n) => {
      if (!n.read && normalizeUsername(n.targetUsername) === currentNormUsername) {
        changed = true;
        return { ...n, read: true };
      }
      return n;
    });
    if (changed) {
      syncCommentsAndNotifications(latestStoreRef.current.requestComments, nextNotifs);
      showToast('Semua notifikasi mention ditandai sudah dibaca.');
    }
  };

  const handleDeleteMentionNotification = (notifId: string) => {
    const nextNotifs = latestStoreRef.current.notifications.filter((n) => n.id !== notifId);
    syncCommentsAndNotifications(latestStoreRef.current.requestComments, nextNotifs);
  };

  const canDeleteAnyComment =
    isCurrentUserSuperAdmin ||
    String(currentUser?.role || '').trim().toLowerCase() === 'admin';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 font-sans text-slate-800 dark:text-slate-100 antialiased selection:bg-yellow-400 selection:text-slate-900 transition-colors">
      
      {/* Toast Floating Notifications */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col space-y-2 pointer-events-none">
        {toasts.map(t => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-2xl shadow-xl text-xs font-bold flex items-center space-x-2.5 pointer-events-auto transition-all duration-300 transform translate-y-0 opacity-100 ${
              t.type === 'success' ? 'bg-slate-900 text-white border border-slate-800' : 'bg-rose-600 text-white'
            }`}
          >
            <i className={`fa-solid ${t.type === 'success' ? 'fa-circle-check text-emerald-400' : 'fa-circle-exclamation'} text-sm`}></i>
            <span>{t.message}</span>
          </div>
        ))}
      </div>

      {/* STANDALONE PUBLIC RACK QR VIEW (when scanned via smartphone camera before login) */}
      {!currentUser && urlRackParam && (
        <RackQrModal
          inventoryItems={inventoryItems}
          companyHeader={companyHeader}
          initialMode="view"
          initialRackName={urlRackParam}
          isStandalonePublicView
          onClose={closeRackQrModal}
          onOpenLightbox={(src, caption) => {
            setLightboxSrc(src);
            setLightboxCaption(caption);
            setIsLightboxOpen(true);
          }}
        />
      )}

      {/* LOGIN OVERLAY SCREEN */}
      {!currentUser && !urlRackParam && (
        <LoginModal
          users={users}
          onLoginSuccess={handleLoginSuccess}
          onSignUpUser={handleSignUpUser}
          showToast={showToast}
        />
      )}

      {/* MAIN APPLICATION CONTAINER */}
      {currentUser && (
        <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 transition-colors">
          
          <Header
            activeTab={activeTab}
            setActiveTab={(tab) => {
              flushPendingSync();
              setActiveTab(tab);
              setSearchTerm('');
              setFilterColumn('all');
              setCurrentPage(1);
            }}
            currentUser={currentUser}
            onLogout={handleLogout}
            onSyncSheets={openSpreadsheetModal}
            itemsCount={items.length}
            itemsNeedingOrderCount={itemsNeedingOrder.length}
            onOpenReorderModal={() => setIsReorderModalOpen(true)}
            unreadMentionCount={unreadMentionCount}
            onOpenMentionNotifications={() => setIsMentionNotifModalOpen(true)}
            isDarkMode={isDarkMode}
            onToggleDarkMode={toggleDarkMode}
            isFirebaseConnected={isFirebaseConnected}
            isSavingToFirestore={isSavingToFirestore}
            isFirestoreQuotaBlocked={isFirestoreQuotaBlocked}
            isReconnectingFirestore={isReconnectingFirestore}
            canAccessUsersTab={canAccessUsers}
            isViewOnly={isAccountViewOnly}
          />

          <div className="flex-grow flex flex-col min-w-0">
            <main className="container mx-auto px-3 sm:px-6 py-4 sm:py-8 flex-grow max-w-7xl">
              {isFirestoreQuotaBlocked && !isQuotaBannerDismissed && (
                <div className="mb-4 rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-950 dark:text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-bold flex items-center gap-2">
                      <span>Kuota harian gratis Firestore habis (resource-exhausted)</span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200/80 dark:bg-amber-900/70 text-amber-950 dark:text-amber-100">
                        <i className={`fa-solid fa-rotate ${isReconnectingFirestore ? 'animate-spin' : ''}`}></i>
                        {isReconnectingFirestore ? 'Menghubungkan ulang...' : 'Auto-Reconnect Aktif'}
                      </span>
                    </p>
                    <p className="text-[11px] opacity-90">
                      Perubahan data tetap aman tersimpan di server aplikasi. Aplikasi akan otomatis menghubungkan ulang ke Firebase Firestore dan menyinkronkan semua data begitu kuota harian reset (pukul 00:00 Pacific Time / info kuota:{' '}
                      <a
                        href="https://firebase.google.com/pricing#cloud-firestore"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-bold"
                      >
                        firebase.google.com/pricing
                      </a>
                      ) atau setelah paket database di-upgrade.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isReconnectingFirestore}
                      onClick={() => {
                        attemptFirestoreReconnect({ manual: true });
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-slate-700 font-bold text-[11px] transition cursor-pointer disabled:opacity-60 disabled:cursor-wait flex items-center gap-1.5"
                    >
                      <i className={`fa-solid fa-rotate ${isReconnectingFirestore ? 'animate-spin' : ''}`}></i>
                      {isReconnectingFirestore ? 'Memeriksa...' : 'Coba Hubungkan Ulang'}
                    </button>
                    <a
                      href={FIRESTORE_DATABASE_UPGRADE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] transition"
                    >
                      Upgrade Firestore
                    </a>
                    <button
                      type="button"
                      onClick={() => setIsQuotaBannerDismissed(true)}
                      className="px-2.5 py-1.5 rounded-xl bg-amber-200/70 dark:bg-amber-900/60 hover:bg-amber-200 text-amber-950 dark:text-amber-100 font-bold text-[11px] cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'Dashboard' && (
                <DashboardView
                  items={items}
                  requests={requests}
                  purchaseOrders={purchaseOrders}
                  receives={receives}
                  issued={issued}
                  inventoryItems={inventoryItems}
                  setActiveTab={setActiveTab}
                  onOpenReorderModal={() => setIsReorderModalOpen(true)}
                />
              )}

              {activeTab !== 'Dashboard' && (
                <div className="space-y-4 sm:space-y-5">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 sm:gap-4 bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-3xl shadow-xs border border-slate-100 dark:border-slate-800 transition-colors">
                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                      <h2 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white uppercase tracking-wider">
                        {activeTab.replace(/([A-Z])/g, ' $1').trim()}
                      </h2>

                      {['ItemList', 'Inventory', 'MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab) && (
                        <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                          <button
                            onClick={() => { setCurrentViewMode('report'); setCurrentPage(1); }}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl transition cursor-pointer text-xs ${
                              currentViewMode === 'report' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs font-bold' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Report View
                          </button>
                          <button
                            onClick={() => { setCurrentViewMode('list'); setCurrentPage(1); }}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl transition cursor-pointer text-xs ${
                              currentViewMode === 'list' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs font-bold' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            List View
                          </button>
                        </div>
                      )}

                      {!canEditCurrentTab && activeTab !== 'Inventory' && (
                        <span
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
                          title="Akun Anda hanya memiliki izin lihat pada modul ini"
                        >
                          <i className="fa-solid fa-eye text-amber-500 text-[10px]"></i>
                          Mode Hanya Lihat
                        </span>
                      )}

                      <span
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50/80 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-200/80 dark:border-amber-800/60 text-[11px] font-semibold"
                        title="Pengguna terakhir yang mengubah data pada file/modul ini"
                      >
                        <i className="fa-solid fa-user-pen text-amber-500 text-[10px]"></i>
                        <span>
                          Last edit by:{' '}
                          <strong className="font-extrabold">
                            {activeSheetLastEdit?.updatedBy || 'System'}
                          </strong>
                          {activeSheetLastEdit?.updatedAt && (
                            <span className="ml-1 text-[10px] opacity-80">
                              &bull; {activeSheetLastEdit.updatedAt}
                            </span>
                          )}
                        </span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full md:w-auto">
                      <select
                        value={filterColumn}
                        onChange={(e) => { setFilterColumn(e.target.value); setCurrentPage(1); }}
                        className="w-full sm:w-auto border border-slate-200 dark:border-slate-700 rounded-2xl px-3 py-2 sm:px-3.5 sm:py-2.5 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 shadow-xs cursor-pointer"
                      >
                        <option value="all">All Columns</option>
                        {getDisplayColumns().map(col => (
                          <option key={col} value={col}>{getColLabel(col)}</option>
                        ))}
                      </select>

                      <div className="relative w-full sm:w-auto flex-grow md:flex-grow-0">
                        <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 transform -translate-y-1/2 text-slate-400 dark:text-slate-500 text-xs"></i>
                        <input
                          type="text"
                          value={searchTerm}
                          onFocus={() => setIsSearchDropdownOpen(true)}
                          onBlur={() => setIsSearchDropdownOpen(false)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setIsSearchDropdownOpen(false);
                          }}
                          onChange={(e) => {
                            setSearchTerm(e.target.value);
                            setCurrentPage(1);
                            setIsSearchDropdownOpen(true);
                          }}
                          placeholder="Ketik beberapa karakter..."
                          className={`pl-10 ${searchTerm ? 'pr-20' : 'pr-4'} py-2 sm:py-2.5 border border-slate-200 dark:border-slate-700 rounded-2xl text-xs w-full sm:w-56 md:w-68 focus:ring-2 focus:ring-yellow-400 focus:bg-white dark:focus:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none bg-slate-50 dark:bg-slate-800 shadow-xs`}
                        />
                        {searchTerm && (
                          <div className="absolute right-2.5 top-1/2 transform -translate-y-1/2 flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10px] font-black">
                              {filteredData.length}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setSearchTerm('');
                                setCurrentPage(1);
                                setIsSearchDropdownOpen(false);
                              }}
                              title="Hapus pencarian"
                              className="w-5 h-5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600 flex items-center justify-center text-xs font-bold cursor-pointer"
                            >
                              &times;
                            </button>
                          </div>
                        )}
                        {isSearchDropdownOpen && searchTerm.trim().length >= 2 && (
                          <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl overflow-hidden max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                            <div className="px-3.5 py-1.5 bg-slate-50 dark:bg-slate-800/80 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
                              <span>Hasil Cepat ({filteredData.length})</span>
                              <span>Klik untuk fokus</span>
                            </div>
                            {filteredData.length === 0 ? (
                              <div className="px-3.5 py-3 text-xs text-slate-400 font-medium">
                                Tidak ada data yang cocok dengan &quot;{searchTerm}&quot;
                              </div>
                            ) : (
                              filteredData.slice(0, 6).map((item, sIdx) => {
                                const pk = (TAB_SCHEMAS[activeTab] || [])[0] || 'ItemID';
                                const pkVal = item[pk] || item.ItemID || `#${sIdx + 1}`;
                                const labelVal = item.ItemName || item.Fullname || item.Username || item.Category || '';
                                return (
                                  <button
                                    key={`quick-search-${sIdx}`}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      setSearchTerm(String(pkVal));
                                      setCurrentPage(1);
                                      setIsSearchDropdownOpen(false);
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs hover:bg-yellow-50 dark:hover:bg-slate-800 transition flex items-center justify-between gap-2 cursor-pointer"
                                  >
                                    <div className="min-w-0 truncate">
                                      <span className="font-black text-indigo-600 dark:text-indigo-400 mr-2">{String(pkVal)}</span>
                                      <span className="font-semibold text-slate-700 dark:text-slate-200">{String(labelVal)}</span>
                                    </div>
                                    {item.Status && (
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                                        {item.Status}
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between sm:justify-start space-x-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 px-3 sm:px-3.5 py-2 sm:py-2.5 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xs w-full sm:w-auto">
                        <span>Show:</span>
                        <select
                          value={rowsPerPage}
                          onChange={(e) => { setRowsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                          className="bg-transparent text-xs font-black outline-none cursor-pointer text-slate-800 dark:text-slate-100"
                        >
                          <option value={10} className="dark:bg-slate-800">10</option>
                          <option value={25} className="dark:bg-slate-800">25</option>
                          <option value={50} className="dark:bg-slate-800">50</option>
                        </select>
                      </div>

                      {canEditCurrentTab && (activeTab === 'MaterialReceive' || activeTab === 'MaterialIssued') && (
                        <button
                          onClick={() => {
                            setQrScanTargetRowIndex(null);
                            setIsQrScannerInputOpen(true);
                          }}
                          className="bg-yellow-400 hover:bg-yellow-500 text-slate-900 font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-yellow-400/20 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                          title="Scan QR Code to enter Material Receive / Issued data"
                        >
                          <i className="fa-solid fa-qrcode"></i> Scan QR Input
                        </button>
                      )}

                      {canEditCurrentTab && (
                        activeTab === 'PurchaseOrder' ? (
                          <button
                            onClick={() => openSingleModal()}
                            className="bg-amber-500 hover:bg-amber-600 text-white font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-amber-500/20 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                            title="Buat Purchase Order dengan mengambil item dari Nomor Material Request (MREQ)"
                          >
                            <i className="fa-solid fa-file-import text-[11px]"></i> + Buat PO dari Request
                          </button>
                        ) : (
                          <>
                            {activeTab === 'Users' && isCurrentUserSuperAdmin && (
                              <button
                                onClick={openAddSuperAdminModal}
                                className="bg-slate-900 hover:bg-slate-800 dark:bg-amber-400 dark:hover:bg-amber-300 text-amber-400 dark:text-slate-950 font-extrabold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto border border-amber-400/50"
                                title="Tambahkan akun Super Admin baru dengan akses penuh seluruh sistem"
                              >
                                <i className="fa-solid fa-crown text-[11px]"></i> + Tambah Super Admin
                              </button>
                            )}
                            <button
                              onClick={() => openSingleModal()}
                              className="bg-amber-500 hover:bg-amber-600 text-white font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-amber-500/20 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                              title="Form modal untuk mengisi data baru"
                            >
                              <i className="fa-solid fa-plus text-[10px]"></i> + New
                            </button>
                            <button
                              onClick={() => openMultiModal()}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                              title="Tambah banyak data sekaligus (Batch Multi Record Entry)"
                            >
                              <i className="fa-solid fa-layer-group text-[10px]"></i> + Add Multiple
                            </button>
                          </>
                        )
                      )}

                      {canMultiDelete && selectedRowIndices.length > 0 && (
                        <button
                          onClick={promptBatchDelete}
                          className="bg-rose-600 hover:bg-rose-700 text-white font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-rose-600/25 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto animate-fadeIn"
                          title="Hapus semua data yang dipilih sekaligus"
                        >
                          <i className="fa-solid fa-trash-can text-[11px]"></i> Hapus Terpilih ({selectedRowIndices.length})
                        </button>
                      )}

                      {(activeTab === 'ItemList' || activeTab === 'Inventory') && (
                        <>
                          <button
                            onClick={() => openRackQrModal('print')}
                            className="bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-yellow-400 font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto border border-slate-700"
                            title="Cetak QR Code sesuai Rak / Lokasi agar bisa dipindai untuk melihat barang di rak tersebut"
                          >
                            <i className="fa-solid fa-qrcode"></i> Cetak QR Rak
                          </button>
                          <button
                            onClick={() => openRackQrModal('scan')}
                            className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-extrabold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-yellow-400/20 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                            title="Scan QR Rak untuk melihat daftar barang yang ada di rak tersebut"
                          >
                            <i className="fa-solid fa-camera"></i> Scan QR Rak
                          </button>
                        </>
                      )}

                      {activeTab === 'Inventory' && (
                        <button
                          onClick={() => setIsExportExcelModalOpen(true)}
                          className="bg-green-700 hover:bg-green-800 text-white font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-green-700/25 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                          title="Export Inventory Sheet (.xlsx) — bisa pilih 1 atau beberapa bulan (sheet terpisah + List IN & OUT digabung)"
                        >
                          <i className="fa-solid fa-file-excel text-[11px]"></i> Export Excel
                        </button>
                      )}

                      {(activeTab === 'MaterialRequest' || activeTab === 'PurchaseOrder') && (
                        <button
                          onClick={() => setDocExportExcelModalType(activeTab)}
                          className="bg-green-700 hover:bg-green-800 text-white font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-green-700/25 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                          title={`Export Excel ${activeTab === 'PurchaseOrder' ? 'Purchase Order' : 'Material Request'} (.xlsx) per Bulan atau per Tahun`}
                        >
                          <i className="fa-solid fa-file-excel text-[11px]"></i> Export Excel
                        </button>
                      )}

                      <button
                        onClick={handleExportCSV}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2 transition cursor-pointer w-full sm:w-auto"
                      >
                        <i className="fa-solid fa-file-csv text-[10px]"></i> Export CSV
                      </button>
                    </div>
                  </div>

                  {/* Data Content View (Data List View or Spreadsheet Table View) */}
                  {activeTab === 'Users' && !canAccessUsers ? (
                    <div className="bg-white dark:bg-slate-900 rounded-3xl p-10 text-center border border-slate-200 dark:border-slate-800 shadow-md space-y-4 my-6 max-w-lg mx-auto">
                      <div className="w-16 h-16 bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-3xl flex items-center justify-center text-2xl mx-auto shadow-inner">
                        <i className="fa-solid fa-lock"></i>
                      </div>
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Akses Dibatasi (Restricted Access)</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Hanya akun dengan izin kelola pengguna (<span className="font-extrabold text-amber-600 dark:text-amber-400">Users &amp; Izin Akun</span>) yang dapat membuka halaman ini.
                      </p>
                      <button
                        onClick={() => setActiveTab('Dashboard')}
                        className="px-5 py-2.5 bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs rounded-2xl shadow-md transition cursor-pointer"
                      >
                        Kembali ke Dashboard
                      </button>
                    </div>
                  ) : isDocumentReportTab ? (
                    <div className="space-y-4">
                      {reportPageDocIds.length === 0 ? (
                        <div className="bg-white dark:bg-slate-900 rounded-3xl p-10 text-center text-slate-400 dark:text-slate-500 border border-slate-100 dark:border-slate-800 font-medium flex flex-col items-center justify-center gap-3">
                          <div>No Data Found</div>
                          {canEditCurrentTab && (
                            <div className="flex items-center gap-2 mt-1">
                              {activeTab === 'PurchaseOrder' ? (
                                <button
                                  onClick={() => openSingleModal()}
                                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-2xl transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                                >
                                  <i className="fa-solid fa-file-import"></i> + Buat PO dari Request
                                </button>
                              ) : (
                                <>
                                  <button
                                    onClick={() => openSingleModal()}
                                    className="px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-2xl transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                                  >
                                    <i className="fa-solid fa-plus"></i> + New Record
                                  </button>
                                  <button
                                    onClick={() => openMultiModal()}
                                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-2xl transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                                  >
                                    <i className="fa-solid fa-layer-group"></i> + Add Multiple Records
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                          {reportPageDocIds.map((docId) => (
                            <button
                              key={`report-doc-${activeTab}-${docId}`}
                              type="button"
                              onClick={() => openPrintModal(docId)}
                              className="group bg-white dark:bg-slate-900 rounded-2xl px-4 py-4 border border-slate-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-400 hover:bg-amber-50/40 dark:hover:bg-amber-950/20 shadow-xs hover:shadow-md transition flex items-center justify-between gap-3 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 group-hover:bg-amber-400 group-hover:text-slate-950 flex items-center justify-center text-sm shrink-0 transition">
                                  <i className="fa-solid fa-file-lines"></i>
                                </span>
                                <span className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                                  {docId}
                                </span>
                              </div>
                              <i className="fa-solid fa-chevron-right text-xs text-slate-400 group-hover:text-amber-500 transition shrink-0"></i>
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Pagination for Document ID Report View */}
                      <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 rounded-3xl shadow-xs border border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row justify-between items-center text-xs gap-3">
                        <span className="text-slate-500 dark:text-slate-400 font-semibold">
                          Showing {reportTotalDocs === 0 ? 0 : reportStartIdx + 1} to {Math.min(reportStartIdx + reportRowsPerPage, reportTotalDocs)} of {reportTotalDocs} documents
                        </span>
                        <div className="flex items-center space-x-2">
                          <button
                            disabled={currentPage === 1}
                            onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                            className="px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 text-xs font-bold shadow-xs cursor-pointer"
                          >
                            Prev
                          </button>
                          <span className="px-3 py-2 font-bold text-slate-700 dark:text-slate-300">
                            Page {currentPage} of {reportMaxPages}
                          </span>
                          <button
                            disabled={currentPage === reportMaxPages || reportMaxPages === 0}
                            onClick={() => setCurrentPage(prev => Math.min(reportMaxPages, prev + 1))}
                            className="px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 text-xs font-bold shadow-xs cursor-pointer"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : currentViewMode === 'report' ? (
                    <div className="space-y-4">
                      {canMultiDelete && pageData.length > 0 && (
                        <div className={`rounded-2xl px-4 py-2.5 border flex flex-wrap items-center justify-between gap-2.5 transition ${
                          selectedRowIndices.length > 0
                            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/60 shadow-xs'
                            : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800 shadow-xs'
                        }`}>
                          <label className="flex items-center gap-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={isAllPageSelected}
                              onChange={toggleSelectPage}
                              className="w-4 h-4 accent-rose-600 rounded cursor-pointer"
                            />
                            <span>Pilih Semua di Halaman Ini ({pageData.length})</span>
                          </label>

                          <div className="flex flex-wrap items-center gap-2">
                            {selectedRowIndices.length > 0 && (
                              <>
                                <span className="px-2.5 py-1 rounded-xl bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 text-[11px] font-black">
                                  {selectedRowIndices.length} data dipilih
                                </span>
                                {!isAllFilteredSelected && filteredData.length > pageData.length && (
                                  <button
                                    type="button"
                                    onClick={selectAllFiltered}
                                    className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-bold transition cursor-pointer"
                                  >
                                    Pilih Semua ({filteredData.length})
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={clearSelection}
                                  className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-bold transition cursor-pointer"
                                >
                                  Batal Pilih
                                </button>
                                <button
                                  type="button"
                                  onClick={promptBatchDelete}
                                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                                >
                                  <i className="fa-solid fa-trash-can text-[10px]"></i>
                                  Hapus ({selectedRowIndices.length})
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="space-y-3">
                        {pageData.length === 0 ? (
                          <div className="bg-white dark:bg-slate-900 rounded-3xl p-10 text-center text-slate-400 dark:text-slate-500 border border-slate-100 dark:border-slate-800 font-medium flex flex-col items-center justify-center gap-3">
                            <div>No Data Found</div>
                            {canEditCurrentTab && (
                              <div className="flex items-center gap-2 mt-1">
                                {activeTab === 'PurchaseOrder' ? (
                                  <button
                                    onClick={() => openSingleModal()}
                                    className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-2xl transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                                  >
                                    <i className="fa-solid fa-file-import"></i> + Buat PO dari Request
                                  </button>
                                ) : (
                                  <>
                                    <button
                                      onClick={() => openSingleModal()}
                                      className="px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-2xl transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                                    >
                                      <i className="fa-solid fa-plus"></i> + New Record
                                    </button>
                                    <button
                                      onClick={() => openMultiModal()}
                                      className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-2xl transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                                    >
                                      <i className="fa-solid fa-layer-group"></i> + Add Multiple Records
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          pageData.map((row, index) => {
                            const globalIdx = startIdx + index + 1;
                            const actualRowIndex = startIdx + index;
                            const isSelected = selectedRowIndices.includes(actualRowIndex);
                            const primaryKeyCol = (TAB_SCHEMAS[activeTab] || [])[0];
                            const primaryVal = row[primaryKeyCol] || `#${globalIdx}`;
                            const itemName = row.ItemName || row.Fullname || row.Username || row.SupplierName || row.DestinationName || primaryVal;
                            const statusVal = activeTab === 'PurchaseOrder' ? normalizePoStatus(row.Status) : row.Status;

                            let statusClass = 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
                            if (statusVal === 'In Stock' || statusVal === 'Approve' || statusVal === 'Approved' || statusVal === 'Receive' || statusVal === 'Active' || statusVal === 'Full Payment') {
                              statusClass = 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800 font-bold';
                            } else if (statusVal === 'Need Order') {
                              statusClass = 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-800 font-black';
                            } else if (statusVal === 'Low Stock' || statusVal === 'Pending' || statusVal === 'Urgent' || statusVal === 'Down Payment') {
                              statusClass = 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800 font-bold';
                            } else if (statusVal === 'Cancelled' || statusVal === 'Inactive') {
                              statusClass = 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800 font-bold';
                            } else if (statusVal === 'No Payment Yet') {
                              statusClass = 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 font-bold';
                            }

                            return (
                              <div
                                key={`datalist-${activeTab}-${globalIdx}`}
                                className={`bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border shadow-xs hover:shadow-md transition flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                                  isSelected
                                    ? 'border-rose-400 dark:border-rose-500 ring-2 ring-rose-400/25 bg-rose-50/30 dark:bg-rose-950/20'
                                    : 'border-slate-100 dark:border-slate-800 hover:border-yellow-400/80'
                                }`}
                              >
                                {/* Left: Checkbox, Index, Photo/Icon, Code, Title, Badges */}
                                <div className="flex items-center gap-3 min-w-0 flex-grow">
                                  {canMultiDelete && (
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => toggleSelectRow(actualRowIndex)}
                                      aria-label={`Pilih baris ${globalIdx}`}
                                      className="w-4 h-4 accent-rose-600 rounded cursor-pointer shrink-0"
                                    />
                                  )}
                                  <span className="w-8 h-8 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center text-xs font-black shrink-0">
                                    {globalIdx}
                                  </span>

                                  {row.Photo ? (
                                    <img
                                      src={row.Photo}
                                      alt="Thumbnail"
                                      onClick={() => {
                                        setLightboxSrc(row.Photo);
                                        setLightboxCaption(itemName);
                                        setIsLightboxOpen(true);
                                      }}
                                      className="w-12 h-12 object-cover rounded-2xl border border-slate-200 dark:border-slate-700 cursor-pointer shadow-xs shrink-0"
                                    />
                                  ) : (
                                    <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 dark:text-slate-500 shrink-0">
                                      <i className={`fa-solid ${activeTab === 'Suppliers' ? 'fa-building text-amber-500' : activeTab === 'ShipDestinations' ? 'fa-map-location-dot text-sky-500' : 'fa-box'} text-lg`}></i>
                                    </div>
                                  )}

                                  <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="px-2.5 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-extrabold text-[11px] border border-indigo-100 dark:border-indigo-900/50">
                                        {primaryVal}
                                      </span>
                                      {activeTab === 'PurchaseOrder' && row.RequestID && (
                                        <span className="px-2.5 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-extrabold text-[10px] border border-sky-200 dark:border-sky-800">
                                          MREQ: {row.RequestID}
                                        </span>
                                      )}
                                      {statusVal && (
                                        <span className={`px-2.5 py-0.5 rounded-lg text-[10px] border ${statusClass}`}>
                                          {statusVal}
                                        </span>
                                      )}
                                      {row.Category && (
                                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold">
                                          {row.Category}
                                        </span>
                                      )}
                                      {activeTab === 'Inventory' && (
                                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[10px] font-black bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                          <i className="fa-solid fa-boxes-stacked text-[9px] text-blue-500"></i>
                                          Current Stock: {typeof row.CurrentStock === 'number' ? row.CurrentStock.toLocaleString('id-ID') : (row.CurrentStock ?? 0)} {row.UoM || ''}
                                        </span>
                                      )}
                                    </div>
                                    <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white whitespace-normal break-words leading-snug">
                                      {itemName}
                                    </h4>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                      {row.Location && (
                                        <button
                                          type="button"
                                          onClick={() => openRackQrModal('view', String(row.Location))}
                                          title={`Lihat semua barang & QR Code Rak ${row.Location}`}
                                          className="text-[11px] text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 font-bold inline-flex items-center gap-1 cursor-pointer bg-slate-100 dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/50 px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 transition"
                                        >
                                          <i className="fa-solid fa-location-dot text-rose-500 text-[10px]"></i>
                                          <span>Rak: {row.Location}</span>
                                          <i className="fa-solid fa-qrcode text-[9px] text-amber-500 ml-0.5"></i>
                                        </button>
                                      )}
                                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1">
                                        <i className="fa-solid fa-user-pen text-amber-500 text-[10px]"></i>
                                        Last edit by: <strong className="text-slate-700 dark:text-slate-300 font-bold">{row.UpdatedBy || 'System'}</strong>
                                        {row.UpdatedAt ? <span className="text-[10px] opacity-80">({row.UpdatedAt})</span> : null}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {/* Center: Attributes Grid */}
                                <div className={`grid grid-cols-2 sm:grid-cols-3 ${activeTab === 'Inventory' ? 'lg:grid-cols-3 md:min-w-[340px]' : 'lg:grid-cols-4 md:min-w-[320px]'} gap-2 text-xs bg-slate-50/80 dark:bg-slate-800/40 p-3 rounded-2xl border border-slate-100 dark:border-slate-800`}>
                                  {(activeTab === 'Inventory'
                                    ? ['CurrentStock', 'LastStock', 'StockIn', 'StockOut', 'MinStock', 'UoM']
                                    : activeTab === 'PurchaseOrder'
                                    ? ['Date', 'Qty', 'Supplier', 'Payment']
                                    : getDisplayColumns()
                                        .filter(col => col !== primaryKeyCol && col !== 'ItemName' && col !== 'Status' && col !== 'Photo' && col !== 'Location' && col !== 'UpdatedBy' && col !== 'Comments')
                                        .slice(0, 4)
                                  ).map(col => {
                                    let v = row[col] !== undefined && row[col] !== null ? row[col] : '-';
                                    if ((col === 'Date' || col.includes('Date')) && v) {
                                      v = String(v).split('T')[0];
                                    }
                                    if (col.includes('USD') && typeof v === 'number') v = `$${v.toLocaleString('en-US')}`;
                                    if (col.includes('AUD') && v !== '-') v = formatAud(parseNumberValue(v));
                                    if (col.includes('IDR') && typeof v === 'number') v = `Rp ${v.toLocaleString('id-ID')}`;
                                    if (col === 'CurrentStock' && typeof v === 'number') v = v.toLocaleString('id-ID');
                                    if (activeTab === 'PurchaseOrder' && col === 'Payment') {
                                      const poStatus = normalizePoStatus(row.Status);
                                      if (poStatus === 'No Payment Yet') {
                                        v = '-';
                                      } else if (poStatus === 'Full Payment') {
                                        const grandTotal = calculatePoGrandTotalById(
                                          String(row.POID || ''),
                                          purchaseOrders,
                                          savedDocHeaders,
                                          row,
                                          items
                                        );
                                        v = formatIdrPayment(grandTotal) || 'Rp 0';
                                      } else {
                                        v = formatIdrPayment(row.Payment) || '-';
                                      }
                                    }

                                    if (col === 'Permissions') {
                                      const perms = resolveUserPermissions(row);
                                      const summary = getPermissionSummary(perms, String(row.Username ?? row.username ?? ''));
                                      return (
                                        <div key={col} className="min-w-0">
                                          <span className="text-[9px] sm:text-[10px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-wider block truncate">
                                            {getColLabel(col)}
                                          </span>
                                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold border mt-0.5 max-w-full truncate ${summary.colorClass}`} title={summary.detail}>
                                            <i className={`fa-solid ${summary.icon} text-[9px] shrink-0`}></i>
                                            <span className="truncate">{summary.label}</span>
                                          </span>
                                        </div>
                                      );
                                    }

                                    if (col === 'Password') {
                                      const rowKey = String(row._rowIndex ?? row.Username ?? actualRowIndex);
                                      const isRevealed = !!revealedPasswordRows[rowKey];
                                      return (
                                        <div key={col} className="min-w-0">
                                          <span className="text-[9px] sm:text-[10px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-wider block truncate">
                                            {getColLabel(col)}
                                          </span>
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 truncate">
                                              {isRevealed ? String(v) : '••••••••'}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => setRevealedPasswordRows(prev => ({ ...prev, [rowKey]: !prev[rowKey] }))}
                                              title={isRevealed ? 'Sembunyikan password' : 'Intip password'}
                                              aria-label={isRevealed ? 'Sembunyikan password' : 'Intip password'}
                                              className="text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 transition cursor-pointer shrink-0 p-0.5"
                                            >
                                              <i className={`fa-solid ${isRevealed ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    }

                                    return (
                                      <div key={col} className="min-w-0">
                                        <span className="text-[9px] sm:text-[10px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-wider block truncate">
                                          {getColLabel(col)}
                                        </span>
                                        <span className={`text-xs truncate block ${
                                          col === 'CurrentStock'
                                            ? 'font-black text-blue-700 dark:text-blue-300'
                                            : 'font-bold text-slate-800 dark:text-slate-200'
                                        }`}>
                                          {String(v)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>

                                {/* Right: Action Buttons */}
                                <div className="flex flex-wrap items-center gap-1.5 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100 dark:border-slate-800">
                                  {activeTab === 'Users' && canEditCurrentTab && (
                                    <button
                                      onClick={() => setPermissionEditingUser(row)}
                                      className="px-2.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                    >
                                      <i className="fa-solid fa-user-shield text-[11px]"></i> Atur Izin
                                    </button>
                                  )}

                                  {row.ItemID && (
                                    <button
                                      onClick={() => openQrModal(row)}
                                      title="Generate & Print Barcode QR Sticker"
                                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                    >
                                      <i className="fa-solid fa-qrcode text-[11px] text-amber-500"></i>
                                      <span className="hidden sm:inline">QR</span>
                                    </button>
                                  )}

                                  {row.ItemID && (
                                    <button
                                      onClick={() => openItemDetails(String(row.ItemID))}
                                      className="px-2.5 py-1.5 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/50 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                    >
                                      <i className="fa-solid fa-circle-info text-[11px]"></i> Details
                                    </button>
                                  )}

                                  {row[primaryKeyCol] && ['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab) && (
                                    <button
                                      onClick={() => openPrintModal(String(row[primaryKeyCol]))}
                                      className="px-2.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                    >
                                      <i className="fa-solid fa-file-lines text-[11px]"></i> Print
                                    </button>
                                  )}

                                  {activeTab === 'MaterialRequest' && row.RequestID && (() => {
                                    const cardComments = getCommentsForRequestId(String(row.RequestID));
                                    const hasUnreadForMe = myMentionNotifications.some(
                                      (n) => !n.read && String(n.requestId || '').trim().toLowerCase() === String(row.RequestID || '').trim().toLowerCase()
                                    );
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenRequestComments(String(row.RequestID))}
                                        className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border ${
                                          hasUnreadForMe
                                            ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-xs'
                                            : cardComments.length > 0
                                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                                        }`}
                                      >
                                        <i className="fa-solid fa-comments text-[11px]"></i>
                                        <span>Komentar{cardComments.length > 0 ? ` (${cardComments.length})` : ''}</span>
                                      </button>
                                    );
                                  })()}

                                  {canEditCurrentTab && (
                                    <button
                                      onClick={() => openSingleModal(row, actualRowIndex)}
                                      className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-xs"
                                    >
                                      <i className="fa-solid fa-pen-to-square text-[11px]"></i> Edit
                                    </button>
                                  )}

                                  {canEditCurrentTab && !(activeTab === 'Users' && (isPrimarySuperAdmin(String(row.Username ?? row.username ?? '')) || (!isCurrentUserSuperAdmin && isSuperAdminRecord(row)))) && (
                                    <button
                                      onClick={() => promptDeleteRow(actualRowIndex, row)}
                                      className="px-2.5 py-1.5 bg-rose-500 hover:bg-rose-600 text-white rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-xs"
                                    >
                                      <i className="fa-solid fa-trash text-[11px]"></i> Delete
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      {/* Pagination for Card View */}
                      <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 rounded-3xl shadow-xs border border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row justify-between items-center text-xs gap-3">
                        <span className="text-slate-500 dark:text-slate-400 font-semibold">
                          Showing {totalEntries === 0 ? 0 : startIdx + 1} to {Math.min(startIdx + rowsPerPage, totalEntries)} of {totalEntries} entries
                        </span>
                        <div className="flex items-center space-x-2">
                          <button
                            disabled={currentPage === 1}
                            onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                            className="px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 text-xs font-bold shadow-xs cursor-pointer"
                          >
                            Prev
                          </button>
                          <span className="px-3 py-2 font-bold text-slate-700 dark:text-slate-300">
                            Page {currentPage} of {maxPages}
                          </span>
                          <button
                            disabled={currentPage === maxPages || maxPages === 0}
                            onClick={() => setCurrentPage(prev => Math.min(maxPages, prev + 1))}
                            className="px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 text-xs font-bold shadow-xs cursor-pointer"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* Table View (Spreadsheet Table View) */
                    <div className="space-y-3">
                      {canMultiDelete && selectedRowIndices.length > 0 && (
                        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-xs animate-fadeIn">
                          <div className="flex items-center gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-rose-600 text-white flex items-center justify-center text-[11px] font-black">
                              {selectedRowIndices.length}
                            </span>
                            <span className="text-xs font-extrabold text-rose-900 dark:text-rose-200">
                              data terpilih siap dihapus sekaligus
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {!isAllFilteredSelected && filteredData.length > pageData.length && (
                              <button
                                type="button"
                                onClick={selectAllFiltered}
                                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-bold transition cursor-pointer"
                              >
                                Pilih Semua ({filteredData.length})
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={clearSelection}
                              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-bold transition cursor-pointer"
                            >
                              Batal Pilih
                            </button>
                            <button
                              type="button"
                              onClick={promptBatchDelete}
                              className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                            >
                              <i className="fa-solid fa-trash-can text-[10px]"></i>
                              Hapus ({selectedRowIndices.length}) Data
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-xs border border-slate-100 dark:border-slate-800 overflow-hidden transition-colors">
                        {/* Top Horizontal Scrollbar Strip (synced 1:1 with table below) */}
                        <div
                          className={`flex items-center gap-2 px-3 py-1.5 bg-slate-100/90 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700 ${
                            hasTableHorizontalOverflow ? '' : 'hidden'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const el = tableBodyScrollRef.current;
                              if (el) el.scrollBy({ left: -260, behavior: 'smooth' });
                            }}
                            title="Geser kiri"
                            className="w-6 h-6 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:bg-amber-400 hover:text-slate-950 hover:border-amber-400 flex items-center justify-center text-[10px] shrink-0 transition cursor-pointer"
                          >
                            <i className="fa-solid fa-chevron-left"></i>
                          </button>
                          <div
                            ref={tableTopScrollRef}
                            onScroll={(e) => {
                              if (isSyncingTableScrollRef.current) return;
                              isSyncingTableScrollRef.current = true;
                              if (tableBodyScrollRef.current) {
                                tableBodyScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
                              }
                              window.requestAnimationFrame(() => {
                                isSyncingTableScrollRef.current = false;
                              });
                            }}
                            className="list-top-scrollbar overflow-x-auto overflow-y-hidden flex-1"
                          >
                            <div ref={tableTopScrollSpacerRef} className="h-px" />
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const el = tableBodyScrollRef.current;
                              if (el) el.scrollBy({ left: 260, behavior: 'smooth' });
                            }}
                            title="Geser kanan"
                            className="w-6 h-6 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:bg-amber-400 hover:text-slate-950 hover:border-amber-400 flex items-center justify-center text-[10px] shrink-0 transition cursor-pointer"
                          >
                            <i className="fa-solid fa-chevron-right"></i>
                          </button>
                        </div>

                        <div
                          ref={tableBodyScrollRef}
                          onScroll={(e) => {
                            if (isSyncingTableScrollRef.current) return;
                            isSyncingTableScrollRef.current = true;
                            if (tableTopScrollRef.current) {
                              tableTopScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
                            }
                            window.requestAnimationFrame(() => {
                              isSyncingTableScrollRef.current = false;
                            });
                          }}
                          className="overflow-auto w-full max-h-[calc(100vh-285px)] min-h-[280px] relative"
                        >
                          <table ref={tableElRef} className="w-full min-w-[1050px] text-left text-xs border-collapse">
                            <thead className="sticky top-0 z-20 bg-slate-900 text-white uppercase text-[10px] tracking-wider shadow-xs">
                              <tr>
                                <th className="sticky left-0 z-30 bg-slate-900 p-3.5 border-b border-r border-slate-800 min-w-[105px] text-white font-black text-center select-none shrink-0 whitespace-nowrap">
                                  <div className="flex items-center justify-center gap-2">
                                    {canMultiDelete && pageData.length > 0 && (
                                      <input
                                        type="checkbox"
                                        checked={isAllPageSelected}
                                        onChange={toggleSelectPage}
                                        title="Pilih semua baris di halaman ini"
                                        aria-label="Pilih semua baris di halaman ini"
                                        className="w-3.5 h-3.5 accent-rose-500 rounded cursor-pointer"
                                      />
                                    )}
                                    <span># / Actions</span>
                                  </div>
                                </th>
                              {getDisplayColumns().map((col, colIdx) => {
                                const isSorted = sortCol === col;
                                const colLabel = getColLabel(col);
                                return (
                                  <th
                                    key={`col-hdr-${col}-${colIdx}`}
                                    onClick={() => handleSort(col)}
                                    className="bg-slate-900 p-3.5 border-b border-slate-800 text-white font-black cursor-pointer hover:bg-slate-800 active:bg-slate-900 transition select-none whitespace-nowrap group min-w-[120px]"
                                    title={`Sort by ${colLabel}`}
                                  >
                                    {colLabel}{' '}
                                    <span className="inline-block transition-transform">
                                      {isSorted ? (
                                        sortDir === 'asc' ? (
                                          <i className="fa-solid fa-sort-up ml-1 text-yellow-400 text-[12px]"></i>
                                        ) : (
                                          <i className="fa-solid fa-sort-down ml-1 text-yellow-400 text-[12px]"></i>
                                        )
                                      ) : (
                                        <i className="fa-solid fa-sort ml-1 text-slate-400 opacity-60 text-[10px]"></i>
                                      )}
                                    </span>
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>

                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {pageData.length === 0 ? (
                              <tr>
                                <td colSpan={15} className="p-10 text-center text-slate-400 font-medium">
                                  No Data Found
                                </td>
                              </tr>
                            ) : (
                              pageData.map((row, index) => {
                                const globalIdx = startIdx + index + 1;
                                const actualRowIndex = startIdx + index;
                                const isSelected = selectedRowIndices.includes(actualRowIndex);
                                const primaryKeyCol = (TAB_SCHEMAS[activeTab] || [])[0];
                                const isTargetSuperAdmin =
                                  activeTab === 'Users' &&
                                  (isPrimarySuperAdmin(String(row.Username ?? row.username ?? '')) ||
                                    (!isCurrentUserSuperAdmin && isSuperAdminRecord(row)));

                                return (
                                  <tr
                                    key={`tbl-row-${activeTab}-${startIdx + index}-${row._rowIndex ?? index}`}
                                    className={`transition ${
                                      isSelected
                                        ? 'bg-rose-50/70 dark:bg-rose-950/25 hover:bg-rose-100/70 dark:hover:bg-rose-950/35'
                                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50'
                                    }`}
                                  >
                                    <td
                                      className={`sticky left-0 z-10 p-2 border-b border-r border-slate-100 dark:border-slate-800 font-bold text-slate-400 dark:text-slate-500 text-center select-none whitespace-nowrap min-w-[105px] ${
                                        isSelected
                                          ? 'bg-rose-50 dark:bg-rose-950'
                                          : 'bg-slate-50 dark:bg-slate-900'
                                      }`}
                                    >
                                      {canEditCurrentTab ? (
                                        <div className="flex items-center justify-center gap-1.5">
                                          {canMultiDelete && (
                                            <input
                                              type="checkbox"
                                              checked={isSelected}
                                              onChange={() => toggleSelectRow(actualRowIndex)}
                                              aria-label={`Pilih baris ${globalIdx}`}
                                              className="w-3.5 h-3.5 accent-rose-600 rounded cursor-pointer shrink-0"
                                            />
                                          )}
                                          <span className="text-slate-500 dark:text-slate-400 font-extrabold text-xs min-w-[18px]">{globalIdx}</span>
                                          <button
                                            onClick={() => openSingleModal(row, actualRowIndex)}
                                            title="Edit this record via Modal"
                                            className="inline-flex items-center justify-center w-5.5 h-5.5 bg-amber-500 text-white rounded-lg hover:bg-amber-600 transition text-[10px] shadow-xs cursor-pointer shrink-0"
                                          >
                                            <i className="fa-solid fa-pencil"></i>
                                          </button>
                                          {!isTargetSuperAdmin && (
                                            <button
                                              onClick={() => promptDeleteRow(actualRowIndex, row)}
                                              title="Delete this row"
                                              className="inline-flex items-center justify-center w-5.5 h-5.5 bg-rose-500 text-white rounded-lg hover:bg-rose-600 transition text-[10px] shadow-xs cursor-pointer shrink-0"
                                            >
                                              <i className="fa-solid fa-trash"></i>
                                            </button>
                                          )}
                                        </div>
                                      ) : (
                                        <span className="text-slate-500 dark:text-slate-400 font-extrabold text-xs">{globalIdx}</span>
                                      )}
                                    </td>

                                    {getDisplayColumns().map(col => {
                                      let val = row[col] !== undefined && row[col] !== null ? row[col] : '';
                                      if ((col === 'Date' || col.includes('Date')) && val) {
                                        val = String(val).split('T')[0];
                                      }

                                      const isReadOnlyTab = activeTab === 'Inventory' || !canEditCurrentTab;
                                      const isComputedCol = ['TotalPriceIDR', 'TotalPriceUSD', 'TotalPriceAUD', 'CurrentStock', 'StockIn', 'StockOut'].includes(col);

                                      if (col === 'UpdatedBy') {
                                        return (
                                          <td key={col} className="p-2.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[155px]">
                                            <div className="flex flex-col gap-0.5">
                                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 w-fit">
                                                <i className="fa-solid fa-user-pen text-amber-500 text-[9px]"></i>
                                                {val || 'System'}
                                              </span>
                                              {row.UpdatedAt && (
                                                <span className="text-[9px] text-slate-400 dark:text-slate-500 font-semibold pl-1">
                                                  {row.UpdatedAt}
                                                </span>
                                              )}
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (col === 'Permissions') {
                                        const perms = resolveUserPermissions(row);
                                        const summary = getPermissionSummary(perms, String(row.Username ?? row.username ?? ''));
                                        return (
                                          <td key={col} className="p-2 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[200px]">
                                            <div className="flex items-center gap-2">
                                              <span
                                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold border ${summary.colorClass}`}
                                                title={summary.detail}
                                              >
                                                <i className={`fa-solid ${summary.icon} text-[9px]`}></i>
                                                {summary.label}
                                              </span>
                                              {canEditCurrentTab && (
                                                <button
                                                  type="button"
                                                  onClick={() => setPermissionEditingUser(row)}
                                                  title="Atur izin akses akun ini"
                                                  className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-extrabold transition cursor-pointer shrink-0 flex items-center gap-1"
                                                >
                                                  <i className="fa-solid fa-sliders text-[9px]"></i>
                                                  Atur
                                                </button>
                                              )}
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (activeTab === 'MaterialRequest' && col === 'Comments') {
                                        const reqIdVal = String(row.RequestID || '').trim();
                                        const rowComments = getCommentsForRequestId(reqIdVal);
                                        const latestComment = rowComments.length > 0 ? rowComments[rowComments.length - 1] : null;
                                        const hasUnreadMention = myMentionNotifications.some(
                                          (n) => !n.read && String(n.requestId || '').trim().toLowerCase() === reqIdVal.toLowerCase()
                                        );
                                        return (
                                          <td key={col} className="p-2 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[180px] max-w-[240px]">
                                            {reqIdVal ? (
                                              <button
                                                type="button"
                                                onClick={() => handleOpenRequestComments(reqIdVal)}
                                                title={latestComment ? `${latestComment.authorFullname}: ${formatCommentPreviewText(latestComment.text)}` : `Tambah komentar pada ${reqIdVal}`}
                                                className={`w-full text-left px-2.5 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-2 ${
                                                  hasUnreadMention
                                                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-xs'
                                                    : rowComments.length > 0
                                                    ? 'bg-indigo-50/80 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800'
                                                    : 'bg-slate-50 dark:bg-slate-800/70 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-slate-500 dark:text-slate-400 hover:text-amber-800 dark:hover:text-amber-300 border-slate-200 dark:border-slate-700'
                                                }`}
                                              >
                                                <span className="relative shrink-0">
                                                  <i className={`fa-solid fa-comments text-xs ${hasUnreadMention ? 'text-amber-300' : rowComments.length > 0 ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}></i>
                                                  {hasUnreadMention && (
                                                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-rose-400 animate-ping"></span>
                                                  )}
                                                </span>
                                                <div className="min-w-0 flex-grow">
                                                  <div className="text-[11px] font-extrabold leading-tight flex items-center gap-1.5">
                                                    <span>{rowComments.length > 0 ? `${rowComments.length} Komentar` : 'Tulis Komentar'}</span>
                                                    {hasUnreadMention && (
                                                      <span className="px-1.5 py-0.2 rounded bg-white/20 text-[9px] font-black uppercase">
                                                        @Mention
                                                      </span>
                                                    )}
                                                  </div>
                                                  {latestComment && (
                                                    <div className={`text-[10px] truncate mt-0.5 ${hasUnreadMention ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'}`}>
                                                      {latestComment.authorFullname}: {formatCommentPreviewText(latestComment.text)}
                                                    </div>
                                                  )}
                                                </div>
                                              </button>
                                            ) : (
                                              <span className="text-xs text-slate-400 px-2">-</span>
                                            )}
                                          </td>
                                        );
                                      }

                                      if (isReadOnlyTab || isComputedCol) {
                                        if (col === 'Status' && (val || activeTab === 'PurchaseOrder')) {
                                          const displayStatus = activeTab === 'PurchaseOrder' ? normalizePoStatus(val) : val;
                                          let statusClass = 'bg-slate-100 text-slate-700 border-slate-200';
                                          if (displayStatus === 'In Stock' || displayStatus === 'Approve' || displayStatus === 'Approved' || displayStatus === 'Receive' || displayStatus === 'Full Payment') {
                                            statusClass = 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold';
                                          } else if (displayStatus === 'Need Order') {
                                            statusClass = 'bg-rose-100 text-rose-800 border-rose-300 font-black animate-pulse shadow-xs';
                                          } else if (displayStatus === 'Low Stock' || displayStatus === 'Pending' || displayStatus === 'Down Payment') {
                                            statusClass = 'bg-amber-50 text-amber-700 border-amber-200 font-bold';
                                          } else if (displayStatus === 'Cancelled') {
                                            statusClass = 'bg-rose-50 text-rose-700 border-rose-200 font-bold';
                                          } else if (displayStatus === 'No Payment Yet') {
                                            statusClass = 'bg-slate-100 text-slate-600 border-slate-300 font-bold';
                                          }
                                          return (
                                            <td key={col} className="p-3 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[135px]">
                                              <span className={`px-2.5 py-1 rounded-lg text-[10px] border ${statusClass}`}>
                                                {displayStatus}
                                              </span>
                                            </td>
                                          );
                                        }

                                        if (col === 'Priority') {
                                          const prio = String(val || 'Normal');
                                          const prioClass =
                                            prio === 'Urgent'
                                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 font-black'
                                              : prio === 'High'
                                              ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-extrabold'
                                              : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 font-bold';
                                          return (
                                            <td key={col} className="p-3 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[120px]">
                                              <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] border ${prioClass}`}>
                                                <i className="fa-solid fa-flag text-[9px]"></i>
                                                {prio}
                                              </span>
                                            </td>
                                          );
                                        }

                                        if (activeTab === 'PurchaseOrder' && col === 'Payment') {
                                          const poStatus = normalizePoStatus(row.Status);
                                          if (poStatus === 'No Payment Yet') {
                                            return (
                                              <td key={col} className="p-3 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[140px]">
                                                <span className="text-xs text-slate-400 font-semibold">-</span>
                                              </td>
                                            );
                                          }
                                          const displayPay =
                                            poStatus === 'Full Payment'
                                              ? formatIdrPayment(
                                                  calculatePoGrandTotalById(String(row.POID || ''), purchaseOrders, savedDocHeaders, row, items)
                                                ) || 'Rp 0'
                                              : formatIdrPayment(val) || '-';
                                          return (
                                            <td key={col} className="p-3 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[145px]">
                                              <span
                                                className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-extrabold border ${
                                                  poStatus === 'Full Payment'
                                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                                }`}
                                              >
                                                {displayPay}
                                              </span>
                                            </td>
                                          );
                                        }

                                        if (col === 'CurrentStock') {
                                          return (
                                            <td key={col} className="p-3 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[120px]">
                                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800 shadow-2xs">
                                                <i className="fa-solid fa-boxes-stacked text-[11px] text-blue-500"></i>
                                                {typeof val === 'number' ? val.toLocaleString('id-ID') : val}
                                              </span>
                                            </td>
                                          );
                                        }

                                        if (col === 'ItemID' && val) {
                                          return (
                                            <td key={col} className="p-3 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                              <div className="flex items-center gap-1.5">
                                                <span className="text-xs font-bold text-blue-600 dark:text-blue-400">{val}</span>
                                                <button
                                                  onClick={() => openItemDetails(String(val))}
                                                  title="View Item Details"
                                                  className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-950/50 transition shrink-0 cursor-pointer text-xs"
                                                >
                                                  <i className="fa-solid fa-circle-info"></i>
                                                </button>
                                              </div>
                                            </td>
                                          );
                                        }

                                        if (col === primaryKeyCol && ['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab) && val) {
                                          return (
                                            <td key={col} className="p-3 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                              <div className="flex items-center gap-1.5">
                                                <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">{val}</span>
                                                <button
                                                  onClick={() => openPrintModal(String(val))}
                                                  title="View Document Form"
                                                  className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 p-1 rounded hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition shrink-0 cursor-pointer text-xs"
                                                >
                                                  <i className="fa-solid fa-file-lines"></i>
                                                </button>
                                              </div>
                                            </td>
                                          );
                                        }

                                        if (col === 'Photo') {
                                          return (
                                            <td key={col} className="p-2.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[100px]">
                                              {val ? (
                                                <img
                                                  src={val}
                                                  alt="Thumb"
                                                  onClick={() => {
                                                    setLightboxSrc(val);
                                                    setLightboxCaption(row.ItemName || 'Item Photo');
                                                    setIsLightboxOpen(true);
                                                  }}
                                                  className="h-8 w-8 object-cover rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer shadow-xs"
                                                />
                                              ) : (
                                                <span className="text-[10px] text-slate-400 font-semibold">-</span>
                                              )}
                                            </td>
                                          );
                                        }

                                        if (col === 'Attachment') {
                                          const rowAttachments = getRowAttachments(row);
                                          const firstAtt = rowAttachments[0];
                                          const firstIsImg = isImageAttachment(firstAtt);
                                          const firstMeta = getAttachmentFileMeta(firstAtt);
                                          return (
                                            <td key={col} className="p-2.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[150px]">
                                              {rowAttachments.length > 0 && firstAtt ? (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0] || '';
                                                    const primaryVal = primaryKey && row[primaryKey] ? String(row[primaryKey]).trim() : '';
                                                    setAttachmentViewerTarget({ tab: activeTab, primaryKey, primaryVal, row });
                                                  }}
                                                  title={`Klik untuk membuka popup ${rowAttachments.length} lampiran`}
                                                  className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-slate-700 dark:text-slate-200 hover:text-amber-800 dark:hover:text-amber-300 text-[11px] font-bold border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                                                >
                                                  {firstIsImg ? (
                                                    <img
                                                      src={firstAtt.data}
                                                      alt={firstAtt.name}
                                                      className="w-6 h-6 object-cover rounded-md border border-slate-200 dark:border-slate-700 shrink-0"
                                                    />
                                                  ) : (
                                                    <i className={`fa-solid ${firstMeta.icon} ${firstMeta.colorClass}`}></i>
                                                  )}
                                                  <span className="max-w-[115px] truncate">
                                                    {rowAttachments.length > 1
                                                      ? `${rowAttachments.length} Lampiran`
                                                      : firstAtt.name}
                                                  </span>
                                                  {rowAttachments.length > 1 && (
                                                    <span className="px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[9px] font-black leading-none">
                                                      {rowAttachments.length}
                                                    </span>
                                                  )}
                                                </button>
                                              ) : (
                                                <span className="text-[10px] text-slate-400 font-semibold">-</span>
                                              )}
                                            </td>
                                          );
                                        }

                                        if (col === 'Location' && val) {
                                          return (
                                            <td key={col} className="p-2.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[125px]">
                                              <button
                                                type="button"
                                                onClick={() => openRackQrModal('view', String(val))}
                                                title={`Lihat semua barang & QR Rak ${val}`}
                                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/50 text-slate-700 dark:text-slate-200 hover:text-amber-700 dark:hover:text-amber-300 border border-slate-200 dark:border-slate-700 text-xs font-bold transition cursor-pointer"
                                              >
                                                <i className="fa-solid fa-location-dot text-rose-500 text-[10px]"></i>
                                                <span>{val}</span>
                                                <i className="fa-solid fa-qrcode text-amber-500 text-[10px]"></i>
                                              </button>
                                            </td>
                                          );
                                        }

                                        return (
                                          <td
                                            key={col}
                                            className={`p-3 border-b border-slate-100 dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 ${
                                              col === 'ItemName'
                                                ? 'min-w-[180px] max-w-[260px] whitespace-normal break-words'
                                                : 'whitespace-nowrap min-w-[100px]'
                                            }`}
                                          >
                                            {col.includes('AUD') && val !== ''
                                              ? formatAud(parseNumberValue(val))
                                              : col.includes('USD') && typeof val === 'number'
                                              ? `$${val.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                                              : col.includes('IDR') && typeof val === 'number'
                                              ? `Rp ${val.toLocaleString('id-ID')}`
                                              : val}
                                          </td>
                                        );
                                      }

                                      if (col === 'Location') {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[135px]">
                                            <div className="flex items-center gap-1">
                                              <input
                                                type="text"
                                                value={val}
                                                onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                                onBlur={() => flushPendingSync()}
                                                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                                placeholder="Rak / Lokasi"
                                                className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[80px] text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none transition"
                                              />
                                              {val && (
                                                <button
                                                  type="button"
                                                  onClick={() => openRackQrModal('view', String(val))}
                                                  title={`Lihat isi & cetak QR Rak ${val}`}
                                                  className="text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 p-1 rounded hover:bg-amber-50 dark:hover:bg-amber-950/50 transition shrink-0 cursor-pointer text-xs"
                                                >
                                                  <i className="fa-solid fa-qrcode"></i>
                                                </button>
                                              )}
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (activeTab === 'PurchaseOrder' && col === 'RequestID') {
                                        return (
                                          <td key={col} className="p-2 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                            {val ? (
                                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                                                <i className="fa-solid fa-file-invoice text-[10px]"></i>
                                                {val}
                                              </span>
                                            ) : (
                                              <span className="text-xs text-slate-400 font-semibold px-2">-</span>
                                            )}
                                          </td>
                                        );
                                      }

                                      if (col === 'ItemID') {
                                        if (activeTab === 'PurchaseOrder') {
                                          return (
                                            <td key={col} className="p-2.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                              <div className="flex items-center gap-1.5">
                                                <span className="text-xs font-bold text-blue-600 dark:text-blue-400">{val || '-'}</span>
                                                {val && (
                                                  <button
                                                    onClick={() => openItemDetails(String(val))}
                                                    title="View Item Details"
                                                    className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-950/50 transition shrink-0 cursor-pointer text-xs"
                                                  >
                                                    <i className="fa-solid fa-circle-info"></i>
                                                  </button>
                                                )}
                                              </div>
                                            </td>
                                          );
                                        }
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                            <div className="flex items-center gap-1">
                                              <input
                                                type="text"
                                                list="items-id-datalist"
                                                value={val}
                                                onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                                onBlur={() => flushPendingSync()}
                                                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                                className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[90px] text-xs font-bold text-blue-600 dark:text-blue-400 outline-none transition"
                                              />
                                              {val && (
                                                <button
                                                  onClick={() => openItemDetails(String(val))}
                                                  title="View Item Details"
                                                  className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-950/50 transition shrink-0 cursor-pointer text-xs"
                                                >
                                                  <i className="fa-solid fa-circle-info"></i>
                                                </button>
                                              )}
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (col === primaryKeyCol && ['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab)) {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                            <div className="flex items-center gap-1">
                                              <input
                                                type="text"
                                                value={val}
                                                onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                                onBlur={() => flushPendingSync()}
                                                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                                className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[90px] text-xs font-bold text-indigo-600 dark:text-indigo-400 outline-none transition"
                                              />
                                              {val && (
                                                <button
                                                  onClick={() => openPrintModal(String(val))}
                                                  title="View Document Form"
                                                  className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 p-1 rounded hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition shrink-0 cursor-pointer text-xs"
                                                >
                                                  <i className="fa-solid fa-file-lines"></i>
                                                </button>
                                              )}
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (col === 'ItemName') {
                                        if (activeTab === 'PurchaseOrder') {
                                          return (
                                            <td key={col} className="p-2.5 border-b border-slate-100 dark:border-slate-800 whitespace-normal break-words min-w-[220px] max-w-[340px] text-xs font-semibold text-slate-700 dark:text-slate-200">
                                              {val || '-'}
                                            </td>
                                          );
                                        }
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-normal break-words min-w-[220px] max-w-[340px]">
                                            <textarea
                                              rows={2}
                                              value={val}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              onBlur={() => flushPendingSync()}
                                              className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none transition whitespace-pre-wrap break-words resize-y min-h-[38px]"
                                            />
                                          </td>
                                        );
                                      }

                                      if (col === 'Status') {
                                        if (activeTab === 'PurchaseOrder') {
                                          const poStatus = normalizePoStatus(val);
                                          const selectTone =
                                            poStatus === 'Full Payment'
                                              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                              : poStatus === 'Down Payment'
                                              ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                                              : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200';
                                          return (
                                            <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[155px]">
                                              <select
                                                value={poStatus}
                                                onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                                className={`border focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 rounded-lg px-2 py-1 text-xs font-bold outline-none transition cursor-pointer min-w-[140px] ${selectTone}`}
                                              >
                                                {PO_PAYMENT_STATUSES.map((st) => (
                                                  <option key={st} value={st} className="dark:bg-slate-800 text-slate-800 dark:text-slate-100">
                                                    {st}
                                                  </option>
                                                ))}
                                              </select>
                                            </td>
                                          );
                                        }
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[120px]">
                                            <select
                                              value={val}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              className="bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none transition cursor-pointer min-w-[100px]"
                                            >
                                              {activeTab === 'MaterialRequest' ? (
                                                <>
                                                  <option value="Pending" className="dark:bg-slate-800">Pending</option>
                                                  <option value="Approve" className="dark:bg-slate-800">Approve</option>
                                                  <option value="Receive" className="dark:bg-slate-800">Receive</option>
                                                  <option value="Cancelled" className="dark:bg-slate-800">Cancelled</option>
                                                </>
                                              ) : activeTab === 'ItemList' ? (
                                                <>
                                                  <option value="In Stock" className="dark:bg-slate-800">In Stock</option>
                                                  <option value="Low Stock" className="dark:bg-slate-800">Low Stock</option>
                                                </>
                                              ) : (
                                                <>
                                                  <option value="Active" className="dark:bg-slate-800">Active</option>
                                                  <option value="Inactive" className="dark:bg-slate-800">Inactive</option>
                                                </>
                                              )}
                                            </select>
                                          </td>
                                        );
                                      }

                                      if (activeTab === 'PurchaseOrder' && col === 'Payment') {
                                        const poStatus = normalizePoStatus(row.Status);
                                        if (poStatus === 'No Payment Yet') {
                                          return (
                                            <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[155px]">
                                              <span className="text-xs text-slate-400 dark:text-slate-600 font-semibold px-2 select-none" title="Kosong karena status No Payment Yet">
                                                -
                                              </span>
                                            </td>
                                          );
                                        }
                                        if (poStatus === 'Full Payment') {
                                          const grandTotal = calculatePoGrandTotalById(
                                            String(row.POID || ''),
                                            purchaseOrders,
                                            savedDocHeaders,
                                            row,
                                            items
                                          );
                                          return (
                                            <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[165px]">
                                              <span
                                                title="Otomatis terisi sesuai Grand Total pada Form PO"
                                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                                              >
                                                <i className="fa-solid fa-check-double text-[10px]"></i>
                                                {formatIdrPayment(grandTotal) || 'Rp 0'}
                                              </span>
                                            </td>
                                          );
                                        }
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[165px]">
                                            <div className="relative flex items-center">
                                              <span className="absolute left-2 text-[11px] font-extrabold text-amber-600 dark:text-amber-400 pointer-events-none">
                                                Rp
                                              </span>
                                              <input
                                                type="number"
                                                step="any"
                                                min="0"
                                                value={val}
                                                onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                                onBlur={() => flushPendingSync()}
                                                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                                placeholder="Isi jumlah DP..."
                                                className="bg-amber-50/60 dark:bg-amber-950/30 hover:bg-amber-50 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-amber-200 dark:border-amber-800 focus:border-yellow-400 rounded-lg pl-7 pr-2 py-1 w-full min-w-[130px] text-xs font-bold text-slate-800 dark:text-slate-100 outline-none transition"
                                              />
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (col === 'Priority') {
                                        const prioVal = String(val || 'Normal');
                                        const prioSelectClass =
                                          prioVal === 'Urgent'
                                            ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                                            : prioVal === 'High'
                                            ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                                            : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300';
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[125px]">
                                            <select
                                              value={prioVal}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              className={`border focus:ring-2 focus:ring-yellow-400 rounded-lg px-2 py-1 text-xs font-extrabold outline-none transition cursor-pointer min-w-[100px] ${prioSelectClass}`}
                                            >
                                              <option value="Normal" className="dark:bg-slate-800 text-slate-800 dark:text-slate-100">Normal</option>
                                              <option value="High" className="dark:bg-slate-800 text-slate-800 dark:text-slate-100">High</option>
                                              <option value="Urgent" className="dark:bg-slate-800 text-slate-800 dark:text-slate-100">Urgent</option>
                                            </select>
                                          </td>
                                        );
                                      }

                                      if (col === 'Role') {
                                        const roleVal = String(val || 'Operator');
                                        const rowIsPrimary = isPrimarySuperAdmin(String(row.Username ?? row.username ?? ''));
                                        const rowIsSuper = isSuperAdminRecord(row);
                                        const roleDisabled = rowIsPrimary || (rowIsSuper && !isCurrentUserSuperAdmin);
                                        const showSuperOpt = isCurrentUserSuperAdmin || roleVal.toLowerCase() === 'super admin';
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[140px]">
                                            <select
                                              value={roleVal}
                                              disabled={roleDisabled}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              className="bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none transition cursor-pointer min-w-[120px] disabled:opacity-60"
                                            >
                                              <option value="Admin" className="dark:bg-slate-800">Admin</option>
                                              <option value="Operator" className="dark:bg-slate-800">Operator</option>
                                              <option value="Materialman" className="dark:bg-slate-800">Materialman</option>
                                              <option value="Rig Manager" className="dark:bg-slate-800">Rig Manager</option>
                                              <option value="Country Manager" className="dark:bg-slate-800">Country Manager</option>
                                              <option value="Director" className="dark:bg-slate-800">Director</option>
                                              <option value="Staff" className="dark:bg-slate-800">Staff</option>
                                              <option value="Manager" className="dark:bg-slate-800">Manager</option>
                                              <option value="Viewer" className="dark:bg-slate-800">Viewer</option>
                                              {showSuperOpt && (
                                                <option value="Super Admin" className="dark:bg-slate-800">Super Admin</option>
                                              )}
                                            </select>
                                          </td>
                                        );
                                      }

                                      if (col === 'Email') {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[180px]">
                                            <input
                                              type="email"
                                              value={val}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              onBlur={() => flushPendingSync()}
                                              onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                              placeholder="email@example.com"
                                              className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[150px] text-xs font-medium text-slate-800 dark:text-slate-100 outline-none transition"
                                            />
                                          </td>
                                        );
                                      }

                                      if (col === 'Password') {
                                        const rowKey = String(row._rowIndex ?? row.Username ?? actualRowIndex);
                                        const isRevealed = !!revealedPasswordRows[rowKey];
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[160px]">
                                            <div className="relative flex items-center">
                                              <input
                                                type={isRevealed ? 'text' : 'password'}
                                                value={val}
                                                onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                                onBlur={() => flushPendingSync()}
                                                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                                placeholder="••••••••"
                                                className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg pl-2 pr-8 py-1 w-full min-w-[125px] text-xs font-mono text-slate-800 dark:text-slate-100 outline-none transition"
                                              />
                                              <button
                                                type="button"
                                                onClick={() => setRevealedPasswordRows(prev => ({ ...prev, [rowKey]: !prev[rowKey] }))}
                                                title={isRevealed ? 'Sembunyikan password' : 'Intip password'}
                                                aria-label={isRevealed ? 'Sembunyikan password' : 'Intip password'}
                                                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 rounded-md p-1 transition cursor-pointer"
                                              >
                                                <i className={`fa-solid ${isRevealed ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                                              </button>
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (col === 'Department') {
                                        if (activeTab === 'MaterialIssued') {
                                          const normDept = normalizeIssuedDepartment(val);
                                          const hasCustomLegacy =
                                            normDept !== '' &&
                                            !(ISSUED_DEPARTMENTS as readonly string[]).includes(normDept);
                                          return (
                                            <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[140px]">
                                              <select
                                                value={normDept}
                                                onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                                className="bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none transition cursor-pointer min-w-[115px] w-full"
                                              >
                                                {!normDept && (
                                                  <option value="" className="dark:bg-slate-800">-- Pilih --</option>
                                                )}
                                                {ISSUED_DEPARTMENTS.map((dept) => (
                                                  <option key={dept} value={dept} className="dark:bg-slate-800">
                                                    {dept}
                                                  </option>
                                                ))}
                                                {hasCustomLegacy && (
                                                  <option value={normDept} className="dark:bg-slate-800">
                                                    {normDept}
                                                  </option>
                                                )}
                                              </select>
                                            </td>
                                          );
                                        }
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[140px]">
                                            <input
                                              type="text"
                                              list="departments-datalist"
                                              value={val}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              onBlur={() => flushPendingSync()}
                                              onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                              className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[110px] text-xs font-medium text-slate-800 dark:text-slate-100 outline-none transition"
                                            />
                                          </td>
                                        );
                                      }

                                      if (col === 'Supplier') {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[160px]">
                                            <input
                                              type="text"
                                              list="suppliers-datalist"
                                              value={val}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              onBlur={() => flushPendingSync()}
                                              onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                              placeholder="Vendor Name..."
                                              className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[125px] text-xs font-medium text-slate-800 dark:text-slate-100 outline-none transition"
                                            />
                                          </td>
                                        );
                                      }

                                      if (col === 'PlaceOfDelivery') {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[160px]">
                                            <input
                                              type="text"
                                              list="ship-destinations-datalist"
                                              value={val}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              onBlur={() => flushPendingSync()}
                                              onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                              placeholder="Ship Destination..."
                                              className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[125px] text-xs font-medium text-slate-800 dark:text-slate-100 outline-none transition"
                                            />
                                          </td>
                                        );
                                      }

                                      if (col === 'Attachment') {
                                        const rowAttachments = getRowAttachments(row);
                                        const firstAtt = rowAttachments[0];
                                        const firstIsImg = isImageAttachment(firstAtt);
                                        const firstMeta = getAttachmentFileMeta(firstAtt);
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[205px]">
                                            <div className="flex items-center gap-1.5">
                                              {rowAttachments.length > 0 && firstAtt ? (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const primaryKey = (TAB_SCHEMAS[activeTab] || [])[0] || '';
                                                    const primaryVal = primaryKey && row[primaryKey] ? String(row[primaryKey]).trim() : '';
                                                    setAttachmentViewerTarget({ tab: activeTab, primaryKey, primaryVal, row });
                                                  }}
                                                  title={`Klik untuk membuka popup semua lampiran (${rowAttachments.length} file)`}
                                                  className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-900 hover:bg-amber-50/70 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1 pr-2 rounded-xl text-[10px] font-bold shrink-0 shadow-xs transition cursor-pointer group"
                                                >
                                                  <div className="relative shrink-0">
                                                    {firstIsImg ? (
                                                      <img
                                                        src={firstAtt.data}
                                                        alt={firstAtt.name}
                                                        className="w-9 h-9 object-cover rounded-lg border border-slate-200 dark:border-slate-700 group-hover:scale-105 transition shadow-2xs"
                                                      />
                                                    ) : (
                                                      <div
                                                        className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 group-hover:scale-105 transition ${firstMeta.badgeClass}`}
                                                      >
                                                        <i className={`fa-solid ${firstMeta.icon} text-sm`}></i>
                                                      </div>
                                                    )}
                                                    {rowAttachments.length > 1 && (
                                                      <span className="absolute -top-1.5 -right-1.5 px-1 min-w-[17px] h-[17px] rounded-full bg-indigo-600 text-white text-[9px] font-black flex items-center justify-center border-2 border-white dark:border-slate-900 shadow-xs">
                                                        {rowAttachments.length}
                                                      </span>
                                                    )}
                                                  </div>
                                                  <div className="flex flex-col text-left min-w-0 max-w-[95px]">
                                                    <span className="truncate text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 font-extrabold text-[11px]">
                                                      {rowAttachments.length > 1
                                                        ? `${rowAttachments.length} Lampiran`
                                                        : firstAtt.name}
                                                    </span>
                                                    <span className="text-[9px] text-indigo-600 dark:text-indigo-400 flex items-center gap-0.5 font-bold">
                                                      <i className="fa-solid fa-folder-open text-[8px]"></i> Lihat Semua
                                                    </span>
                                                  </div>
                                                </button>
                                              ) : null}

                                              <label
                                                title="Upload satu atau beberapa file lampiran sekaligus"
                                                className="text-[10px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 px-2.5 py-1.5 rounded-lg text-slate-700 dark:text-slate-300 font-bold cursor-pointer transition shrink-0 flex items-center gap-1 border border-slate-200 dark:border-slate-700"
                                              >
                                                <i className="fa-solid fa-upload text-amber-500"></i>
                                                {rowAttachments.length > 0 ? '+ Tambah' : 'Upload'}
                                                <input
                                                  type="file"
                                                  multiple
                                                  accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
                                                  className="hidden"
                                                  onChange={(e) => {
                                                    const files = e.target.files;
                                                    if (files && files.length > 0) {
                                                      processMultipleFileUploads(files, (added, errors) => {
                                                        if (errors.length > 0) {
                                                          showToast(errors[0], 'error');
                                                        }
                                                        if (added.length > 0) {
                                                          const merged = [...rowAttachments, ...added];
                                                          handleSheetCellChange(row, buildAttachmentFields(merged));
                                                          showToast(
                                                            added.length === 1
                                                              ? `Lampiran "${added[0].name}" berhasil diupload`
                                                              : `${added.length} lampiran berhasil diupload`
                                                          );
                                                        }
                                                      });
                                                      e.target.value = '';
                                                    }
                                                  }}
                                                />
                                              </label>
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (col === 'Date' || col.includes('Date')) {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                            <input
                                              type="date"
                                              value={val}
                                              onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                              className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 text-xs font-medium text-slate-800 dark:text-slate-100 outline-none transition min-w-[110px]"
                                            />
                                          </td>
                                        );
                                      }

                                      if (col === 'Photo') {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[130px]">
                                            <div className="flex items-center gap-1.5">
                                              {val ? (
                                                <img
                                                  src={val}
                                                  alt="Thumb"
                                                  onClick={() => {
                                                    setLightboxSrc(val);
                                                    setLightboxCaption(row.ItemName || 'Item Photo');
                                                    setIsLightboxOpen(true);
                                                  }}
                                                  className="h-8 w-8 object-cover rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer shadow-xs shrink-0"
                                                />
                                              ) : (
                                                <div className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 text-[10px] shrink-0">
                                                  No Img
                                                </div>
                                              )}
                                              <label className="text-[10px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 px-2 py-1 rounded-md text-slate-700 dark:text-slate-300 font-bold cursor-pointer transition shrink-0">
                                                Upload
                                                <input
                                                  type="file"
                                                  accept="image/*"
                                                  className="hidden"
                                                  onChange={(e) => {
                                                    const file = e.target.files?.[0];
                                                    if (file) {
                                                      processFileUpload(
                                                        file,
                                                        (result) => handleSheetCellChange(row, col, result),
                                                        (err) => showToast(err, 'error')
                                                      );
                                                      e.target.value = '';
                                                    }
                                                  }}
                                                />
                                              </label>
                                            </div>
                                          </td>
                                        );
                                      }

                                      if (col === 'Category') {
                                        return (
                                          <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[180px]">
                                            <CategoryCombobox
                                              value={String(val || '')}
                                              categories={existingCategories}
                                              tableCell={true}
                                              onChange={(nextVal) => handleSheetCellChange(row, col, nextVal)}
                                              onBlur={() => flushPendingSync()}
                                              placeholder="Pilih / ketik category..."
                                            />
                                          </td>
                                        );
                                      }

                                      return (
                                        <td key={col} className="p-1.5 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap min-w-[120px]">
                                          <input
                                            type={col.includes('Price') || col.includes('Stock') || col === 'Qty' ? 'number' : 'text'}
                                            step={col.includes('Price') || col.includes('Stock') || col === 'Qty' ? 'any' : undefined}
                                            value={val}
                                            onChange={(e) => handleSheetCellChange(row, col, e.target.value)}
                                            onBlur={() => flushPendingSync()}
                                            onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                                            className="bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg px-2 py-1 w-full min-w-[90px] text-xs font-medium text-slate-800 dark:text-slate-100 outline-none transition"
                                          />
                                        </td>
                                      );
                                    })}
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      <div className="p-4 sm:p-5 bg-slate-50/50 dark:bg-slate-900/50 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row justify-between items-center text-xs gap-3">
                        <span className="text-slate-500 dark:text-slate-400 font-semibold">
                          Showing {totalEntries === 0 ? 0 : startIdx + 1} to {Math.min(startIdx + rowsPerPage, totalEntries)} of {totalEntries} entries
                        </span>
                        <div className="flex items-center space-x-2">
                          <button
                            disabled={currentPage === 1}
                            onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                            className="px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 text-xs font-bold shadow-xs cursor-pointer"
                          >
                            Prev
                          </button>
                          <span className="px-3 py-2 font-bold text-slate-700 dark:text-slate-300">
                            Page {currentPage} of {maxPages}
                          </span>
                          <button
                            disabled={currentPage === maxPages || maxPages === 0}
                            onClick={() => setCurrentPage(prev => Math.min(maxPages, prev + 1))}
                            className="px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 text-xs font-bold shadow-xs cursor-pointer"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    </div>
                    </div>
                  )}
                </div>
              )}
            </main>
          </div>
        </div>
      )}

      {/* Modals */}
      {isCreatePoModalOpen && (
        <CreatePoFromRequestModal
          nextPoId={getNextSimpleDocId('PurchaseOrder', purchaseOrders)}
          requests={requests}
          items={items}
          existingPOs={purchaseOrders}
          suppliers={suppliers}
          shipDestinations={shipDestinations}
          onClose={() => setIsCreatePoModalOpen(false)}
          onGoToMaterialRequest={() => {
            setIsCreatePoModalOpen(false);
            setActiveTab('MaterialRequest');
            setCurrentPage(1);
          }}
          onGoToSuppliers={() => {
            setIsCreatePoModalOpen(false);
            setActiveTab('Suppliers');
            setCurrentPage(1);
          }}
          onGoToShipDestinations={() => {
            setIsCreatePoModalOpen(false);
            setActiveTab('ShipDestinations');
            setCurrentPage(1);
          }}
          onSave={handleSavePoFromRequest}
        />
      )}

      {isSingleModalOpen && (
        <SingleRecordModal
          activeTab={activeTab}
          editingRecord={editingRecord}
          editingRowIndex={editingRowIndex}
          items={items}
          requests={requests}
          suppliers={suppliers}
          shipDestinations={shipDestinations}
          canManageSuperAdmin={isCurrentUserSuperAdmin}
          onClose={() => setIsSingleModalOpen(false)}
          onSave={handleSaveSingleRecord}
          handleSingleFieldChange={handleSingleFieldChange}
          onOpenQrScanner={() => {
            setQrScanTargetRowIndex(null);
            setIsQrScannerInputOpen(true);
          }}
        />
      )}

      {isMultiModalOpen && (
        <MultiRecordModal
          activeTab={activeTab}
          multiRows={multiRows}
          setMultiRows={setMultiRows}
          items={items}
          canManageSuperAdmin={isCurrentUserSuperAdmin}
          onClose={() => setIsMultiModalOpen(false)}
          onSave={saveMultiRecords}
          handleMultiRowChange={handleMultiRowChange}
          addMultiRow={addMultiRow}
          onOpenQrScanner={(rowIndex) => {
            setQrScanTargetRowIndex(rowIndex !== undefined ? rowIndex : null);
            setIsQrScannerInputOpen(true);
          }}
        />
      )}

      {isPrintModalOpen && (
        <DocBlueprintModal
          activeTab={activeTab}
          printDocId={printDocId}
          companyHeader={companyHeader}
          setCompanyHeader={setCompanyHeader}
          printDocHeader={printDocHeader}
          setPrintDocHeader={setPrintDocHeader}
          printDocItems={printDocItems}
          setPrintDocItems={setPrintDocItems}
          isHeaderEditMode={isHeaderEditMode}
          setIsHeaderEditMode={setIsHeaderEditMode}
          items={items}
          receives={receives}
          issued={issued}
          suppliers={suppliers}
          shipDestinations={shipDestinations}
          canEdit={canEditCurrentTab}
          requestCommentCount={getCommentsForRequestId(String(printDocHeader.RequestID || printDocId || '')).length}
          onOpenRequestComments={
            activeTab === 'MaterialRequest'
              ? (reqId) => handleOpenRequestComments(reqId)
              : undefined
          }
          onClose={() => {
            flushPendingSync();
            setIsPrintModalOpen(false);
          }}
          onSaveDocForm={handleSaveDocForm}
        />
      )}

      {isColHeaderModalOpen && (
        <CustomHeadersModal
          activeTab={activeTab}
          getDisplayColumns={getDisplayColumns}
          editingColHeaders={editingColHeaders}
          setEditingColHeaders={setEditingColHeaders}
          onClose={() => setIsColHeaderModalOpen(false)}
          onSave={handleSaveColHeaders}
        />
      )}

      {isItemDetailsModalOpen && (
        <ItemDetailsModal
          viewingItem={viewingItem}
          setViewingItem={setViewingItem}
          isEditingInDetails={isEditingInDetails}
          setIsEditingInDetails={setIsEditingInDetails}
          items={items}
          canEdit={canEditItemList}
          onClose={() => setIsItemDetailsModalOpen(false)}
          onSaveInline={handleSaveItemDetailsInline}
          onOpenQr={openQrModal}
        />
      )}

      {isQrModalOpen && (
        <QrCodeModal
          qrItem={qrItem}
          qrCopies={qrCopies}
          setQrCopies={setQrCopies}
          companyHeader={companyHeader}
          onClose={() => setIsQrModalOpen(false)}
        />
      )}

      {isLightboxOpen && (
        <LightboxModal
          src={lightboxSrc}
          caption={lightboxCaption}
          onClose={() => setIsLightboxOpen(false)}
        />
      )}

      {isQrScannerInputOpen && (
        <QrScannerInputModal
          activeTab={activeTab}
          items={items}
          onClose={() => setIsQrScannerInputOpen(false)}
          onScanSuccess={handleQrScanSuccess}
        />
      )}

      {isExportExcelModalOpen && (
        <ExportInventoryExcelModal
          allItems={inventoryItems}
          filteredItems={activeTab === 'Inventory' ? filteredData : inventoryItems}
          hasActiveFilter={activeTab === 'Inventory' && filteredData.length !== inventoryItems.length}
          receives={receives}
          issued={issued}
          pos={purchaseOrders}
          onClose={() => setIsExportExcelModalOpen(false)}
          onSuccess={(fileName) => showToast(`Berhasil ekspor ${fileName}`)}
          onError={(msg) => showToast(msg, 'error')}
        />
      )}

      {docExportExcelModalType && (
        <ExportDocumentsExcelModal
          docType={docExportExcelModalType}
          allRows={docExportExcelModalType === 'PurchaseOrder' ? purchaseOrders : requests}
          filteredRows={
            activeTab === docExportExcelModalType
              ? filteredData
              : docExportExcelModalType === 'PurchaseOrder'
                ? purchaseOrders
                : requests
          }
          hasActiveFilter={
            activeTab === docExportExcelModalType &&
            filteredData.length !==
              (docExportExcelModalType === 'PurchaseOrder' ? purchaseOrders.length : requests.length)
          }
          items={items}
          savedDocHeaders={savedDocHeaders}
          companyHeader={companyHeader}
          onClose={() => setDocExportExcelModalType(null)}
          onSuccess={(fileName) => showToast(`Berhasil ekspor ${fileName}`)}
          onError={(msg) => showToast(msg, 'error')}
        />
      )}

      {permissionEditingUser && (
        <UserPermissionsModal
          userRow={permissionEditingUser}
          canManageSuperAdmin={isCurrentUserSuperAdmin}
          onClose={() => setPermissionEditingUser(null)}
          onSave={handleSaveUserPermissions}
        />
      )}

      {currentUser && isRackQrModalOpen && (
        <RackQrModal
          inventoryItems={inventoryItems}
          companyHeader={companyHeader}
          initialMode={rackQrModalMode}
          initialRackName={rackQrSelectedName}
          onClose={closeRackQrModal}
          onOpenItemDetails={openItemDetails}
          onFilterInventoryByRack={(rackName) => {
            setActiveTab('Inventory');
            setFilterColumn('Location');
            setSearchTerm(rackName);
            setCurrentPage(1);
          }}
          onOpenLightbox={(src, caption) => {
            setLightboxSrc(src);
            setLightboxCaption(caption);
            setIsLightboxOpen(true);
          }}
        />
      )}

      {/* Interactive Delete Modal */}
      <DeleteConfirmModal
        isOpen={isDeleteModalOpen}
        activeTab={activeTab}
        recordToDelete={recordToDelete}
        selectedCount={selectedRowIndices.length}
        selectedRecords={selectedRecordsList}
        isBatchDelete={isBatchDelete}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={isBatchDelete ? confirmBatchDelete : confirmDeleteSingleRow}
      />

      {/* Mobile Bottom Dock Navigation */}
      {currentUser && (
        <MobileBottomNav
          activeTab={activeTab}
          setActiveTab={(tab) => {
            flushPendingSync();
            setActiveTab(tab);
            setSearchTerm('');
            setFilterColumn('all');
            setCurrentPage(1);
          }}
          onOpenSingleModal={() => openSingleModal()}
          canEditCurrentTab={canEditCurrentTab}
        />
      )}

      {isReorderModalOpen && (
        <ReorderNotificationModal
          itemsNeedingOrder={itemsNeedingOrder}
          canCreateRequest={canEditMaterialRequest}
          onClose={() => setIsReorderModalOpen(false)}
          onCreateSingleRequest={handleCreateSingleRequestFromReorder}
          onCreateBatchRequest={handleCreateBatchRequestFromReorder}
          onOpenItemDetails={openItemDetails}
        />
      )}

      {currentUser && activeCommentRequestId && (
        <RequestCommentsModal
          requestId={activeCommentRequestId}
          requestRows={requests.filter(
            (r) =>
              String(r.RequestID || '').trim().toLowerCase() ===
              String(activeCommentRequestId || '').trim().toLowerCase()
          )}
          comments={requestComments}
          users={users}
          currentUser={currentUser}
          canDeleteAny={canDeleteAnyComment}
          onClose={() => setActiveCommentRequestId(null)}
          onAddComment={handleAddRequestComment}
          onDeleteComment={handleDeleteRequestComment}
          onOpenRequestForm={(reqId) => {
            setActiveCommentRequestId(null);
            setActiveTab('MaterialRequest');
            openPrintModal(reqId);
          }}
        />
      )}

      {currentUser && isMentionNotifModalOpen && (
        <MentionNotificationsModal
          notifications={myMentionNotifications}
          onClose={() => setIsMentionNotifModalOpen(false)}
          onOpenNotification={handleOpenMentionNotification}
          onMarkAllRead={handleMarkAllMentionsRead}
          onDeleteNotification={handleDeleteMentionNotification}
        />
      )}

      {currentUser && attachmentViewerTarget && (() => {
        const targetTab = attachmentViewerTarget.tab;
        const tabRows = getRawDataForTab(targetTab);
        const pk = attachmentViewerTarget.primaryKey;
        const pkLower = attachmentViewerTarget.primaryVal.toLowerCase();
        const liveRow =
          (pk && pkLower
            ? tabRows.find(
                (r) =>
                  r[pk] &&
                  String(r[pk]).trim().toLowerCase() === pkLower &&
                  getRowAttachments(r).length > 0
              ) ||
              tabRows.find((r) => r[pk] && String(r[pk]).trim().toLowerCase() === pkLower)
            : tabRows.find((r) => r === attachmentViewerTarget.row)) ||
          attachmentViewerTarget.row;
        const liveAttachments = getRowAttachments(liveRow);
        const canEditTarget = canEditTab(targetTab, activeUserPermissions, currentUser?.username);

        return (
          <AttachmentsModal
            title={`Lampiran ${attachmentViewerTarget.primaryVal || targetTab}`}
            subtitle={`${targetTab}${liveRow?.ItemName ? ` • ${liveRow.ItemName}` : ''}`}
            attachments={liveAttachments}
            canEdit={canEditTarget}
            onClose={() => setAttachmentViewerTarget(null)}
            onUpdateAttachments={(next, actionMessage) => {
              if (!canEditTarget) return;
              const attFields = buildAttachmentFields(next);
              const latestArr = [...getLatestArrayForTab(targetTab)];
              const stamp = getEditorStamp();
              let updatedAny = false;

              if (pk && pkLower) {
                for (let i = 0; i < latestArr.length; i++) {
                  const r = latestArr[i];
                  if (r[pk] && String(r[pk]).trim().toLowerCase() === pkLower) {
                    latestArr[i] = { ...r, ...attFields, ...stamp };
                    updatedAny = true;
                  }
                }
              } else {
                const idx = latestArr.findIndex((r) => r === attachmentViewerTarget.row);
                if (idx !== -1) {
                  latestArr[idx] = { ...latestArr[idx], ...attFields, ...stamp };
                  updatedAny = true;
                }
              }

              if (updatedAny) {
                updateDataForTab(targetTab, latestArr);
                setAttachmentViewerTarget((prev) =>
                  prev ? { ...prev, row: { ...prev.row, ...attFields, ...stamp } } : null
                );
                if (actionMessage) showToast(actionMessage);
              }
            }}
            onError={(msg) => showToast(msg, 'error')}
          />
        );
      })()}

      <SpreadsheetSyncModal
        isOpen={isSpreadsheetModalOpen}
        onClose={() => setIsSpreadsheetModalOpen(false)}
        itemsCount={items.length}
        requestsCount={requests.length}
        posCount={purchaseOrders.length}
        receivesCount={receives.length}
        issuedCount={issued.length}
        onPullSync={handlePullSync}
        onPushSync={handlePushSync}
        onExportAllSheetsCSV={handleExportAllSheetsCSV}
        showToast={showToast}
      />

      <datalist id="items-id-datalist">
        {items.map((i, idx) => (
          <option key={`opt-id-${i.ItemID || ''}-${idx}`} value={i.ItemID}>{i.ItemName}</option>
        ))}
      </datalist>

      <datalist id="items-name-datalist">
        {items.map((i, idx) => (
          <option key={`opt-name-${i.ItemID || ''}-${idx}`} value={i.ItemName}>{i.ItemID}</option>
        ))}
      </datalist>

      <datalist id="categories-datalist">
        {existingCategories.map((c) => (
          <option key={`opt-cat-${c.name}`} value={c.name}>{c.count} item</option>
        ))}
      </datalist>

      <datalist id="departments-datalist">
        <option value="Drilling" />
        <option value="Mechanic" />
        <option value="Electric" />
        <option value="Welder" />
        <option value="Operations" />
        <option value="Maintenance" />
        <option value="HSE" />
        <option value="Logistics" />
        <option value="Administration" />
        <option value="Finance" />
      </datalist>

      <datalist id="suppliers-datalist">
        {suppliers
          .filter((s) => String(s.SupplierName || '').trim() !== '')
          .map((s, idx) => (
            <option key={`opt-sup-${idx}-${s.SupplierName}`} value={String(s.SupplierName).trim()}>
              {[s.Address, s.City, s.ContactPerson].filter(Boolean).join(' • ')}
            </option>
          ))}
      </datalist>

      <datalist id="ship-destinations-datalist">
        {shipDestinations
          .filter((d) => String(d.DestinationName || '').trim() !== '')
          .map((d, idx) => (
            <option key={`opt-dest-${idx}-${d.DestinationName}`} value={String(d.DestinationName).trim()}>
              {[d.Address, d.ContactPerson].filter(Boolean).join(' • ')}
            </option>
          ))}
      </datalist>

      <datalist id="rigname-datalist">
        <option value="Rig Silver City 20" />
        <option value="SILVER CITY DRILLING #20" />
        <option value="Rig Silver City 02" />
      </datalist>
    </div>
  );
}
