import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType } from './firebase';
import { BankAccount, Transaction, AlertNotification } from '../types/bank';
import { AdminSettings, AuditLogItem, PendingTransferItem, SupportMessage } from '../types/admin';
import { INITIAL_ADMIN_SETTINGS } from '../data/mockBankData';

export const FIRESTORE_COLLECTIONS = {
  bankConfig: 'bankConfig',
  accounts: 'accounts',
  transactions: 'transactions',
  pendingTransfers: 'pendingTransfers',
  alerts: 'alerts',
  auditLogs: 'auditLogs',
  supportMessages: 'supportMessages',
} as const;

const SETTINGS_DOC_ID = 'settings';

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val : fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function safeId(val: string, fallbackPrefix = 'id'): string {
  const cleaned = val.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      result[k] = v;
    }
  }
  return result;
}

function getRealtimeDateString(): string {
  const now = new Date();
  return (
    now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' · ' +
    now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  );
}

function getRealtimeTimeString(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function getSortTs(isoDate?: string, fallback = Date.now()): number {
  if (!isoDate) return fallback;
  const parsed = Date.parse(isoDate);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function sanitizeAccountPayload(acc: BankAccount, sortOrder: number): Record<string, unknown> {
  const id = safeId(acc.id, 'acc');
  return stripUndefined({
    id,
    name: clampStr(acc.name, 120, 'Account'),
    officialName: clampStr(acc.officialName, 160, acc.name || 'Account'),
    type: acc.type,
    lastFour: clampStr(acc.lastFour, 8, '0000'),
    fullAccountNumber: clampStr(acc.fullAccountNumber, 40, ''),
    routingNumber: clampStr(acc.routingNumber, 20, ''),
    balance: Number(acc.balance) || 0,
    availableBalance: typeof acc.availableBalance === 'number' ? acc.availableBalance : undefined,
    availableCredit: typeof acc.availableCredit === 'number' ? acc.availableCredit : undefined,
    creditLimit: typeof acc.creditLimit === 'number' ? acc.creditLimit : undefined,
    apr: acc.apr ? clampStr(acc.apr, 40) : undefined,
    isLocked: typeof acc.isLocked === 'boolean' ? acc.isLocked : undefined,
    isAdminFrozen: typeof acc.isAdminFrozen === 'boolean' ? acc.isAdminFrozen : undefined,
    frozenReason: acc.frozenReason ? clampStr(acc.frozenReason, 300) : undefined,
    frozenAt: acc.frozenAt ? clampStr(acc.frozenAt, 80) : undefined,
    cardDetails: acc.cardDetails ? stripUndefined(acc.cardDetails as unknown as Record<string, unknown>) : undefined,
    sortOrder,
    updatedAt: serverTimestamp(),
  });
}

function sanitizeTxPayload(tx: Transaction, sortTimestamp: number): Record<string, unknown> {
  const id = safeId(tx.id, 'tx');
  return stripUndefined({
    id,
    accountId: safeId(tx.accountId, 'acc'),
    date: clampStr(tx.date, 80, getRealtimeDateString()),
    isoDate: clampStr(tx.isoDate, 80, new Date().toISOString()),
    description: clampStr(tx.description, 200, 'Transaction'),
    subtext: clampStr(tx.subtext, 240, ''),
    category: tx.category,
    amount: Number(tx.amount) || 0,
    status: tx.status,
    merchantLogoKey: tx.merchantLogoKey,
    memo: tx.memo !== undefined ? clampStr(tx.memo, 500) : undefined,
    referenceNumber: clampStr(tx.referenceNumber, 120, `REF-${Date.now()}`),
    transferDetails: tx.transferDetails
      ? stripUndefined(tx.transferDetails as unknown as Record<string, unknown>)
      : undefined,
    sortTimestamp,
    updatedAt: serverTimestamp(),
  });
}

function sanitizePendingPayload(item: PendingTransferItem, sortTimestamp: number): Record<string, unknown> {
  const id = safeId(item.id, 'ptx');
  return stripUndefined({
    id,
    txId: safeId(item.txId, 'tx'),
    fromAccountId: safeId(item.fromAccountId, 'acc'),
    fromAccountName: clampStr(item.fromAccountName, 160, ''),
    toRecipient: clampStr(item.toRecipient, 240, ''),
    amount: Math.max(0, Number(item.amount) || 0),
    date: clampStr(item.date, 80, getRealtimeDateString()),
    timestamp: clampStr(item.timestamp, 80, getRealtimeTimeString()),
    memo: clampStr(item.memo, 500, ''),
    status: item.status,
    riskScore: item.riskScore,
    flagReason: item.flagReason ? clampStr(item.flagReason, 300) : undefined,
    toAccountId: item.toAccountId ? clampStr(item.toAccountId, 128) : undefined,
    fundsHeld: typeof item.fundsHeld === 'boolean' ? item.fundsHeld : undefined,
    transferDetails: item.transferDetails
      ? stripUndefined(item.transferDetails as unknown as Record<string, unknown>)
      : undefined,
    sortTimestamp,
    updatedAt: serverTimestamp(),
  });
}

function sanitizeAlertPayload(alert: AlertNotification, sortTimestamp: number): Record<string, unknown> {
  const id = safeId(alert.id, 'alt');
  return stripUndefined({
    id,
    title: clampStr(alert.title, 200, 'Notification'),
    date: clampStr(alert.date, 80, 'Today'),
    timestamp: clampStr(alert.timestamp, 80, getRealtimeTimeString()),
    read: Boolean(alert.read),
    type: alert.type,
    description: clampStr(alert.description, 500, ''),
    sortTimestamp,
    updatedAt: serverTimestamp(),
  });
}

function sanitizeAuditPayload(log: AuditLogItem, sortTimestamp: number): Record<string, unknown> {
  const id = safeId(log.id, 'log');
  return stripUndefined({
    id,
    timestamp: clampStr(log.timestamp, 80, getRealtimeTimeString()),
    operator: clampStr(log.operator, 120, 'OP-8492 (Super Admin)'),
    action: clampStr(log.action, 120, 'ACTION'),
    details: clampStr(log.details, 600, ''),
    severity: log.severity,
    sortTimestamp,
    createdAt: serverTimestamp(),
  });
}

function sanitizeSupportPayload(msg: SupportMessage, sortTimestamp: number): Record<string, unknown> {
  const id = safeId(msg.id, 'msg');
  return stripUndefined({
    id,
    sender: msg.sender,
    senderName: clampStr(msg.senderName, 120, msg.sender === 'banker' ? 'Chase Priority Support' : 'Customer'),
    text: clampStr(msg.text.trim() || ' ', 1000),
    time: clampStr(msg.time, 80, getRealtimeTimeString()),
    readByAdmin: typeof msg.readByAdmin === 'boolean' ? msg.readByAdmin : msg.sender === 'banker',
    sortTimestamp,
    createdAt: serverTimestamp(),
  });
}

function sanitizeSettingsPayload(settings: AdminSettings): Record<string, unknown> {
  return {
    transfersFrozen: Boolean(settings.transfersFrozen),
    dailyTransferLimit: Math.max(0, Number(settings.dailyTransferLimit) || 0),
    approvalThreshold: Math.max(0, Number(settings.approvalThreshold) || 0),
    autoFraudFilter: Boolean(settings.autoFraudFilter),
    allowInternationalWires: Boolean(settings.allowInternationalWires),
    ledgerBalanceNote: clampStr(settings.ledgerBalanceNote, 300, ''),
    customerServicePhone: clampStr(settings.customerServicePhone, 40, '1-800-432-3117'),
    fraudHotlinePhone: clampStr(settings.fraudHotlinePhone, 40, '1-800-955-9060'),
    updatedAt: serverTimestamp(),
    updatedBy: clampStr(auth.currentUser?.uid || 'owner', 128),
  };
}

export interface BankSnapshotSeed {
  accounts: BankAccount[];
  transactions: Transaction[];
  alerts: AlertNotification[];
  adminSettings: AdminSettings;
  pendingTransfers: PendingTransferItem[];
  auditLogs: AuditLogItem[];
  supportMessages: SupportMessage[];
}

export async function checkCloudDatabaseInitialized(): Promise<boolean> {
  const settingsRef = doc(db, FIRESTORE_COLLECTIONS.bankConfig, SETTINGS_DOC_ID);
  try {
    const snap = await getDoc(settingsRef);
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${FIRESTORE_COLLECTIONS.bankConfig}/${SETTINGS_DOC_ID}`);
  }
}

export async function initializeCloudDatabase(seed: BankSnapshotSeed): Promise<void> {
  try {
    const batch = writeBatch(db);
    const now = Date.now();

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.bankConfig, SETTINGS_DOC_ID),
      sanitizeSettingsPayload({ ...INITIAL_ADMIN_SETTINGS, ...seed.adminSettings })
    );

    seed.accounts.forEach((acc, idx) => {
      const id = safeId(acc.id, 'acc');
      batch.set(doc(db, FIRESTORE_COLLECTIONS.accounts, id), sanitizeAccountPayload(acc, idx));
    });

    const txIds = new Set<string>();
    seed.transactions.forEach((tx, idx) => {
      const id = safeId(tx.id, 'tx');
      txIds.add(id);
      const sortTs = getSortTs(tx.isoDate, now - idx * 1000);
      batch.set(doc(db, FIRESTORE_COLLECTIONS.transactions, id), sanitizeTxPayload(tx, sortTs));
    });

    seed.pendingTransfers.forEach((ptx, idx) => {
      const txId = safeId(ptx.txId, 'tx');
      if (!txIds.has(txId)) return;
      const id = safeId(ptx.id, 'ptx');
      const sortTs = now - idx * 1000;
      batch.set(doc(db, FIRESTORE_COLLECTIONS.pendingTransfers, id), sanitizePendingPayload(ptx, sortTs));
    });

    seed.alerts.forEach((alt, idx) => {
      const id = safeId(alt.id, 'alt');
      batch.set(doc(db, FIRESTORE_COLLECTIONS.alerts, id), sanitizeAlertPayload(alt, now - idx * 1000));
    });

    seed.auditLogs.forEach((log, idx) => {
      const id = safeId(log.id, 'log');
      batch.set(doc(db, FIRESTORE_COLLECTIONS.auditLogs, id), sanitizeAuditPayload(log, now - idx * 1000));
    });

    seed.supportMessages.forEach((msg, idx) => {
      const id = safeId(msg.id, 'msg');
      batch.set(doc(db, FIRESTORE_COLLECTIONS.supportMessages, id), sanitizeSupportPayload(msg, now + idx * 100));
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch-init');
  }
}

export interface LiveBankCallbacks {
  onSettings: (settings: AdminSettings) => void;
  onAccounts: (accounts: BankAccount[]) => void;
  onTransactions: (txs: Transaction[]) => void;
  onPendingTransfers: (items: PendingTransferItem[]) => void;
  onAlerts: (alerts: AlertNotification[]) => void;
  onAuditLogs: (logs: AuditLogItem[]) => void;
  onSupportMessages: (messages: SupportMessage[]) => void;
  onError?: (err: unknown) => void;
}

export function subscribeToBankDatabase(callbacks: LiveBankCallbacks): () => void {
  const unsubs: Unsubscribe[] = [];

  const settingsPath = `${FIRESTORE_COLLECTIONS.bankConfig}/${SETTINGS_DOC_ID}`;
  unsubs.push(
    onSnapshot(
      doc(db, FIRESTORE_COLLECTIONS.bankConfig, SETTINGS_DOC_ID),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<AdminSettings>;
          callbacks.onSettings({
            transfersFrozen: Boolean(data.transfersFrozen),
            dailyTransferLimit: Number(data.dailyTransferLimit) || INITIAL_ADMIN_SETTINGS.dailyTransferLimit,
            approvalThreshold: Number(data.approvalThreshold) || INITIAL_ADMIN_SETTINGS.approvalThreshold,
            autoFraudFilter: data.autoFraudFilter !== false,
            allowInternationalWires: data.allowInternationalWires !== false,
            ledgerBalanceNote: data.ledgerBalanceNote || INITIAL_ADMIN_SETTINGS.ledgerBalanceNote,
            customerServicePhone: data.customerServicePhone || INITIAL_ADMIN_SETTINGS.customerServicePhone,
            fraudHotlinePhone: data.fraudHotlinePhone || INITIAL_ADMIN_SETTINGS.fraudHotlinePhone,
          });
        }
      },
      (err) => {
        callbacks.onError?.(err);
        handleFirestoreError(err, OperationType.GET, settingsPath);
      }
    )
  );

  const accQuery = query(collection(db, FIRESTORE_COLLECTIONS.accounts), orderBy('sortOrder', 'asc'), limit(20));
  unsubs.push(
    onSnapshot(
      accQuery,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as BankAccount & { sortOrder?: number; updatedAt?: unknown };
          const { sortOrder: _s, updatedAt: _u, ...rest } = data;
          return rest;
        });
        if (list.length > 0) callbacks.onAccounts(list);
      },
      (err) => {
        callbacks.onError?.(err);
        handleFirestoreError(err, OperationType.LIST, FIRESTORE_COLLECTIONS.accounts);
      }
    )
  );

  const txQuery = query(collection(db, FIRESTORE_COLLECTIONS.transactions), orderBy('sortTimestamp', 'desc'), limit(150));
  unsubs.push(
    onSnapshot(
      txQuery,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as Transaction & { sortTimestamp?: number; updatedAt?: unknown };
          const { sortTimestamp: _s, updatedAt: _u, ...rest } = data;
          return rest;
        });
        callbacks.onTransactions(list);
      },
      (err) => {
        callbacks.onError?.(err);
        handleFirestoreError(err, OperationType.LIST, FIRESTORE_COLLECTIONS.transactions);
      }
    )
  );

  const ptxQuery = query(
    collection(db, FIRESTORE_COLLECTIONS.pendingTransfers),
    orderBy('sortTimestamp', 'desc'),
    limit(150)
  );
  unsubs.push(
    onSnapshot(
      ptxQuery,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as PendingTransferItem & { sortTimestamp?: number; updatedAt?: unknown };
          const { sortTimestamp: _s, updatedAt: _u, ...rest } = data;
          return rest;
        });
        callbacks.onPendingTransfers(list);
      },
      (err) => {
        callbacks.onError?.(err);
        handleFirestoreError(err, OperationType.LIST, FIRESTORE_COLLECTIONS.pendingTransfers);
      }
    )
  );

  const alertsQuery = query(collection(db, FIRESTORE_COLLECTIONS.alerts), orderBy('sortTimestamp', 'desc'), limit(60));
  unsubs.push(
    onSnapshot(
      alertsQuery,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as AlertNotification & { sortTimestamp?: number; updatedAt?: unknown };
          const { sortTimestamp: _s, updatedAt: _u, ...rest } = data;
          return rest;
        });
        callbacks.onAlerts(list);
      },
      (err) => {
        callbacks.onError?.(err);
        handleFirestoreError(err, OperationType.LIST, FIRESTORE_COLLECTIONS.alerts);
      }
    )
  );

  const auditQuery = query(
    collection(db, FIRESTORE_COLLECTIONS.auditLogs),
    orderBy('sortTimestamp', 'desc'),
    limit(100)
  );
  unsubs.push(
    onSnapshot(
      auditQuery,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as AuditLogItem & { sortTimestamp?: number; createdAt?: unknown };
          const { sortTimestamp: _s, createdAt: _c, ...rest } = data;
          return rest;
        });
        callbacks.onAuditLogs(list);
      },
      (err) => {
        callbacks.onError?.(err);
        handleFirestoreError(err, OperationType.LIST, FIRESTORE_COLLECTIONS.auditLogs);
      }
    )
  );

  const msgQuery = query(
    collection(db, FIRESTORE_COLLECTIONS.supportMessages),
    orderBy('sortTimestamp', 'asc'),
    limit(150)
  );
  unsubs.push(
    onSnapshot(
      msgQuery,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as SupportMessage & { sortTimestamp?: number; createdAt?: unknown };
          const { sortTimestamp: _s, createdAt: _c, ...rest } = data;
          return rest;
        });
        callbacks.onSupportMessages(list);
      },
      (err) => {
        callbacks.onError?.(err);
        handleFirestoreError(err, OperationType.LIST, FIRESTORE_COLLECTIONS.supportMessages);
      }
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

// ------------------------------------------------------------------
// Atomic Firestore Mutations
// ------------------------------------------------------------------

export async function fsUpdateAdminSettings(current: AdminSettings, partial: Partial<AdminSettings>): Promise<void> {
  const merged = { ...current, ...partial };
  const path = `${FIRESTORE_COLLECTIONS.bankConfig}/${SETTINGS_DOC_ID}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, FIRESTORE_COLLECTIONS.bankConfig, SETTINGS_DOC_ID), sanitizeSettingsPayload(merged));
    const logId = `log-${Date.now()}`;
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'OP-8492 (Super Admin)',
          action: 'SETTINGS_MODIFIED',
          details: `Updated parameters: ${Object.keys(partial).join(', ')}.`,
          severity: 'info',
        },
        Date.now()
      )
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fsExecuteTransfer(
  accounts: BankAccount[],
  fromId: string,
  toId: string,
  amount: number,
  memo: string
): Promise<void> {
  const fromAcc = accounts.find((a) => a.id === fromId);
  const toAcc = accounts.find((a) => a.id === toId);
  if (!fromAcc || !toAcc || isNaN(amount) || amount <= 0) return;
  if (fromAcc.isAdminFrozen || toAcc.isAdminFrozen) return;

  const available = fromAcc.type === 'credit' ? fromAcc.availableCredit || 0 : fromAcc.balance;
  if (amount > available) return;

  const nowTs = Date.now();
  const txId = `tx-${nowTs}`;
  const ptxId = `ptx-${nowTs}`;
  const logId = `log-${nowTs}`;
  const refNumber = `TRF-${Math.floor(100000 + Math.random() * 900000)}`;
  const dateDisplay = getRealtimeDateString();

  const transferDetails = {
    fromAccountName: `${fromAcc.name} (···${fromAcc.lastFour})`,
    toAccountName: `${toAcc.name} (···${toAcc.lastFour})`,
    beneficiaryName: toAcc.name,
    receivingBank: 'Chase Bank (Internal)',
    routingNumber: toAcc.routingNumber,
    accountNumber: toAcc.fullAccountNumber,
    transferSpeed: 'Internal Transfer',
    referenceNumber: refNumber,
    memo: memo || 'Internal Account Transfer',
  };

  try {
    const batch = writeBatch(db);
    const updatedFromFields =
      fromAcc.type === 'credit'
        ? {
            balance: fromAcc.balance + amount,
            availableCredit: (fromAcc.availableCredit || 0) - amount,
            updatedAt: serverTimestamp(),
          }
        : {
            balance: fromAcc.balance - amount,
            availableBalance: (fromAcc.availableBalance || 0) - amount,
            updatedAt: serverTimestamp(),
          };
    batch.update(doc(db, FIRESTORE_COLLECTIONS.accounts, fromAcc.id), updatedFromFields);

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.transactions, txId),
      sanitizeTxPayload(
        {
          id: txId,
          accountId: fromId,
          date: dateDisplay,
          isoDate: new Date().toISOString(),
          description: `Transfer to ${toAcc.name}`,
          subtext: `Internal Transfer · ${memo || 'Processing'}`,
          category: 'Other',
          amount: -amount,
          status: 'Pending',
          merchantLogoKey: 'transfer',
          referenceNumber: refNumber,
          memo: memo || '',
          transferDetails,
        },
        nowTs
      )
    );

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.pendingTransfers, ptxId),
      sanitizePendingPayload(
        {
          id: ptxId,
          txId,
          fromAccountId: fromId,
          fromAccountName: `${fromAcc.name} (···${fromAcc.lastFour})`,
          toRecipient: `${toAcc.name} (···${toAcc.lastFour})`,
          toAccountId: toId,
          fundsHeld: true,
          amount,
          date: dateDisplay,
          timestamp: getRealtimeTimeString(),
          memo: memo || 'Internal Account Transfer',
          status: 'Pending Review',
          riskScore: amount > 10000 ? 'High' : amount > 1000 ? 'Medium' : 'Low',
          flagReason: 'Awaiting standard transfer settlement',
          transferDetails,
        },
        nowTs
      )
    );

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'TRANSFER_GATEWAY',
          action: 'TRANSFER_QUEUED_PENDING',
          details: `Internal transfer of $${amount.toFixed(2)} to ${toAcc.name} recorded as Pending for admin decision.`,
          severity: 'info',
        },
        nowTs
      )
    );

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.transactions}/${txId}`);
  }
}

export async function fsExecuteInterBankTransfer(
  accounts: BankAccount[],
  payload: {
    fromId: string;
    receivingBank: string;
    routingNumber: string;
    beneficiaryName: string;
    accountNumber: string;
    transferSpeed: string;
    amount: number;
    memo: string;
    securityPin?: string;
  }
): Promise<void> {
  const fromAcc = accounts.find((a) => a.id === payload.fromId);
  if (!fromAcc || fromAcc.isAdminFrozen || isNaN(payload.amount) || payload.amount <= 0) return;

  const available = fromAcc.type === 'credit' ? fromAcc.availableCredit || 0 : fromAcc.balance;
  if (payload.amount > available) return;

  const nowTs = Date.now();
  const txId = `tx-${nowTs}`;
  const ptxId = `ptx-${nowTs}`;
  const logId = `log-${nowTs}`;
  const speedLabel = payload.transferSpeed || 'FedWire';
  const cleanBank = payload.receivingBank?.trim() || 'External Financial Institution';
  const cleanBeneficiary = payload.beneficiaryName?.trim() || 'External Payee';
  const cleanAcct = payload.accountNumber?.trim() || '••••';
  const cleanRouting = payload.routingNumber?.trim() || 'N/A';
  const cleanPin = payload.securityPin?.trim() || undefined;
  const lastFourAcct = cleanAcct.slice(-4);
  const wireRef = `WIRE-${Math.floor(100000000 + Math.random() * 900000000)}`;
  const dateDisplay = getRealtimeDateString();

  const transferDetails = {
    fromAccountName: `${fromAcc.name} (···${fromAcc.lastFour})`,
    beneficiaryName: cleanBeneficiary,
    receivingBank: cleanBank,
    routingNumber: cleanRouting,
    accountNumber: cleanAcct,
    transferSpeed: speedLabel,
    referenceNumber: wireRef,
    memo: payload.memo || `${speedLabel} Transfer`,
    ...(cleanPin ? { securityPin: cleanPin } : {}),
  };

  try {
    const batch = writeBatch(db);
    const updatedFromFields =
      fromAcc.type === 'credit'
        ? {
            balance: fromAcc.balance + payload.amount,
            availableCredit: (fromAcc.availableCredit || 0) - payload.amount,
            updatedAt: serverTimestamp(),
          }
        : {
            balance: fromAcc.balance - payload.amount,
            availableBalance: (fromAcc.availableBalance || 0) - payload.amount,
            updatedAt: serverTimestamp(),
          };
    batch.update(doc(db, FIRESTORE_COLLECTIONS.accounts, fromAcc.id), updatedFromFields);

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.transactions, txId),
      sanitizeTxPayload(
        {
          id: txId,
          accountId: payload.fromId,
          date: dateDisplay,
          isoDate: new Date().toISOString(),
          description: `${cleanBeneficiary} (${cleanBank})`,
          subtext: `${speedLabel} Transfer · Acct ····${lastFourAcct}`,
          category: 'Other',
          amount: -payload.amount,
          status: 'Pending',
          merchantLogoKey: 'transfer',
          referenceNumber: wireRef,
          memo: payload.memo || `${speedLabel} Transfer`,
          transferDetails,
        },
        nowTs
      )
    );

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.pendingTransfers, ptxId),
      sanitizePendingPayload(
        {
          id: ptxId,
          txId,
          fromAccountId: payload.fromId,
          fromAccountName: `${fromAcc.name} (···${fromAcc.lastFour})`,
          toRecipient: `${cleanBeneficiary} · ${cleanBank} (···${lastFourAcct})`,
          fundsHeld: true,
          amount: payload.amount,
          date: dateDisplay,
          timestamp: dateDisplay,
          memo: payload.memo || `${speedLabel} Transfer`,
          status: 'Pending Review',
          riskScore: payload.amount > 10000 ? 'High' : payload.amount > 1000 ? 'Medium' : 'Low',
          flagReason: `${speedLabel} outbound transfer awaiting settlement decision`,
          transferDetails,
        },
        nowTs
      )
    );

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'TRANSFER_GATEWAY',
          action: 'INTERBANK_TRANSFER_PENDING',
          details: `${speedLabel} to ${cleanBeneficiary} at ${cleanBank} ($${payload.amount.toFixed(2)}) queued as Pending for admin approval or decline.`,
          severity: 'info',
        },
        nowTs
      )
    );

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.transactions}/${txId}`);
  }
}

