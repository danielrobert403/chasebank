import React from 'react';
import { Lock } from 'lucide-react';
import { BankAccount } from '../types/bank';

interface FrozenAccountBannerProps {
  frozenAccounts: BankAccount[];
  compact?: boolean;
}

export const FrozenAccountBanner: React.FC<FrozenAccountBannerProps> = ({
  frozenAccounts,
  compact = false,
}) => {
  if (!frozenAccounts || frozenAccounts.length === 0) return null;

  const accountNames = frozenAccounts
    .map((acc) => `${acc.name} (···${acc.lastFour})`)
    .join(', ');

  return (
    <div
      role="alert"
      className={`rounded-xl border border-rose-300 bg-rose-50 text-rose-950 ${
        compact ? 'p-3 text-xs' : 'p-4 text-xs sm:text-[13px]'
      } flex items-center gap-3 shadow-2xs`}
    >
      <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
        <Lock className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-rose-900 uppercase tracking-wide text-[11px] bg-rose-200/80 px-2 py-0.5 rounded-md">
            Account Frozen
          </span>
          <span className="font-bold text-rose-950">{accountNames}</span>
        </div>
        <p className="text-rose-800 font-medium">
          Account frozen. Transaction history only.
        </p>
      </div>
    </div>
  );
};
