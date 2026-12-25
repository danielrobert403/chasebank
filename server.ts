import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import fs from 'fs';
import path from 'path';
import {
  INITIAL_ACCOUNTS,
  INITIAL_TRANSACTIONS,
  INITIAL_ALERTS,
  INITIAL_ADMIN_SETTINGS,
  INITIAL_PENDING_TRANSFERS,
  INITIAL_AUDIT_LOGS,
  INITIAL_SUPPORT_MESSAGES,
} from './src/data/mockBankData';
import { BankAccount, Transaction, AlertNotification } from './src/types/bank';
import { AdminSettings, AuditLogItem, PendingTransferItem, SupportMessage } from './src/types/admin';

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json({ limit: '5mb' }));

// Persistent Disk Storage Path
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'bank-state.json');

interface PersistedBankState {
  revision: number;
  lastModifiedAt: number;
  serverBootId: string;
  accounts: BankAccount[];
  transactions: Transaction[];
  alerts: AlertNotification[];
  adminSettings: AdminSettings;
  pendingTransfers: PendingTransferItem[];
  auditLogs: AuditLogItem[];
  supportMessages: SupportMessage[];
}

// Unique per-process boot identifier so clients immediately detect server restarts
const serverBootId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Ensure mobile browsers and proxies never cache banking API responses
app.use('/api/bank', (_req: Request, res: Response, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  next();
});

// Authoritative Cross-Device Bank State
let revision = 0;
let lastModifiedAt = Date.now();
let accounts: BankAccount[] = JSON.parse(JSON.stringify(INITIAL_ACCOUNTS));
let transactions: Transaction[] = JSON.parse(JSON.stringify(INITIAL_TRANSACTIONS));
let alerts: AlertNotification[] = JSON.parse(JSON.stringify(INITIAL_ALERTS));
let adminSettings: AdminSettings = JSON.parse(JSON.stringify(INITIAL_ADMIN_SETTINGS));
let pendingTransfers: PendingTransferItem[] = JSON.parse(JSON.stringify(INITIAL_PENDING_TRANSFERS));
let auditLogs: AuditLogItem[] = JSON.parse(JSON.stringify(INITIAL_AUDIT_LOGS));
let supportMessages: SupportMessage[] = JSON.parse(JSON.stringify(INITIAL_SUPPORT_MESSAGES));

function getFullState(): PersistedBankState {
  return {
    revision,
    lastModifiedAt,
    serverBootId,
    accounts,
    transactions,
    alerts,
    adminSettings,
    pendingTransfers,
    auditLogs,
    supportMessages,
  };
}

function saveStateToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(getFullState(), null, 2), 'utf-8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.error('Failed to persist bank state to disk:', err);
  }
}

function loadStateFromDisk() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedBankState>;
    if (Array.isArray(parsed.accounts) && Array.isArray(parsed.transactions)) {
      revision = typeof parsed.revision === 'number' ? parsed.revision : 1;
      lastModifiedAt = typeof parsed.lastModifiedAt === 'number' ? parsed.lastModifiedAt : Date.now();
      accounts = parsed.accounts;
      transactions = parsed.transactions;
      if (Array.isArray(parsed.alerts)) alerts = parsed.alerts;
      if (parsed.adminSettings) adminSettings = { ...INITIAL_ADMIN_SETTINGS, ...parsed.adminSettings };
      if (Array.isArray(parsed.pendingTransfers)) pendingTransfers = parsed.pendingTransfers;
      if (Array.isArray(parsed.auditLogs)) auditLogs = parsed.auditLogs;
      if (Array.isArray(parsed.supportMessages)) supportMessages = parsed.supportMessages;
      console.log(`Loaded persisted bank state (revision ${revision}, ${transactions.length} transactions, boot ${serverBootId}).`);
    }
  } catch (err) {
    console.error('Failed to load persisted bank state from disk:', err);
  }
}

loadStateFromDisk();

// Connected Realtime SSE Clients
const sseClients = new Set<Response>();

function safeWriteSSE(client: Response, chunk: string): boolean {
  if (client.writableEnded || client.destroyed) {
    sseClients.delete(client);
    return false;
  }
  try {
    client.write(chunk);
    return true;
  } catch {
    sseClients.delete(client);
    return false;
  }
}

function broadcastState(payloadStr?: string) {
  const dataStr = payloadStr ?? JSON.stringify(getFullState());
  for (const client of Array.from(sseClients)) {
    safeWriteSSE(client, `data: ${dataStr}\n\n`);
  }
}

