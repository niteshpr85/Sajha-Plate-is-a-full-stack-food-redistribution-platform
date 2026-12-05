import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, useApp } from '@/lib/context';
import { AREAS, CATEGORIES, UNITS, coordForArea, distanceKm, offerStatusFor } from '@/lib/store';
import { matchScore } from '@/lib/service';
import type { FoodNeed, FoodOffer, PickupRequest } from '@/lib/types';
import Modal from '@/components/Modal';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import OfferCard from '@/components/OfferCard';
import ConfirmDialog from '@/components/ConfirmDialog';
import Certificate from '@/components/Certificate';
import LiveMap from '@/components/LiveMap';
import PickupTimeline from '@/components/PickupTimeline';
import DashboardLayout from '@/components/DashboardLayout';
import DashboardStat from '@/components/DashboardStat';
import { useI18n } from '@/lib/i18n';
import {
  Search,
  Map as MapIcon,
  List,
  Plus,
  HeartHandshake,
  ShieldCheck,
  KeyRound,
  Camera,
  Check,
  X,
  Ban,
  Sparkles,
  Award,
  HandHeart,
  Navigation,
  ExternalLink,
  Heart,
  MapPin,
  Package,
  ClipboardList,
  Utensils,
  Clock3,
} from 'lucide-react';

interface PickupInvitation {
  id: string;
  offerId: string;
  offerTitle: string;
  category: string;
  quantity: number | null;
  unit: string;
  servings: number | null;
  area: string;
  pickupDeadline: number | null;
  donorName: string;
  donorOrganization: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired';
  message: string;
  createdAt: number | null;
}

const FMT = (ts: number) =>
  new Date(ts).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

