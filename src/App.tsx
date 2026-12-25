import React, { useState, useEffect, useCallback } from 'react';
import { TopNav } from './components/TopNav';
import { Sidebar } from './components/Sidebar';
import { AccountCard } from './components/AccountCard';
import { RecentTransactions } from './components/RecentTransactions';
import { PromoBanner } from './components/PromoBanner';
import { SpendingWidget } from './components/SpendingWidget';
import { QuickActions } from './components/QuickActions';
import { MessagesWidget } from './components/MessagesWidget';
import { LoginScreen } from './components/LoginScreen';
import { FrozenAccountBanner } from './components/FrozenAccountBanner';

// Views
import { PayTransferView } from './components/views/PayTransferView';
import { DepositChecksView } from './components/views/DepositChecksView';
import { AccountServicesView } from './components/views/AccountServicesView';
import { SecurityView } from './components/views/SecurityView';
import { CustomerServiceView } from './components/views/CustomerServiceView';

// Admin Components
import { AdminDashboard } from './components/admin/AdminDashboard';

// Modals
import { TransferModal, InterBankTransferPayload } from './components/modals/TransferModal';
import { DepositCheckModal } from './components/modals/DepositCheckModal';
import { BillPayModal } from './components/modals/BillPayModal';
import { ManageCardsModal } from './components/modals/ManageCardsModal';
import { StatementsModal } from './components/modals/StatementsModal';
import { TransactionDetailModal } from './components/modals/TransactionDetailModal';
import { AllTransactionsModal } from './components/modals/AllTransactionsModal';
import { OfferModal } from './components/modals/OfferModal';

// Initial Data & Types
import {
  INITIAL_ACCOUNTS,
  INITIAL_TRANSACTIONS,
  INITIAL_ALERTS,
  INITIAL_ADMIN_SETTINGS,
  INITIAL_PENDING_TRANSFERS,
  INITIAL_AUDIT_LOGS,
  INITIAL_SUPPORT_MESSAGES,
} from './data/mockBankData';
import { BankAccount, Transaction, AlertNotification } from './types/bank';
import { AdminSettings, AuditLogItem, PendingTransferItem, SupportMessage } from './types/admin';

const STORAGE_KEY = 'chase_bank_state_v6';
const LEGACY_STORAGE_KEYS = ['chase_bank_state_v5', 'chase_bank_state_v4', 'chase_bank_state_v3', 'chase_bank_state_v2', 'chase_bank_state_v1'];

interface CachedBankState {
  revision: number;
  lastModifiedAt?: number;
  serverBootId?: string;
  accounts: BankAccount[];
  transactions: Transaction[];
  alerts: AlertNotification[];
  adminSettings: AdminSettings;
  pendingTransfers: PendingTransferItem[];
  auditLogs: AuditLogItem[];
  supportMessages: SupportMessage[];
}