// Keepalive heartbeat so proxies and mobile browsers do not drop idle SSE connections
setInterval(() => {
  for (const client of Array.from(sseClients)) {
    safeWriteSSE(client, `: keepalive\n\n`);
  }
}, 15000);

function getRealtimeDateString(): string {
  const now = new Date();
  return now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' · ' +
    now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

function getRealtimeTimeString(): string {
  return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
}

function commitAndBroadcast() {
  revision += 1;
  lastModifiedAt = Math.max(Date.now(), lastModifiedAt + 1);
  saveStateToDisk();
  broadcastState();
}

// 1. SSE Real-time Endpoint
app.get('/api/bank/events', (req: Request, res: Response) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  if (!safeWriteSSE(res, `data: ${JSON.stringify(getFullState())}\n\n`)) {
    return;
  }

  sseClients.add(res);

  const cleanup = () => {
    sseClients.delete(res);
  };

  req.on('close', cleanup);
  req.on('aborted', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
});

// 2. Fetch Full State
app.get('/api/bank/state', (_req: Request, res: Response) => {
  res.json(getFullState());
});

// 2.5. Restore state from client backup ONLY when server started clean (revision === 0)
app.post('/api/bank/sync-state', (req: Request, res: Response) => {
  const incoming = req.body as Partial<PersistedBankState>;
  if (
    revision === 0 &&
    typeof incoming.revision === 'number' &&
    incoming.revision > 0 &&
    Array.isArray(incoming.accounts) &&
    Array.isArray(incoming.transactions)
  ) {
    revision = incoming.revision;
    lastModifiedAt = Math.max(Date.now(), typeof incoming.lastModifiedAt === 'number' ? incoming.lastModifiedAt : 0);
    accounts = incoming.accounts;
    transactions = incoming.transactions;
    if (Array.isArray(incoming.alerts)) alerts = incoming.alerts;
    if (incoming.adminSettings) adminSettings = { ...INITIAL_ADMIN_SETTINGS, ...incoming.adminSettings };
    if (Array.isArray(incoming.pendingTransfers)) pendingTransfers = incoming.pendingTransfers;
    if (Array.isArray(incoming.auditLogs)) auditLogs = incoming.auditLogs;
    if (Array.isArray(incoming.supportMessages)) supportMessages = incoming.supportMessages;
    saveStateToDisk();
    broadcastState();
  }
  res.json({ state: getFullState() });
});

// 3. Customer Fund Transfer (Internal)
app.post('/api/bank/transfer', (req: Request, res: Response) => {
  const { fromId, toId, amount, memo } = req.body;
  const numAmount = parseFloat(amount);

  if (isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: 'Invalid transfer amount' });
  }

  const fromAcc = accounts.find(a => a.id === fromId);
  const toAcc = accounts.find(a => a.id === toId);

  if (!fromAcc || !toAcc) {
    return res.status(404).json({ error: 'Account not found' });
  }

  if (fromAcc.isAdminFrozen || toAcc.isAdminFrozen) {
    const frozenName = fromAcc.isAdminFrozen ? fromAcc.name : toAcc.name;
    return res.status(403).json({
      error: `${frozenName} is frozen. Only transaction history is available.`,
    });
  }

  const available = fromAcc.type === 'credit' ? (fromAcc.availableCredit || 0) : fromAcc.balance;
  if (numAmount > available) {
    return res.status(400).json({ error: `Transfer amount ($${numAmount.toFixed(2)}) exceeds available balance ($${available.toFixed(2)})` });
  }

  const nowTs = Date.now();
  const txId = `tx-${nowTs}`;

  // Hold / deduct funds from source account immediately
  accounts = accounts.map(acc => {
    if (acc.id === fromId) {
      if (acc.type === 'credit') {
        return { ...acc, balance: acc.balance + numAmount, availableCredit: (acc.availableCredit || 0) - numAmount };
      }
      return { ...acc, balance: acc.balance - numAmount, availableBalance: (acc.availableBalance || 0) - numAmount };
    }
    return acc;
  });

  const refNumber = `TRF-${Math.floor(100000 + Math.random() * 900000)}`;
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

  // Record immediately in Transaction History as Pending
  const newTx: Transaction = {
    id: txId,
    accountId: fromId,
    date: getRealtimeDateString(),
    isoDate: new Date().toISOString(),
    description: `Transfer to ${toAcc.name}`,
    subtext: `Internal Transfer · ${memo || 'Processing'}`,
    category: 'Other',
    amount: -numAmount,
    status: 'Pending',
    merchantLogoKey: 'transfer',
    referenceNumber: refNumber,
    memo: memo || '',
    transferDetails,
  };

  transactions = [newTx, ...transactions];

  // Queue for Admin Approve / Decline
  const pendingItem: PendingTransferItem = {
    id: `ptx-${nowTs}`,
    txId,
    fromAccountId: fromId,
    fromAccountName: `${fromAcc.name} (···${fromAcc.lastFour})`,
    toRecipient: `${toAcc.name} (···${toAcc.lastFour})`,
    toAccountId: toId,
    fundsHeld: true,
    amount: numAmount,
    date: getRealtimeDateString(),
    timestamp: getRealtimeTimeString(),
    memo: memo || 'Internal Account Transfer',
    status: 'Pending Review',
    riskScore: numAmount > 10000 ? 'High' : numAmount > 1000 ? 'Medium' : 'Low',
    flagReason: 'Awaiting standard transfer settlement',
    transferDetails,
  };

  pendingTransfers = [pendingItem, ...pendingTransfers];

  auditLogs = [
    {
      id: `log-${nowTs}`,
      timestamp: getRealtimeTimeString(),
      operator: 'TRANSFER_GATEWAY',
      action: 'TRANSFER_QUEUED_PENDING',
      details: `Internal transfer of $${numAmount.toFixed(2)} to ${toAcc.name} recorded as Pending for admin decision.`,
      severity: 'info',
    },
    ...auditLogs,
  ];

  commitAndBroadcast();
  res.json({ requiresApproval: false, pending: true, transaction: newTx, pendingItem, state: getFullState() });
});

