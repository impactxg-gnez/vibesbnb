'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { notFound } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  Share2,
  Search,
  RefreshCw,
  Copy,
  Check,
  Users,
  CheckCircle2,
  Clock,
  Eye,
  X,
  Phone,
  Mail,
  Link2,
} from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminHorizontalSlider } from '@/components/admin/AdminScrollSlider';
import { getHeadersForAdminFetch } from '@/lib/supabase/adminSession';
import { useAuth } from '@/contexts/AuthContext';
import { isReferralAffiliateEnabledClient } from '@/lib/referrals/config';

type InitiatorInfo = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  whatsapp: string | null;
  role: string;
  createdAt: string | null;
};

type UsageRow = {
  id: string;
  referredUserId: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  bookingId: string | null;
  bookingStatus: string | null;
  bookingPaymentStatus: string | null;
  bookingTotal: number | null;
  checkIn: string | null;
  checkOut: string | null;
  createdAt: string;
  completedAt: string | null;
};

type ReferralLinkRow = {
  id: string;
  code: string;
  guestLink: string;
  hostLink: string;
  linkStatus: 'used' | 'unused';
  isUsed: boolean;
  isShared: boolean;
  rawStatus: string;
  createdAt: string;
  shareCount: number;
  clickCount: number;
  lastSharedAt: string | null;
  lastShareChannel: string | null;
  lastShareLinkType: string | null;
  usageCount: number;
  pendingCount: number;
  completedCount: number;
  voidCount: number;
  totalCreditsAwarded: number;
  initiator: InitiatorInfo;
  usages: UsageRow[];
};

type Stats = {
  totalLinks: number;
  usedLinks: number;
  unusedLinks: number;
  explicitlySharedLinks: number;
  totalSignups: number;
  completedReferrals: number;
  pendingReferrals: number;
  totalCreditsAwarded: number;
};

type FilterTab = 'all' | 'used' | 'unused' | 'shared';