export async function fsExecuteDeposit(
  accounts: BankAccount[],
  accountId: string,
  amount: number,
  memo: string
): Promise<void> {
  const targetAcc = accounts.find((a) => a.id === accountId);
  if (!targetAcc || targetAcc.isAdminFrozen || isNaN(amount) || amount <= 0) return;

  const nowTs = Date.now();
  const txId = `tx-${nowTs}`;
  const altId = `alt-${nowTs}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, FIRESTORE_COLLECTIONS.accounts, accountId), {
      balance: targetAcc.balance + amount,
      availableBalance: (targetAcc.availableBalance || 0) + amount,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.transactions, txId),
      sanitizeTxPayload(
        {
          id: txId,
          accountId,
          date: getRealtimeDateString(),
          isoDate: new Date().toISOString(),
          description: 'Mobile Check Deposit',
          subtext: memo || 'Check Verified',
          category: 'Income',
          amount,
          status: 'Posted',
          merchantLogoKey: 'deposit',
          referenceNumber: `DEP-${Math.floor(100000 + Math.random() * 900000)}`,
          memo: memo || '',
        },
        nowTs
      )
    );
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.alerts, altId),
      sanitizeAlertPayload(
        {
          id: altId,
          title: 'Mobile check deposit cleared',
          date: 'Today',
          timestamp: getRealtimeTimeString(),
          read: false,
          type: 'deposit',
          description: `Check deposit of $${amount.toFixed(2)} has cleared into ${targetAcc.name}.`,
        },
        nowTs
      )
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.transactions}/${txId}`);
  }
}