// 3.5. Inter-Bank & FedWire / FedNow / ACH Transfer
app.post('/api/bank/inter-bank-transfer', (req: Request, res: Response) => {
  const {
    fromId,
    receivingBank,
    routingNumber,
    beneficiaryName,
    accountNumber,
    transferSpeed,
    amount,
    memo,
    securityPin,
  } = req.body;

  const numAmount = parseFloat(amount);

  if (isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: 'Invalid transfer amount' });
  }

  const fromAcc = accounts.find(a => a.id === fromId);
  if (!fromAcc) {
    return res.status(404).json({ error: 'Source account not found' });
  }

  if (fromAcc.isAdminFrozen) {
    return res.status(403).json({
      error: `${fromAcc.name} is frozen. Only transaction history is available.`,
    });
  }

  const available = fromAcc.type === 'credit' ? (fromAcc.availableCredit || 0) : fromAcc.balance;
  if (numAmount > available) {
    return res.status(400).json({ error: `Transfer amount ($${numAmount.toFixed(2)}) exceeds available balance ($${available.toFixed(2)})` });
  }

  const speedLabel = (transferSpeed as string) || 'FedWire';
  const cleanBank = (receivingBank as string)?.trim() || 'External Financial Institution';
  const cleanBeneficiary = (beneficiaryName as string)?.trim() || 'External Payee';
  const cleanAcct = (accountNumber as string)?.trim() || '••••';
  const cleanRouting = (routingNumber as string)?.trim() || 'N/A';
  const cleanPin = typeof securityPin === 'string' && securityPin.trim() ? securityPin.trim() : undefined;
  const lastFourAcct = cleanAcct.slice(-4);
  const nowTs = Date.now();
  const txId = `tx-${nowTs}`;
  const wireRef = `WIRE-${Math.floor(100000000 + Math.random() * 900000000)}`;
  const dateDisplay = getRealtimeDateString();

  // Hold / deduct funds from source account immediately
  accounts = accounts.map(acc => {
    if (acc.id === fromId) {
      if (acc.type === 'credit') {
        return { ...acc, balance: acc.balance + numAmount, availableCredit: (acc.availableCredit || 0) - numAmount };
      }
      return { ...acc, balance: acc.balance - numAmount, availableBalance: (acc.availableBalance || 0) - numAmount };
    }
    return acc;
  });

  const transferDetails = {
    fromAccountName: `${fromAcc.name} (···${fromAcc.lastFour})`,
    beneficiaryName: cleanBeneficiary,
    receivingBank: cleanBank,
    routingNumber: cleanRouting,
    accountNumber: cleanAcct,
    transferSpeed: speedLabel,
    referenceNumber: wireRef,
    memo: memo || `${speedLabel} Transfer`,
    securityPin: cleanPin,
  };

  // Immediately record in Transaction History as Pending
  const newTx: Transaction = {
    id: txId,
    accountId: fromId,
    date: dateDisplay,
    isoDate: new Date().toISOString(),
    description: `${cleanBeneficiary} (${cleanBank})`,
    subtext: `${speedLabel} Transfer · Acct ····${lastFourAcct}`,
    category: 'Other',
    amount: -numAmount,
    status: 'Pending',
    merchantLogoKey: 'transfer',
    referenceNumber: wireRef,
    memo: memo || `${speedLabel} Transfer`,
    transferDetails,
  };

  transactions = [newTx, ...transactions];

  // Queue in Admin Dashboard for Approve / Decline
  const pendingItem: PendingTransferItem = {
    id: `ptx-${nowTs}`,
    txId,
    fromAccountId: fromId,
    fromAccountName: `${fromAcc.name} (···${fromAcc.lastFour})`,
    toRecipient: `${cleanBeneficiary} · ${cleanBank} (···${lastFourAcct})`,
    fundsHeld: true,
    amount: numAmount,
    date: dateDisplay,
    timestamp: dateDisplay,
    memo: memo || `${speedLabel} Transfer`,
    status: 'Pending Review',
    riskScore: numAmount > 10000 ? 'High' : numAmount > 1000 ? 'Medium' : 'Low',
    flagReason: `${speedLabel} outbound transfer awaiting settlement decision`,
    transferDetails,
  };

  pendingTransfers = [pendingItem, ...pendingTransfers];

  auditLogs = [
    {
      id: `log-${nowTs}`,
      timestamp: getRealtimeTimeString(),
      operator: 'TRANSFER_GATEWAY',
      action: 'INTERBANK_TRANSFER_PENDING',
      details: `${speedLabel} to ${cleanBeneficiary} at ${cleanBank} ($${numAmount.toFixed(2)}) queued as Pending for admin approval or decline.`,
      severity: 'info',
    },
    ...auditLogs,
  ];

  commitAndBroadcast();
  res.json({ requiresApproval: false, pending: true, transaction: newTx, pendingItem, state: getFullState() });
});

