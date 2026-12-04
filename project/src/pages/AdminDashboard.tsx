import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, useApp } from '@/lib/context';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import DashboardLayout from '@/components/DashboardLayout';
import DashboardStat from '@/components/DashboardStat';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ShieldCheck,
  Check,
  X,
  Building2,
  HandHeart,
  Package,
  ClipboardList,
  Users as UsersIcon,
  XCircle,
  Eye,
  RefreshCw,
  Search,
  Phone,
  Mail,
  MapPin,
  RotateCcw,
  Download,
} from 'lucide-react';

interface AdminUserRow {
  id: string;
  role: 'donor' | 'ngo' | 'volunteer';
  name: string;
  organization: string;
  email: string;
  phone: string;
  area: string;
  status: 'pending' | 'verified' | 'rejected';
  statusNote: string;
  createdAt: number;
  offersCount: number;
  requestsCount: number;
  donationsCount: number;
}

interface AdminAnalytics {
  monthly: { month: string; donations: number }[];
  categories: { category: string; donations: number; quantity: number }[];
}

interface AdminOfferRow {
  id: string;
  donorId: string;
  donorName: string;
  donorOrg: string;
  title: string;
  category: string;
  quantity: number;
  unit: string;
  photo?: string;
  area: string;
  status: string;
  createdAt: number;
}

interface AdminRequestRow {
  id: string;
  offerId: string;
  offerTitle: string;
  ngoId: string;
  ngoName: string;
  ngoOrg: string;
  donorId: string;
  donorOrg: string;
  status: string;
  message: string;
  createdAt: number;
  updatedAt?: number;
}

type ActiveTab = 'pending' | 'verified' | 'rejected' | 'all_users' | 'offers' | 'requests';

const FMT = (ts: number) =>
  ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recently';