export async function fsExecuteBillPay(
  accounts: BankAccount[],
  accountId: string,
  payeeName: string,
  amount: number,
  memo: string
): Promise<void> {
  const sourceAcc = accounts.find((a) => a.id === accountId);
  if (!sourceAcc || sourceAcc.isAdminFrozen || isNaN(amount) || amount <= 0) return;

  const nowTs = Date.now();
  const txId = `tx-${nowTs}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, FIRESTORE_COLLECTIONS.accounts, accountId), {
      balance: sourceAcc.balance - amount,
      availableBalance: (sourceAcc.availableBalance || 0) - amount,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.transactions, txId),
      sanitizeTxPayload(
        {
          id: txId,
          accountId,
          date: getRealtimeDateString(),
          isoDate: new Date().toISOString(),
          description: payeeName,
          subtext: `Electronic Bill Pay · ${memo || 'Completed'}`,
          category: 'Bills & Utilities',
          amount: -amount,
          status: 'Posted',
          merchantLogoKey: 'generic',
          referenceNumber: `BP-${Math.floor(100000 + Math.random() * 900000)}`,
          memo: memo || '',
        },
        nowTs
      )
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.transactions}/${txId}`);
  }
}

export async function fsToggleCardFreeze(accounts: BankAccount[], accountId: string): Promise<void> {
  const targetAcc = accounts.find((a) => a.id === accountId);
  if (!targetAcc || targetAcc.isAdminFrozen) return;
  const nextLocked = !targetAcc.isLocked;
  const path = `${FIRESTORE_COLLECTIONS.accounts}/${accountId}`;
  try {
    await updateDoc(doc(db, FIRESTORE_COLLECTIONS.accounts, accountId), {
      isLocked: nextLocked,
      ...(targetAcc.cardDetails ? { cardDetails: { ...targetAcc.cardDetails, isFrozen: nextLocked } } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fsApproveTransfer(
  accounts: BankAccount[],
  transactions: Transaction[],
  pendingTransfers: PendingTransferItem[],
  transferId: string
): Promise<void> {
  const item = pendingTransfers.find((t) => t.id === transferId);
  if (!item || item.status === 'Approved' || item.status === 'Rejected') return;

  const nowTs = Date.now();
  const logId = `log-${nowTs}`;
  const altId = `alt-${nowTs}`;

  try {
    const batch = writeBatch(db);
    const fromAcc = accounts.find((a) => a.id === item.fromAccountId);
    if (fromAcc && !item.fundsHeld) {
      batch.update(
        doc(db, FIRESTORE_COLLECTIONS.accounts, fromAcc.id),
        fromAcc.type === 'credit'
          ? {
              balance: fromAcc.balance + item.amount,
              availableCredit: (fromAcc.availableCredit || 0) - item.amount,
              updatedAt: serverTimestamp(),
            }
          : {
              balance: fromAcc.balance - item.amount,
              availableBalance: (fromAcc.availableBalance || 0) - item.amount,
              updatedAt: serverTimestamp(),
            }
      );
    }

    if (item.toAccountId) {
      const toAcc = accounts.find((a) => a.id === item.toAccountId);
      if (toAcc) {
        batch.update(
          doc(db, FIRESTORE_COLLECTIONS.accounts, toAcc.id),
          toAcc.type === 'credit'
            ? {
                balance: Math.max(0, toAcc.balance - item.amount),
                availableCredit: (toAcc.availableCredit || 0) + item.amount,
                updatedAt: serverTimestamp(),
              }
            : {
                balance: toAcc.balance + item.amount,
                availableBalance: (toAcc.availableBalance || 0) + item.amount,
                updatedAt: serverTimestamp(),
              }
        );
      }
    }

    batch.update(doc(db, FIRESTORE_COLLECTIONS.pendingTransfers, transferId), {
      status: 'Approved',
      updatedAt: serverTimestamp(),
    });

    const existingTx = transactions.find((t) => t.id === item.txId);
    if (existingTx) {
      batch.update(doc(db, FIRESTORE_COLLECTIONS.transactions, existingTx.id), {
        status: 'Posted',
        subtext: existingTx.subtext.replace(' · Processing', ' · Completed'),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'OP-8492 (Super Admin)',
          action: 'TRANSFER_APPROVED',
          details: `Approved & posted transfer of $${item.amount.toFixed(2)} to ${item.toRecipient}.`,
          severity: 'info',
        },
        nowTs
      )
    );

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.alerts, altId),
      sanitizeAlertPayload(
        {
          id: altId,
          title: 'Transfer Completed',
          date: 'Today',
          timestamp: getRealtimeTimeString(),
          read: false,
          type: 'deposit',
          description: `Your transfer of $${item.amount.toFixed(2)} to ${item.toRecipient} has posted.`,
        },
        nowTs
      )
    );

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.pendingTransfers}/${transferId}`);
  }
}

export async function fsRejectTransfer(
  accounts: BankAccount[],
  transactions: Transaction[],
  pendingTransfers: PendingTransferItem[],
  transferId: string,
  reason: string
): Promise<void> {
  const item = pendingTransfers.find((t) => t.id === transferId);
  if (!item || item.status === 'Approved' || item.status === 'Rejected') return;

  const nowTs = Date.now();
  const logId = `log-${nowTs}`;
  const altId = `alt-${nowTs}`;

  try {
    const batch = writeBatch(db);
    if (item.fundsHeld) {
      const fromAcc = accounts.find((a) => a.id === item.fromAccountId);
      if (fromAcc) {
        batch.update(
          doc(db, FIRESTORE_COLLECTIONS.accounts, fromAcc.id),
          fromAcc.type === 'credit'
            ? {
                balance: Math.max(0, fromAcc.balance - item.amount),
                availableCredit: (fromAcc.availableCredit || 0) + item.amount,
                updatedAt: serverTimestamp(),
              }
            : {
                balance: fromAcc.balance + item.amount,
                availableBalance: (fromAcc.availableBalance || 0) + item.amount,
                updatedAt: serverTimestamp(),
              }
        );
      }
    }

    batch.update(doc(db, FIRESTORE_COLLECTIONS.pendingTransfers, transferId), {
      status: 'Rejected',
      flagReason: clampStr(reason || 'Declined', 300),
      updatedAt: serverTimestamp(),
    });

    const existingTx = transactions.find((t) => t.id === item.txId);
    if (existingTx) {
      batch.update(doc(db, FIRESTORE_COLLECTIONS.transactions, existingTx.id), {
        status: 'Declined',
        subtext: clampStr(`${existingTx.subtext} · Declined`, 240),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'OP-8492 (Super Admin)',
          action: 'TRANSFER_REJECTED',
          details: `Declined transfer of $${item.amount.toFixed(2)} to ${item.toRecipient}. Reason: ${reason || 'Declined'}.`,
          severity: 'alert',
        },
        nowTs
      )
    );

    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.alerts, altId),
      sanitizeAlertPayload(
        {
          id: altId,
          title: 'Transfer Declined',
          date: 'Today',
          timestamp: getRealtimeTimeString(),
          read: false,
          type: 'security',
          description: `Your transfer of $${item.amount.toFixed(2)} to ${item.toRecipient} was declined.`,
        },
        nowTs
      )
    );

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.pendingTransfers}/${transferId}`);
  }
}

export async function fsHoldTransfer(transferId: string): Promise<void> {
  const nowTs = Date.now();
  const logId = `log-${nowTs}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, FIRESTORE_COLLECTIONS.pendingTransfers, transferId), {
      status: 'Fraud Hold',
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'OP-8492 (Super Admin)',
          action: 'TRANSFER_HELD_FOR_VERIFICATION',
          details: `Placed security hold on transfer ${transferId}. Customer identity verification requested.`,
          severity: 'warning',
        },
        nowTs
      )
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.pendingTransfers}/${transferId}`);
  }
}

