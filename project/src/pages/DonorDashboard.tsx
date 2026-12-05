import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, useApp } from '@/lib/context';
import { AREAS, CATEGORIES, UNITS, coordForArea, offerStatusFor } from '@/lib/store';
import type { FoodOffer, PickupRequest } from '@/lib/types';
import Modal from '@/components/Modal';
import Badge from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import ConfirmDialog from '@/components/ConfirmDialog';
import Certificate from '@/components/Certificate';
import LiveMap from '@/components/LiveMap';
import PickupTimeline from '@/components/PickupTimeline';
import DashboardLayout from '@/components/DashboardLayout';
import DashboardStat from '@/components/DashboardStat';
import VoiceDonationAssistant, { type VoiceDonationFields } from '@/components/VoiceDonationAssistant';
import { useI18n } from '@/lib/i18n';
import {
  Plus,
  Pencil,
  Ban,
  Check,
  X,
  Clock,
  MapPin,
  Users,
  Package,
  KeyRound,
  ShieldCheck,
  Camera,
  Award,
  Heart,
  Navigation,
  Utensils,
  Sparkles,
} from 'lucide-react';

interface NGORecommendation {
  ngoId: string;
  ngoName: string;
  organization: string;
  area: string;
  verified: boolean;
  score: number;
  distanceKm: number | null;
  lat: number | null;
  lng: number | null;
  availableServings: number | null;
  requiredServings: number | null;
  requiredServingsMax: number | null;
  invitationStatus: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired' | null;
  requirements: {
    id: string;
    category: string;
    minQuantity: number;
    maxQuantity: number;
    unit: string;
    neededBy: number | null;
    area: string;
    notes: string;
  }[];
  reasons: string[];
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

type OfferForm = {
  title: string;
  category: string;
  quantity: number;
  unit: string;
  servings: number;
  readyAt: number;
  pickupDeadline: number;
  area: string;
  address: string;
  storage: string;
  allergens: string;
  photo?: string;
  lat: number;
  lng: number;
};

type CompleteVoiceDonationFields = {
  [K in keyof VoiceDonationFields]-?: NonNullable<VoiceDonationFields[K]>;
};

const hasCompleteVoiceDonationFields = (
  fields: VoiceDonationFields
): fields is CompleteVoiceDonationFields => Object.values(fields).every((value) => value !== null);

const emptyForm = (donorArea: string, noneLabel = 'None declared'): OfferForm => {
  const c = coordForArea(donorArea);
  return {
    title: '',
    category: CATEGORIES[0],
    quantity: 5,
    unit: UNITS[0],
    servings: 25,
    readyAt: Date.now(),
    pickupDeadline: Date.now() + 6 * 3600_000,
    area: AREAS.some((a) => a.name === donorArea) ? donorArea : AREAS[0].name,
    address: '',
    storage: '',
    allergens: noneLabel,
    lat: c.lat,
    lng: c.lng,
  };
};

export default function DonorDashboard() {
  const { user, refreshMe } = useApp();
  const { language, t } = useI18n();
  const [offers, setOffers] = useState<FoodOffer[]>([]);
  const [requests, setRequests] = useState<PickupRequest[]>([]);
  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});
  const [codeBusy, setCodeBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<FoodOffer | null>(null);
  const [confirm, setConfirm] = useState<{
    type: 'cancel' | 'approve' | 'decline' | 'complete';
    id: string;
    label: string;
  } | null>(null);
  const [completedReq, setCompletedReq] = useState<PickupRequest | null>(null);
  const [form, setForm] = useState<OfferForm>(emptyForm(user?.area ?? AREAS[0].name, language === 'hi' ? 'कोई जानकारी नहीं दी गई' : 'None declared'));
  const [voiceAssisted, setVoiceAssisted] = useState(false);
  const [voiceConfirmed, setVoiceConfirmed] = useState(false);
  const previousFormRef = useRef(form);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState('');
  const dismissToast = useCallback(() => setToast(''), []);
  const [recommendationOffer, setRecommendationOffer] = useState<Pick<FoodOffer, 'id' | 'title'> | null>(null);
  const [recommendations, setRecommendations] = useState<NGORecommendation[]>([]);
  const [recommendationsLoading, setRecommendationsLoading] = useState(false);
  const [recommendationsError, setRecommendationsError] = useState('');
  const [matchingOfferLocation, setMatchingOfferLocation] = useState<{ lat: number | null; lng: number | null }>({ lat: null, lng: null });
  const [invitingNgoId, setInvitingNgoId] = useState<string | null>(null);
  const [invitationError, setInvitationError] = useState('');
  const [photoAssistantLoading, setPhotoAssistantLoading] = useState(false);
  const [photoAssistantText, setPhotoAssistantText] = useState('');

  useEffect(() => {
    if (previousFormRef.current !== form && voiceAssisted) {
      setVoiceConfirmed(false);
    }
    previousFormRef.current = form;
  }, [form, voiceAssisted]);

  const loadDonorData = useCallback(async () => {
    try {
      setLoading(true);
      await refreshMe();
      const [offRes, reqRes] = await Promise.all([
        apiFetch('/api/offers'),
        apiFetch('/api/requests'),
      ]);
      const offData = await offRes.json();
      const reqData = await reqRes.json();

      if (offData.ok) {
        const mappedOffers: FoodOffer[] = (offData.offers || []).map((o: FoodOffer) => {
          const fallback = coordForArea(o.area);
          return {
            ...o,
            lat: o.lat ?? fallback.lat,
            lng: o.lng ?? fallback.lng,
          };
        });
        setOffers(mappedOffers);
      }
      if (reqData.ok) {
        setRequests(reqData.requests || []);
      }
    } finally {
      setLoading(false);
    }
  }, [refreshMe]);

  useEffect(() => {
    if (user?.id) {
      loadDonorData();
    }
  }, [user?.id, user?.role, loadDonorData]);

  const myOffers = useMemo(
    () => offers.filter((o) => o.donorId === user?.id),
    [offers, user?.id]
  );

  const completedDonations = useMemo(
    () => requests.filter((r) => r.status === 'completed'),
    [requests]
  );

  const totalServingsDonated = useMemo(() => {
    return completedDonations.reduce((sum, r) => {
      const off = myOffers.find((o) => o.id === r.offerId);
      return sum + (off?.servings || 0);
    }, 0);
  }, [completedDonations, myOffers]);
  const recentActivity = useMemo(() => [
    ...myOffers.map((offer) => ({
      id: `offer-${offer.id}`,
      label: `You shared ${offer.title}`,
      detail: `${offer.quantity} ${offer.unit} · ${offer.status}`,
      timestamp: offer.createdAt,
    })),
    ...requests.map((request) => ({
      id: `request-${request.id}`,
      label: `${request.ngoOrg || request.ngoName} requested a pickup`,
      detail: `${myOffers.find((offer) => offer.id === request.offerId)?.title || request.offerTitle || 'Food offer'} · ${labelReq(request.status, t)}`,
      timestamp: request.updatedAt,
    })),
  ].sort((a, b) => b.timestamp - a.timestamp).slice(0, 5), [myOffers, requests, t]);

  const recommendationPins = recommendations
    .filter((recommendation): recommendation is NGORecommendation & { lat: number; lng: number } =>
      Number.isFinite(recommendation.lat) && Number.isFinite(recommendation.lng)
    )
    .map((recommendation) => ({
      id: recommendation.ngoId,
      lat: recommendation.lat,
      lng: recommendation.lng,
      title: recommendation.organization,
      subtitle: recommendation.area,
      badge: `${recommendation.score}% match${recommendation.distanceKm === null ? '' : ` · ${recommendation.distanceKm} km`}`,
      tone: 'ngo' as const,
    }));
  const recommendationMapCenter =
    matchingOfferLocation.lat !== null && matchingOfferLocation.lng !== null
      ? { lat: matchingOfferLocation.lat, lng: matchingOfferLocation.lng }
      : recommendationPins.length > 0
        ? { lat: recommendationPins[0].lat, lng: recommendationPins[0].lng }
        : null;
  const recommendationMapPins = [
    ...(matchingOfferLocation.lat !== null && matchingOfferLocation.lng !== null
      ? [{
          id: 'donation',
          lat: matchingOfferLocation.lat,
          lng: matchingOfferLocation.lng,
          title: recommendationOffer?.title ?? 'Donation pickup',
          subtitle: 'Donation location',
          tone: 'donor' as const,
        }]
      : []),
    ...recommendationPins,
  ];

  if (!user) return null;
  const isVerified = user.status === 'verified';

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(user.area, language === 'hi' ? 'कोई जानकारी नहीं दी गई' : 'None declared'));
    setVoiceAssisted(false);
    setVoiceConfirmed(false);
    setErr('');
    setShowForm(true);
  };

  const openEdit = (o: FoodOffer) => {
    setEditing(o);
    const fallback = coordForArea(o.area);
    setForm({
      title: o.title,
      category: o.category,
      quantity: o.quantity,
      unit: o.unit,
      servings: o.servings,
      readyAt: o.readyAt,
      pickupDeadline: o.pickupDeadline,
      area: o.area,
      address: o.address,
      storage: o.storage,
      allergens: o.allergens,
      photo: o.photo,
      lat: o.lat ?? fallback.lat,
      lng: o.lng ?? fallback.lng,
    });
    setVoiceAssisted(false);
    setVoiceConfirmed(false);
    setErr('');
    setShowForm(true);
  };

  const applyVoiceDonationFields = (fields: VoiceDonationFields) => {
    if (!hasCompleteVoiceDonationFields(fields)) return;

    const coordinates = coordForArea(fields.area);
    setForm((current) => ({
      ...current,
      title: fields.title,
      category: fields.category,
      quantity: fields.quantity,
      unit: fields.unit,
      servings: fields.servings,
      readyAt: fields.readyAt,
      pickupDeadline: fields.pickupDeadline,
      area: fields.area,
      address: fields.address,
      storage: fields.storage,
      allergens: fields.allergens,
      lat: coordinates.lat,
      lng: coordinates.lng,
    }));
    setVoiceAssisted(true);
    setVoiceConfirmed(false);
    setErr('');
  };

  const handleAreaChange = (newArea: string) => {
    const c = coordForArea(newArea);
    setForm((f) => ({ ...f, area: newArea, lat: c.lat, lng: c.lng }));
  };

  const useMyGpsLocation = () => {
    if (!navigator.geolocation) {
      setErr(language === 'hi' ? 'आपके ब्राउज़र में जगह पता करने की सुविधा उपलब्ध नहीं है।' : 'Geolocation is not supported by your browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({
          ...f,
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        }));
        setLocating(false);
      },
      () => {
        setErr(language === 'hi' ? 'GPS से जगह नहीं मिली। नक्शे पर क्लिक करके जगह चुनें।' : 'Unable to detect GPS location. You can click anywhere on the map to drop a pin.');
        setLocating(false);
      }
    );
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!isVerified) {
      setErr(language === 'hi' ? 'आपके खाते की एडमिन पुष्टि बाकी है।' : 'Your account is pending admin verification.');
      return;
    }
    if (!form.title.trim() || !form.address.trim() || form.quantity <= 0) {
      setErr(language === 'hi' ? 'खाने का नाम, पिकअप का पूरा पता और शून्य से अधिक मात्रा भरें।' : 'Food title, exact pickup address, and a positive quantity are required.');
      return;
    }
    if (voiceAssisted && !voiceConfirmed) {
      setErr(language === 'hi' ? 'पोस्ट करने से पहले आवाज़ से भरी जानकारी जाँचें और पुष्टि करें।' : 'Review the voice-assisted details and confirm them before publishing.');
      return;
    }
    if (form.pickupDeadline <= form.readyAt) {
      setErr(language === 'hi' ? 'पिकअप की आख़िरी समय-सीमा, खाना तैयार होने के समय के बाद होनी चाहिए।' : 'Pickup deadline must be after the ready time.');
      return;
    }

    try {
      setSaving(true);
      const res = await apiFetch(editing ? `/api/offers/${editing.id}` : '/api/offers', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify({
          ...form,
          photo: form.photo?.startsWith('data:image/') ? form.photo : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr(data.message || 'Could not save food offer.');
        return;
      }
      setShowForm(false);
      await loadDonorData();
      setToast(editing ? 'Food offer updated.' : 'Food donation published.');
      if (!editing && data.offerId) {
        await getRecommendations({ id: String(data.offerId), title: form.title });
      }
    } catch {
      setErr('Could not connect to backend server.');
    } finally {
      setSaving(false);
    }
  };

  const onPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setErr('Choose a JPEG, PNG, or WebP image smaller than 5 MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((f) => ({ ...f, photo: reader.result as string }));
      setPhotoAssistantText('');
    };
    reader.readAsDataURL(file);
  };

  const getRecommendations = async (offer: Pick<FoodOffer, 'id' | 'title'>) => {
    setRecommendationOffer(offer);
    setRecommendations([]);
    setRecommendationsError('');
    setInvitationError('');
    setMatchingOfferLocation({ lat: null, lng: null });
    setRecommendationsLoading(true);
    try {
      const response = await apiFetch(`/api/matching/offers/${offer.id}`);
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load NGO recommendations.');
      setRecommendations(data.recommendations || []);
      setMatchingOfferLocation({
        lat: typeof data.offer?.lat === 'number' ? data.offer.lat : null,
        lng: typeof data.offer?.lng === 'number' ? data.offer.lng : null,
      });
    } catch (cause) {
      setRecommendationsError(cause instanceof Error ? cause.message : 'Could not load NGO recommendations.');
    } finally {
      setRecommendationsLoading(false);
    }
  };

  const inviteNgoToPickup = async (recommendation: NGORecommendation) => {
    if (!recommendationOffer) return;
    setInvitationError('');
    setInvitingNgoId(recommendation.ngoId);
    try {
      const response = await apiFetch(`/api/matching/offers/${recommendationOffer.id}/invitations`, {
        method: 'POST',
        body: JSON.stringify({ ngoId: recommendation.ngoId }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not send pickup invitation.');
      setRecommendations((current) => current.map((item) => (
        item.ngoId === recommendation.ngoId ? { ...item, invitationStatus: 'pending' } : item
      )));
      setToast(`Pickup invitation sent to ${recommendation.organization}.`);
    } catch (cause) {
      setInvitationError(cause instanceof Error ? cause.message : 'Could not send pickup invitation.');
    } finally {
      setInvitingNgoId(null);
    }
  };

  const requestPhotoSuggestions = async () => {
    if (!form.photo) return;
    setPhotoAssistantLoading(true);
    setPhotoAssistantText('');
    try {
      const response = await apiFetch('/api/food-assistant/analyze-photo', {
        method: 'POST',
        body: JSON.stringify({ photo: form.photo }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Photo suggestions could not be generated.');
      setPhotoAssistantText(`${data.suggestion}\n\n${data.notice}`);
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Photo suggestions could not be generated.');
    } finally {
      setPhotoAssistantLoading(false);
    }
  };

  const markReady = async (requestId: string) => {
    setActionError('');
    try {
      const response = await apiFetch(`/api/requests/${requestId}/ready`, { method: 'PATCH' });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not mark food ready.');
      await loadDonorData();
      setToast('Food marked ready for pickup.');
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not mark food ready.');
    }
  };

  const issuePickupCode = async (requestId: string) => {
    setCodeBusy(requestId);
    setActionError('');
    try {
      const response = await apiFetch(`/api/requests/${requestId}/pickup-code`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not generate a pickup code.');
      setPickupCodes((current) => ({ ...current, [requestId]: data.code }));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not generate a pickup code.');
    } finally {
      setCodeBusy(null);
    }
  };

  const doConfirm = async () => {
    if (!confirm) return;
    let endpoint = '';
    if (confirm.type === 'cancel') endpoint = `/api/offers/${confirm.id}/cancel`;
    if (confirm.type === 'approve') endpoint = `/api/requests/${confirm.id}/approve`;
    if (confirm.type === 'decline') endpoint = `/api/requests/${confirm.id}/decline`;
    if (confirm.type === 'complete') endpoint = `/api/requests/${confirm.id}/complete`;

    try {
      const res = await apiFetch(endpoint, { method: 'PATCH' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || 'That action could not be completed.');
      if (confirm.type === 'approve' && data.pickupCode) {
        setPickupCodes((current) => ({ ...current, [confirm.id]: data.pickupCode }));
      }
      setConfirm(null);
      await loadDonorData();
      setToast(
        confirm.type === 'approve' ? 'Pickup request approved.'
          : confirm.type === 'decline' ? 'Pickup request declined.'
            : confirm.type === 'complete' ? 'Donation completed and certificate created.'
              : 'Food offer cancelled.'
      );

      if (confirm.type === 'complete') {
        const targetReq = requests.find((r) => r.id === confirm.id);
        if (targetReq) {
          setCompletedReq({
            ...targetReq,
            status: 'completed',
            recordId: data.recordId,
            completedAt: Date.now(),
          });
        }
      }
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'That action could not be completed.');
    }
  };

  return (
    <DashboardLayout
      title={t('dashboard.donorTitle')}
      subtitle={t('dashboard.donorSubtitle', { name: user.name })}
      roleLabel={t('dashboard.donor')}
      status={<Badge tone={isVerified ? 'green' : 'amber'}><ShieldCheck size={12} /> {isVerified ? 'Verified donor' : 'Pending verification'}</Badge>}
      actions={<button onClick={openCreate} disabled={!isVerified} className="btn-primary"><Plus size={16} /> {t('dashboard.createDonation')}</button>}
      navItems={[
        { label: t('dashboard.overview'), href: '#donor-overview' },
        { label: t('dashboard.activity'), href: '#donor-activity' },
        { label: t('dashboard.myDonations'), href: '#donor-offers' },
        { label: t('dashboard.pickupRequests'), href: '#donor-requests' },
        { label: t('dashboard.history'), href: '#donor-history' },
      ]}
      toast={toast}
      onToastDismiss={dismissToast}
    >

      {!isVerified && (
        <div className="card p-4 mb-6 bg-amber-400/10 border-amber-400/30 flex items-start gap-3">
          <ShieldCheck size={18} className="text-amber-600 mt-0.5 shrink-0" />
          <p className="text-sm text-forest-700">
            {t('dashboard.pendingVerification')}
          </p>
        </div>
      )}

      <div id="donor-overview" className="scroll-mt-24">
        <div className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
          <DashboardStat label={t('dashboard.totalDonations')} value={myOffers.length} detail={t('dashboard.sharedOffers')} icon={Package} loading={loading} />
          <DashboardStat label={t('dashboard.activeOffers')} value={myOffers.filter((offer) => ['available', 'matched'].includes(offerStatusFor(offer))).length} detail={t('dashboard.awaitingPickup')} icon={Utensils} tone="orange" loading={loading} />
          <DashboardStat label={t('dashboard.completedDonations')} value={completedDonations.length} detail={`${totalServingsDonated.toLocaleString()} ${t('dashboard.servings')}`} icon={Award} tone="blue" loading={loading} />
          <DashboardStat label={t('dashboard.pendingRequests')} value={requests.filter((request) => request.status === 'pending').length} detail={t('dashboard.awaitReview')} icon={Users} tone="orange" loading={loading} />
        </div>
      </div>

      <section id="donor-activity" className="mb-7 scroll-mt-24">
        <div className="mb-3"><h2 className="font-serif text-lg font-semibold text-forest-900">{t('dashboard.recentDonationActivity')}</h2><p className="text-xs text-forest-500">{t('dashboard.activityHelp')}</p></div>
        {loading ? (
          <div className="space-y-2">{[1, 2, 3].map((item) => <div key={item} className="h-14 animate-pulse rounded-xl bg-white" />)}</div>
        ) : recentActivity.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-forest-200 bg-white p-5 text-sm text-forest-600">
            Your donation activity will appear here when you post food or receive a pickup request.
          </div>
        ) : (
          <div className="divide-y divide-cream-200 rounded-2xl border border-cream-200 bg-white px-4 shadow-soft">
            {recentActivity.map((activity) => (
              <article key={activity.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="truncate text-sm font-medium text-forest-800">{activity.label}</p><p className="text-xs text-forest-500">{activity.detail}</p></div>
                <time className="shrink-0 text-[11px] text-forest-400">{FMT(activity.timestamp)}</time>
              </article>
            ))}
          </div>
        )}
      </section>

      <section id="donor-history" className="mb-8 scroll-mt-24">
        {completedDonations.length > 0 ? (
        <section className="mb-2">
          <h2 className="font-serif text-lg font-semibold text-forest-900 mb-3 flex items-center gap-2">
            <Heart size={18} className="text-amber-500 fill-amber-500" /> NGO Appreciation & Certificates
          </h2>
          <div className="grid sm:grid-cols-2 gap-4">
            {completedDonations.map((r) => {
              const offer = myOffers.find((o) => o.id === r.offerId);
              return (
                <div key={r.id} className="card p-4 border-amber-200 bg-gradient-to-br from-white to-amber-50/30">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                        Thank-you from {r.ngoOrg}
                      </span>
                      <h3 className="font-serif font-semibold text-forest-900 mt-0.5">
                        {offer?.title || r.offerTitle} ({r.actualQty} {r.actualUnit})
                      </h3>
                    </div>
                    <Badge tone="green">
                      <Award size={12} /> Certified
                    </Badge>
                  </div>

                  {r.ngoGreeting && (
                    <p className="text-sm italic text-forest-800 mt-2 bg-white/80 p-3 rounded-xl border border-amber-200/70">
                      “{r.ngoGreeting}”
                    </p>
                  )}

                  {r.proofPhoto && (
                    <img
                      src={r.proofPhoto}
                      alt="Distribution proof"
                      className="mt-3 h-36 w-full object-cover rounded-xl border border-cream-200"
                    />
                  )}

                  <div className="flex items-center justify-between mt-3 pt-3 border-t border-cream-200">
                    <span className="text-xs text-forest-500 font-mono">{r.recordId}</span>
                    {offer && (
                      <button onClick={() => setCompletedReq(r)} className="btn-primary text-xs">
                        <Award size={14} /> View & Print Certificate
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        ) : (
          <div className="mb-2 rounded-2xl border border-cream-200 bg-white p-5 text-sm text-forest-600">
            Your completed donation history and appreciation certificates will appear here after a handover is confirmed.
          </div>
        )}
      </section>

      <section id="donor-offers" className="mb-8 scroll-mt-24">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-lg font-semibold text-forest-900">{t('dashboard.myDonations')}</h2>
            <p className="text-xs text-forest-500">{t('dashboard.activityHelp')}</p>
          </div>
          <button className="btn-secondary text-xs" onClick={openCreate} disabled={!isVerified}><Plus size={14} /> {t('dashboard.createDonation')}</button>
        </div>
        {loading ? (
          <div className="card p-6 text-sm text-forest-500" role="status">{t('dashboard.loadingOffers')}</div>
        ) : myOffers.length === 0 ? (
          <EmptyState
            icon={<Package size={26} />}
            title={t('dashboard.noOffers')}
            message="Post your first surplus food offer with a map pin so verified NGOs nearby can coordinate pickup."
            action={
              isVerified && (
                <button className="btn-primary" onClick={openCreate}>
                  <Plus size={15} /> {t('dashboard.newFoodOffer')}
                </button>
              )
            }
          />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {myOffers.map((o) => {
              const status = offerStatusFor(o);
              const reqs = requests.filter((r) => r.offerId === o.id);
              return (
                <div key={o.id} className="card overflow-hidden flex flex-col">
                  {o.photo ? (
                    <img src={o.photo} alt="" className="h-32 w-full object-cover" />
                  ) : (
                    <div className="h-32 w-full bg-gradient-to-br from-forest-100 to-cream-200 flex items-center justify-center">
                      <Package size={28} className="text-forest-400" />
                    </div>
                  )}
                  <div className="p-4 flex flex-col flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-serif font-semibold text-forest-900 leading-tight">{o.title}</h3>
                      <Badge
                        tone={
                          status === 'available'
                            ? 'green'
                            : status === 'matched'
                            ? 'amber'
                            : status === 'expired'
                            ? 'red'
                            : 'gray'
                        }
                        className="capitalize"
                      >
                        {t(`status.${status}`)}
                      </Badge>
                    </div>
                    <p className="text-xs text-forest-500 mt-1">
                      {o.quantity} {o.unit} · ~{o.servings} servings · {o.area}
                    </p>
                    <p className="text-xs text-forest-600 mt-2 flex items-center gap-1">
                      <Clock size={12} /> {t('dashboard.pickupBy')} {FMT(o.pickupDeadline)}
                    </p>
                    {reqs.length > 0 && (
                      <p className="text-xs text-amber-600 mt-1 font-medium">
                        {reqs.length} {t('dashboard.requestsReceived')}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-cream-200">
                      <button onClick={() => openEdit(o)} className="btn-ghost text-xs flex-1">
                        <Pencil size={13} /> {t('dashboard.edit')}
                      </button>
                      {status === 'available' && (
                        <button onClick={() => getRecommendations(o)} className="btn-secondary text-xs flex-1">
                          <Sparkles size={13} /> {t('dashboard.aiRecommendations')}
                        </button>
                      )}
                      {(status === 'available' || status === 'matched') && (
                        <button
                          onClick={() =>
                            setConfirm({ type: 'cancel', id: o.id, label: `Cancel offer "${o.title}"?` })
                          }
                          className="btn-danger text-xs flex-1"
                        >
                          <Ban size={13} /> {t('dashboard.cancelOffer')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section id="donor-requests" className="scroll-mt-24">
        <h2 className="font-serif text-lg font-semibold text-forest-900 mb-1">{t('dashboard.pickupRequests')}</h2>
        <p className="mb-3 text-xs text-forest-500">{t('dashboard.requestReview')}</p>
        {actionError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{actionError}</p>}
        {requests.length === 0 ? (
          <EmptyState
            icon={<Users size={26} />}
            title={t('dashboard.noPickupRequests')}
            message={t('dashboard.noPickupMessage')}
          />
        ) : (
          <div className="space-y-3">
            {requests.map((r) => {
              const offer = myOffers.find((o) => o.id === r.offerId);
              return (
                <div key={r.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-forest-900">{r.ngoOrg}</p>
                      <p className="text-xs text-forest-500">
                        {r.ngoName} {r.ngoPhone ? `· ${r.ngoPhone}` : ''} · requested {FMT(r.createdAt)}
                      </p>
                      {r.message && (
                        <p className="text-sm text-forest-700 mt-2 bg-cream-50 rounded p-2 border border-cream-200">
                          “{r.message}”
                        </p>
                      )}
                      <p className="text-xs text-forest-500 mt-2">
                        For offer: <span className="text-forest-700 font-medium">{offer?.title || r.offerTitle}</span>
                      </p>
                    </div>
                    <Badge
                      tone={
                        r.status === 'pending'
                          ? 'amber'
                          : r.status === 'approved'
                          ? 'blue'
                          : r.status === 'volunteer_assigned'
                          ? 'blue'
                          : r.status === 'ready_for_pickup'
                          ? 'green'
                          : ['heading_to_pickup', 'arrived_at_donor', 'in_transit', 'arrived_at_ngo'].includes(r.status)
                          ? 'blue'
                          : r.status === 'picked_up'
                          ? 'amber'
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

                  {r.status === 'pending' && (
                    <div className="flex gap-2 mt-3">
                      <button
                        onClick={() =>
                          setConfirm({
                            type: 'approve',
                            id: r.id,
                            label: `Approve ${r.ngoOrg}'s pickup request? Exact pickup address and a pickup verification code will be shared.`,
                          })
                        }
                        className="btn-primary text-sm"
                      >
                        <Check size={14} /> Approve pickup
                      </button>
                      <button
                        onClick={() =>
                          setConfirm({ type: 'decline', id: r.id, label: `Decline ${r.ngoOrg}'s request?` })
                        }
                        className="btn-danger text-sm"
                      >
                        <X size={14} /> Decline
                      </button>
                    </div>
                  )}

                  {['approved', 'volunteer_assigned', 'ready_for_pickup', 'heading_to_pickup', 'arrived_at_donor'].includes(r.status) && (
                    <div className="mt-3 p-3 rounded-lg bg-forest-50 border border-forest-200 text-sm">
                      {pickupCodes[r.id] ? (
                        <>
                          <p className="flex items-center gap-1.5 text-forest-800">
                            <KeyRound size={14} /> {t('volunteer.pickupCode')}:{' '}
                            <span className="font-mono font-bold tracking-wider">{pickupCodes[r.id]}</span>
                          </p>
                          <p className="text-xs text-forest-500 mt-1">{t('volunteer.shareCodeWithCollector')}</p>
                        </>
                      ) : (
                        <button type="button" disabled={codeBusy === r.id} onClick={() => issuePickupCode(r.id)} className="btn-secondary text-xs">
                          <KeyRound size={13} /> {codeBusy === r.id ? t('dashboard.update') : t('volunteer.issuePickupCode')}
                        </button>
                      )}
                      {['approved', 'volunteer_assigned', 'heading_to_pickup', 'arrived_at_donor'].includes(r.status) ? (
                        <button onClick={() => markReady(r.id)} className="btn-primary text-xs mt-3">
                          <Check size={13} /> {t('volunteer.markFoodReady')}
                        </button>
                      ) : r.status === 'ready_for_pickup' ? (
                        <p className="mt-2 text-xs font-medium text-forest-700">{t('volunteer.foodReadyWaiting')}</p>
                      ) : (
                        <p className="mt-2 text-xs font-medium text-forest-700">{t('volunteer.collectionConfirmed')}</p>
                      )}
                    </div>
                  )}

                  {r.status === 'handover' && (
                    <div className="mt-3 p-4 rounded-xl bg-amber-400/10 border border-amber-400/30 text-sm">
                      <p className="font-semibold text-forest-900">
                        Collection & Greeting submitted by {r.ngoOrg}
                      </p>
                      <p className="text-xs text-forest-700 mt-1">
                        Collected quantity: <strong>{r.actualQty} {r.actualUnit}</strong>
                      </p>
                      {r.ngoGreeting && (
                        <p className="text-sm italic text-forest-800 mt-2 bg-white p-2.5 rounded-lg border border-amber-200">
                          <Heart size={13} className="inline text-amber-500 fill-amber-500 mr-1" />
                          “{r.ngoGreeting}”
                        </p>
                      )}
                      {r.handoverNotes && (
                        <p className="text-xs text-forest-600 mt-1">Notes: {r.handoverNotes}</p>
                      )}
                      {r.proofPhoto && (
                        <img
                          src={r.proofPhoto}
                          alt="Handover proof"
                          className="mt-2 h-28 rounded-lg border border-cream-200 object-cover"
                        />
                      )}
                      <button
                        onClick={() =>
                          setConfirm({
                            type: 'complete',
                            id: r.id,
                            label: `Confirm completion with ${r.ngoOrg}? Your official Appreciation Certificate will be generated.`,
                          })
                        }
                        className="btn-primary text-sm mt-3"
                      >
                        <Check size={14} /> Confirm completion & Generate Certificate
                      </button>
                    </div>
                  )}

                  {r.status === 'completed' && offer && (
                    <div className="mt-3 flex items-center gap-2">
                      <Badge tone="green">
                        <Check size={12} /> Completed
                      </Badge>
                      <button onClick={() => setCompletedReq(r)} className="btn-ghost text-xs">
                        <Award size={13} /> View Appreciation Certificate
                      </button>
                    </div>
                  )}
                  <PickupTimeline requestId={r.id} />
                </div>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={editing ? t('dashboard.formEdit') : t('dashboard.formCreate')}
        size="lg"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setShowForm(false)}>
              {t('dashboard.cancel')}
            </button>
            <button
              className="btn-primary"
              disabled={saving || (voiceAssisted && !voiceConfirmed)}
              form="offer-form"
              type="submit"
            >
              {saving ? t('dashboard.saving') : editing ? t('dashboard.save') : t('dashboard.publish')}
            </button>
          </>
        }
      >
        <form id="offer-form" onSubmit={save} className="space-y-4">
          {!editing && (
            <VoiceDonationAssistant onComplete={applyVoiceDonationFields} />
          )}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="offer-title">{t('dashboard.foodTitle')}</label>
              <input
                id="offer-title"
                className="input"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder={language === 'hi' ? 'जैसे: कार्यक्रम का ताज़ा पुलाव और दाल' : 'e.g. Fresh Veg Pulao & Dal from Corporate Event'}
              />
            </div>
            <div>
              <label className="label" htmlFor="offer-category">{t('dashboard.category')}</label>
              <select
                id="offer-category"
                className="input"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label" htmlFor="offer-quantity">{t('dashboard.quantity')}</label>
                <input
                  id="offer-quantity"
                  type="number"
                  min={1}
                  step="0.5"
                  className="input"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: +e.target.value })}
                />
              </div>
              <div>
                <label className="label" htmlFor="offer-unit">{t('dashboard.unit')}</label>
                <select
                  id="offer-unit"
                  className="input"
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                >
                  {UNITS.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="offer-servings">{t('dashboard.servings')}</label>
              <input
                id="offer-servings"
                type="number"
                min={1}
                className="input"
                value={form.servings}
                onChange={(e) => setForm({ ...form, servings: +e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="offer-area">{t('dashboard.locality')}</label>
              <select
                id="offer-area"
                className="input"
                value={form.area}
                onChange={(e) => handleAreaChange(e.target.value)}
              >
                {AREAS.map((a) => (
                  <option key={a.name}>{a.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="offer-ready">{t('dashboard.readyAt')}</label>
              <input
                id="offer-ready"
                type="datetime-local"
                className="input"
                value={toLocalInput(form.readyAt)}
                onChange={(e) => setForm({ ...form, readyAt: new Date(e.target.value).getTime() })}
              />
            </div>
            <div>
              <label className="label" htmlFor="offer-deadline">{t('dashboard.deadline')}</label>
              <input
                id="offer-deadline"
                type="datetime-local"
                className="input"
                value={toLocalInput(form.pickupDeadline)}
                onChange={(e) => setForm({ ...form, pickupDeadline: new Date(e.target.value).getTime() })}
              />
            </div>

            <div className="sm:col-span-2 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="label mb-0 flex items-center gap-1.5">
                  <MapPin size={14} aria-hidden="true" /> {t('dashboard.mapPin')}{' '}
                  <span className="text-xs font-normal text-forest-500">{t('dashboard.mapHelp')}</span>
                </label>
                <button
                  type="button"
                  onClick={useMyGpsLocation}
                  disabled={locating}
                  className="btn-secondary text-xs py-1 px-2.5 flex items-center gap-1"
                >
                  <Navigation size={12} aria-hidden="true" /> {locating ? t('dashboard.detecting') : t('dashboard.useGps')}
                </button>
              </div>
              <LiveMap
                center={{ lat: form.lat, lng: form.lng }}
                zoom={13}
                selectable
                selectedPin={{ lat: form.lat, lng: form.lng }}
                onSelectLocation={(coords) => setForm((f) => ({ ...f, lat: coords.lat, lng: coords.lng }))}
                heightClass="h-52"
              />
              <p className="text-[11px] text-forest-500">
                Selected coordinates: {form.lat.toFixed(4)}, {form.lng.toFixed(4)}
              </p>
            </div>

            <div className="sm:col-span-2">
              <label className="label" htmlFor="offer-address">
                {t('dashboard.address')} <span className="text-xs text-forest-500">{t('dashboard.addressHelp')}</span>
              </label>
              <input
                id="offer-address"
                className="input"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder={t('dashboard.addressPlaceholder')}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="offer-storage">{t('dashboard.storage')}</label>
              <input
                id="offer-storage"
                className="input"
                value={form.storage}
                onChange={(e) => setForm({ ...form, storage: e.target.value })}
                placeholder={language === 'hi' ? 'जैसे: साफ़ गर्म डिब्बे में रखें; 4 घंटे में इस्तेमाल करें' : 'e.g. Packed in sanitized hot containers; consume within 4 hours'}
              />
            </div>
            <div>
              <label className="label" htmlFor="offer-allergens">{t('dashboard.allergens')}</label>
              <input
                id="offer-allergens"
                className="input"
                value={form.allergens}
                onChange={(e) => setForm({ ...form, allergens: e.target.value })}
                placeholder={language === 'hi' ? 'जैसे: दूध, मेवे हैं' : 'e.g. Contains dairy, nuts'}
              />
            </div>
            <div>
              <label className="label">{t('dashboard.photo')}</label>
              <label className="input cursor-pointer flex items-center gap-2 text-forest-500 hover:bg-cream-50">
                <Camera size={16} aria-hidden="true" /> {form.photo ? t('dashboard.changePhoto') : t('dashboard.uploadPhoto')}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onPhoto} />
              </label>
              {form.photo && (
                <img src={form.photo} alt="" className="mt-2 h-20 rounded border border-cream-200 object-cover" />
              )}
              {form.photo && (
                <div className="mt-2">
                  <button
                    type="button"
                    disabled={photoAssistantLoading}
                    onClick={requestPhotoSuggestions}
                    className="btn-secondary text-xs"
                  >
                    <Sparkles size={13} /> {photoAssistantLoading ? 'Getting suggestions...' : 'Suggest listing details'}
                  </button>
                  <p className="mt-1 text-[11px] text-forest-500">
                    Optional Gemini suggestions may be wrong and never assess food safety or freshness.
                  </p>
                  {photoAssistantText && (
                    <p className="mt-2 whitespace-pre-line rounded-lg bg-forest-50 p-2 text-xs text-forest-700">
                      {photoAssistantText}
                    </p>
                  )}

                </div>
              )}
            </div>
          </div>
          {voiceAssisted && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-forest-200 bg-white p-3 text-sm text-forest-800">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-forest-700"
                checked={voiceConfirmed}
                onChange={(event) => setVoiceConfirmed(event.target.checked)}
              />
              <span>
                I reviewed and confirm these donation details. I understand the offer will be published only when I select “Publish offer”.
              </span>
            </label>
          )}
          {err && (
            <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-300 rounded-lg px-3 py-2">{err}</p>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        title={t('dashboard.confirm')}
        message={confirm?.label ?? ''}
        tone={confirm?.type === 'cancel' || confirm?.type === 'decline' ? 'danger' : 'default'}
        confirmLabel={confirm?.type === 'approve' ? 'Approve' : confirm?.type === 'complete' ? 'Confirm' : 'Yes'}
        onConfirm={doConfirm}
        onCancel={() => setConfirm(null)}
      />

      <Modal
        open={!!recommendationOffer}
        onClose={() => setRecommendationOffer(null)}
        title={`AI Recommended NGOs${recommendationOffer ? ` for ${recommendationOffer.title}` : ''}`}
      >
        <p className="mb-3 text-xs text-forest-600">
          Verified NGOs are ranked using distance, food-category needs, servings, current pickup workload, and donation urgency. An invitation is not a pickup approval.
        </p>
        {recommendationsLoading && <p className="text-sm text-forest-600">Finding suitable verified NGOs...</p>}
        {recommendationsError && <p role="alert" className="text-sm text-red-600">{recommendationsError}</p>}
        {!recommendationsLoading && !recommendationsError && recommendations.length === 0 && (
          <p className="text-sm text-forest-600">No verified eligible NGOs with recorded locations or requirements are available for this offer yet.</p>
        )}
        {recommendationMapCenter && recommendationMapPins.length > 0 && (
          <div className="mb-4">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-forest-700"><MapPin size={13} /> Recommended NGO locations</p>
            <LiveMap center={recommendationMapCenter} pins={recommendationMapPins} heightClass="h-64" />
          </div>
        )}
        {recommendations.length > 0 && recommendationPins.length === 0 && (
          <p className="mb-4 rounded-lg bg-cream-50 p-3 text-xs text-forest-600">
            Map locations are unavailable because the recommended NGOs have not recorded coordinates.
          </p>
        )}
        {invitationError && <p role="alert" className="mb-3 text-sm text-red-600">{invitationError}</p>}
        <div className="space-y-3">
          {recommendations.map((recommendation) => (
            <article key={recommendation.ngoId} className="rounded-xl border border-cream-200 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-forest-900">{recommendation.organization}</p>
                  <p className="text-xs text-forest-500">{recommendation.ngoName} · {recommendation.area || 'Area not recorded'}</p>
                  <Badge tone={recommendation.verified ? 'green' : 'amber'}><ShieldCheck size={12} /> {recommendation.verified ? 'Verified NGO' : 'Verification unavailable'}</Badge>
                </div>
                <Badge tone="green">{recommendation.score}% match</Badge>
              </div>
              <div className="mt-3 grid gap-2 text-xs text-forest-700 sm:grid-cols-2">
                <p><strong>Distance:</strong> {recommendation.distanceKm === null ? 'Unavailable (coordinates missing)' : `${recommendation.distanceKm} km`}</p>
                <p><strong>Servings:</strong> {recommendation.availableServings ?? 'Not recorded'} available · {recommendation.requiredServings === null ? 'No servings requirement recorded' : `${recommendation.requiredServings}–${recommendation.requiredServingsMax} required`}</p>
              </div>
              <div className="mt-3">
                <p className="text-xs font-semibold text-forest-800">Food requirements</p>
                {recommendation.requirements.length > 0 ? (
                  <ul className="mt-1 space-y-1 text-xs text-forest-600">
                    {recommendation.requirements.slice(0, 3).map((need) => (
                      <li key={need.id}>{need.category}: {need.minQuantity}–{need.maxQuantity} {need.unit}{need.neededBy ? ` · needed by ${FMT(need.neededBy)}` : ''}</li>
                    ))}
                    {recommendation.requirements.length > 3 && <li>And {recommendation.requirements.length - 3} more open requirement(s)</li>}
                  </ul>
                ) : <p className="mt-1 text-xs text-forest-500">No open food requirements listed.</p>}
              </div>
              <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-forest-600">
                {recommendation.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
              <button
                type="button"
                onClick={() => inviteNgoToPickup(recommendation)}
                disabled={!isVerified || !recommendation.verified || recommendation.invitationStatus === 'pending' || recommendation.invitationStatus === 'accepted' || invitingNgoId !== null}
                className="btn-primary mt-4 w-full text-xs disabled:cursor-not-allowed disabled:opacity-60"
              >
                {invitingNgoId === recommendation.ngoId
                  ? 'Sending invitation...'
                  : recommendation.invitationStatus === 'pending'
                    ? 'Invitation sent'
                    : recommendation.invitationStatus === 'accepted'
                      ? 'Invitation accepted'
                      : recommendation.invitationStatus === 'declined' || recommendation.invitationStatus === 'expired' || recommendation.invitationStatus === 'cancelled'
                        ? 'Invite NGO again'
                        : 'Request pickup'}
              </button>
              <p className="mt-1 text-center text-[11px] text-forest-500">The NGO must accept; you will still review and approve its pickup request.</p>
            </article>
          ))}
        </div>
      </Modal>

      {completedReq && myOffers.find((o) => o.id === completedReq.offerId) && (
        <Certificate
          req={completedReq}
          offer={myOffers.find((o) => o.id === completedReq.offerId)!}
          onClose={() => setCompletedReq(null)}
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