const EMPTY_STATS: Stats = {
  totalLinks: 0,
  usedLinks: 0,
  unusedLinks: 0,
  explicitlySharedLinks: 0,
  totalSignups: 0,
  completedReferrals: 0,
  pendingReferrals: 0,
  totalCreditsAwarded: 0,
};

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function AdminReferralsPage() {
  const { session } = useAuth();
  const [rows, setRows] = useState<ReferralLinkRow[]>([]);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedRow, setSelectedRow] = useState<ReferralLinkRow | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      try {
        const headers = await getHeadersForAdminFetch(session);
        if (!headers.Authorization) return;
        const res = await fetch('/api/admin/referrals', {
          headers: { ...headers },
          cache: 'no-store',
        });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error || 'Could not load referral links');
          return;
        }
        setRows(data.rows || []);
        setStats(data.stats || EMPTY_STATS);
      } catch (err) {
        console.error('[AdminReferrals] fetch error:', err);
        toast.error('Failed to load referral links');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session]
  );

  useEffect(() => {
    if (!isReferralAffiliateEnabledClient()) return;
    void load();
  }, [load]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (activeTab === 'used' && !row.isUsed) return false;
      if (activeTab === 'unused' && row.isUsed) return false;
      if (activeTab === 'shared' && !row.isShared) return false;

      if (!q) return true;
      const inInitiator =
        row.initiator.name.toLowerCase().includes(q) ||
        row.initiator.email.toLowerCase().includes(q) ||
        (row.initiator.phone || '').toLowerCase().includes(q) ||
        row.initiator.id.toLowerCase().includes(q);
      const inCode = row.code.toLowerCase().includes(q);
      const inUsages = row.usages.some(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.phone || '').toLowerCase().includes(q)
      );
      return inInitiator || inCode || inUsages;
    });
  }, [rows, activeTab, searchQuery]);

  if (!isReferralAffiliateEnabledClient()) notFound();

  const copyText = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copied`);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast.error('Failed to copy');
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Share2 className="w-6 h-6 text-forest-700" />
              Referral Links
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Track every initiated and shared referral link (used &amp; unused) along with the
              initiating user&apos;s details.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-forest-600 text-white text-sm font-medium hover:bg-forest-700 disabled:opacity-50 transition w-full sm:w-auto"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {/* Summary Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-gray-500 uppercase">
              <span>Total Links</span>
              <Link2 className="w-4 h-4 text-forest-600" />
            </div>
            <div className="text-2xl font-bold text-gray-900 mt-2">{stats.totalLinks}</div>
            <div className="text-xs text-gray-500 mt-1">
              {stats.explicitlySharedLinks} explicitly shared
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-gray-500 uppercase">
              <span>Used Links</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-2xl font-bold text-emerald-700 mt-2">{stats.usedLinks}</div>
            <div className="text-xs text-gray-500 mt-1">
              {stats.totalSignups} referred signup{stats.totalSignups === 1 ? '' : 's'}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-gray-500 uppercase">
              <span>Unused Links</span>
              <Clock className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-2xl font-bold text-amber-700 mt-2">{stats.unusedLinks}</div>
            <div className="text-xs text-gray-500 mt-1">Awaiting first signup</div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-gray-500 uppercase">
              <span>Rewards Status</span>
              <Users className="w-4 h-4 text-forest-600" />
            </div>
            <div className="text-2xl font-bold text-gray-900 mt-2">
              ${stats.totalCreditsAwarded}
            </div>
            <div className="text-xs text-gray-500 mt-1">
              {stats.completedReferrals} completed · {stats.pendingReferrals} pending
            </div>
          </div>
        </div>

        {/* Filter Tabs + Search */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm space-y-4">
          <AdminHorizontalSlider ariaLabel="Slide referral filter tabs" stepPx={140}>
            <div className="flex gap-2 w-max">
              {(
                [
                  { id: 'all', label: `All Links (${stats.totalLinks})` },
                  { id: 'used', label: `Used (${stats.usedLinks})` },
                  { id: 'unused', label: `Unused (${stats.unusedLinks})` },
                  { id: 'shared', label: `Shared (${stats.explicitlySharedLinks})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap shrink-0 ${
                    activeTab === tab.id
                      ? 'bg-forest-600 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </AdminHorizontalSlider>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
            <input
              type="text"
              placeholder="Search by initiator name, email, phone, referral code, or referred user..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-4 py-2 w-full border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-forest-500 focus:border-transparent"
            />
          </div>
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <AdminHorizontalSlider
            ariaLabel="Slide referral links table"
            depKey={`${activeTab}:${filteredRows.length}`}
            sliderClassName="px-2 pb-2"
          >
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Initiated By
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Referral Code &amp; Link
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Usage Status
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Share / Click Activity
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Used By
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Initiated
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Details
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-gray-500">
                      Loading referral links…
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-gray-500">
                      No referral links match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => (
                    <tr key={row.id} className="hover:bg-gray-50 align-top">
                      {/* Initiator Info */}
                      <td className="px-4 py-4">
                        <div className="font-semibold text-gray-900">{row.initiator.name}</div>
                        <div className="text-xs text-gray-600">{row.initiator.email || '—'}</div>
                        {row.initiator.phone && (
                          <div className="text-xs text-gray-500">{row.initiator.phone}</div>
                        )}
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-gray-100 text-gray-700 capitalize">
                            {row.initiator.role}
                          </span>
                          <span className="font-mono text-[10px] text-gray-400">
                            {row.initiator.id.slice(0, 8)}…
                          </span>
                        </div>
                      </td>

                      {/* Code & Links */}
                      <td className="px-4 py-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-forest-800 bg-forest-50 px-2 py-0.5 rounded border border-forest-200">
                            {row.code}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(row.guestLink, `guest-${row.id}`, 'Referral link')
                            }
                            className="p-1 text-gray-500 hover:text-gray-800 rounded hover:bg-gray-100"
                            title="Copy guest referral link"
                          >
                            {copiedKey === `guest-${row.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <div className="text-xs text-gray-500 mt-1 max-w-[230px] truncate">
                          {row.guestLink}
                        </div>
                      </td>

                      {/* Usage Status */}
                      <td className="px-4 py-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-full ${
                            row.isUsed
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {row.isUsed ? `Used (${row.usageCount})` : 'Unused'}
                        </span>
                        {row.isUsed && (
                          <div className="text-xs text-gray-500 mt-1">
                            {row.completedCount} completed · {row.pendingCount} pending
                          </div>
                        )}
                      </td>

                      {/* Share / Click Activity */}
                      <td className="px-4 py-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 text-xs rounded-full font-medium ${
                              row.isShared
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-gray-100 text-gray-600'
                            }`}
                          >
                            {row.isShared ? 'Shared' : 'Generated'}
                          </span>
                          {row.lastShareChannel && (
                            <span className="text-xs text-gray-500 capitalize">
                              via {row.lastShareChannel.replace('_', ' ')}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500 mt-1">
                          {row.shareCount} share{row.shareCount === 1 ? '' : 's'} · {row.clickCount}{' '}
                          click{row.clickCount === 1 ? '' : 's'}
                        </div>
                        {row.lastSharedAt && (
                          <div className="text-[11px] text-gray-400">
                            Last shared {formatDate(row.lastSharedAt)}
                          </div>
                        )}
                      </td>

                      {/* Used By */}
                      <td className="px-4 py-4">
                        {row.usages.length === 0 ? (
                          <span className="text-xs text-gray-400">Not claimed yet</span>
                        ) : (
                          <div className="space-y-1 min-w-[180px]">
                            {row.usages.slice(0, 2).map((u) => (
                              <div key={u.id} className="text-xs">
                                <span className="font-medium text-gray-900">{u.name}</span>{' '}
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                    u.status === 'completed'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : u.status === 'void'
                                        ? 'bg-red-100 text-red-700'
                                        : 'bg-yellow-100 text-yellow-800'
                                  }`}
                                >
                                  {u.status}
                                </span>
                                {u.email && (
                                  <div className="text-[11px] text-gray-500 truncate max-w-[200px]">
                                    {u.email}
                                  </div>
                                )}
                              </div>
                            ))}
                            {row.usages.length > 2 && (
                              <div className="text-[11px] text-forest-700 font-medium">
                                +{row.usages.length - 2} more…
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Initiated At */}
                      <td className="px-4 py-4 whitespace-nowrap text-xs text-gray-600">
                        {formatDate(row.createdAt)}
                      </td>

                      {/* Details */}
                      <td className="px-4 py-4 whitespace-nowrap text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedRow(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 text-xs font-medium"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </AdminHorizontalSlider>
        </div>
      </div>

      {/* Detail Modal */}
      {selectedRow && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="p-5 border-b border-gray-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h2 className="text-lg font-bold text-gray-900">
                  Referral Code: <span className="font-mono">{selectedRow.code}</span>
                </h2>
                <p className="text-xs text-gray-500">
                  Status: {selectedRow.isUsed ? 'Used' : 'Unused'} ·{' '}
                  {selectedRow.isShared ? 'Shared' : 'Generated'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                aria-label="Close details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-sm">
              {/* Initiator Details */}
              <div className="bg-gray-50 rounded-lg p-4 border border-gray-200 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
                  Initiated By
                </h3>
                <div className="font-semibold text-gray-900 text-base">
                  {selectedRow.initiator.name}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3.5 h-3.5" />
                    {selectedRow.initiator.email || 'No email'}
                  </span>
                  {selectedRow.initiator.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5" />
                      {selectedRow.initiator.phone}
                    </span>
                  )}
                  <span className="capitalize">Role: {selectedRow.initiator.role}</span>
                </div>
                <div className="text-[11px] font-mono text-gray-400">
                  User ID: {selectedRow.initiator.id}
                </div>
              </div>

              {/* Links */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
                  Shared Links
                </h3>
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-gray-200 bg-white">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-gray-500">Guest Link</div>
                    <div className="font-mono text-xs text-gray-800 truncate">
                      {selectedRow.guestLink}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(selectedRow.guestLink, 'modal-guest', 'Guest link')
                    }
                    className="px-2.5 py-1 rounded bg-gray-100 hover:bg-gray-200 text-xs font-medium shrink-0"
                  >
                    {copiedKey === 'modal-guest' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-gray-200 bg-white">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-gray-500">Host Link</div>
                    <div className="font-mono text-xs text-gray-800 truncate">
                      {selectedRow.hostLink}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(selectedRow.hostLink, 'modal-host', 'Host link')
                    }
                    className="px-2.5 py-1 rounded bg-gray-100 hover:bg-gray-200 text-xs font-medium shrink-0"
                  >
                    {copiedKey === 'modal-host' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              {/* Activity */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-lg border border-gray-200">
                  <div className="text-xs text-gray-500">Shares</div>
                  <div className="text-lg font-bold text-gray-900">{selectedRow.shareCount}</div>
                </div>
                <div className="p-3 rounded-lg border border-gray-200">
                  <div className="text-xs text-gray-500">Link Clicks</div>
                  <div className="text-lg font-bold text-gray-900">{selectedRow.clickCount}</div>
                </div>
                <div className="p-3 rounded-lg border border-gray-200">
                  <div className="text-xs text-gray-500">Credits Awarded</div>
                  <div className="text-lg font-bold text-emerald-700">
                    ${selectedRow.totalCreditsAwarded}
                  </div>
                </div>
              </div>

              {/* Usages */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
                  Referred Signups ({selectedRow.usages.length})
                </h3>
                {selectedRow.usages.length === 0 ? (
                  <p className="text-xs text-gray-500 p-3 rounded-lg border border-dashed border-gray-200">
                    No users have signed up with this referral link yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedRow.usages.map((u) => (
                      <div
                        key={u.id}
                        className="p-3 rounded-lg border border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-gray-900">{u.name}</div>
                          <div className="text-xs text-gray-600">{u.email || '—'}</div>
                          <div className="text-[11px] text-gray-400">
                            Joined {formatDate(u.createdAt)} · Role: {u.role}
                          </div>
                        </div>
                        <div className="sm:text-right shrink-0 space-y-1">
                          <span
                            className={`inline-block px-2 py-0.5 text-xs font-semibold rounded-full ${
                              u.status === 'completed'
                                ? 'bg-emerald-100 text-emerald-800'
                                : u.status === 'void'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-yellow-100 text-yellow-800'
                            }`}
                          >
                            {u.status}
                          </span>
                          {u.bookingId && (
                            <div className="text-xs text-gray-600">
                              Booking: ${u.bookingTotal?.toFixed(2) ?? '0.00'} (
                              {u.bookingStatus || 'pending'})
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