export async function fsAdjustBalance(
  accounts: BankAccount[],
  accountId: string,
  amount: number,
  description: string
): Promise<void> {
  const targetAcc = accounts.find((a) => a.id === accountId);
  if (!targetAcc || isNaN(amount) || amount === 0) return;

  const cleanDesc = clampStr(description.trim() || (amount > 0 ? 'Direct Deposit' : 'Account Debit'), 200);
  const nowTs = Date.now();
  const txId = `tx-adj-${nowTs}`;
  const logId = `log-${nowTs}`;

  try {
    const batch = writeBatch(db);
    batch.update(
      doc(db, FIRESTORE_COLLECTIONS.accounts, accountId),
      targetAcc.type === 'credit'
        ? {
            balance: Math.max(0, targetAcc.balance - amount),
            availableCredit: (targetAcc.availableCredit || 0) + amount,
            updatedAt: serverTimestamp(),
          }
        : {
            balance: targetAcc.balance + amount,
            availableBalance: (targetAcc.availableBalance || 0) + amount,
            updatedAt: serverTimestamp(),
          }
    );
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.transactions, txId),
      sanitizeTxPayload(
        {
          id: txId,
          accountId,
          date: getRealtimeDateString(),
          isoDate: new Date().toISOString(),
          description: cleanDesc,
          subtext: cleanDesc,
          category: amount > 0 ? 'Income' : 'Other',
          amount,
          status: 'Posted',
          merchantLogoKey: amount > 0 ? 'deposit' : 'transfer',
          referenceNumber: `${amount > 0 ? 'DEP' : 'TRF'}-${Math.floor(100000 + Math.random() * 900000)}`,
          memo: cleanDesc,
        },
        nowTs
      )
    );
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'OP-8492 (Super Admin)',
          action: amount > 0 ? 'ACCOUNT_DEPOSIT' : 'ACCOUNT_DEBIT',
          details: `Executed ${amount > 0 ? 'Deposit' : 'Debit'} of $${Math.abs(amount).toFixed(2)} on ${targetAcc.name} (···${targetAcc.lastFour}). Description: ${cleanDesc}.`,
          severity: 'info',
        },
        nowTs
      )
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.transactions}/${txId}`);
  }
}

export async function fsDeleteTransaction(
  transactions: Transaction[],
  pendingTransfers: PendingTransferItem[],
  txId: string
): Promise<void> {
  const targetTx = transactions.find((t) => t.id === txId);
  if (!targetTx) return;
  const nowTs = Date.now();
  const logId = `log-${nowTs}`;

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, FIRESTORE_COLLECTIONS.transactions, txId));
    pendingTransfers
      .filter((p) => p.txId === txId)
      .forEach((p) => {
        batch.delete(doc(db, FIRESTORE_COLLECTIONS.pendingTransfers, p.id));
      });
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'OP-8492 (Super Admin)',
          action: 'TRANSACTION_DELETED',
          details: `Deleted transaction "${targetTx.description}" (${targetTx.referenceNumber}, $${Math.abs(targetTx.amount).toFixed(2)}) from transaction history.`,
          severity: 'warning',
        },
        nowTs
      )
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${FIRESTORE_COLLECTIONS.transactions}/${txId}`);
  }
}