export default function AdminDashboard() {
  const { user } = useApp();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [offers, setOffers] = useState<AdminOfferRow[]>([]);
  const [requests, setRequests] = useState<AdminRequestRow[]>([]);
  const [recordsCount, setRecordsCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState('');
  const dismissToast = useCallback(() => setToast(''), []);
  const [activeTab, setActiveTab] = useState<ActiveTab>('pending');
  const [roleFilter, setRoleFilter] = useState<'all' | 'donor' | 'ngo' | 'volunteer'>('all');
  const [search, setSearch] = useState('');
  const [analytics, setAnalytics] = useState<AdminAnalytics>({ monthly: [], categories: [] });

  // Modal state for Verify / Reject with reason
  const [actionModal, setActionModal] = useState<{
    user: AdminUserRow;
    targetStatus: 'verified' | 'rejected' | 'pending';
  } | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [noteError, setNoteError] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);

  // Modal state for viewing complete knowledge about a user
  const [selectedUser, setSelectedUser] = useState<AdminUserRow | null>(null);

  const loadOverview = async () => {
    try {
      setLoading(true);
      setErrorMsg('');
      const res = await apiFetch('/api/admin/overview');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.message || 'Could not load admin overview from the server.');
        return;
      }
      setUsers(data.users || []);
      setOffers(data.offers || []);
      setRequests(data.requests || []);
      setRecordsCount(data.recordsCount || 0);
      setAnalytics(data.analytics || { monthly: [], categories: [] });
    } catch {
      setErrorMsg('Could not connect to backend server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user?.role === 'admin') {
      loadOverview();
    }
  }, [user?.id, user?.role]);

  const pendingUsers = useMemo(() => users.filter((u) => u.status === 'pending'), [users]);
  const verifiedUsers = useMemo(() => users.filter((u) => u.status === 'verified'), [users]);
  const rejectedUsers = useMemo(() => users.filter((u) => u.status === 'rejected'), [users]);

  const displayedUsers = useMemo(() => {
    let base = users;
    if (activeTab === 'pending') base = pendingUsers;
    else if (activeTab === 'verified') base = verifiedUsers;
    else if (activeTab === 'rejected') base = rejectedUsers;

    if (roleFilter !== 'all') {
      base = base.filter((u) => u.role === roleFilter);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      base = base.filter(
        (u) =>
          u.organization.toLowerCase().includes(q) ||
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.area.toLowerCase().includes(q)
      );
    }
    return base;
  }, [users, pendingUsers, verifiedUsers, rejectedUsers, activeTab, roleFilter, search]);

  const openActionModal = (target: AdminUserRow, targetStatus: 'verified' | 'rejected' | 'pending') => {
    setActionModal({ user: target, targetStatus });
    setNoteInput(targetStatus === 'verified' ? 'Documents & contact details verified' : '');
    setNoteError('');
  };

  const submitStatusChange = async () => {
    if (!actionModal) return;
    if (actionModal.targetStatus === 'rejected' && !noteInput.trim()) {
      setNoteError('Please enter a reason why this account is being rejected.');
      return;
    }

    try {
      setSubmittingAction(true);
      const res = await apiFetch(`/api/admin/users/${actionModal.user.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: actionModal.targetStatus,
          note: noteInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setNoteError(data.message || 'Failed to update status.');
        return;
      }
      setActionModal(null);
      await loadOverview();
      setToast(`${actionModal.user.organization} ${actionModal.targetStatus === 'verified' ? 'verified' : actionModal.targetStatus === 'rejected' ? 'rejected' : 'moved to pending'}.`);
    } catch {
      setNoteError('Could not connect to backend server.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const exportReport = async () => {
    try {
      const response = await apiFetch('/api/admin/report.csv');
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Could not download the report.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'sajha-plate-donations.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setErrorMsg(cause instanceof Error ? cause.message : 'Could not download the report.');
    }
  };

  const selectedUserOffers = useMemo(
    () => (selectedUser ? offers.filter((o) => o.donorId === selectedUser.id) : []),
    [selectedUser, offers]
  );

  const selectedUserRequests = useMemo(
    () =>
      selectedUser
        ? requests.filter((r) => r.ngoId === selectedUser.id || r.donorId === selectedUser.id)
        : [],
    [selectedUser, requests]
  );

  const donorCount = useMemo(() => users.filter((item) => item.role === 'donor').length, [users]);
  const ngoCount = useMemo(() => users.filter((item) => item.role === 'ngo').length, [users]);
  const volunteerCount = useMemo(() => users.filter((item) => item.role === 'volunteer').length, [users]);
  const registrationAnalytics = useMemo(() => {
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
      return {
        year: date.getFullYear(),
        monthIndex: date.getMonth(),
        month: date.toLocaleString(undefined, { month: 'short' }),
        users: 0,
      };
    });
    users.forEach((registeredUser) => {
      const date = new Date(registeredUser.createdAt);
      const month = months.find((entry) => entry.year === date.getFullYear() && entry.monthIndex === date.getMonth());
      if (month) month.users += 1;
    });
    return months;
  }, [users]);
  const recentActivity = useMemo(() => [
    ...users.map((item) => ({ id: `user-${item.id}`, label: `${item.organization} joined`, detail: `${item.role} account · ${item.status}`, time: item.createdAt })),
    ...offers.map((item) => ({ id: `offer-${item.id}`, label: `${item.donorOrg} posted ${item.title}`, detail: `${item.quantity} ${item.unit} · ${item.status}`, time: item.createdAt })),
    ...requests.map((item) => ({ id: `request-${item.id}`, label: `${item.ngoOrg} requested ${item.offerTitle}`, detail: `${item.donorOrg} · ${item.status.replace(/_/g, ' ')}`, time: item.updatedAt ?? item.createdAt })),
  ].sort((a, b) => b.time - a.time).slice(0, 6), [users, offers, requests]);

  if (!user) return null;

  return (
    <DashboardLayout
      title="Platform overview"
      subtitle="Live platform activity, community growth, and account verification."
      roleLabel="Admin"
      status={<Badge tone="green"><ShieldCheck size={12} /> Administrator</Badge>}
      actions={
        <>
          <button onClick={exportReport} className="btn-secondary text-sm flex items-center gap-1.5">
            <Download size={14} /> Export donation CSV
          </button>
          <button onClick={loadOverview} className="btn-secondary text-sm flex items-center gap-1.5">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh live data
          </button>
        </>
      }
      navItems={[
        { label: 'Overview', href: '#admin-overview' },
        { label: 'Analytics', href: '#admin-analytics' },
        { label: 'Recent activity', href: '#admin-activity' },
        { label: 'User management', href: '#admin-users' },
      ]}
      toast={toast}
      onToastDismiss={dismissToast}
    >

      {errorMsg && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      <section id="admin-overview" className="mb-6 scroll-mt-24">
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          <DashboardStat label="Total users" value={users.length} detail="Registered community accounts" icon={UsersIcon} loading={loading} />
          <DashboardStat label="Total donors" value={donorCount} detail="Food sharing accounts" icon={HandHeart} tone="orange" loading={loading} />
          <DashboardStat label="Total NGOs" value={ngoCount} detail="Community organizations" icon={Building2} tone="blue" loading={loading} />
          <DashboardStat label="Total volunteers" value={volunteerCount} detail="Pickup support network" icon={UsersIcon} tone="orange" loading={loading} />
          <DashboardStat label="Pending verification" value={pendingUsers.length} detail="Accounts awaiting review" icon={ShieldCheck} tone="orange" loading={loading} />
          <DashboardStat label="Total donations" value={recordsCount} detail="Donor-confirmed records" icon={HandHeart} tone="blue" loading={loading} />
          <DashboardStat label="Completed pickups" value={requests.filter((request) => request.status === 'completed').length} detail="Verified handovers" icon={Check} loading={loading} />
          <DashboardStat label="Food offers" value={offers.length} detail="Offers listed on the platform" icon={Package} loading={loading} />
        </div>
      </section>

      <section id="admin-users" className="mb-6 scroll-mt-24 rounded-2xl border border-cream-200 bg-white p-4 shadow-soft" aria-label="User management shortcuts">
        <div className="mb-3">
          <h2 className="font-serif text-lg font-semibold text-forest-900">User management shortcuts</h2>
          <p className="text-xs text-forest-500">Select a group to review, verify, or manage accounts.</p>
        </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <StatCard
          label="Pending accounts"
          value={pendingUsers.length}
          icon={UsersIcon}
          tone="amber"
          active={activeTab === 'pending'}
          onClick={() => setActiveTab('pending')}
        />
        <StatCard
          label="Verified accounts"
          value={verifiedUsers.length}
          icon={ShieldCheck}
          tone="forest"
          active={activeTab === 'verified'}
          onClick={() => setActiveTab('verified')}
        />
        <StatCard
          label="Rejected accounts"
          value={rejectedUsers.length}
          icon={XCircle}
          tone="red"
          active={activeTab === 'rejected'}
          onClick={() => setActiveTab('rejected')}
        />
        <StatCard
          label="All registered"
          value={users.length}
          icon={Building2}
          tone="forest"
          active={activeTab === 'all_users'}
          onClick={() => { setActiveTab('all_users'); setRoleFilter('all'); }}
        />
        <StatCard
          label="Food offers"
          value={offers.length}
          icon={Package}
          tone="forest"
          active={activeTab === 'offers'}
          onClick={() => setActiveTab('offers')}
        />
        <StatCard
          label="Pickup requests"
          value={requests.length}
          subLabel={`${recordsCount} completed`}
          icon={ClipboardList}
          tone="amber"
          active={activeTab === 'requests'}
          onClick={() => setActiveTab('requests')}
        />
        <StatCard label="Donors" value={donorCount} icon={HandHeart} tone="forest" active={activeTab === 'all_users' && roleFilter === 'donor'} onClick={() => { setActiveTab('all_users'); setRoleFilter('donor'); }} />
        <StatCard label="NGOs" value={ngoCount} icon={Building2} tone="amber" active={activeTab === 'all_users' && roleFilter === 'ngo'} onClick={() => { setActiveTab('all_users'); setRoleFilter('ngo'); }} />
        <StatCard label="Volunteers" value={volunteerCount} icon={UsersIcon} tone="forest" active={activeTab === 'all_users' && roleFilter === 'volunteer'} onClick={() => { setActiveTab('all_users'); setRoleFilter('volunteer'); }} />
      </div>
      </section>

      <section id="admin-analytics" className="mb-6 scroll-mt-24">
      <div className="mb-4">
        <h2 className="font-serif text-xl font-semibold text-forest-950">Platform analytics</h2>
        <p className="text-xs text-forest-500">Live donation records and account registration history.</p>
      </div>
      <section className="grid gap-4 mb-6 xl:grid-cols-2" aria-label="Donation and registration analytics">
        <div className="card p-4">
          <h3 className="font-serif font-semibold text-forest-900">Completed donations by month</h3>
          {analytics.monthly.length === 0 ? (
            <p className="mt-3 text-xs text-forest-500">Completed donation history will appear here.</p>
          ) : (
            <div className="mt-3 h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={analytics.monthly} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="#e9eee7" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tick={{ fill: '#66806f', fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fill: '#66806f', fontSize: 11 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="donations" name="Completed donations" stroke="#2c6549" strokeWidth={3} dot={{ fill: '#e8902e', strokeWidth: 0, r: 4 }} activeDot={{ r: 6 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
        <div className="card p-4">
          <h3 className="font-serif font-semibold text-forest-900">Donations by food category</h3>
          {analytics.categories.length === 0 ? (
            <p className="mt-3 text-xs text-forest-500">Category totals will appear after donations are completed.</p>
          ) : (
            <div className="mt-3 h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.categories} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid stroke="#e9eee7" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fill: '#66806f', fontSize: 11 }} />
                  <YAxis type="category" dataKey="category" width={95} tick={{ fill: '#66806f', fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="donations" name="Completed donations" fill="#e8902e" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="mt-3 text-[11px] text-forest-500">Counts use donor-confirmed completed records; category quantities are not combined across different units.</p>
        </div>
        <div className="card p-4 xl:col-span-2">
          <h3 className="font-serif font-semibold text-forest-900">User registrations</h3>
          <p className="text-xs text-forest-500">New account registrations per month, based on account creation dates.</p>
          <div className="mt-3 h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={registrationAnalytics} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <defs><linearGradient id="registrationFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5d9d7e" stopOpacity={0.35} /><stop offset="95%" stopColor="#5d9d7e" stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid stroke="#e9eee7" strokeDasharray="3 3" />
                <XAxis dataKey="month" tick={{ fill: '#66806f', fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fill: '#66806f', fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="users" name="New users" stroke="#2c6549" strokeWidth={2.5} fill="url(#registrationFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
      </section>

      <section id="admin-activity" className="mb-7 scroll-mt-24">
        <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">Recent platform activity</h2>
        {loading ? (
          <div className="space-y-2">{[1, 2, 3].map((item) => <div key={item} className="h-16 animate-pulse rounded-xl bg-white" />)}</div>
        ) : recentActivity.length === 0 ? (
          <EmptyState icon={<ClipboardList size={25} />} title="No platform activity yet" message="New accounts, food offers, and pickup requests will appear here." />
        ) : (
          <div className="divide-y divide-cream-200 rounded-2xl border border-cream-200 bg-white px-4 shadow-soft">
            {recentActivity.map((activity) => (
              <article key={activity.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="truncate text-sm font-medium text-forest-800">{activity.label}</p><p className="text-xs text-forest-500">{activity.detail}</p></div>
                <time className="shrink-0 text-[11px] text-forest-400">{FMT(activity.time)}</time>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* USERS VIEWS (Pending / Verified / Rejected / All) */}
      {activeTab !== 'offers' && activeTab !== 'requests' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-serif text-lg font-semibold text-forest-900 capitalize">
              {activeTab === 'all_users' ? 'All registered donors, NGOs & volunteers' : `${activeTab} accounts`} ({displayedUsers.length})
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-cream-200 bg-white p-0.5 text-xs">
                {(['all', 'donor', 'ngo', 'volunteer'] as const).map((r) => (
                  <button
                    key={r}
                    onClick={() => setRoleFilter(r)}
                    className={`px-2.5 py-1 rounded-md font-medium capitalize transition ${
                      roleFilter === r ? 'bg-forest-700 text-white' : 'text-forest-600 hover:bg-cream-100'
                    }`}
                  >
                    {r === 'all' ? 'All roles' : r === 'donor' ? 'Donors' : r === 'ngo' ? 'NGOs' : 'Volunteers'}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-2.5 text-forest-400" />
                <input
                  className="input pl-8 py-1.5 text-xs w-52"
                  placeholder="Search org, name, area..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          </div>

          {loading ? (
            <div className="card p-6 text-sm text-forest-500">Loading live accounts from SQLite...</div>
          ) : displayedUsers.length === 0 ? (
            <EmptyState
              icon={<Check size={26} />}
              title={`No ${activeTab === 'all_users' ? '' : activeTab} accounts found`}
              message="Click another tab card above or adjust your search filter."
            />
          ) : (
            <div className="space-y-3">
              {displayedUsers.map((u) => (
                <div key={u.id} className="card p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                        u.role === 'donor' ? 'bg-forest-100 text-forest-700' : 'bg-amber-400/15 text-amber-600'
                      }`}
                    >
                      {u.role === 'donor' ? <HandHeart size={18} /> : <Building2 size={18} />}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-forest-900">{u.organization}</p>
                        <Badge tone={u.role === 'donor' ? 'green' : 'amber'} className="uppercase text-[10px]">
                          {u.role}
                        </Badge>
                        <Badge
                          tone={u.status === 'verified' ? 'green' : u.status === 'rejected' ? 'red' : 'amber'}
                          className="capitalize"
                        >
                          {u.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-forest-600 mt-0.5">
                        {u.name} · {u.email} · {u.phone} · {u.area} · Joined {FMT(u.createdAt)}
                      </p>

                      {/* Activity counters per account */}
                      <div className="flex flex-wrap gap-3 mt-2 text-xs text-forest-700">
                        {u.role === 'donor' ? (
                          <span className="bg-cream-100 px-2 py-0.5 rounded-md">
                            Offers posted: <strong>{u.offersCount}</strong>
                          </span>
                        ) : (
                          <span className="bg-cream-100 px-2 py-0.5 rounded-md">
                            Requests sent: <strong>{u.requestsCount}</strong>
                          </span>
                        )}
                        <span className="bg-cream-100 px-2 py-0.5 rounded-md">
                          Completed donations: <strong>{u.donationsCount}</strong>
                        </span>
                      </div>

                      {u.statusNote && (
                        <p
                          className={`text-xs mt-2 px-2.5 py-1 rounded-md inline-block ${
                            u.status === 'rejected'
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : 'bg-forest-50 text-forest-700 border border-forest-200'
                          }`}
                        >
                          <strong>{u.status === 'rejected' ? 'Rejection reason:' : 'Admin note:'}</strong> {u.statusNote}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setSelectedUser(u)}
                      className="btn-secondary text-xs flex items-center gap-1"
                    >
                      <Eye size={13} /> Full details
                    </button>

                    {u.status !== 'verified' && (
                      <button
                        onClick={() => openActionModal(u, 'verified')}
                        className="btn-primary text-xs flex items-center gap-1"
                      >
                        <Check size={13} /> {u.status === 'rejected' ? 'Approve now' : 'Verify'}
                      </button>
                    )}

                    {u.status !== 'rejected' && (
                      <button
                        onClick={() => openActionModal(u, 'rejected')}
                        className="btn-danger text-xs flex items-center gap-1"
                      >
                        <X size={13} /> Reject
                      </button>
                    )}

                    {u.status !== 'pending' && (
                      <button
                        onClick={() => openActionModal(u, 'pending')}
                        className="btn-secondary text-xs flex items-center gap-1"
                        title="Move back to pending"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* OFFERS TAB (Live SQLite food_offers) */}
      {activeTab === 'offers' && (
        <section className="space-y-3">
          <h2 className="font-serif text-lg font-semibold text-forest-900">
            All Food Offers in SQLite ({offers.length})
          </h2>
          {offers.length === 0 ? (
            <EmptyState
              icon={<Package size={26} />}
              title="No food offers posted in SQLite yet"
              message="Once verified donors post surplus food from Donor Dashboard, every offer will appear here with donor details."
            />
          ) : (
            <div className="space-y-2">
              {offers.map((o) => (
                <div key={o.id} className="card p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-4">
                    {o.photo && (
                      <img
                        src={o.photo}
                        alt={o.title}
                        className="h-20 w-20 shrink-0 rounded-lg object-cover"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold text-forest-900">{o.title}</p>
                      <p className="text-xs text-forest-600">
                        Posted by <strong>{o.donorOrg}</strong> ({o.donorName}) · {o.area} · {o.quantity} {o.unit} ·{' '}
                        {FMT(o.createdAt)}
                      </p>
                    </div>
                  </div>
                  <Badge
                    tone={o.status === 'available' ? 'green' : o.status === 'matched' ? 'amber' : 'gray'}
                    className="capitalize"
                  >
                    {o.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* PICKUP REQUESTS TAB (Live SQLite pickup_requests) */}
      {activeTab === 'requests' && (
        <section className="space-y-3">
          <h2 className="font-serif text-lg font-semibold text-forest-900">
            All NGO Pickup Requests in SQLite ({requests.length})
          </h2>
          {requests.length === 0 ? (
            <EmptyState
              icon={<ClipboardList size={26} />}
              title="No pickup requests in SQLite yet"
              message="When verified NGOs send pickup requests for food offers, full coordination history will appear here."
            />
          ) : (
            <div className="space-y-2">
              {requests.map((r) => (
                <div key={r.id} className="card p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-forest-900">
                      {r.ngoOrg} → {r.donorOrg} <span className="text-forest-500 font-normal">({r.offerTitle})</span>
                    </p>
                    <p className="text-xs text-forest-600">
                      Requested by {r.ngoName} · {FMT(r.createdAt)}
                      {r.message ? ` · "${r.message}"` : ''}
                    </p>
                  </div>
                  <Badge
                    tone={r.status === 'completed' ? 'green' : r.status === 'pending' ? 'amber' : 'gray'}
                    className="capitalize"
                  >
                    {r.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* VERIFY / REJECT MODAL WITH REASON */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="card max-w-md w-full p-6 bg-white">
            <h3 className="font-serif text-xl font-semibold text-forest-900">
              {actionModal.targetStatus === 'verified'
                ? `Verify ${actionModal.user.organization}?`
                : actionModal.targetStatus === 'rejected'
                ? `Reject ${actionModal.user.organization}?`
                : `Move ${actionModal.user.organization} back to Pending?`}
            </h3>
            <p className="text-xs text-forest-500 mt-1">
              {actionModal.user.name} ({actionModal.user.role.toUpperCase()}) · {actionModal.user.email}
            </p>

            <div className="mt-4">
              <label className="label text-xs">
                {actionModal.targetStatus === 'rejected'
                  ? 'Reason for rejection (Required — saved in SQLite)'
                  : 'Admin verification note (Optional — saved in SQLite)'}
              </label>
              <textarea
                className="input min-h-[80px] text-sm"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder={
                  actionModal.targetStatus === 'rejected'
                    ? 'e.g. Invalid organization details or unreachable phone number'
                    : 'e.g. Verified NGO registration & phone call completed'
                }
              />
              {noteError && <p className="text-xs text-red-600 mt-1">{noteError}</p>}
            </div>

            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setActionModal(null)}
                disabled={submittingAction}
                className="btn-secondary text-sm"
              >
                Cancel
              </button>
              <button
                onClick={submitStatusChange}
                disabled={submittingAction}
                className={actionModal.targetStatus === 'rejected' ? 'btn-danger text-sm' : 'btn-primary text-sm'}
              >
                {submittingAction
                  ? 'Saving...'
                  : actionModal.targetStatus === 'rejected'
                  ? 'Confirm Reject'
                  : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FULL USER DETAILS / ACTIVITY DRAWER MODAL */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="card max-w-lg w-full p-6 bg-white max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-serif text-xl font-semibold text-forest-900">
                    {selectedUser.organization}
                  </h3>
                  <Badge tone={selectedUser.status === 'verified' ? 'green' : selectedUser.status === 'rejected' ? 'red' : 'amber'}>
                    {selectedUser.status}
                  </Badge>
                </div>
                <p className="text-xs text-forest-500 mt-0.5">
                  Account ID #{selectedUser.id} · Role: {selectedUser.role.toUpperCase()} · Joined {FMT(selectedUser.createdAt)}
                </p>
              </div>
              <button onClick={() => setSelectedUser(null)} className="text-forest-400 hover:text-forest-700">
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4 text-xs text-forest-700 bg-cream-50 p-3 rounded-xl border border-cream-200">
              <p className="flex items-center gap-1.5"><UsersIcon size={13} /> <strong>Contact:</strong> {selectedUser.name}</p>
              <p className="flex items-center gap-1.5"><Phone size={13} /> <strong>Phone:</strong> {selectedUser.phone}</p>
              <p className="flex items-center gap-1.5"><Mail size={13} /> <strong>Email:</strong> {selectedUser.email}</p>
              <p className="flex items-center gap-1.5"><MapPin size={13} /> <strong>Area:</strong> {selectedUser.area}</p>
            </div>

            {selectedUser.statusNote && (
              <div className="mt-3 text-xs p-3 rounded-xl border border-cream-200 bg-white">
                <strong>Admin decision note:</strong> {selectedUser.statusNote}
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 mt-4 text-center">
              <div className="p-2.5 rounded-xl bg-cream-50 border border-cream-200">
                <p className="text-lg font-serif font-semibold text-forest-900">{selectedUser.offersCount}</p>
                <p className="text-[11px] text-forest-500">Offers posted</p>
              </div>
              <div className="p-2.5 rounded-xl bg-cream-50 border border-cream-200">
                <p className="text-lg font-serif font-semibold text-forest-900">{selectedUser.requestsCount}</p>
                <p className="text-[11px] text-forest-500">Pickup requests</p>
              </div>
              <div className="p-2.5 rounded-xl bg-cream-50 border border-cream-200">
                <p className="text-lg font-serif font-semibold text-forest-900">{selectedUser.donationsCount}</p>
                <p className="text-[11px] text-forest-500">Completed pickups</p>
              </div>
            </div>

            {selectedUser.role === 'donor' && (
              <div className="mt-5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-forest-500 mb-2">
                  Food Offers by this Donor ({selectedUserOffers.length})
                </h4>
                {selectedUserOffers.length === 0 ? (
                  <p className="text-xs text-forest-400">No offers posted yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedUserOffers.map((o) => (
                      <div key={o.id} className="text-xs p-2 rounded-lg border border-cream-200 flex justify-between">
                        <span><strong>{o.title}</strong> ({o.quantity} {o.unit})</span>
                        <span className="capitalize text-forest-600">{o.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="mt-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-forest-500 mb-2">
                Related Pickup Requests ({selectedUserRequests.length})
              </h4>
              {selectedUserRequests.length === 0 ? (
                <p className="text-xs text-forest-400">No pickup requests yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedUserRequests.map((r) => (
                    <div key={r.id} className="text-xs p-2 rounded-lg border border-cream-200 flex justify-between">
                      <span>{r.ngoOrg} → {r.donorOrg} ({r.offerTitle})</span>
                      <span className="capitalize text-forest-600">{r.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <button onClick={() => setSelectedUser(null)} className="btn-primary text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

function StatCard({
  label,
  value,
  subLabel,
  icon: Icon,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: number;
  subLabel?: string;
  icon: typeof ShieldCheck;
  tone: 'forest' | 'amber' | 'red';
  active: boolean;
  onClick: () => void;
}) {
  const iconColor =
    tone === 'forest' ? 'text-forest-600' : tone === 'amber' ? 'text-amber-500' : 'text-red-500';
  return (
    <button
      type="button"
      onClick={onClick}
      className={`card p-4 text-left transition-all cursor-pointer ${
        active
          ? 'ring-2 ring-forest-600 border-forest-600 bg-forest-50/50 shadow-sm'
          : 'hover:border-forest-300 hover:bg-cream-50/60'
      }`}
    >
      <div className="flex items-center gap-1.5 mb-1">
        <Icon size={15} className={iconColor} />
        <span className="text-xs font-medium text-forest-600">{label}</span>
      </div>
      <p className="text-2xl font-serif font-semibold text-forest-900">{value}</p>
      {subLabel && <p className="text-[10px] text-forest-500 mt-0.5">{subLabel}</p>}
    </button>
  );
}