// 4. Mobile Check Deposit
app.post('/api/bank/deposit', (req: Request, res: Response) => {
  const { accountId, amount, memo } = req.body;
  const numAmount = parseFloat(amount);

  if (isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: 'Invalid deposit amount' });
  }

  const targetAccountCheck = accounts.find(a => a.id === accountId);
  if (!targetAccountCheck) {
    return res.status(404).json({ error: 'Account not found' });
  }
  if (targetAccountCheck.isAdminFrozen) {
    return res.status(403).json({
      error: `${targetAccountCheck.name} is frozen. Only transaction history is available.`,
    });
  }

  accounts = accounts.map(acc => {
    if (acc.id === accountId) {
      return {
        ...acc,
        balance: acc.balance + numAmount,
        availableBalance: (acc.availableBalance || 0) + numAmount,
      };
    }
    return acc;
  });

  const targetAcc = accounts.find(a => a.id === accountId);
  const newTx: Transaction = {
    id: `tx-${Date.now()}`,
    accountId,
    date: getRealtimeDateString(),
    isoDate: new Date().toISOString(),
    description: 'Mobile Check Deposit',
    subtext: memo || 'Check Verified',
    category: 'Income',
    amount: numAmount,
    status: 'Posted',
    merchantLogoKey: 'deposit',
    referenceNumber: `DEP-${Math.floor(100000 + Math.random() * 900000)}`,
    memo: memo || '',
  };

  transactions = [newTx, ...transactions];

  alerts = [
    {
      id: `alt-${Date.now()}`,
      title: 'Mobile check deposit cleared',
      date: 'Today',
      timestamp: getRealtimeTimeString(),
      read: false,
      type: 'deposit',
      description: `Check deposit of $${numAmount.toFixed(2)} has cleared into ${targetAcc?.name}.`,
    },
    ...alerts,
  ];

  commitAndBroadcast();
  res.json({ success: true, transaction: newTx, state: getFullState() });
});