const toLocalInput = (ts: number) => {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function NgoDashboard() {
  const { user, refreshMe } = useApp();
  const { language, t } = useI18n();
  const [offers, setOffers] = useState<FoodOffer[]>([]);
  const [needs, setNeeds] = useState<FoodNeed[]>([]);
  const [requests, setRequests] = useState<PickupRequest[]>([]);
  const [deliveryCodes, setDeliveryCodes] = useState<Record<string, string>>({});
  const [deliveryCodeBusy, setDeliveryCodeBusy] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<PickupInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const dismissToast = useCallback(() => setToast(''), []);
  const [invitationError, setInvitationError] = useState('');
  const [respondingInvitationId, setRespondingInvitationId] = useState<string | null>(null);
  const [forecast, setForecast] = useState<{
    forecastMonth: string;
    historyAvailable: boolean;
    notice: string;
    predictions: { category: string; unit: string; estimatedQuantity: number; historyMonths: number; confidence: string }[];
  } | null>(null);

  const [view, setView] = useState<'list' | 'map'>('map');
  const [ngoCoords, setNgoCoords] = useState<{ lat: number; lng: number }>(() =>
    coordForArea(user?.area ?? AREAS[0].name)
  );
  const [locating, setLocating] = useState(false);

  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [area, setArea] = useState('');
  const [sort, setSort] = useState<'distance' | 'match' | 'deadline' | 'recent'>('distance');

  const [selectedOffer, setSelectedOffer] = useState<FoodOffer | null>(null);
  const [showNeedForm, setShowNeedForm] = useState(false);
  const [handoverReq, setHandoverReq] = useState<PickupRequest | null>(null);
  const [certReq, setCertReq] = useState<PickupRequest | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; label: string } | null>(null);

  const [requestMsg, setRequestMsg] = useState('');
  const [reqErr, setReqErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [needForm, setNeedForm] = useState({
    category: CATEGORIES[0],
    minQty: 5,
    maxQty: 25,
    unit: UNITS[0],
    neededBy: Date.now() + 24 * 3600_000,
    area: AREAS.some((a) => a.name === user?.area) ? user!.area : AREAS[0].name,
    notes: '',
  });
  const [needErr, setNeedErr] = useState('');

  const [handover, setHandover] = useState({
    code: '',
    qty: 0,
    unit: 'kg',
    greeting: language === 'hi'
      ? 'सुरक्षित बचा हुआ खाना साझा करने के लिए धन्यवाद। आपकी मदद से आज ज़रूरतमंदों तक खाना पहुँचा।'
      : 'Thank you for sharing safe surplus food. Your kindness helped people receive a meal today.',
    notes: '',
    photo: undefined as string | undefined,
  });
  const [hoErr, setHoErr] = useState('');

  const loadNgoData = useCallback(async () => {
    try {
      setLoading(true);
      await refreshMe();
      const [offRes, needRes, reqRes, predictionRes, invitationRes] = await Promise.all([
        apiFetch('/api/offers'),
        apiFetch('/api/needs'),
        apiFetch('/api/requests'),
        apiFetch('/api/needs/predictions'),
        apiFetch('/api/matching/invitations'),
      ]);
      const offData = await offRes.json();
      const needData = await needRes.json();
      const reqData = await reqRes.json();
      const predictionData = await predictionRes.json();
      const invitationData = await invitationRes.json();

      if (offData.ok) {
        const mapped: FoodOffer[] = (offData.offers || []).map((o: FoodOffer) => {
          const fallback = coordForArea(o.area);
          return {
            ...o,
            lat: o.lat ?? fallback.lat,
            lng: o.lng ?? fallback.lng,
          };
        });
        setOffers(mapped);
      }
      if (needData.ok) setNeeds(needData.needs || []);
      if (reqData.ok) setRequests(reqData.requests || []);
      if (predictionData.ok) setForecast(predictionData);
      if (invitationData.ok) setInvitations(invitationData.invitations || []);
    } finally {
      setLoading(false);
    }
  }, [refreshMe]);

  useEffect(() => {
    if (user?.id) {
      setNgoCoords(coordForArea(user.area));
      loadNgoData();
    }
  }, [user?.id, user?.role, user?.area, loadNgoData]);

  const detectMyLocation = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setNgoCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setLocating(false);
      },
      () => setLocating(false)
    );
  };

  const isVerified = user?.status === 'verified';

  const myNeeds = useMemo(() => needs.filter((n) => n.ngoId === user?.id), [needs, user?.id]);
  const myOpenNeed = myNeeds.find((n) => n.status === 'open');

  const availableOffers = useMemo(() => {
    let list = offers.filter((o) => {
      const s = offerStatusFor(o);
      return s === 'available' || s === 'matched';
    });
    if (q.trim()) {
      const t = q.toLowerCase();
      list = list.filter(
        (o) =>
          o.title.toLowerCase().includes(t) ||
          o.donorOrg.toLowerCase().includes(t) ||
          o.area.toLowerCase().includes(t)
      );
    }
    if (cat) list = list.filter((o) => o.category === cat);
    if (area) list = list.filter((o) => o.area === area);

    if (sort === 'distance') {
      list = [...list].sort((a, b) => distanceKm(ngoCoords, a) - distanceKm(ngoCoords, b));
    } else if (sort === 'deadline') {
      list = [...list].sort((a, b) => a.pickupDeadline - b.pickupDeadline);
    } else if (sort === 'recent') {
      list = [...list].sort((a, b) => b.createdAt - a.createdAt);
    } else if (myOpenNeed && user) {
      list = [...list].sort(
        (a, b) => matchScore(b, myOpenNeed, user).score - matchScore(a, myOpenNeed, user).score
      );
    }
    return list;
  }, [offers, q, cat, area, sort, ngoCoords, myOpenNeed, user]);

  const openOffers = useMemo(
    () => offers.filter((offer) => ['available', 'matched'].includes(offerStatusFor(offer))),
    [offers]
  );
  const nearbyOffers = useMemo(
    () => openOffers.filter((offer) => distanceKm(ngoCoords, offer) <= 10),
    [openOffers, ngoCoords]
  );
  const recommendedOffers = useMemo(
    () => [...openOffers].sort((a, b) => {
      if (!myOpenNeed || !user) return distanceKm(ngoCoords, a) - distanceKm(ngoCoords, b);
      return matchScore(b, myOpenNeed, user).score - matchScore(a, myOpenNeed, user).score;
    }).slice(0, 5),
    [openOffers, myOpenNeed, user, ngoCoords]
  );
  const activeRequests = useMemo(
    () => requests.filter((request) => !['completed', 'declined', 'cancelled'].includes(request.status)),
    [requests]
  );
  const pendingInvitations = useMemo(
    () => invitations.filter((invitation) => invitation.status === 'pending'),
    [invitations]
  );
  const completedRequests = useMemo(
    () => requests.filter((request) => request.status === 'completed'),
    [requests]
  );
  const categoryTotals = useMemo(() => {
    const counts = new Map<string, number>();
    openOffers.forEach((offer) => counts.set(offer.category, (counts.get(offer.category) || 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [openOffers]);
  const recentActivity = useMemo(
    () => [...requests].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5),
    [requests]
  );

  const mapPins = useMemo(() => {
    const donorPins = availableOffers.map((o) => ({
      id: o.id,
      lat: o.lat,
      lng: o.lng,
      title: o.title,
      subtitle: `${o.donorOrg} · ${o.quantity} ${o.unit} (~${o.servings} meals)`,
      badge: `${distanceKm(ngoCoords, o)} km away · Click to request`,
      tone: 'donor' as const,
    }));
    return [
      {
        id: 'ngo_self',
        lat: ngoCoords.lat,
        lng: ngoCoords.lng,
        title: `${user?.organization ?? 'Your NGO'} (Your NGO)`,
        subtitle: user?.area ?? AREAS[0].name,
        badge: 'Your reference location',
        tone: 'ngo' as const,
      },
      ...donorPins,
    ];
  }, [availableOffers, ngoCoords, user]);

  if (!user) return null;

  const submitNeed = async (e: React.FormEvent) => {
    e.preventDefault();
    setNeedErr('');
    if (!isVerified) {
      setNeedErr('Your account is pending admin verification.');
      return;
    }
    if (needForm.minQty <= 0 || needForm.maxQty < needForm.minQty) {
      setNeedErr('Please check minimum and maximum quantity.');
      return;
    }
    const res = await apiFetch('/api/needs', {
      method: 'POST',
      body: JSON.stringify(needForm),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setNeedErr(data.message || 'Could not publish food need.');
      return;
    }
    setShowNeedForm(false);
    await loadNgoData();
    setToast('Food requirement published.');
  };

  const submitRequest = async () => {
    if (!selectedOffer) return;
    setReqErr('');
    if (!isVerified) {
      setReqErr('Your account is pending admin verification.');
      return;
    }
    try {
      setSubmitting(true);
      const res = await apiFetch('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          offerId: selectedOffer.id,
          message: requestMsg.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setReqErr(data.message || 'Could not submit pickup request.');
        return;
      }
      setSelectedOffer(null);
      setRequestMsg('');
      await loadNgoData();
      setToast('Pickup request sent to the donor.');
    } finally {
      setSubmitting(false);
    }
  };

  const respondToInvitation = async (invitation: PickupInvitation, action: 'accept' | 'decline') => {
    setInvitationError('');
    setRespondingInvitationId(invitation.id);
    try {
      const response = await apiFetch(`/api/matching/invitations/${invitation.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not respond to pickup invitation.');
      await loadNgoData();
      setToast(data.message || (action === 'accept' ? 'Invitation accepted.' : 'Invitation declined.'));
    } catch (cause) {
      setInvitationError(cause instanceof Error ? cause.message : 'Could not respond to pickup invitation.');
    } finally {
      setRespondingInvitationId(null);
    }
  };

  const submitHandoverFn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverReq) return;
    setHoErr('');
    if (!handover.code.trim()) {
      setHoErr('Please enter the pickup verification code shared by the donor.');
      return;
    }
    if (handover.qty <= 0) {
      setHoErr('Please enter the actual quantity collected.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await apiFetch(`/api/requests/${handoverReq.id}/handover`, {
        method: 'PATCH',
        body: JSON.stringify(handover),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setHoErr(data.message || 'Failed to submit handover.');
        return;
      }
      setHandoverReq(null);
      setHandover({
        code: '',
        qty: 0,
        unit: 'kg',
        greeting: language === 'hi'
          ? 'सुरक्षित बचा हुआ खाना साझा करने के लिए धन्यवाद। आपकी मदद से आज ज़रूरतमंदों तक खाना पहुँचा।'
          : 'Thank you for sharing safe surplus food. Your kindness helped people receive a meal today.',
        notes: '',
        photo: undefined,
      });
      await loadNgoData();
      setToast('Pickup handover details submitted.');
    } finally {
      setSubmitting(false);
    }
  };

  const issueDeliveryCode = async (requestId: string) => {
    setDeliveryCodeBusy(requestId);
    setHoErr('');
    try {
      const response = await apiFetch(`/api/requests/${requestId}/delivery-code`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not generate the delivery code.');
      setDeliveryCodes((current) => ({ ...current, [requestId]: data.code }));
    } catch (cause) {
      setHoErr(cause instanceof Error ? cause.message : 'Could not generate the delivery code.');
    } finally {
      setDeliveryCodeBusy(null);
    }
  };

  const onPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type) || f.size > 5 * 1024 * 1024) {
      setHoErr('Choose a JPEG, PNG, or WebP image smaller than 5 MB.');
      e.target.value = '';
      return;
    }
    const r = new FileReader();
    r.onload = () => setHandover((h) => ({ ...h, photo: r.result as string }));
    r.readAsDataURL(f);
  };

  const doCancel = async () => {
    if (!confirm) return;
    await apiFetch(`/api/requests/${confirm.id}/cancel`, { method: 'PATCH' });
    setConfirm(null);
    await loadNgoData();
    setToast('Pickup request cancelled.');
  };

  return (
    <DashboardLayout
      title={t('dashboard.ngoTitle')}
      subtitle={t('dashboard.ngoSubtitle')}
      roleLabel={t('dashboard.ngo')}
      status={<Badge tone={isVerified ? 'green' : 'amber'}><ShieldCheck size={12} /> {isVerified ? 'Verified NGO' : 'Pending verification'}</Badge>}
      actions={
        <>
          <button onClick={detectMyLocation} disabled={locating} className="btn-secondary text-sm"><Navigation size={14} /> {locating ? t('dashboard.detecting') : t('dashboard.useGps')}</button>
          <button onClick={() => document.getElementById('ngo-offers')?.scrollIntoView({ behavior: 'smooth' })} className="btn-primary text-sm"><Search size={15} /> {t('dashboard.browse')}</button>
          <button onClick={() => setShowNeedForm(true)} disabled={!isVerified} className="btn-accent text-sm"><Plus size={16} /> {t('dashboard.postNeed')}</button>
        </>
      }
      navItems={[
        { label: t('dashboard.overview'), href: '#ngo-overview' },
        { label: t('dashboard.invitations'), href: '#ngo-invitations' },
        { label: t('dashboard.requirements'), href: '#ngo-needs' },
        { label: t('dashboard.browse'), href: '#ngo-offers' },
        { label: t('dashboard.pickupRequests'), href: '#ngo-requests' },
        { label: t('dashboard.activity'), href: '#ngo-activity' },
      ]}
      toast={toast}
      onToastDismiss={dismissToast}
    >

      {!isVerified && (
        <div className="card p-4 mb-6 bg-amber-400/10 border-amber-400/30 flex items-start gap-3">
          <ShieldCheck size={18} className="text-amber-600 mt-0.5 shrink-0" />
          <p className="text-sm text-forest-700">
            {t('dashboard.ngoVerification')}
          </p>
        </div>
      )}

      <section id="ngo-overview" className="mb-7 scroll-mt-24">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
          <DashboardStat label={t('dashboard.ngoOverview')} value={openOffers.length} detail={t('dashboard.openListings')} icon={Package} loading={loading} />
          <DashboardStat label={t('dashboard.nearby')} value={nearbyOffers.length} detail={t('dashboard.withinDistance')} icon={MapPin} tone="orange" loading={loading} />
          <DashboardStat label={t('dashboard.recommended')} value={recommendedOffers.length} detail={myOpenNeed ? `${myOpenNeed.category} ${t('dashboard.recommended')}` : t('dashboard.openListings')} icon={Sparkles} tone="blue" loading={loading} />
          <DashboardStat label={t('dashboard.activePickups')} value={activeRequests.length} detail={t('dashboard.progress')} icon={ClipboardList} tone="orange" loading={loading} />
          <DashboardStat label={t('dashboard.completePickups')} value={completedRequests.length} detail={t('dashboard.confirmedHandovers')} icon={Check} loading={loading} />
        </div>
        {categoryTotals.length > 0 && (
          <div className="mt-4 rounded-2xl border border-cream-200 bg-white p-5 shadow-soft">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-lg font-semibold text-forest-900">{t('dashboard.categories')}</h2>
                <p className="text-xs text-forest-500">{t('dashboard.categoriesDetail')}</p>
              </div>
              <Utensils size={18} className="text-forest-500" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {categoryTotals.map(([category, count]) => (
                <div key={category} className="rounded-xl bg-cream-50 p-3">
                  <div className="mb-2 flex justify-between gap-2 text-xs"><span className="truncate font-medium text-forest-700">{category}</span><span className="font-semibold text-forest-900">{count}</span></div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-cream-200"><div className="h-full rounded-full bg-forest-500" style={{ width: `${Math.max(8, (count / Math.max(categoryTotals[0][1], 1)) * 100)}%` }} /></div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section id="ngo-invitations" className="mb-7 scroll-mt-24">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="font-serif text-lg font-semibold text-forest-900">{t('dashboard.invitations')}</h2>
          {pendingInvitations.length > 0 && <Badge tone="amber">{pendingInvitations.length} pending</Badge>}
          <p className="text-xs text-forest-600">{t('dashboard.invitationHelp')}</p>
        </div>
        {invitationError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{invitationError}</p>}
        {invitations.length === 0 ? (
          <EmptyState icon={<HeartHandshake size={24} />} title={t('dashboard.noInvitations')} message={t('dashboard.noInvitationsMessage')} />
        ) : (
          <div className="space-y-3">
            {invitations.map((invitation) => (
              <article key={invitation.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-forest-900">{invitation.offerTitle}</h3>
                    <p className="mt-1 text-xs text-forest-500">{invitation.donorOrganization} · {invitation.donorName}</p>
                    <p className="mt-2 text-sm text-forest-700">{invitation.category} · {invitation.quantity ?? 'Quantity unavailable'} {invitation.unit} · {invitation.servings ?? 'Servings unavailable'} servings</p>
                    <p className="mt-1 text-xs text-forest-500">{invitation.area || 'Area unavailable'}{invitation.pickupDeadline ? ` · Pickup by ${FMT(invitation.pickupDeadline)}` : ''}</p>
                    {invitation.message && <p className="mt-2 rounded-lg bg-cream-50 p-2 text-xs text-forest-600">{invitation.message}</p>}
                  </div>
                  <Badge tone={invitation.status === 'pending' ? 'amber' : invitation.status === 'accepted' ? 'green' : 'gray'} className="capitalize">{invitation.status}</Badge>
                </div>
                {invitation.status === 'pending' ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => respondToInvitation(invitation, 'accept')}
                      disabled={!isVerified || respondingInvitationId !== null}
                      className="btn-primary text-xs disabled:opacity-60"
                    >
                      <Check size={13} /> {respondingInvitationId === invitation.id ? 'Accepting...' : 'Accept & request pickup'}
                    </button>
                    <button
                      type="button"
                      onClick={() => respondToInvitation(invitation, 'decline')}
                      disabled={!isVerified || respondingInvitationId !== null}
                      className="btn-danger text-xs disabled:opacity-60"
                    >
                      <X size={13} /> Decline
                    </button>
                  </div>
                ) : invitation.status === 'accepted' ? (
                  <p className="mt-3 text-xs font-medium text-forest-700">{t('dashboard.invitationSent')}</p>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* My needs */}
      <section id="ngo-needs" className="mb-7 scroll-mt-24">
        {myNeeds.length > 0 ? (
        <section className="mb-0">
          <h2 className="font-serif text-lg font-semibold text-forest-900 mb-3 flex items-center gap-2">
            <HeartHandshake size={18} className="text-amber-500" /> Your active food needs
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {myNeeds.map((n) => (
              <div key={n.id} className="card p-4">
                <div className="flex items-center justify-between">
                  <Badge tone="green">{n.category}</Badge>
                  <Badge tone={n.status === 'open' ? 'amber' : 'gray'} className="capitalize">
                    {n.status}
                  </Badge>
                </div>
                <p className="text-sm text-forest-800 mt-2">
                  {n.minQty}–{n.maxQty} {n.unit} needed by {FMT(n.neededBy)}
                </p>
                <p className="text-xs text-forest-500 mt-1">Area: {n.area}</p>
                {n.notes && (
                  <p className="text-xs text-forest-600 mt-2 bg-cream-50 p-2 rounded border border-cream-200">
                    {n.notes}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
        ) : (
          <div className="mb-1 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-forest-200 bg-white p-4">
            <div><h2 className="font-serif font-semibold text-forest-900">{t('dashboard.requirements')}</h2><p className="text-xs text-forest-500">{t('dashboard.requirementsHelp')}</p></div>
            <button onClick={() => setShowNeedForm(true)} disabled={!isVerified} className="btn-secondary text-xs"><Plus size={14} /> {t('dashboard.addRequirement')}</button>
          </div>
        )}
      </section>

      {isVerified && forecast && (
        <section className="card p-4 mb-8">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-serif text-lg font-semibold text-forest-900">{t('dashboard.planning')}</h2>
              <p className="mt-1 text-xs text-forest-600">{forecast.notice}</p>
            </div>
            <Badge tone={forecast.historyAvailable ? 'blue' : 'amber'}>
              {forecast.historyAvailable ? `Forecast ${forecast.forecastMonth}` : 'Building history'}
            </Badge>
          </div>
          {forecast.predictions.length > 0 && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {forecast.predictions.map((item) => (
                <div key={`${item.category}-${item.unit}`} className="rounded-lg bg-cream-50 p-3">
                  <p className="text-sm font-semibold text-forest-800">{item.category}</p>
                  <p className="text-lg font-serif text-forest-900">{item.estimatedQuantity} {item.unit}</p>
                  <p className="text-[11px] text-forest-500">{item.historyMonths} months recorded · {item.confidence} confidence</p>
                </div>
              ))}
            </div>
          )}
          <p className="mt-3 text-[11px] text-forest-500">
            A history-based estimate only, not a guarantee or automatic order. Confirm quantities with your team.
          </p>
        </section>
      )}

      {recommendedOffers.length > 0 && (
        <section className="mb-8 rounded-2xl border border-forest-200 bg-forest-50/60 p-4 sm:p-5" aria-labelledby="ngo-recommendations-title">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="ngo-recommendations-title" className="flex items-center gap-2 font-serif text-lg font-semibold text-forest-900"><Sparkles size={17} className="text-amber-500" /> {t('dashboard.recommendedDonations')}</h2>
              <p className="mt-1 text-xs text-forest-600">{myOpenNeed ? `Ranked against your ${myOpenNeed.category} food requirement.` : 'Ranked by proximity until you post a food requirement.'}</p>
            </div>
            <button type="button" onClick={() => { setSort(myOpenNeed ? 'match' : 'distance'); document.getElementById('ngo-offers')?.scrollIntoView({ behavior: 'smooth' }); }} className="btn-ghost text-xs">{t('dashboard.browseAll')} <ExternalLink size={13} /></button>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {recommendedOffers.slice(0, 3).map((offer) => (
              <article key={offer.id} className="rounded-xl border border-white bg-white p-4 shadow-soft transition hover:-translate-y-0.5 hover:shadow-card">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><p className="truncate font-semibold text-forest-900">{offer.title}</p><p className="mt-1 text-xs text-forest-500">{offer.donorOrg} · {offer.area}</p></div>
                  <Badge tone="green">{myOpenNeed && user ? `${matchScore(offer, myOpenNeed, user).score}%` : `${distanceKm(ngoCoords, offer)} km`}</Badge>
                </div>
                <p className="mt-3 text-xs text-forest-600">{offer.category} · {offer.quantity} {offer.unit} · ~{offer.servings} servings</p>
                <button type="button" onClick={() => setSelectedOffer(offer)} className="btn-primary mt-3 w-full text-xs">{t('dashboard.viewRequest')}</button>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Available offers with Live Map & Distance */}
      <section id="ngo-offers" className="mb-8 scroll-mt-24">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="font-serif text-lg font-semibold text-forest-900 flex items-center gap-2">
            <HandHeart size={18} className="text-forest-600" /> {t('dashboard.availableFood')}
          </h2>
          <div className="flex items-center bg-cream-100 rounded-lg p-1">
            <button
              onClick={() => setView('map')}
              className={`px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-1.5 ${
                view === 'map' ? 'bg-white text-forest-900 shadow-soft' : 'text-forest-600'
              }`}
            >
              <MapIcon size={14} /> {t('dashboard.liveMap')}
            </button>
            <button
              onClick={() => setView('list')}
              className={`px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-1.5 ${
                view === 'list' ? 'bg-white text-forest-900 shadow-soft' : 'text-forest-600'
              }`}
            >
              <List size={14} /> {t('dashboard.cards')}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="card p-3 mb-4 flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-forest-400" />
            <input
              className="input pl-9"
              placeholder={t('dashboard.searchFood')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select className="input max-w-[150px]" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">{t('dashboard.allCategories')}</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select className="input max-w-[150px]" value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">{t('dashboard.allAreas')}</option>
            {AREAS.map((a) => (
              <option key={a.name}>{a.name}</option>
            ))}
          </select>
          <select
            className="input max-w-[170px]"
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
          >
            <option value="distance">{t('dashboard.sortDistance')}</option>
            <option value="deadline">{t('dashboard.sortDeadline')}</option>
            <option value="recent">{t('dashboard.sortRecent')}</option>
            <option value="match">{t('dashboard.sortMatch')}</option>
          </select>
          {(q || cat || area) && (
            <button
              onClick={() => {
                setQ('');
                setCat('');
                setArea('');
              }}
              className="btn-ghost text-sm"
            >
              <X size={14} /> {t('dashboard.clear')}
            </button>
          )}
        </div>

        {loading ? (
          <div className="card p-6 text-sm text-forest-500" role="status">{t('dashboard.loadingFood')}</div>
        ) : availableOffers.length === 0 ? (
          <EmptyState
            icon={<Search size={26} />}
            title={t('dashboard.noFood')}
            message="Once a verified donor posts surplus food, it will appear on the live map with distance in km."
          />
        ) : view === 'map' ? (
          <div className="grid lg:grid-cols-5 gap-4">
            <div className="lg:col-span-3 space-y-2">
              <LiveMap
                center={ngoCoords}
                zoom={12}
                pins={mapPins}
                onPinClick={(id) => {
                  if (id === 'ngo_self') return;
                  const found = availableOffers.find((o) => o.id === id);
                  if (found) setSelectedOffer(found);
                }}
                heightClass="h-[440px]"
              />
              <div className="flex flex-wrap items-center gap-4 text-xs text-forest-500 px-1">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-forest-700 inline-block" /> Available food offer
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> Your NGO location
                </span>
              </div>
            </div>
            <div className="lg:col-span-2 space-y-3 max-h-[460px] overflow-y-auto pr-1">
              {availableOffers.map((o) => (
                <button
                  key={o.id}
                  onClick={() => setSelectedOffer(o)}
                  className="card p-3.5 text-left w-full hover:border-forest-400 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-sm text-forest-900">{o.title}</p>
                    <Badge tone="green">{distanceKm(ngoCoords, o)} km</Badge>
                  </div>
                  <p className="text-xs text-forest-600 mt-1">
                    {o.donorOrg} · {o.area}
                  </p>
                  <p className="text-xs text-forest-500 mt-1">
                    {o.quantity} {o.unit} (~{o.servings} servings) · By {FMT(o.pickupDeadline)}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {availableOffers.map((o) => (
              <OfferCard
                key={o.id}
                offer={o}
                footer={
                  <div className="mt-auto pt-3 border-t border-cream-200 space-y-2">
                    <p className="text-xs text-forest-600 flex items-center gap-1">
                      <MapPin size={12} className="text-forest-600" /> {distanceKm(ngoCoords, o)} km from your location
                    </p>
                    <button onClick={() => setSelectedOffer(o)} className="btn-primary w-full text-sm">
                      View & Request Pickup
                    </button>
                  </div>
                }
              />
            ))}
          </div>
        )}
      </section>

      {/* My pickup requests */}
      <section id="ngo-requests" className="mb-8 scroll-mt-24">
        <h2 className="font-serif text-lg font-semibold text-forest-900 mb-1">{t('dashboard.requestHistory')}</h2>
        <p className="mb-3 text-xs text-forest-500">{t('dashboard.requestHistoryHelp')}</p>
        {requests.length === 0 ? (
          <EmptyState
            icon={<HeartHandshake size={26} />}
            title={t('dashboard.noPickupRequests')}
            message={t('dashboard.noRequestsMessage')}
          />
        ) : (
          <div className="space-y-3">
            {requests.map((r) => {
              const offer = offers.find((o) => o.id === r.offerId);
              return (
                <div key={r.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-forest-900">{offer?.title || r.offerTitle}</p>
                      <p className="text-xs text-forest-500">
                        Donor: {offer?.donorOrg || r.donorOrg} · requested {FMT(r.createdAt)}
                      </p>
                    </div>
                    <Badge
                      tone={
                        r.status === 'pending'
                          ? 'amber'
                          : ['approved', 'volunteer_assigned'].includes(r.status)
                          ? 'blue'
                          : ['ready_for_pickup', 'heading_to_pickup', 'arrived_at_donor', 'picked_up', 'in_transit', 'arrived_at_ngo'].includes(r.status)
                          ? 'green'
                          : r.status === 'handover'
                          ? 'amber'
                          : r.status === 'completed'
                          ? 'green'
                          : 'red'
                      }
                    >
                      {labelReq(r.status, t)}
                    </Badge>
                  </div>

                  {r.status === 'volunteer_assigned' && (
                    <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                      {t('volunteer.volunteerAssignedWaiting')}
                    </p>
                  )}

                  {['approved', 'ready_for_pickup', 'heading_to_pickup', 'arrived_at_donor', 'picked_up'].includes(r.status) && (
                    <div className="mt-3 p-4 rounded-xl bg-forest-50 border border-forest-200 space-y-2">
                      {!r.volunteerId && <p className="text-xs text-forest-700">{t('volunteer.directPickupCodeHelp')}</p>}
                      {offer?.address && (
                        <p className="text-xs text-forest-700">
                          <strong>{t('volunteer.pickupAddress')}:</strong> {offer.address} ({offer.area})
                        </p>
                      )}
                      {offer?.donorPhone && (
                        <p className="text-xs text-forest-700">
                          <strong>{t('dashboard.donorPhone')}:</strong> {offer.donorPhone}
                        </p>
                      )}
                      {r.status === 'picked_up' && (
                        <p className="text-xs font-medium text-forest-700">
                          {t('volunteer.collectionConfirmed')}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-2">
                        {offer && (
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${offer.lat},${offer.lng}`}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-secondary text-xs flex items-center gap-1"
                          >
                            <ExternalLink size={13} /> {t('dashboard.directions')}
                          </a>
                        )}
                        {!r.volunteerId && r.status === 'ready_for_pickup' && (
                          <button
                            onClick={() => {
                              setHandoverReq(r);
                              setHandover((h) => ({
                                ...h,
                                unit: offer?.unit || 'kg',
                                qty: offer?.quantity || 1,
                                code: '',
                              }));
                              setHoErr('');
                            }}
                            className="btn-primary text-xs flex items-center gap-1"
                          >
                            <Camera size={13} /> {t('volunteer.submitDirectHandover')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {r.volunteerId && ['heading_to_pickup', 'arrived_at_donor', 'in_transit', 'arrived_at_ngo'].includes(r.status) && (
                    <p className="mt-3 rounded-lg bg-cream-50 p-3 text-xs text-forest-700">{t('volunteer.reportedStatusInfo')}</p>
                  )}
                  {r.status === 'arrived_at_ngo' && r.volunteerId && (
                    <div className="mt-3 rounded-xl border border-forest-200 bg-forest-50 p-4">
                      {hoErr && <p role="alert" className="mb-2 text-sm text-red-700">{hoErr}</p>}
                      {deliveryCodes[r.id] ? (
                        <p className="text-sm text-forest-800">
                          <KeyRound size={14} className="mr-1 inline" aria-hidden="true" /> {t('volunteer.deliveryCode')}: <span className="font-mono font-bold tracking-wider">{deliveryCodes[r.id]}</span>
                        </p>
                      ) : (
                        <button type="button" disabled={deliveryCodeBusy === r.id} onClick={() => issueDeliveryCode(r.id)} className="btn-primary text-sm">
                          <KeyRound size={14} aria-hidden="true" /> {deliveryCodeBusy === r.id ? t('dashboard.update') : t('volunteer.issueDeliveryCode')}
                        </button>
                      )}
                      <p className="mt-2 text-xs text-forest-600">{t('volunteer.shareDeliveryCode')}</p>
                    </div>
                  )}
                  {r.volunteerId && ['in_transit', 'arrived_at_ngo'].includes(r.status) && (
                    <div className="mt-3 rounded-lg bg-cream-50 p-3 text-xs text-forest-700">
                      <strong>{t('volunteer.progress')}:</strong> {labelReq(r.status, t)}
                      <p className="mt-1">{t('volunteer.latestReportedStatus')}</p>
                    </div>
                  )}

                  {r.status === 'handover' && (
                    <div className="mt-3 p-3 rounded-lg bg-amber-400/10 border border-amber-400/30">
                      <p className="text-sm text-forest-800">{t('volunteer.waitingDonorCompletion')}</p>
                    </div>
                  )}

                  {r.status === 'completed' && offer && (
                    <div className="mt-3 flex items-center gap-2">
                      <Badge tone="green">
                        <Check size={12} /> Completed
                      </Badge>
                      <button onClick={() => setCertReq(r)} className="btn-ghost text-xs">
                        <Award size={13} /> View Certificate & Record
                      </button>
                    </div>
                  )}

                  {(r.status === 'pending' || r.status === 'approved' || r.status === 'volunteer_assigned') && (
                    <button
                      onClick={() =>
                        setConfirm({
                          id: r.id,
                          label: `Cancel your pickup request for "${offer?.title || r.offerTitle}"?`,
                        })
                      }
                      className="btn-danger text-xs mt-3"
                    >
                      <Ban size={13} /> Cancel request
                    </button>
                  )}
                  <PickupTimeline requestId={r.id} />
                </div>
              );
            })}
          </div>
        )}
      </section>
      <section id="ngo-activity" className="scroll-mt-24">
        <h2 className="mb-3 font-serif text-lg font-semibold text-forest-900">Recent activity</h2>
        {recentActivity.length === 0 ? (
          <EmptyState icon={<Clock3 size={24} />} title="No pickup activity yet" message="New request and handover updates will appear here." />
        ) : (
          <div className="divide-y divide-cream-200 rounded-2xl border border-cream-200 bg-white px-4">
            {recentActivity.map((request) => (
              <div key={request.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="truncate text-sm font-medium text-forest-800">{offers.find((offer) => offer.id === request.offerId)?.title || request.offerTitle || 'Food pickup'}</p><p className="text-xs text-forest-500">{FMT(request.updatedAt)}</p></div>
                <Badge tone={request.status === 'completed' ? 'green' : request.status === 'pending' ? 'amber' : 'blue'} className="capitalize">{request.status.replace(/_/g, ' ')}</Badge>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Offer detail & request modal */}
      <Modal
        open={!!selectedOffer}
        onClose={() => {
          setSelectedOffer(null);
          setReqErr('');
        }}
        title={selectedOffer?.title}
        size="md"
      >
        {selectedOffer && (
          <div>
            {selectedOffer.photo && (
              <img src={selectedOffer.photo} alt="" className="w-full h-40 object-cover rounded-lg mb-3" />
            )}
            <div className="grid grid-cols-2 gap-3 text-sm mb-3">
              <Info label="Donor" value={selectedOffer.donorOrg} />
              <Info label="Distance" value={`${distanceKm(ngoCoords, selectedOffer)} km away`} />
              <Info label="Quantity" value={`${selectedOffer.quantity} ${selectedOffer.unit} (~${selectedOffer.servings} meals)`} />
              <Info label="Area" value={selectedOffer.area} />
              <Info label="Ready at" value={FMT(selectedOffer.readyAt)} />
              <Info label="Pickup deadline" value={FMT(selectedOffer.pickupDeadline)} />
            </div>
            <div className="text-sm space-y-1 mb-3">
              <p className="text-forest-800">
                <strong>Storage:</strong> {selectedOffer.storage || 'Standard safe food storage'}
              </p>
              <p className="text-amber-700">
                <strong>Allergens:</strong> {selectedOffer.allergens}
              </p>
              <p className="text-xs text-forest-500 bg-cream-50 p-2 rounded border border-cream-200">
                Exact building address and Google Maps navigation unlock immediately once the donor approves your request.
              </p>
            </div>

            {myOpenNeed && (
              <div className="mb-3 p-3 rounded-lg bg-forest-50 border border-forest-200">
                <p className="text-xs font-semibold text-forest-700 flex items-center gap-1.5">
                  <Sparkles size={13} className="text-amber-500" /> Match score with your active food need:{' '}
                  {matchScore(selectedOffer, myOpenNeed, user).score}%
                </p>
              </div>
            )}

            <label className="label">Pickup coordination note for donor</label>
            <textarea
              className="input"
              rows={3}
              value={requestMsg}
              onChange={(e) => setRequestMsg(e.target.value)}
              placeholder="e.g. Our volunteer van is 2 km away and can collect within 30 minutes with insulated containers."
            />
            {reqErr && <p className="text-xs text-red-600 mt-2">{reqErr}</p>}
            <div className="flex gap-2 mt-4 justify-end">
              <button className="btn-secondary" onClick={() => setSelectedOffer(null)}>
                Close
              </button>
              <button disabled={submitting} className="btn-primary" onClick={submitRequest}>
                <Check size={15} /> {submitting ? 'Sending...' : 'Send Pickup Request'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Food need form */}
      <Modal
        open={showNeedForm}
        onClose={() => setShowNeedForm(false)}
        title={t('dashboard.needTitle')}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setShowNeedForm(false)}>
              Cancel
            </button>
            <button className="btn-primary" form="need-form" type="submit">
              Publish need
            </button>
          </>
        }
      >
        <form id="need-form" onSubmit={submitNeed} className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="label">{t('dashboard.category')}</label>
              <select
                className="input"
                value={needForm.category}
                onChange={(e) => setNeedForm({ ...needForm, category: e.target.value })}
              >
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">{t('dashboard.unit')}</label>
              <select
                className="input"
                value={needForm.unit}
                onChange={(e) => setNeedForm({ ...needForm, unit: e.target.value })}
              >
                {UNITS.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">{t('dashboard.minQuantity')}</label>
                <input
                  type="number"
                  min={1}
                  className="input"
                  value={needForm.minQty}
                  onChange={(e) => setNeedForm({ ...needForm, minQty: +e.target.value })}
                />
              </div>
              <div>
                <label className="label">{t('dashboard.maxQuantity')}</label>
                <input
                  type="number"
                  min={1}
                  className="input"
                  value={needForm.maxQty}
                  onChange={(e) => setNeedForm({ ...needForm, maxQty: +e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="label">{t('dashboard.neededBy')}</label>
              <input
                type="datetime-local"
                className="input"
                value={toLocalInput(needForm.neededBy)}
                onChange={(e) => setNeedForm({ ...needForm, neededBy: new Date(e.target.value).getTime() })}
              />
            </div>
            <div>
              <label className="label">{t('dashboard.locality')}</label>
              <select
                className="input"
                value={needForm.area}
                onChange={(e) => setNeedForm({ ...needForm, area: e.target.value })}
              >
                {AREAS.map((a) => (
                  <option key={a.name}>{a.name}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="label">{t('dashboard.notes')}</label>
              <textarea
                className="input"
                rows={2}
                value={needForm.notes}
                onChange={(e) => setNeedForm({ ...needForm, notes: e.target.value })}
                placeholder="e.g. Evening meal distribution for 50 shelter residents"
              />
            </div>
          </div>
          {needErr && <p className="text-sm text-red-600">{needErr}</p>}
        </form>
      </Modal>

      {/* Handover + Photo Upload + Thank-You Greeting Modal */}
      <Modal
        open={!!handoverReq}
        onClose={() => setHandoverReq(null)}
        title={t('dashboard.thankDonor')}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setHandoverReq(null)}>
              Cancel
            </button>
            <button disabled={submitting} className="btn-primary" form="ho-form" type="submit">
              {submitting ? t('dashboard.saving') : t('dashboard.submitHandover')}
            </button>
          </>
        }
      >
        <form id="ho-form" onSubmit={submitHandoverFn} className="space-y-3">
          <p className="text-xs text-forest-600 bg-cream-50 p-2.5 rounded-lg border border-cream-200">
            Enter the pickup verification code from the donor, upload a distribution/collection photo, and send a
            thank-you greeting that will appear on the donor's Appreciation Certificate!
          </p>
          <div>
            <label className="label flex items-center gap-1.5">
              <KeyRound size={14} /> Pickup verification code
            </label>
            <input
              className="input font-mono tracking-widest uppercase"
              value={handover.code}
              onChange={(e) => setHandover({ ...handover, code: e.target.value })}
              placeholder="e.g. AB12CD"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">{t('dashboard.actualQuantity')}</label>
              <input
                type="number"
                min={0.5}
                step="0.5"
                className="input"
                value={handover.qty}
                onChange={(e) => setHandover({ ...handover, qty: +e.target.value })}
              />
            </div>
            <div>
              <label className="label">{t('dashboard.unit')}</label>
              <select
                className="input"
                value={handover.unit}
                onChange={(e) => setHandover({ ...handover, unit: e.target.value })}
              >
                {UNITS.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="label flex items-center gap-1.5">
              <Heart size={14} className="text-amber-600 fill-amber-500" /> {t('dashboard.thankYou')}
            </label>
            <textarea
              className="input"
              rows={2}
              value={handover.greeting}
              onChange={(e) => setHandover({ ...handover, greeting: e.target.value })}
              placeholder={t('dashboard.thankYou')}
            />
          </div>

          <div>
            <label className="label">{t('dashboard.photo')}</label>
            <label className="input cursor-pointer flex items-center gap-2 text-forest-600 hover:bg-cream-50">
              <Camera size={16} /> {handover.photo ? 'Change uploaded photo' : 'Choose photo from device'}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onPhoto} />
            </label>
            {handover.photo && (
              <img
                src={handover.photo}
                alt="Collection preview"
                className="mt-2 h-28 rounded-lg border border-cream-200 object-cover"
              />
            )}
          </div>

          <div>
            <label className="label">{t('dashboard.notes')} (optional)</label>
            <input
              className="input"
              value={handover.notes}
              onChange={(e) => setHandover({ ...handover, notes: e.target.value })}
              placeholder="e.g. Collected in clean insulated boxes on time"
            />
          </div>

          {hoErr && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{hoErr}</p>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        title="Cancel request?"
        message={confirm?.label ?? ''}
        tone="danger"
        confirmLabel="Cancel request"
        onConfirm={doCancel}
        onCancel={() => setConfirm(null)}
      />

      {certReq && offers.find((o) => o.id === certReq.offerId) && (
        <Certificate
          req={certReq}
          offer={offers.find((o) => o.id === certReq.offerId)!}
          onClose={() => setCertReq(null)}
        />
      )}
    </DashboardLayout>
  );
}

function labelReq(s: PickupRequest['status'], t: (key: string) => string) {
  return {
    pending: t('status.pending'),
    approved: t('dashboard.approved'),
    volunteer_assigned: t('dashboard.volunteerAssigned'),
    ready_for_pickup: t('dashboard.readyForPickup'),
    heading_to_pickup: t('dashboard.headingToPickup'),
    arrived_at_donor: t('dashboard.arrivedAtDonor'),
    picked_up: t('dashboard.pickedUp'),
    in_transit: t('dashboard.inTransit'),
    arrived_at_ngo: t('dashboard.arrivedAtNgo'),
    handover: t('dashboard.handover'),
    completed: t('dashboard.completed'),
    declined: t('dashboard.declined'),
    cancelled: t('dashboard.cancelled'),
  }[s];
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-forest-500">{label}</p>
      <p className="text-forest-800 font-medium">{value}</p>
    </div>
  );
}