function loadCachedState(): CachedBankState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CachedBankState>;
      if (Array.isArray(parsed.accounts) && Array.isArray(parsed.transactions)) {
        return {
          revision: typeof parsed.revision === 'number' ? parsed.revision : 0,
          lastModifiedAt: typeof parsed.lastModifiedAt === 'number' ? parsed.lastModifiedAt : 0,
          accounts: parsed.accounts,
          transactions: parsed.transactions,
          alerts: Array.isArray(parsed.alerts) ? parsed.alerts : INITIAL_ALERTS,
          adminSettings: parsed.adminSettings
            ? { ...INITIAL_ADMIN_SETTINGS, ...parsed.adminSettings }
            : INITIAL_ADMIN_SETTINGS,
          pendingTransfers: Array.isArray(parsed.pendingTransfers) ? parsed.pendingTransfers : INITIAL_PENDING_TRANSFERS,
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : INITIAL_AUDIT_LOGS,
          supportMessages: Array.isArray(parsed.supportMessages) ? parsed.supportMessages : INITIAL_SUPPORT_MESSAGES,
        };
      }
    }

    // Migrate any user-created transactions/messages from earlier cache keys without losing new seed entries
    for (const oldKey of LEGACY_STORAGE_KEYS) {
      const oldRaw = localStorage.getItem(oldKey);
      if (!oldRaw) continue;
      const oldParsed = JSON.parse(oldRaw) as Partial<CachedBankState>;
      if (Array.isArray(oldParsed.transactions) && (oldParsed.revision ?? 0) > 0) {
        const seedIds = new Set(INITIAL_TRANSACTIONS.map(t => t.id));
        const seedRefs = new Set(INITIAL_TRANSACTIONS.map(t => t.referenceNumber));
        const extraTx = oldParsed.transactions.filter(
          t => !seedIds.has(t.id) && !seedRefs.has(t.referenceNumber)
        );
        const seedPendingIds = new Set(INITIAL_PENDING_TRANSFERS.map(p => p.txId));
        const extraPending = Array.isArray(oldParsed.pendingTransfers)
          ? oldParsed.pendingTransfers.filter(p => !seedPendingIds.has(p.txId) && !seedRefs.has(p.transferDetails?.referenceNumber || ''))
          : [];
        if (extraTx.length > 0 || extraPending.length > 0) {
          return {
            revision: oldParsed.revision ?? 1,
            lastModifiedAt: typeof oldParsed.lastModifiedAt === 'number' ? oldParsed.lastModifiedAt : 0,
            accounts: INITIAL_ACCOUNTS,
            transactions: [...extraTx, ...INITIAL_TRANSACTIONS],
            alerts: Array.isArray(oldParsed.alerts) ? oldParsed.alerts : INITIAL_ALERTS,
            adminSettings: oldParsed.adminSettings
              ? { ...INITIAL_ADMIN_SETTINGS, ...oldParsed.adminSettings }
              : INITIAL_ADMIN_SETTINGS,
            pendingTransfers: [...extraPending, ...INITIAL_PENDING_TRANSFERS],
            auditLogs: Array.isArray(oldParsed.auditLogs) ? oldParsed.auditLogs : INITIAL_AUDIT_LOGS,
            supportMessages: Array.isArray(oldParsed.supportMessages) ? oldParsed.supportMessages : INITIAL_SUPPORT_MESSAGES,
          };
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export default function App() {
  // Authentication Role: Always starts at login screen when opening the link
  const [loggedInRole, setLoggedInRole] = useState<'user' | 'admin' | null>(null);

  useEffect(() => {
    localStorage.removeItem('mdb_auth_role');
  }, []);

  const [activeTab, setActiveTab] = useState<string>('accounts');
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState<boolean>(false);
  const brandTheme = 'chase' as const;

  const initialCached = React.useMemo(() => loadCachedState(), []);
  const currentRevisionRef = React.useRef<number>(initialCached?.revision ?? 0);
  const lastModifiedAtRef = React.useRef<number>(initialCached?.lastModifiedAt ?? 0);
  const serverBootIdRef = React.useRef<string | null>(null);
  const hasBootstrappedRef = React.useRef<boolean>(false);
  const isRestoringRef = React.useRef<boolean>(false);
  const latestSnapshotRef = React.useRef<CachedBankState | null>(initialCached);
  const fetchLatestStateRef = React.useRef<() => void>(() => {});

  // Authoritative State (Synchronized across all devices + persistent storage)
  const [accounts, setAccounts] = useState<BankAccount[]>(initialCached?.accounts ?? INITIAL_ACCOUNTS);
  const [transactions, setTransactions] = useState<Transaction[]>(initialCached?.transactions ?? INITIAL_TRANSACTIONS);
  const [alerts, setAlerts] = useState<AlertNotification[]>(initialCached?.alerts ?? INITIAL_ALERTS);
  const [adminSettings, setAdminSettings] = useState<AdminSettings>(initialCached?.adminSettings ?? INITIAL_ADMIN_SETTINGS);
  const [pendingTransfers, setPendingTransfers] = useState<PendingTransferItem[]>(initialCached?.pendingTransfers ?? INITIAL_PENDING_TRANSFERS);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>(initialCached?.auditLogs ?? INITIAL_AUDIT_LOGS);
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>(initialCached?.supportMessages ?? INITIAL_SUPPORT_MESSAGES);

  // Filtered account state on recent transactions
  const [filteredAccountId, setFilteredAccountId] = useState<string | null>(null);

  // Modals Visibility
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isDepositModalOpen, setIsDepositModalOpen] = useState(false);
  const [isBillPayModalOpen, setIsBillPayModalOpen] = useState(false);
  const [isManageCardsModalOpen, setIsManageCardsModalOpen] = useState(false);
  const [isStatementsModalOpen, setIsStatementsModalOpen] = useState(false);
  const [isAllTransactionsModalOpen, setIsAllTransactionsModalOpen] = useState(false);
  const [isOfferModalOpen, setIsOfferModalOpen] = useState(false);

  // Selected item states
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [transferFromAccount, setTransferFromAccount] = useState<BankAccount | null>(null);
  const [transferModalTab, setTransferModalTab] = useState<'interbank' | 'internal'>('interbank');

  // Sync state received from server and persist snapshot locally
  const applyServerState = useCallback((data: {
    revision?: number;
    lastModifiedAt?: number;
    serverBootId?: string;
    accounts?: BankAccount[];
    transactions?: Transaction[];
    alerts?: AlertNotification[];
    adminSettings?: AdminSettings;
    pendingTransfers?: PendingTransferItem[];
    auditLogs?: AuditLogItem[];
    supportMessages?: SupportMessage[];
  }, force = false) => {
    if (!data || !Array.isArray(data.accounts) || !Array.isArray(data.transactions)) {
      return;
    }

    const incomingRev = typeof data.revision === 'number' ? data.revision : 0;
    const incomingTs = typeof data.lastModifiedAt === 'number' ? data.lastModifiedAt : 0;
    const incomingBootId = typeof data.serverBootId === 'string' ? data.serverBootId : null;
    const currentRev = currentRevisionRef.current;
    const currentTs = lastModifiedAtRef.current;
    const serverRestarted = Boolean(
      incomingBootId && serverBootIdRef.current && incomingBootId !== serverBootIdRef.current
    );

    if (!force && hasBootstrappedRef.current && !serverRestarted) {
      if (incomingRev < currentRev) return;
      if (incomingRev === currentRev && incomingTs <= currentTs) return;
    }

    hasBootstrappedRef.current = true;
    currentRevisionRef.current = incomingRev;
    lastModifiedAtRef.current = incomingTs;
    if (incomingBootId) {
      serverBootIdRef.current = incomingBootId;
    }

    const mergedSettings = data.adminSettings
      ? { ...INITIAL_ADMIN_SETTINGS, ...data.adminSettings }
      : INITIAL_ADMIN_SETTINGS;

    setAccounts(data.accounts);
    setTransactions(data.transactions);
    if (data.alerts) setAlerts(data.alerts);
    setAdminSettings(mergedSettings);
    if (data.pendingTransfers) setPendingTransfers(data.pendingTransfers);
    if (data.auditLogs) setAuditLogs(data.auditLogs);
    if (data.supportMessages) setSupportMessages(data.supportMessages);

    const snapshot: CachedBankState = {
      revision: incomingRev,
      lastModifiedAt: incomingTs,
      serverBootId: incomingBootId ?? serverBootIdRef.current ?? undefined,
      accounts: data.accounts,
      transactions: data.transactions,
      alerts: data.alerts ?? INITIAL_ALERTS,
      adminSettings: mergedSettings,
      pendingTransfers: data.pendingTransfers ?? INITIAL_PENDING_TRANSFERS,
      auditLogs: data.auditLogs ?? INITIAL_AUDIT_LOGS,
      supportMessages: data.supportMessages ?? INITIAL_SUPPORT_MESSAGES,
    };
    latestSnapshotRef.current = snapshot;

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const restoreServerFromClient = useCallback(() => {
    if (isRestoringRef.current) return;
    const snapshot = latestSnapshotRef.current || loadCachedState();
    if (!snapshot || snapshot.revision <= 0) return;

    isRestoringRef.current = true;
    fetch('/api/bank/sync-state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    })
      .then(r => r.json())
      .then(syncRes => {
        if (syncRes?.state) applyServerState(syncRes.state, true);
      })
      .catch(() => {})
      .finally(() => {
        isRestoringRef.current = false;
      });
  }, [applyServerState]);

  // REALTIME CROSS-DEVICE SYNC: Automatic Server-Sent Events (SSE) and polling fallback
  useEffect(() => {
    let isMounted = true;
    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const handleIncomingState = (data: Partial<CachedBankState>) => {
      if (!isMounted || !data) return;
      const incomingRev = data.revision ?? 0;
      const cached = latestSnapshotRef.current || loadCachedState();

      if (incomingRev === 0 && (currentRevisionRef.current > 0 || (cached && cached.revision > 0))) {
        restoreServerFromClient();
        return;
      }

      applyServerState(data, !hasBootstrappedRef.current);
    };

    const fetchLatestState = () => {
      fetch(`/api/bank/state?t=${Date.now()}`, { cache: 'no-store' })
        .then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((data: Partial<CachedBankState>) => {
          handleIncomingState(data);
        })
        .catch(() => {
          // Fallback to local cached state if offline
        });
    };

    fetchLatestStateRef.current = fetchLatestState;

    // 1. Initial Authoritative Fetch
    fetchLatestState();

    // 2. Server-Sent Events (SSE) with automatic reconnection
    const connectSSE = () => {
      if (!isMounted) return;
      try {
        eventSource = new EventSource('/api/bank/events');
        eventSource.onopen = () => {
          // Re-sync after reconnect in case events were missed while disconnected
          fetchLatestState();
        };
        eventSource.onmessage = (event) => {
          try {
            const parsed = JSON.parse(event.data) as Partial<CachedBankState>;
            handleIncomingState(parsed);
          } catch {
            // ignore parse error
          }
        };
        eventSource.onerror = () => {
          if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
          if (isMounted && !reconnectTimer) {
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              connectSSE();
            }, 2500);
          }
        };
      } catch {
        // EventSource not supported or failed
      }
    };

    connectSSE();

    // 3. Periodic no-store polling fallback every 2s (guarantees sync on mobile proxies that buffer SSE)
    const interval = setInterval(fetchLatestState, 2000);

    // 4. Immediate sync when returning to tab/app or regaining connectivity
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        fetchLatestState();
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('online', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    // 5. Same-browser multi-tab instant sync (only accept newer state from the same server boot)
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue) as Partial<CachedBankState>;
          if (
            parsed.serverBootId &&
            serverBootIdRef.current &&
            parsed.serverBootId === serverBootIdRef.current
          ) {
            applyServerState(parsed);
          }
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      isMounted = false;
      fetchLatestStateRef.current = () => {};
      if (eventSource) eventSource.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(interval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('online', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('storage', handleStorage);
    };
  }, [applyServerState, restoreServerFromClient]);

  // Handle Login from the exact Chase login form
  const handleLogin = (role: 'user' | 'admin', _user: string) => {
    setLoggedInRole(role);
    setActiveTab('accounts');
  };

  const handleLogout = () => {
    setLoggedInRole(null);
    setActiveTab('accounts');
    localStorage.removeItem('mdb_auth_role');
  };

  // Live Cross-Device Transfers
  const handleExecuteTransfer = (fromId: string, toId: string, amount: number, memo: string) => {
    fetch('/api/bank/transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromId, toId, amount, memo }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => {
        console.error('Transfer failed', err);
      });

    return { requiresApproval: false };
  };

  // Live Cross-Device Inter-Bank & FedWire Transfers
  const handleExecuteInterBankTransfer = (payload: InterBankTransferPayload) => {
    fetch('/api/bank/inter-bank-transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => {
        console.error('Inter-bank transfer failed', err);
      });

    return { requiresApproval: false };
  };

  // Live Cross-Device Mobile Check Deposit
  const handleExecuteDeposit = (accountId: string, amount: number, memo: string) => {
    fetch('/api/bank/deposit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, amount, memo }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  };

  // Live Cross-Device Bill Pay
  const handleExecuteBillPay = (accountId: string, payeeName: string, amount: number, memo: string) => {
    fetch('/api/bank/bill-pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, payeeName, amount, memo }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  };

  // Live Card Freeze Toggle
  const handleToggleCardFreeze = (accountId: string) => {
    fetch('/api/bank/toggle-freeze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  };

  // Live Admin Actions
  const handleApproveTransfer = useCallback((transferId: string) => {
    fetch('/api/bank/admin-approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transferId }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  }, [applyServerState]);

  const handleRejectTransfer = useCallback((transferId: string, reason: string) => {
    fetch('/api/bank/admin-reject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transferId, reason }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  }, [applyServerState]);

  const handleHoldTransfer = useCallback((transferId: string) => {
    fetch('/api/bank/admin-hold', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transferId }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  }, [applyServerState]);

  const handleAdjustLedgerBalance = useCallback((accountId: string, amount: number, memo: string) => {
    fetch('/api/bank/admin-adjust', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, amount, memo, description: memo }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  }, [applyServerState]);

  const handleDeleteTransaction = useCallback((txId: string) => {
    setSelectedTransaction(prev => (prev?.id === txId ? null : prev));
    fetch('/api/bank/admin-delete-transaction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txId }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error('Failed to delete transaction', err));
  }, [applyServerState]);

  const handleAdminFreezeAccount = useCallback((accountId: string, frozen: boolean, reason?: string) => {
    fetch('/api/bank/admin-freeze-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, frozen, reason }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error(err));
  }, [applyServerState]);

  const handleUpdateAdminSettings = useCallback((newSettings: Partial<AdminSettings>) => {
    setAdminSettings(prev => ({ ...prev, ...newSettings }));
    fetch('/api/bank/admin-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newSettings),
    })
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => {
        console.error(err);
        fetchLatestStateRef.current();
      });
  }, [applyServerState]);

  const handleMarkAlertRead = (id: string) => {
    setAlerts(prev => prev.map(a => (a.id === id ? { ...a, read: true } : a)));
    fetch('/api/bank/alerts-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(() => {});
  };

  const handleClearAllAlerts = () => {
    setAlerts(prev => prev.map(a => ({ ...a, read: true })));
    fetch('/api/bank/alerts-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(() => {});
  };

  const handleUpdateMemo = (txId: string, newMemo: string) => {
    setTransactions(prev =>
      prev.map(t => (t.id === txId ? { ...t, memo: newMemo } : t))
    );
    if (selectedTransaction && selectedTransaction.id === txId) {
      setSelectedTransaction(prev => prev ? { ...prev, memo: newMemo } : null);
    }
    fetch('/api/bank/update-memo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txId, memo: newMemo }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(() => {});
  };

  // Live Customer Service Messaging
  const handleSendCustomerMessage = (text: string) => {
    fetch('/api/bank/support-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: 'user', senderName: 'Paulina Villarreal', text }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error('Failed to send support message', err));
  };

  const handleSendAdminSupportReply = useCallback((text: string) => {
    fetch('/api/bank/support-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: 'banker', senderName: 'Chase Priority Support', text }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(err => console.error('Failed to send support reply', err));
  }, [applyServerState]);

  const handleMarkSupportRead = useCallback(() => {
    fetch('/api/bank/support-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    })
      .then(res => res.json())
      .then(data => {
        if (data?.state) applyServerState(data.state);
      })
      .catch(() => {});
  }, [applyServerState]);

  const handlePayTransferClick = (account: BankAccount) => {
    setTransferFromAccount(account);
    setIsTransferModalOpen(true);
  };

  // 1. IF NOT LOGGED IN: Render the Exact Chase Login Screen from user's attached image
  if (!loggedInRole) {
    return <LoginScreen onLogin={handleLogin} brandTheme={brandTheme} />;
  }

  // 2. IF LOGGED IN AS ADMIN: Render Admin Dashboard with EXACT LIGHT COLOR SCHEME
  if (loggedInRole === 'admin') {
    return (
      <AdminDashboard
        accounts={accounts}
        transactions={transactions}
        adminSettings={adminSettings}
        onUpdateAdminSettings={handleUpdateAdminSettings}
        onApproveTransfer={handleApproveTransfer}
        onRejectTransfer={handleRejectTransfer}
        onHoldTransfer={handleHoldTransfer}
        onAdjustLedgerBalance={handleAdjustLedgerBalance}
        onDeleteTransaction={handleDeleteTransaction}
        onToggleAccountFreeze={handleAdminFreezeAccount}
        pendingTransfers={pendingTransfers}
        auditLogs={auditLogs}
        supportMessages={supportMessages}
        onSendSupportReply={handleSendAdminSupportReply}
        onMarkSupportRead={handleMarkSupportRead}
        onExitAdmin={() => setLoggedInRole('user')}
        onLogoutAdmin={handleLogout}
      />
    );
  }

  const frozenAccounts = accounts.filter(a => a.isAdminFrozen);

  // 3. IF LOGGED IN AS NORMAL USER: Render Customer Banking Portal
  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-800 flex flex-col font-sans">
      
      {/* Top Navigation */}
      <TopNav
        alerts={alerts}
        onMarkAlertRead={handleMarkAlertRead}
        onClearAllAlerts={handleClearAllAlerts}
        accounts={accounts}
        transactions={transactions}
        onSelectTransaction={setSelectedTransaction}
        onOpenTransfer={() => {
          setTransferFromAccount(accounts[0]);
          setIsTransferModalOpen(true);
        }}
        onOpenDeposit={() => setIsDepositModalOpen(true)}
        onOpenStatements={() => setIsStatementsModalOpen(true)}
        onToggleSidebar={() => setSidebarMobileOpen(!sidebarMobileOpen)}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        brandTheme={brandTheme}
        onOpenAdminLogin={() => setLoggedInRole('admin')}
        onLogout={handleLogout}
      />

      {/* Main Body Layout: Left Sidebar + Center Viewport */}
      <div className="flex-1 flex max-w-[1600px] w-full mx-auto">
        
        {/* Sidebar Navigation */}
        <Sidebar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          isOpenMobile={sidebarMobileOpen}
          onCloseMobile={() => setSidebarMobileOpen(false)}
        />

        {/* Content Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-7 min-w-0">
          
          {/* TAB 1: ACCOUNTS (EXACT MATCH OF SCREENSHOT) */}
          {activeTab === 'accounts' && (
            <div className="space-y-5">
              
              {/* Snapshot Header Row matching screenshot */}
              <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-1">
                <div>
                  <h1 className="text-2xl sm:text-[26px] font-bold text-slate-900 tracking-tight font-sans">
                    Good evening, Paulina
                  </h1>
                  <p className="text-xs sm:text-[13px] text-slate-500 mt-0.5">
                    Here&apos;s a snapshot of your accounts.
                  </p>
                </div>
                <div className="text-left sm:text-right text-xs">
                  <span className="text-slate-400 block text-[11px]">Last signed in</span>
                  <span className="font-semibold text-slate-700">Nov 06, 2026 at 7:42 PM ET</span>
                </div>
              </div>

              {frozenAccounts.length > 0 && (
                <FrozenAccountBanner frozenAccounts={frozenAccounts} />
              )}

              {/* 3 Account Cards (Checking, Savings, Freedom Credit Card) */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {accounts.map(acc => (
                  <AccountCard
                    key={acc.id}
                    account={acc}
                    brandTheme={brandTheme}
                    onPayTransfer={handlePayTransferClick}
                    onViewDetails={(a) => {
                      if (a.type === 'credit') {
                        setIsManageCardsModalOpen(true);
                      } else {
                        setFilteredAccountId(a.id);
                      }
                    }}
                    onToggleLock={handleToggleCardFreeze}
                    isSelected={filteredAccountId === acc.id}
                  />
                ))}
              </div>

              {/* Lower Section 2-Column Split matching screenshot */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                
                {/* Left Column (Transactions with Realtime Timestamps + Promo Banner) ~ 8 cols */}
                <div className="lg:col-span-8 space-y-4">
                  <RecentTransactions
                    transactions={transactions}
                    onSelectTransaction={setSelectedTransaction}
                    onSeeAllTransactions={() => setIsAllTransactionsModalOpen(true)}
                    selectedAccountId={filteredAccountId}
                    onClearAccountFilter={() => setFilteredAccountId(null)}
                  />

                  {/* Cash back promo card */}
                  <PromoBanner
                    brandTheme={brandTheme}
                    onLearnMore={() => setIsOfferModalOpen(true)}
                  />
                </div>

                {/* Right Column (Spending + Quick Actions + Messages) ~ 4 cols */}
                <div className="lg:col-span-4 space-y-5">
                  {/* Spending this month */}
                  <SpendingWidget
                    transactions={transactions}
                    onViewAllSpending={() => setIsAllTransactionsModalOpen(true)}
                  />

                  {/* Quick Actions */}
                  <QuickActions
                    onPayBills={() => setIsBillPayModalOpen(true)}
                    onSendMoney={() => {
                      setActiveTab('pay-transfer');
                    }}
                    onTransfer={() => {
                      setTransferFromAccount(accounts[0]);
                      setIsTransferModalOpen(true);
                    }}
                    onDepositChecks={() => setIsDepositModalOpen(true)}
                    onManageCards={() => setIsManageCardsModalOpen(true)}
                    onStatements={() => setIsStatementsModalOpen(true)}
                  />

                  {/* Messages & Alerts */}
                  <MessagesWidget
                    alerts={alerts}
                    onSelectAlert={(alt) => {
                      handleMarkAlertRead(alt.id);
                      if (alt.type === 'statement') {
                        setIsStatementsModalOpen(true);
                      } else if (alt.type === 'offer') {
                        setIsOfferModalOpen(true);
                      }
                    }}
                    onViewAllMessages={() => setActiveTab('security')}
                  />
                </div>

              </div>

            </div>
          )}

          {/* TAB 2: PAY & TRANSFER */}
          {activeTab === 'pay-transfer' && (
            <PayTransferView
              accounts={accounts}
              transactions={transactions}
              pendingTransfers={pendingTransfers}
              adminSettings={adminSettings}
              onExecuteInterBankTransfer={handleExecuteInterBankTransfer}
              onOpenInternalTransferModal={() => {
                setTransferFromAccount(accounts[0]);
                setTransferModalTab('internal');
                setIsTransferModalOpen(true);
              }}
              onOpenBillPayModal={() => setIsBillPayModalOpen(true)}
              onBackToAccounts={() => setActiveTab('accounts')}
            />
          )}

          {/* TAB 3: DEPOSIT CHECKS */}
          {activeTab === 'deposit-checks' && (
            <DepositChecksView
              accounts={accounts}
              onOpenDepositModal={() => setIsDepositModalOpen(true)}
            />
          )}

          {/* TAB 4: ACCOUNT SERVICES */}
          {activeTab === 'account-services' && (
            <AccountServicesView
              accounts={accounts}
              onManageCards={() => setIsManageCardsModalOpen(true)}
              onOpenStatements={() => setIsStatementsModalOpen(true)}
            />
          )}

          {/* TAB 5: SECURITY */}
          {activeTab === 'security' && (
            <SecurityView accounts={accounts} />
          )}

          {/* TAB 6: CUSTOMER SERVICE */}
          {activeTab === 'customer-service' && (
            <CustomerServiceView
              accounts={accounts}
              messages={supportMessages}
              customerServicePhone={adminSettings.customerServicePhone || '1-800-432-3117'}
              fraudHotlinePhone={adminSettings.fraudHotlinePhone || '1-800-955-9060'}
              onSendMessage={handleSendCustomerMessage}
            />
          )}

        </main>
      </div>

      {/* Footer with Sign Out and Cross-Device status */}
      <footer className="mt-auto border-t border-slate-200/80 bg-white py-4 px-6 text-center text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2 max-w-[1600px] w-full mx-auto">
        <p className="text-[11px] text-slate-400">
          © 2026 {brandTheme === 'chase' ? 'JPMorgan Chase Bank, N.A.' : 'My Dream Bank, N.A.'} Member FDIC. Equal Housing Lender.
        </p>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-emerald-700 font-semibold flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Multi-Device Sync Active
          </span>
          <span>·</span>
          <button
            onClick={handleLogout}
            className="hover:underline text-rose-600 font-medium cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </footer>

      {/* Customer Modals */}
      <TransferModal
        isOpen={isTransferModalOpen}
        onClose={() => {
          setIsTransferModalOpen(false);
          setTransferModalTab('interbank');
        }}
        accounts={accounts}
        transactions={transactions}
        pendingTransfers={pendingTransfers}
        defaultFromAccount={transferFromAccount}
        adminSettings={adminSettings}
        onExecuteTransfer={handleExecuteTransfer}
        onExecuteInterBankTransfer={handleExecuteInterBankTransfer}
        initialTab={transferModalTab}
      />

      <DepositCheckModal
        isOpen={isDepositModalOpen}
        onClose={() => setIsDepositModalOpen(false)}
        accounts={accounts}
        onExecuteDeposit={handleExecuteDeposit}
      />

      <BillPayModal
        isOpen={isBillPayModalOpen}
        onClose={() => setIsBillPayModalOpen(false)}
        accounts={accounts}
        onExecuteBillPay={handleExecuteBillPay}
      />

      <ManageCardsModal
        isOpen={isManageCardsModalOpen}
        onClose={() => setIsManageCardsModalOpen(false)}
        accounts={accounts}
        onToggleCardFreeze={handleToggleCardFreeze}
      />

      <StatementsModal
        isOpen={isStatementsModalOpen}
        onClose={() => setIsStatementsModalOpen(false)}
        accounts={accounts}
      />

      <TransactionDetailModal
        isOpen={!!selectedTransaction}
        onClose={() => setSelectedTransaction(null)}
        transaction={selectedTransaction}
        account={accounts.find(a => a.id === selectedTransaction?.accountId)}
        onUpdateMemo={handleUpdateMemo}
      />

      <AllTransactionsModal
        isOpen={isAllTransactionsModalOpen}
        onClose={() => setIsAllTransactionsModalOpen(false)}
        transactions={transactions}
        accounts={accounts}
        onSelectTransaction={setSelectedTransaction}
      />

      <OfferModal
        isOpen={isOfferModalOpen}
        onClose={() => setIsOfferModalOpen(false)}
        frozenAccounts={frozenAccounts}
      />

    </div>
  );
}