// 5. Bill Pay
app.post('/api/bank/bill-pay', (req: Request, res: Response) => {
  const { accountId, payeeName, amount, memo } = req.body;
  const numAmount = parseFloat(amount);

  const sourceAcc = accounts.find(a => a.id === accountId);
  if (!sourceAcc) {
    return res.status(404).json({ error: 'Account not found' });
  }
  if (sourceAcc.isAdminFrozen) {
    return res.status(403).json({
      error: `${sourceAcc.name} is frozen. Only transaction history is available.`,
    });
  }

  accounts = accounts.map(acc => {
    if (acc.id === accountId) {
      return {
        ...acc,
        balance: acc.balance - numAmount,
        availableBalance: (acc.availableBalance || 0) - numAmount,
      };
    }
    return acc;
  });

  const newTx: Transaction = {
    id: `tx-${Date.now()}`,
    accountId,
    date: getRealtimeDateString(),
    isoDate: new Date().toISOString(),
    description: payeeName,
    subtext: `Electronic Bill Pay · ${memo || 'Completed'}`,
    category: 'Bills & Utilities',
    amount: -numAmount,
    status: 'Posted',
    merchantLogoKey: 'generic',
    referenceNumber: `BP-${Math.floor(100000 + Math.random() * 900000)}`,
    memo: memo || '',
  };

  transactions = [newTx, ...transactions];
  commitAndBroadcast();
  res.json({ success: true, transaction: newTx, state: getFullState() });
});

// 6. Toggle Card/Account Freeze
app.post('/api/bank/toggle-freeze', (req: Request, res: Response) => {
  const { accountId } = req.body;
  const targetAcc = accounts.find(acc => acc.id === accountId);
  if (targetAcc?.isAdminFrozen) {
    return res.status(403).json({
      error: 'Account is frozen by Administration and cannot be unlocked by the customer.',
    });
  }
  accounts = accounts.map(acc => {
    if (acc.id === accountId) {
      const isLocked = !acc.isLocked;
      return {
        ...acc,
        isLocked,
        cardDetails: acc.cardDetails ? { ...acc.cardDetails, isFrozen: isLocked } : undefined,
      };
    }
    return acc;
  });

  commitAndBroadcast();
  res.json({ success: true, state: getFullState() });
});

// 6.5 Update Transaction Memo
app.post('/api/bank/update-memo', (req: Request, res: Response) => {
  const { txId, memo } = req.body;
  if (typeof txId === 'string') {
    transactions = transactions.map(t => (t.id === txId ? { ...t, memo: String(memo ?? '') } : t));
    commitAndBroadcast();
  }
  res.json({ success: true, state: getFullState() });
});

// 6.6 Mark Alert(s) Read
app.post('/api/bank/alerts-read', (req: Request, res: Response) => {
  const { id, all } = req.body;
  if (all) {
    alerts = alerts.map(a => ({ ...a, read: true }));
    commitAndBroadcast();
  } else if (typeof id === 'string') {
    alerts = alerts.map(a => (a.id === id ? { ...a, read: true } : a));
    commitAndBroadcast();
  }
  res.json({ success: true, state: getFullState() });
});

// 7. Admin: Approve Pending Transfer
app.post('/api/bank/admin-approve', (req: Request, res: Response) => {
  const { transferId } = req.body;
  const item = pendingTransfers.find(t => t.id === transferId);

  if (!item) {
    return res.status(404).json({ error: 'Transfer not found in queue' });
  }

  if (item.status === 'Approved' || item.status === 'Rejected') {
    return res.json({ success: true, state: getFullState() });
  }

  // Update account balances (if funds were not already held on submit, deduct sender; if internal transfer, credit destination)
  accounts = accounts.map(acc => {
    if (acc.id === item.fromAccountId && !item.fundsHeld) {
      if (acc.type === 'credit') {
        return { ...acc, balance: acc.balance + item.amount, availableCredit: (acc.availableCredit || 0) - item.amount };
      }
      return {
        ...acc,
        balance: acc.balance - item.amount,
        availableBalance: (acc.availableBalance || 0) - item.amount,
      };
    }
    if (item.toAccountId && acc.id === item.toAccountId) {
      if (acc.type === 'credit') {
        return {
          ...acc,
          balance: Math.max(0, acc.balance - item.amount),
          availableCredit: (acc.availableCredit || 0) + item.amount,
        };
      }
      return {
        ...acc,
        balance: acc.balance + item.amount,
        availableBalance: (acc.availableBalance || 0) + item.amount,
      };
    }
    return acc;
  });

  pendingTransfers = pendingTransfers.map(t =>
    t.id === transferId ? { ...t, status: 'Approved' } : t
  );

  const existingTx = transactions.find(tx => tx.id === item.txId);
  let resultingTx: Transaction;

  if (existingTx) {
    resultingTx = {
      ...existingTx,
      status: 'Posted',
      subtext: existingTx.subtext.replace(' · Processing', ' · Completed'),
    };
    transactions = transactions.map(tx => (tx.id === item.txId ? resultingTx : tx));
  } else {
    resultingTx = {
      id: `tx-rel-${Date.now()}`,
      accountId: item.fromAccountId,
      date: getRealtimeDateString(),
      isoDate: new Date().toISOString(),
      description: `Transfer to ${item.toRecipient}`,
      subtext: item.memo || 'Bank Transfer · Completed',
      category: 'Other',
      amount: -item.amount,
      status: 'Posted',
      merchantLogoKey: 'transfer',
      referenceNumber: `TRF-${Math.floor(100000 + Math.random() * 900000)}`,
      memo: item.memo,
    };
    transactions = [resultingTx, ...transactions];
  }

  auditLogs = [
    {
      id: `log-${Date.now()}`,
      timestamp: getRealtimeTimeString(),
      operator: 'OP-8492 (Super Admin)',
      action: 'TRANSFER_APPROVED',
      details: `Approved & posted transfer of $${item.amount.toFixed(2)} to ${item.toRecipient}.`,
      severity: 'info',
    },
    ...auditLogs,
  ];

  alerts = [
    {
      id: `alt-${Date.now()}`,
      title: 'Transfer Completed',
      date: 'Today',
      timestamp: getRealtimeTimeString(),
      read: false,
      type: 'deposit',
      description: `Your transfer of $${item.amount.toFixed(2)} to ${item.toRecipient} has posted.`,
    },
    ...alerts,
  ];

  commitAndBroadcast();
  res.json({ success: true, transaction: resultingTx, state: getFullState() });
});

