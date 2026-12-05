import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, useApp } from '@/lib/context';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import DashboardLayout from '@/components/DashboardLayout';
import DashboardStat from '@/components/DashboardStat';
import PickupTimeline from '@/components/PickupTimeline';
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
import { useI18n } from '@/lib/i18n';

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

interface AdminVolunteerRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  area: string;
  status: string;
  available: boolean;
  preferredDays: string[];
  timeSlots: string[];
  activeAssignments: number;
  completedDeliveries: number;
  totalServings: number;
}

interface AdminAssignmentRow {
  id: string;
  requestId: string;
  volunteerId: string;
  currentVolunteerId: string | null;
  status: 'active' | 'cancelled' | 'completed';
  pickupStatus: string;
  reason: string;
  offerTitle: string;
  category: string;
  quantity: number;
  unit: string;
  servings: number;
  donorArea: string;
  pickupDeadline: number | null;
  donorOrganization: string;
  ngoOrganization: string;
  volunteerName: string;
  assignedAt: number | null;
  cancelledAt: number | null;
  completedAt: number | null;
}

type ActiveTab = 'pending' | 'verified' | 'rejected' | 'all_users' | 'offers' | 'requests';

const FMT = (ts: number) =>
  ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recently';

export default function AdminDashboard() {
  const { user } = useApp();
  const { t } = useI18n();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [offers, setOffers] = useState<AdminOfferRow[]>([]);
  const [requests, setRequests] = useState<AdminRequestRow[]>([]);
  const [volunteerProfiles, setVolunteerProfiles] = useState<AdminVolunteerRow[]>([]);
  const [assignments, setAssignments] = useState<AdminAssignmentRow[]>([]);
  const [assignmentFilter, setAssignmentFilter] = useState<'all' | 'active' | 'cancelled' | 'completed'>('active');
  const [reassignVolunteerByRequest, setReassignVolunteerByRequest] = useState<Record<string, string>>({});
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [assignmentBusy, setAssignmentBusy] = useState<string | null>(null);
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
      const volunteerResponse = await apiFetch('/api/admin/volunteers');
      const volunteerData = await volunteerResponse.json();
      if (!volunteerResponse.ok || !volunteerData.ok) throw new Error(volunteerData.message || 'Could not load volunteer profiles.');
      setVolunteerProfiles(volunteerData.volunteers || []);
    } catch {
      setErrorMsg('Could not connect to backend server.');
    } finally {
      setLoading(false);
    }
  };

  const loadAssignments = useCallback(async () => {
    const response = await apiFetch(`/api/admin/assignments?status=${assignmentFilter}`);
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load pickup assignments.');
    setAssignments(data.assignments || []);
  }, [assignmentFilter]);

  useEffect(() => {
    if (user?.role === 'admin') {
      loadOverview();
    }
  }, [user?.id, user?.role]);

  useEffect(() => {
    if (user?.role !== 'admin') return;
    let active = true;
    loadAssignments()
      .then(() => { if (active) setErrorMsg(''); })
      .catch((cause: unknown) => {
        if (active) setErrorMsg(cause instanceof Error ? cause.message : 'Could not load pickup assignments.');
      });
    return () => { active = false; };
  }, [user?.id, user?.role, loadAssignments]);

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

  const reassignPickup = async (requestId: string) => {
    const volunteerId = reassignVolunteerByRequest[requestId];
    if (!volunteerId) {
      setErrorMsg(t('admin.selectVolunteer'));
      return;
    }
    setAssignmentBusy(requestId);
    setErrorMsg('');
    try {
      const response = await apiFetch(`/api/admin/requests/${requestId}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ volunteerId }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not reassign the pickup.');
      await loadOverview();
      await loadAssignments();
      setToast(t('admin.reassignmentSaved'));
    } catch (cause) {
      setErrorMsg(cause instanceof Error ? cause.message : 'Could not reassign the pickup.');
    } finally {
      setAssignmentBusy(null);
    }
  };

  const resolvePickup = async (requestId: string, action: 'cancel' | 'review') => {
    const note = (resolutionNotes[requestId] || '').trim();
    if (note.length < 3) {
      setErrorMsg(t('admin.resolutionNoteRequired'));
      return;
    }
    setAssignmentBusy(requestId);
    setErrorMsg('');
    try {
      const response = await apiFetch(`/api/admin/requests/${requestId}/resolve`, {
        method: 'PATCH',
        body: JSON.stringify({ action, note }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not update this pickup.');
      await loadOverview();
      await loadAssignments();
      setToast(action === 'cancel' ? t('admin.pickupCancelled') : t('admin.reviewRecorded'));
    } catch (cause) {
      setErrorMsg(cause instanceof Error ? cause.message : 'Could not update this pickup.');
    } finally {
      setAssignmentBusy(null);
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

  useEffect(() => {
    if (!actionModal && !selectedUser) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActionModal(null);
        setSelectedUser(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [actionModal, selectedUser]);

  if (!user) return null;

  return (
    <DashboardLayout
      title={t('admin.title')}
      subtitle={t('admin.subtitle')}
      roleLabel={t('roles.admin')}
      status={<Badge tone="green"><ShieldCheck size={12} /> {t('admin.administrator')}</Badge>}
      actions={
        <>
          <button onClick={exportReport} className="btn-secondary text-sm flex items-center gap-1.5">
            <Download size={14} /> {t('admin.export')}
          </button>
          <button onClick={loadOverview} className="btn-secondary text-sm flex items-center gap-1.5">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> {t('admin.refresh')}
          </button>
        </>
      }
      navItems={[
        { label: t('dashboard.overview'), href: '#admin-overview' },
        { label: t('admin.analytics'), href: '#admin-analytics' },
        { label: t('admin.recentActivity'), href: '#admin-activity' },
        { label: t('admin.volunteerManagement'), href: '#admin-volunteers' },
        { label: t('admin.users'), href: '#admin-users' },
      ]}
      toast={toast}
      onToastDismiss={dismissToast}
    >

      {errorMsg && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      <section id="admin-volunteers" className="mb-7 scroll-mt-24">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-semibold text-forest-950">{t('admin.volunteerManagement')}</h2>
            <p className="text-xs text-forest-500">{t('admin.volunteerManagementHelp')}</p>
          </div>
          <button type="button" className="btn-secondary text-sm" onClick={() => { setActiveTab('pending'); setRoleFilter('volunteer'); }}>
            {t('admin.reviewVolunteerAccounts')}
          </button>
        </div>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <DashboardStat label={t('admin.registeredVolunteers')} value={volunteerProfiles.length} detail={t('admin.volunteerNetwork')} icon={UsersIcon} loading={loading} />
          <DashboardStat label={t('admin.activeAssignments')} value={volunteerProfiles.reduce((total, volunteer) => total + volunteer.activeAssignments, 0)} detail={t('admin.ongoingPickups')} icon={ClipboardList} tone="orange" loading={loading} />
          <DashboardStat label={t('admin.completedVolunteerDeliveries')} value={volunteerProfiles.reduce((total, volunteer) => total + volunteer.completedDeliveries, 0)} detail={`${volunteerProfiles.reduce((total, volunteer) => total + volunteer.totalServings, 0)} ${t('admin.servings')}`} icon={HandHeart} tone="blue" loading={loading} />
        </div>
        <div className="mb-5 space-y-2">
          {volunteerProfiles.map((volunteer) => (
            <article key={volunteer.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <p className="font-semibold text-forest-900">{volunteer.name} <Badge tone={volunteer.status === 'verified' ? 'green' : volunteer.status === 'rejected' ? 'red' : 'amber'}>{volunteer.status}</Badge></p>
                <p className="text-xs text-forest-600">{volunteer.area} · {volunteer.email} · {volunteer.phone}</p>
                <p className="text-xs text-forest-500">{t('volunteer.preferredDays')}:                 {volunteer.preferredDays.map((day) => t(`volunteer.days.${day.toLowerCase()}`)).join(', ') || '—'} · {t('volunteer.timeSlots')}: {volunteer.timeSlots.map((slot) => t(`volunteer.slots.${slot}`)).join(', ') || '—'}</p>
              </div>
              <div className="text-xs text-forest-600">{volunteer.available ? t('admin.volunteerAvailable') : t('admin.volunteerUnavailable')} · {t('admin.completedVolunteerDeliveries')}: {volunteer.completedDeliveries} · {t('admin.servings')}: {volunteer.totalServings}</div>
            </article>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-serif text-lg font-semibold text-forest-900">{t('admin.assignmentMonitoring')}</h3>
          <label className="text-xs text-forest-700">{t('admin.assignmentStatus')}
            <select className="input mt-1 min-w-40" value={assignmentFilter} onChange={(event) => setAssignmentFilter(event.target.value as typeof assignmentFilter)}>
              <option value="active">{t('admin.activeAssignments')}</option>
              <option value="cancelled">{t('admin.cancelledAssignments')}</option>
              <option value="completed">{t('admin.completedVolunteerDeliveries')}</option>
              <option value="all">{t('admin.allAssignments')}</option>
            </select>
          </label>
        </div>
        {assignments.length === 0 ? (
          <EmptyState icon={<ClipboardList size={25} />} title={t('admin.noAssignments')} message={t('admin.noAssignmentsHelp')} />
        ) : (
          <div className="space-y-3">
            {assignments.map((assignment) => {
              const canReassign = !assignment.currentVolunteerId && ['approved', 'ready_for_pickup'].includes(assignment.pickupStatus);
              const canResolve = assignment.pickupStatus !== 'completed';
              const eligibleVolunteers = volunteerProfiles.filter((volunteer) => volunteer.status === 'verified' && volunteer.available);
              return (
                <article key={assignment.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h4 className="font-semibold text-forest-900">{assignment.offerTitle}</h4>
                      <p className="text-xs text-forest-600">{assignment.donorOrganization} → {assignment.ngoOrganization} · {assignment.quantity} {assignment.unit} · {assignment.servings} {t('admin.servings')}</p>
                      <p className="text-xs text-forest-500">{t('admin.assignedVolunteer')}: {assignment.volunteerName} · {assignment.donorArea} · {assignment.pickupDeadline ? new Date(assignment.pickupDeadline).toLocaleString() : '—'}</p>
                    </div>
                    <Badge tone={assignment.status === 'completed' ? 'green' : assignment.status === 'active' ? 'blue' : 'amber'}>{t(`admin.assignment.${assignment.status}`)}</Badge>
                  </div>
                  <p className="mt-2 text-sm text-forest-700">{t('admin.currentPickupStatus')}: {t(`dashboard.${assignment.pickupStatus.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase())}`)}</p>
                  {assignment.reason && <p className="mt-1 text-xs text-amber-800">{t('admin.assignmentNote')}: {assignment.reason}</p>}
                  {canReassign && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <label className="min-w-52 flex-1 text-xs text-forest-700">{t('admin.selectVolunteer')}
                        <select className="input mt-1" value={reassignVolunteerByRequest[assignment.requestId] || ''} onChange={(event) => setReassignVolunteerByRequest((current) => ({ ...current, [assignment.requestId]: event.target.value }))}>
                          <option value="">{t('admin.chooseVolunteer')}</option>
                          {eligibleVolunteers.map((volunteer) => <option key={volunteer.id} value={volunteer.id}>{volunteer.name} · {volunteer.area}</option>)}
                        </select>
                      </label>
                      <button type="button" disabled={assignmentBusy === assignment.requestId} onClick={() => reassignPickup(assignment.requestId)} className="btn-primary self-end text-sm">{t('admin.reassign')}</button>
                    </div>
                  )}
                  {canResolve && (
                    <div className="mt-3 space-y-2">
                      <label className="block text-xs text-forest-700">{t('admin.resolutionNote')}
                        <input className="input mt-1" maxLength={1000} value={resolutionNotes[assignment.requestId] || ''} onChange={(event) => setResolutionNotes((current) => ({ ...current, [assignment.requestId]: event.target.value }))} />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={assignmentBusy === assignment.requestId} onClick={() => resolvePickup(assignment.requestId, 'review')} className="btn-secondary text-sm">{t('admin.reviewPickup')}</button>
                        {!['completed', 'cancelled'].includes(assignment.pickupStatus) && (
                          <button type="button" disabled={assignmentBusy === assignment.requestId} onClick={() => resolvePickup(assignment.requestId, 'cancel')} className="btn-danger text-sm">{t('admin.cancelPickup')}</button>
                        )}
                      </div>
                    </div>
                  )}
                  <PickupTimeline requestId={assignment.requestId} />
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section id="admin-overview" className="mb-6 scroll-mt-24">
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          <DashboardStat label={t('admin.totalUsers')} value={users.length} detail={t('admin.registeredAccounts')} icon={UsersIcon} loading={loading} />
          <DashboardStat label={t('admin.donors')} value={donorCount} detail={t('admin.donorAccounts')} icon={HandHeart} tone="orange" loading={loading} />
          <DashboardStat label={t('admin.ngos')} value={ngoCount} detail={t('admin.organizations')} icon={Building2} tone="blue" loading={loading} />
          <DashboardStat label={t('admin.volunteers')} value={volunteerCount} detail={t('admin.volunteerNetwork')} icon={UsersIcon} tone="orange" loading={loading} />
          <DashboardStat label={t('admin.pending')} value={pendingUsers.length} detail={t('admin.awaitingReview')} icon={ShieldCheck} tone="orange" loading={loading} />
          <DashboardStat label={t('admin.donations')} value={recordsCount} detail={t('admin.confirmedRecords')} icon={HandHeart} tone="blue" loading={loading} />
          <DashboardStat label={t('admin.pickups')} value={requests.filter((request) => request.status === 'completed').length} detail={t('admin.verifiedHandovers')} icon={Check} loading={loading} />
          <DashboardStat label={t('admin.offers')} value={offers.length} detail={t('admin.listedOffers')} icon={Package} loading={loading} />
        </div>
      </section>

      <section id="admin-users" className="mb-6 scroll-mt-24 rounded-2xl border border-cream-200 bg-white p-4 shadow-soft" aria-label={t('admin.shortcuts')}>
        <div className="mb-3">
          <h2 className="font-serif text-lg font-semibold text-forest-900">{t('admin.shortcuts')}</h2>
          <p className="text-xs text-forest-500">{t('admin.shortcutsHelp')}</p>
        </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <StatCard
          label={t('admin.pendingAccounts')}
          value={pendingUsers.length}
          icon={UsersIcon}
          tone="amber"
          active={activeTab === 'pending'}
          onClick={() => setActiveTab('pending')}
        />
        <StatCard
          label={t('admin.verifiedAccounts')}
          value={verifiedUsers.length}
          icon={ShieldCheck}
          tone="forest"
          active={activeTab === 'verified'}
          onClick={() => setActiveTab('verified')}
        />
        <StatCard
          label={t('admin.rejectedAccounts')}
          value={rejectedUsers.length}
          icon={XCircle}
          tone="red"
          active={activeTab === 'rejected'}
          onClick={() => setActiveTab('rejected')}
        />
        <StatCard
          label={t('admin.allRegistered')}
          value={users.length}
          icon={Building2}
          tone="forest"
          active={activeTab === 'all_users'}
          onClick={() => { setActiveTab('all_users'); setRoleFilter('all'); }}
        />
        <StatCard
          label={t('admin.offers')}
          value={offers.length}
          icon={Package}
          tone="forest"
          active={activeTab === 'offers'}
          onClick={() => setActiveTab('offers')}
        />
        <StatCard
          label={t('admin.pickupRequests')}
          value={requests.length}
          subLabel={`${recordsCount} ${t('admin.completed')}`}
          icon={ClipboardList}
          tone="amber"
          active={activeTab === 'requests'}
          onClick={() => setActiveTab('requests')}
        />
        <StatCard label={t('roles.donor')} value={donorCount} icon={HandHeart} tone="forest" active={activeTab === 'all_users' && roleFilter === 'donor'} onClick={() => { setActiveTab('all_users'); setRoleFilter('donor'); }} />
        <StatCard label={t('roles.ngo')} value={ngoCount} icon={Building2} tone="amber" active={activeTab === 'all_users' && roleFilter === 'ngo'} onClick={() => { setActiveTab('all_users'); setRoleFilter('ngo'); }} />
        <StatCard label={t('roles.volunteer')} value={volunteerCount} icon={UsersIcon} tone="forest" active={activeTab === 'all_users' && roleFilter === 'volunteer'} onClick={() => { setActiveTab('all_users'); setRoleFilter('volunteer'); }} />
      </div>
      </section>

      <section id="admin-analytics" className="mb-6 scroll-mt-24">
      <div className="mb-4">
        <h2 className="font-serif text-xl font-semibold text-forest-950">{t('admin.analyticsTitle')}</h2>
        <p className="text-xs text-forest-500">{t('admin.analyticsHelp')}</p>
      </div>
      <section className="grid gap-4 mb-6 xl:grid-cols-2" aria-label="Donation and registration analytics">
        <div className="card p-4">
          <h3 className="font-serif font-semibold text-forest-900">{t('admin.monthly')}</h3>
          {analytics.monthly.length === 0 ? (
            <p className="mt-3 text-xs text-forest-500">{t('admin.monthlyEmpty')}</p>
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
          <h3 className="font-serif font-semibold text-forest-900">{t('admin.categories')}</h3>
          {analytics.categories.length === 0 ? (
            <p className="mt-3 text-xs text-forest-500">{t('admin.categoryEmpty')}</p>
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
          <p className="mt-3 text-[11px] text-forest-500">{t('admin.recordsNote')}</p>
        </div>
        <div className="card p-4 xl:col-span-2">
          <h3 className="font-serif font-semibold text-forest-900">{t('admin.registration')}</h3>
          <p className="text-xs text-forest-500">{t('admin.registrationHelp')}</p>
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
        <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">{t('admin.recentActivity')}</h2>
        {loading ? (
          <div className="space-y-2">{[1, 2, 3].map((item) => <div key={item} className="h-16 animate-pulse rounded-xl bg-white" />)}</div>
        ) : recentActivity.length === 0 ? (
          <EmptyState icon={<ClipboardList size={25} />} title={t('admin.activityEmpty')} message={t('admin.activityHelp')} />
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
              {activeTab === 'all_users' ? t('admin.allUsers') : `${activeTab === 'pending' ? t('admin.pendingAccounts') : activeTab === 'verified' ? t('admin.verifiedAccounts') : t('admin.rejectedAccounts')} ${t('admin.accounts')}`} ({displayedUsers.length})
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
                    {r === 'all' ? t('admin.allRoles') : r === 'donor' ? t('roles.donor') : r === 'ngo' ? t('roles.ngo') : t('roles.volunteer')}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-2.5 text-forest-400" />
                <input
                  className="input pl-8 py-1.5 text-xs w-52"
                  placeholder={t('admin.search')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          </div>

          {loading ? (
            <div className="card p-6 text-sm text-forest-500">{t('admin.loading')}</div>
          ) : displayedUsers.length === 0 ? (
            <EmptyState
              icon={<Check size={26} />}
              title={t('admin.noAccounts')}
              message={t('admin.adjust')}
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
                          {u.status === 'verified' ? t('admin.statusVerified') : u.status === 'rejected' ? t('admin.statusRejected') : t('admin.statusPending')}
                        </Badge>
                      </div>
                      <p className="text-xs text-forest-600 mt-0.5">
                        {t('admin.contact')}: {u.name} · {t('admin.email')}: {u.email} · {t('admin.phone')}: {u.phone} · {t('admin.area')}: {u.area} · {t('admin.joined')} {FMT(u.createdAt)}
                      </p>

                      {/* Activity counters per account */}
                      <div className="flex flex-wrap gap-3 mt-2 text-xs text-forest-700">
                        {u.role === 'donor' ? (
                          <span className="bg-cream-100 px-2 py-0.5 rounded-md">
                            {t('admin.offersPosted')}: <strong>{u.offersCount}</strong>
                          </span>
                        ) : (
                          <span className="bg-cream-100 px-2 py-0.5 rounded-md">
                            {t('admin.requestsSent')}: <strong>{u.requestsCount}</strong>
                          </span>
                        )}
                        <span className="bg-cream-100 px-2 py-0.5 rounded-md">
                          {t('admin.completedDonations')}: <strong>{u.donationsCount}</strong>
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
                          <strong>{u.status === 'rejected' ? t('admin.rejectionReason') : t('admin.adminNote')}</strong> {u.statusNote}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setSelectedUser(u)}
                      className="btn-secondary text-xs flex items-center gap-1"
                    >
                      <Eye size={13} /> {t('admin.fullDetails')}
                    </button>

                    {u.status !== 'verified' && (
                      <button
                        onClick={() => openActionModal(u, 'verified')}
                        className="btn-primary text-xs flex items-center gap-1"
                      >
                        <Check size={13} /> {u.status === 'rejected' ? t('admin.approveNow') : t('admin.verify')}
                      </button>
                    )}

                    {u.status !== 'rejected' && (
                      <button
                        onClick={() => openActionModal(u, 'rejected')}
                        className="btn-danger text-xs flex items-center gap-1"
                      >
                        <X size={13} /> {t('admin.reject')}
                      </button>
                    )}

                    {u.status !== 'pending' && (
                      <button
                        onClick={() => openActionModal(u, 'pending')}
                        className="btn-secondary text-xs flex items-center gap-1"
                        title={t('admin.moveToPending')}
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
            {t('admin.offersTitle')} ({offers.length})
          </h2>
          {offers.length === 0 ? (
            <EmptyState
              icon={<Package size={26} />}
              title={t('admin.noOffers')}
              message={t('admin.offersEmptyHelp')}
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
                        {t('admin.postedBy')} <strong>{o.donorOrg}</strong> ({o.donorName}) · {o.area} · {o.quantity} {o.unit} ·{' '}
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
            {t('admin.requestsTitle')} ({requests.length})
          </h2>
          {requests.length === 0 ? (
            <EmptyState
              icon={<ClipboardList size={26} />}
              title={t('admin.noRequests')}
              message={t('admin.requestHelp')}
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
                      {t('admin.requestedBy')} {r.ngoName} · {FMT(r.createdAt)}
                      {r.message ? ` · "${r.message}"` : ''}
                    </p>
                  </div>
                  <Badge
                    tone={r.status === 'completed' ? 'green' : r.status === 'pending' ? 'amber' : ['approved', 'volunteer_assigned', 'ready_for_pickup', 'heading_to_pickup', 'arrived_at_donor', 'picked_up', 'in_transit', 'arrived_at_ngo'].includes(r.status) ? 'blue' : 'gray'}
                    className="capitalize"
                  >
                    {t(`dashboard.${r.status.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase())}`)}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* VERIFY / REJECT MODAL WITH REASON */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="admin-action-title">
          <div className="card max-w-md w-full p-6 bg-white">
            <h3 id="admin-action-title" className="font-serif text-xl font-semibold text-forest-900">
              {actionModal.targetStatus === 'verified'
                ? t('admin.verifyTitle', { organization: actionModal.user.organization })
                : actionModal.targetStatus === 'rejected'
                ? t('admin.rejectTitle', { organization: actionModal.user.organization })
                : t('admin.restoreTitle', { organization: actionModal.user.organization })}
            </h3>
            <p className="text-xs text-forest-500 mt-1">
              {actionModal.user.name} ({actionModal.user.role.toUpperCase()}) · {actionModal.user.email}
            </p>

            <div className="mt-4">
              <label className="label text-xs">
                {actionModal.targetStatus === 'rejected' ? t('admin.rejectionRequired') : t('admin.optionalNote')}
              </label>
              <textarea
                className="input min-h-[80px] text-sm"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder={
                  actionModal.targetStatus === 'rejected'
                    ? t('admin.rejectionPlaceholder')
                    : t('admin.verificationPlaceholder')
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
                {t('admin.cancel')}
              </button>
              <button
                onClick={submitStatusChange}
                disabled={submittingAction}
                className={actionModal.targetStatus === 'rejected' ? 'btn-danger text-sm' : 'btn-primary text-sm'}
              >
                {submittingAction
                  ? t('admin.savingAction')
                  : actionModal.targetStatus === 'rejected'
                  ? t('admin.confirmReject')
                  : t('admin.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FULL USER DETAILS / ACTIVITY DRAWER MODAL */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="admin-user-title">
          <div className="card max-w-lg w-full p-6 bg-white max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 id="admin-user-title" className="font-serif text-xl font-semibold text-forest-900">
                    {selectedUser.organization}
                  </h3>
                  <Badge tone={selectedUser.status === 'verified' ? 'green' : selectedUser.status === 'rejected' ? 'red' : 'amber'}>
                    {selectedUser.status}
                  </Badge>
                </div>
                <p className="text-xs text-forest-500 mt-0.5">
                  {t('admin.accountId')} #{selectedUser.id} · {t('admin.role')}: {t(`roles.${selectedUser.role}`)} · {t('admin.joined')} {FMT(selectedUser.createdAt)}
                </p>
              </div>
              <button onClick={() => setSelectedUser(null)} className="text-forest-400 hover:text-forest-700" aria-label={t('admin.close')}>
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4 text-xs text-forest-700 bg-cream-50 p-3 rounded-xl border border-cream-200">
              <p className="flex items-center gap-1.5"><UsersIcon size={13} /> <strong>{t('admin.contact')}:</strong> {selectedUser.name}</p>
              <p className="flex items-center gap-1.5"><Phone size={13} /> <strong>{t('admin.phone')}:</strong> {selectedUser.phone}</p>
              <p className="flex items-center gap-1.5"><Mail size={13} /> <strong>{t('admin.email')}:</strong> {selectedUser.email}</p>
              <p className="flex items-center gap-1.5"><MapPin size={13} /> <strong>{t('admin.area')}:</strong> {selectedUser.area}</p>
            </div>

            {selectedUser.statusNote && (
              <div className="mt-3 text-xs p-3 rounded-xl border border-cream-200 bg-white">
                <strong>{t('admin.decisionNote')}</strong> {selectedUser.statusNote}
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 mt-4 text-center">
              <div className="p-2.5 rounded-xl bg-cream-50 border border-cream-200">
                <p className="text-lg font-serif font-semibold text-forest-900">{selectedUser.offersCount}</p>
                <p className="text-[11px] text-forest-500">{t('admin.offersPosted')}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-cream-50 border border-cream-200">
                <p className="text-lg font-serif font-semibold text-forest-900">{selectedUser.requestsCount}</p>
                <p className="text-[11px] text-forest-500">{t('admin.pickupRequests')}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-cream-50 border border-cream-200">
                <p className="text-lg font-serif font-semibold text-forest-900">{selectedUser.donationsCount}</p>
                <p className="text-[11px] text-forest-500">{t('admin.pickups')}</p>
              </div>
            </div>

            {selectedUser.role === 'donor' && (
              <div className="mt-5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-forest-500 mb-2">
                  {t('admin.offersByDonor')} ({selectedUserOffers.length})
                </h4>
                {selectedUserOffers.length === 0 ? (
                  <p className="text-xs text-forest-400">{t('admin.noOffers')}</p>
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
                {t('admin.relatedRequests')} ({selectedUserRequests.length})
              </h4>
              {selectedUserRequests.length === 0 ? (
                <p className="text-xs text-forest-400">{t('admin.noRequests')}</p>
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
                {t('admin.close')}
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