export async function fsAdminFreezeAccount(
  accounts: BankAccount[],
  accountId: string,
  frozen: boolean,
  reason?: string
): Promise<void> {
  const targetAcc = accounts.find((a) => a.id === accountId);
  if (!targetAcc) return;
  const cleanReason = clampStr(
    reason?.trim() || 'Administrative security freeze placed on this account.',
    300
  );
  const nowDate = getRealtimeDateString();
  const nowTs = Date.now();
  const logId = `log-${nowTs}`;
  const altId = `alt-${nowTs}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, FIRESTORE_COLLECTIONS.accounts, accountId), {
      isAdminFrozen: frozen,
      frozenReason: frozen ? cleanReason : '',
      frozenAt: frozen ? nowDate : '',
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
      sanitizeAuditPayload(
        {
          id: logId,
          timestamp: getRealtimeTimeString(),
          operator: 'OP-8492 (Super Admin)',
          action: frozen ? 'ACCOUNT_FROZEN' : 'ACCOUNT_UNFROZEN',
          details: frozen
            ? `Froze account ${targetAcc.name} (···${targetAcc.lastFour}).`
            : `Unfroze account ${targetAcc.name} (···${targetAcc.lastFour}) and restored full access.`,
          severity: frozen ? 'alert' : 'info',
        },
        nowTs
      )
    );
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.alerts, altId),
      sanitizeAlertPayload(
        {
          id: altId,
          title: frozen
            ? `Account Frozen: ${targetAcc.name} (···${targetAcc.lastFour})`
            : `Account Restored: ${targetAcc.name} (···${targetAcc.lastFour})`,
          date: 'Today',
          timestamp: getRealtimeTimeString(),
          read: false,
          type: 'security',
          description: frozen
            ? `${targetAcc.name} (···${targetAcc.lastFour}) — Account frozen. Transaction history only.`
            : `${targetAcc.name} (···${targetAcc.lastFour}) is now active with full banking access restored.`,
        },
        nowTs
      )
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.accounts}/${accountId}`);
  }
}