// 8. Admin: Decline Pending Transfer
app.post('/api/bank/admin-reject', (req: Request, res: Response) => {
  const { transferId, reason } = req.body;
  const item = pendingTransfers.find(t => t.id === transferId);

  if (!item) {
    return res.status(404).json({ error: 'Transfer not found' });
  }

  if (item.status === 'Approved' || item.status === 'Rejected') {
    return res.json({ success: true, state: getFullState() });
  }

  // Refund held funds back to source account
  if (item.fundsHeld) {
    accounts = accounts.map(acc => {
      if (acc.id === item.fromAccountId) {
        if (acc.type === 'credit') {
          return {
            ...acc,
            balance: Math.max(0, acc.balance - item.amount),
            availableCredit: (acc.availableCredit || 0) + item.amount,
          };
        }
        return {
          ...acc,
          balance: acc.balance + item.amount,
          availableBalance: (acc.availableBalance || 0) + item.amount,
        };
      }
      return acc;
    });
  }

  pendingTransfers = pendingTransfers.map(t =>
    t.id === transferId ? { ...t, status: 'Rejected', flagReason: reason || 'Declined' } : t
  );

  // Update matching Pending transaction in history to Declined
  transactions = transactions.map(tx =>
    tx.id === item.txId
      ? { ...tx, status: 'Declined', subtext: `${tx.subtext} · Declined` }
      : tx
  );

  auditLogs = [
    {
      id: `log-${Date.now()}`,
      timestamp: getRealtimeTimeString(),
      operator: 'OP-8492 (Super Admin)',
      action: 'TRANSFER_REJECTED',
      details: `Declined transfer of $${item.amount.toFixed(2)} to ${item.toRecipient} and refunded balance. Reason: ${reason || 'Declined'}.`,
      severity: 'alert',
    },
    ...auditLogs,
  ];

  alerts = [
    {
      id: `alt-${Date.now()}`,
      title: 'Transfer Declined',
      date: 'Today',
      timestamp: getRealtimeTimeString(),
      read: false,
      type: 'security',
      description: `Your transfer of $${item.amount.toFixed(2)} to ${item.toRecipient} was declined and the funds have been returned to your account.`,
    },
    ...alerts,
  ];

  commitAndBroadcast();
  res.json({ success: true, state: getFullState() });
});

// 9. Admin: Place Fraud Hold
app.post('/api/bank/admin-hold', (req: Request, res: Response) => {
  const { transferId } = req.body;

  pendingTransfers = pendingTransfers.map(t =>
    t.id === transferId ? { ...t, status: 'Fraud Hold' } : t
  );

  auditLogs = [
    {
      id: `log-${Date.now()}`,
      timestamp: getRealtimeTimeString(),
      operator: 'OP-8492 (Super Admin)',
      action: 'TRANSFER_HELD_FOR_VERIFICATION',
      details: `Placed security hold on transfer ${transferId}. Customer identity verification requested.`,
      severity: 'warning',
    },
    ...auditLogs,
  ];

  commitAndBroadcast();
  res.json({ success: true, state: getFullState() });
});

// 10. Admin: Deposit or Balance Adjustment (Credit or Debit)
app.post('/api/bank/admin-adjust', (req: Request, res: Response) => {
  const { accountId, amount, memo, description } = req.body;
  const numAmount = parseFloat(amount);

  if (isNaN(numAmount) || numAmount === 0) {
    return res.status(400).json({ error: 'Invalid adjustment amount' });
  }

  const targetAcc = accounts.find(acc => acc.id === accountId);
  if (!targetAcc) {
    return res.status(404).json({ error: 'Account not found' });
  }

  const rawDesc =
    typeof description === 'string' && description.trim()
      ? description.trim()
      : typeof memo === 'string' && memo.trim()
        ? memo.trim()
        : '';
  const cleanDesc = rawDesc || (numAmount > 0 ? 'Direct Deposit' : 'Account Debit');

  accounts = accounts.map(acc => {
    if (acc.id === accountId) {
      if (acc.type === 'credit') {
        return {
          ...acc,
          balance: Math.max(0, acc.balance - numAmount),
          availableCredit: (acc.availableCredit || 0) + numAmount,
        };
      }
      return {
        ...acc,
        balance: acc.balance + numAmount,
        availableBalance: (acc.availableBalance || 0) + numAmount,
      };
    }
    return acc;
  });

  const newTx: Transaction = {
    id: `tx-adj-${Date.now()}`,
    accountId,
    date: getRealtimeDateString(),
    isoDate: new Date().toISOString(),
    description: cleanDesc,
    subtext: cleanDesc,
    category: numAmount > 0 ? 'Income' : 'Other',
    amount: numAmount,
    status: 'Posted',
    merchantLogoKey: numAmount > 0 ? 'deposit' : 'transfer',
    referenceNumber: `${numAmount > 0 ? 'DEP' : 'TRF'}-${Math.floor(100000 + Math.random() * 900000)}`,
    memo: cleanDesc,
  };

  transactions = [newTx, ...transactions];

  auditLogs = [
    {
      id: `log-${Date.now()}`,
      timestamp: getRealtimeTimeString(),
      operator: 'OP-8492 (Super Admin)',
      action: numAmount > 0 ? 'ACCOUNT_DEPOSIT' : 'ACCOUNT_DEBIT',
      details: `Executed ${numAmount > 0 ? 'Deposit' : 'Debit'} of $${Math.abs(numAmount).toFixed(2)} on ${targetAcc.name} (···${targetAcc.lastFour}). Description: ${cleanDesc}.`,
      severity: 'info',
    },
    ...auditLogs,
  ];

  commitAndBroadcast();
  res.json({ success: true, transaction: newTx, state: getFullState() });
});

// 10.5. Admin: Delete Transaction from History
app.post('/api/bank/admin-delete-transaction', (req: Request, res: Response) => {
  const { txId } = req.body;
  if (typeof txId !== 'string' || !txId.trim()) {
    return res.status(400).json({ error: 'Invalid transaction ID' });
  }

  const targetTx = transactions.find(t => t.id === txId);
  if (!targetTx) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  transactions = transactions.filter(t => t.id !== txId);
  pendingTransfers = pendingTransfers.filter(p => p.txId !== txId);

  auditLogs = [
    {
      id: `log-${Date.now()}`,
      timestamp: getRealtimeTimeString(),
      operator: 'OP-8492 (Super Admin)',
      action: 'TRANSACTION_DELETED',
      details: `Deleted transaction "${targetTx.description}" (${targetTx.referenceNumber}, $${Math.abs(targetTx.amount).toFixed(2)}) from transaction history.`,
      severity: 'warning',
    },
    ...auditLogs,
  ];

  commitAndBroadcast();
  res.json({ success: true, deletedTxId: txId, state: getFullState() });
});

// 11. Admin: Update Policy Settings
app.post('/api/bank/admin-settings', (req: Request, res: Response) => {
  const newSettings = req.body;
  adminSettings = { ...adminSettings, ...newSettings };

  auditLogs = [
    {
      id: `log-${Date.now()}`,
      timestamp: getRealtimeTimeString(),
      operator: 'OP-8492 (Super Admin)',
      action: 'SETTINGS_MODIFIED',
      details: `Updated parameters: ${Object.keys(newSettings).join(', ')}.`,
      severity: 'info',
    },
    ...auditLogs,
  ];

  commitAndBroadcast();
  res.json({ success: true, adminSettings, state: getFullState() });
});