export async function fsMarkAlertRead(alertId: string): Promise<void> {
  const path = `${FIRESTORE_COLLECTIONS.alerts}/${alertId}`;
  try {
    await updateDoc(doc(db, FIRESTORE_COLLECTIONS.alerts, alertId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fsMarkAllAlertsRead(alerts: AlertNotification[]): Promise<void> {
  const unread = alerts.filter((a) => !a.read);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    unread.forEach((a) => {
      batch.update(doc(db, FIRESTORE_COLLECTIONS.alerts, a.id), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, FIRESTORE_COLLECTIONS.alerts);
  }
}

export async function fsUpdateMemo(txId: string, memo: string): Promise<void> {
  const path = `${FIRESTORE_COLLECTIONS.transactions}/${txId}`;
  try {
    await updateDoc(doc(db, FIRESTORE_COLLECTIONS.transactions, txId), {
      memo: clampStr(memo, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fsSendSupportMessage(
  supportMessages: SupportMessage[],
  sender: 'user' | 'banker',
  senderName: string,
  text: string
): Promise<void> {
  const cleanText = text.trim();
  if (!cleanText) return;
  const nowTs = Date.now();
  const msgId = `msg-${nowTs}`;
  const logId = `log-${nowTs}`;

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, FIRESTORE_COLLECTIONS.supportMessages, msgId),
      sanitizeSupportPayload(
        {
          id: msgId,
          sender,
          senderName,
          text: cleanText,
          time: getRealtimeTimeString(),
          readByAdmin: sender === 'banker',
        },
        nowTs
      )
    );
    if (sender === 'banker') {
      supportMessages
        .filter((m) => m.sender === 'user' && !m.readByAdmin)
        .forEach((m) => {
          batch.update(doc(db, FIRESTORE_COLLECTIONS.supportMessages, m.id), { readByAdmin: true });
        });
      batch.set(
        doc(db, FIRESTORE_COLLECTIONS.auditLogs, logId),
        sanitizeAuditPayload(
          {
            id: logId,
            timestamp: getRealtimeTimeString(),
            operator: 'OP-8492 (Super Admin)',
            action: 'SUPPORT_REPLY_SENT',
            details: `Replied to customer support chat: "${cleanText.slice(0, 80)}${cleanText.length > 80 ? '...' : ''}"`,
            severity: 'info',
          },
          nowTs
        )
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${FIRESTORE_COLLECTIONS.supportMessages}/${msgId}`);
  }
}

export async function fsMarkSupportRead(supportMessages: SupportMessage[]): Promise<void> {
  const unread = supportMessages.filter((m) => m.sender === 'user' && !m.readByAdmin);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    unread.forEach((m) => {
      batch.update(doc(db, FIRESTORE_COLLECTIONS.supportMessages, m.id), { readByAdmin: true });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, FIRESTORE_COLLECTIONS.supportMessages);
  }
}

export async function fsDeleteCollectionDocsIfNeeded(colName: string): Promise<void> {
  // Utility stub reserved for explicit admin maintenance; never called automatically.
  const q = query(collection(db, colName), limit(10));
  const snap = await getDocs(q);
  if (snap.empty) return;
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

export async function fsEnsureAdminSetDoc(uid: string, email: string): Promise<void> {
  const ref = doc(db, 'admins', safeId(uid));
  try {
    await setDoc(ref, {
      uid: safeId(uid),
      email: clampStr(email, 200),
      role: 'admin',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `admins/${uid}`);
  }
}

export { deleteDoc };