// 11.5 Admin: Freeze or Unfreeze a Particular Account
app.post('/api/bank/admin-freeze-account', (req: Request, res: Response) => {
  const { accountId, frozen, reason } = req.body;
  const targetAcc = accounts.find(a => a.id === accountId);

  if (!targetAcc) {
    return res.status(404).json({ error: 'Account not found' });
  }

  const nextFrozen = typeof frozen === 'boolean' ? frozen : !targetAcc.isAdminFrozen;
  const cleanReason =
    typeof reason === 'string' && reason.trim()
      ? reason.trim()
      : 'Administrative security freeze placed on this account.';
  const nowDate = getRealtimeDateString();

  accounts = accounts.map(acc => {
    if (acc.id === accountId) {
      return {
        ...acc,
        isAdminFrozen: nextFrozen,
        frozenReason: nextFrozen ? cleanReason : undefined,
        frozenAt: nextFrozen ? nowDate : undefined,
      };
    }
    return acc;
  });

  auditLogs = [
    {
      id: `log-${Date.now()}`,
      timestamp: getRealtimeTimeString(),
      operator: 'OP-8492 (Super Admin)',
      action: nextFrozen ? 'ACCOUNT_FROZEN' : 'ACCOUNT_UNFROZEN',
      details: nextFrozen
        ? `Froze account ${targetAcc.name} (···${targetAcc.lastFour}). Reason: ${cleanReason}`
        : `Unfroze account ${targetAcc.name} (···${targetAcc.lastFour}) and restored full access.`,
      severity: nextFrozen ? 'alert' : 'info',
    },
    ...auditLogs,
  ];

  alerts = [
    {
      id: `alt-${Date.now()}`,
      title: nextFrozen ? `Account Frozen: ${targetAcc.name} (···${targetAcc.lastFour})` : `Account Restored: ${targetAcc.name} (···${targetAcc.lastFour})`,
      date: 'Today',
      timestamp: getRealtimeTimeString(),
      read: false,
      type: 'security',
      description: nextFrozen
        ? `${targetAcc.name} (···${targetAcc.lastFour}) — Account frozen. Transaction history only.`
        : `${targetAcc.name} (···${targetAcc.lastFour}) is now active with full banking access restored.`,
    },
    ...alerts,
  ];

  commitAndBroadcast();
  res.json({ success: true, state: getFullState() });
});

// 12. Live Customer Service Messaging (Customer <-> Admin)
app.post('/api/bank/support-message', (req: Request, res: Response) => {
  const { sender, text, senderName } = req.body;
  const cleanText = typeof text === 'string' ? text.trim() : '';

  if (!cleanText || (sender !== 'user' && sender !== 'banker')) {
    return res.status(400).json({ error: 'Invalid support message payload' });
  }

  const newMsg: SupportMessage = {
    id: `msg-${Date.now()}`,
    sender,
    senderName:
      typeof senderName === 'string' && senderName.trim()
        ? senderName.trim()
        : sender === 'user'
          ? 'Paulina Villarreal'
          : 'Chase Priority Support',
    text: cleanText,
    time: getRealtimeTimeString(),
    readByAdmin: sender === 'banker',
  };

  if (sender === 'banker') {
    supportMessages = supportMessages.map(m => ({ ...m, readByAdmin: true }));
    auditLogs = [
      {
        id: `log-${Date.now()}`,
        timestamp: getRealtimeTimeString(),
        operator: 'OP-8492 (Super Admin)',
        action: 'SUPPORT_REPLY_SENT',
        details: `Replied to customer support chat: "${cleanText.slice(0, 80)}${cleanText.length > 80 ? '...' : ''}"`,
        severity: 'info',
      },
      ...auditLogs,
    ];
  }

  supportMessages = [...supportMessages, newMsg];
  commitAndBroadcast();
  res.json({ success: true, message: newMsg, state: getFullState() });
});

// 13. Mark Customer Support Messages Read by Admin
app.post('/api/bank/support-read', (_req: Request, res: Response) => {
  const hasUnread = supportMessages.some(m => m.sender === 'user' && !m.readByAdmin);
  if (hasUnread) {
    supportMessages = supportMessages.map(m => ({ ...m, readByAdmin: true }));
    commitAndBroadcast();
  }
  res.json({ success: true, state: getFullState() });
});

// Attach Vite SPA Middleware
async function startServer() {
  const vite = await createViteServer({
    server: { middlewareMode: true, allowedHosts: true },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`My Dream Bank server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
