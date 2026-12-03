import { useEffect, useMemo, useState } from 'react';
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
  score: number;
  distanceKm: number | null;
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

const emptyForm = (donorArea: string): OfferForm => {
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
    allergens: 'None declared',
    lat: c.lat,
    lng: c.lng,
  };
};

export default function DonorDashboard() {
  const { user, refreshMe } = useApp();
  const [offers, setOffers] = useState<FoodOffer[]>([]);
  const [requests, setRequests] = useState<PickupRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<FoodOffer | null>(null);
  const [confirm, setConfirm] = useState<{
    type: 'cancel' | 'approve' | 'decline' | 'complete';
    id: string;
    label: string;
  } | null>(null);
  const [completedReq, setCompletedReq] = useState<PickupRequest | null>(null);
  const [form, setForm] = useState<OfferForm>(emptyForm(user?.area ?? AREAS[0].name));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [recommendationOffer, setRecommendationOffer] = useState<FoodOffer | null>(null);
  const [recommendations, setRecommendations] = useState<NGORecommendation[]>([]);
  const [recommendationsLoading, setRecommendationsLoading] = useState(false);
  const [recommendationsError, setRecommendationsError] = useState('');
  const [photoAssistantLoading, setPhotoAssistantLoading] = useState(false);
  const [photoAssistantText, setPhotoAssistantText] = useState('');

  const loadDonorData = async () => {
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
  };

  useEffect(() => {
    if (user) {
      loadDonorData();
    }
  }, [user?.id]);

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

  if (!user) return null;
  const isVerified = user.status === 'verified';

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(user.area));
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
    setErr('');
    setShowForm(true);
  };

  const handleAreaChange = (newArea: string) => {
    const c = coordForArea(newArea);
    setForm((f) => ({ ...f, area: newArea, lat: c.lat, lng: c.lng }));
  };

  const useMyGpsLocation = () => {
    if (!navigator.geolocation) {
      setErr('Geolocation is not supported by your browser.');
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
        setErr('Unable to detect GPS location. You can click anywhere on the map to drop a pin.');
        setLocating(false);
      }
    );
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!isVerified) {
      setErr('Your account is pending admin verification.');
      return;
    }
    if (!form.title.trim() || !form.address.trim() || form.quantity <= 0) {
      setErr('Food title, exact pickup address, and a positive quantity are required.');
      return;
    }
    if (form.pickupDeadline <= form.readyAt) {
      setErr('Pickup deadline must be after the ready time.');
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

  const getRecommendations = async (offer: FoodOffer) => {
    setRecommendationOffer(offer);
    setRecommendations([]);
    setRecommendationsError('');
    setRecommendationsLoading(true);
    try {
      const response = await apiFetch(`/api/offers/${offer.id}/recommendations`);
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load NGO recommendations.');
      setRecommendations(data.recommendations || []);
    } catch (cause) {
      setRecommendationsError(cause instanceof Error ? cause.message : 'Could not load NGO recommendations.');
    } finally {
      setRecommendationsLoading(false);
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
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not mark food ready.');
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
      setConfirm(null);
      await loadDonorData();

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
    <div className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-forest-900">Donor dashboard</h1>
          <p className="text-sm text-forest-500">
            Welcome, {user.name} ({user.organization}) — manage surplus food offers and impact certificates.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={isVerified ? 'green' : 'amber'}>
            <ShieldCheck size={12} /> {isVerified ? 'Verified donor' : 'Pending verification'}
          </Badge>
          <button onClick={openCreate} disabled={!isVerified} className="btn-primary">
            <Plus size={16} /> New food offer
          </button>
        </div>
      </div>

      {!isVerified && (
        <div className="card p-4 mb-6 bg-amber-400/10 border-amber-400/30 flex items-start gap-3">
          <ShieldCheck size={18} className="text-amber-600 mt-0.5 shrink-0" />
          <p className="text-sm text-forest-700">
            Your account is currently <strong>pending admin verification</strong>. Once verified by the administrator,
            you will be able to post surplus food offers and coordinate pickups.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
        <ImpactStat label="Offers posted" value={myOffers.length} icon={Package} tone="forest" />
        <ImpactStat label="Pickup requests" value={requests.length} icon={Users} tone="amber" />
        <ImpactStat label="Completed donations" value={completedDonations.length} icon={Award} tone="forest" />
        <ImpactStat label="Estimated meals shared" value={totalServingsDonated} icon={Utensils} tone="amber" />
      </div>

      {completedDonations.length > 0 && (
        <section className="mb-10">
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
      )}

      <section className="mb-10">
        <h2 className="font-serif text-lg font-semibold text-forest-900 mb-3">Your surplus food offers</h2>
        {loading ? (
          <div className="card p-6 text-sm text-forest-500">Loading your offers...</div>
        ) : myOffers.length === 0 ? (
          <EmptyState
            icon={<Package size={26} />}
            title="No offers posted yet"
            message="Post your first surplus food offer with a map pin so verified NGOs nearby can coordinate pickup."
            action={
              isVerified && (
                <button className="btn-primary" onClick={openCreate}>
                  <Plus size={15} /> New food offer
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
                        {status}
                      </Badge>
                    </div>
                    <p className="text-xs text-forest-500 mt-1">
                      {o.quantity} {o.unit} · ~{o.servings} servings · {o.area}
                    </p>
                    <p className="text-xs text-forest-600 mt-2 flex items-center gap-1">
                      <Clock size={12} /> Pickup by {FMT(o.pickupDeadline)}
                    </p>
                    {reqs.length > 0 && (
                      <p className="text-xs text-amber-600 mt-1 font-medium">
                        {reqs.length} pickup request{reqs.length > 1 ? 's' : ''} received
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-cream-200">
                      <button onClick={() => openEdit(o)} className="btn-ghost text-xs flex-1">
                        <Pencil size={13} /> Edit
                      </button>
                      {(status === 'available' || status === 'matched') && (
                        <button onClick={() => getRecommendations(o)} className="btn-secondary text-xs flex-1">
                          <Sparkles size={13} /> Find NGOs
                        </button>
                      )}
                      {(status === 'available' || status === 'matched') && (
                        <button
                          onClick={() =>
                            setConfirm({ type: 'cancel', id: o.id, label: `Cancel offer "${o.title}"?` })
                          }
                          className="btn-danger text-xs flex-1"
                        >
                          <Ban size={13} /> Cancel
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

      <section>
        <h2 className="font-serif text-lg font-semibold text-forest-900 mb-3">NGO pickup requests</h2>
        {actionError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{actionError}</p>}
        {requests.length === 0 ? (
          <EmptyState
            icon={<Users size={26} />}
            title="No pickup requests yet"
            message="When a verified NGO requests one of your food offers, you can review and approve it here."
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
                          : r.status === 'picked_up'
                          ? 'amber'
                          : r.status === 'handover'
                          ? 'amber'
                          : r.status === 'completed'
                          ? 'green'
                          : 'red'
                      }
                    >
                      {labelReq(r.status)}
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

                  {['approved', 'volunteer_assigned', 'ready_for_pickup', 'picked_up'].includes(r.status) && (
                    <div className="mt-3 p-3 rounded-lg bg-forest-50 border border-forest-200 text-sm">
                      <p className="flex items-center gap-1.5 text-forest-800">
                        <KeyRound size={14} /> Pickup verification code:{' '}
                        <span className="font-mono font-bold tracking-wider">{r.pickupCode}</span>
                      </p>
                      <p className="text-xs text-forest-500 mt-1">
                        {r.ngoOrg} can view your pickup details. Share this code with the assigned collector.
                      </p>
                      {r.status === 'approved' || r.status === 'volunteer_assigned' ? (
                        <button onClick={() => markReady(r.id)} className="btn-primary text-xs mt-3">
                          <Check size={13} /> Mark food ready for pickup
                        </button>
                      ) : r.status === 'ready_for_pickup' ? (
                        <p className="mt-2 text-xs font-medium text-forest-700">Food is marked ready; waiting for collection confirmation.</p>
                      ) : (
                        <p className="mt-2 text-xs font-medium text-forest-700">Collection confirmed; waiting for the NGO's handover details.</p>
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
        title={editing ? 'Edit surplus food offer' : 'Post surplus food offer'}
        size="lg"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setShowForm(false)}>
              Cancel
            </button>
            <button className="btn-primary" disabled={saving} form="offer-form" type="submit">
              {saving ? 'Saving...' : editing ? 'Save changes' : 'Publish offer'}
            </button>
          </>
        }
      >
        <form id="offer-form" onSubmit={save} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="label">Food title</label>
              <input
                className="input"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Fresh Veg Pulao & Dal from Corporate Event"
              />
            </div>
            <div>
              <label className="label">Category</label>
              <select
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
                <label className="label">Quantity</label>
                <input
                  type="number"
                  min={1}
                  step="0.5"
                  className="input"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: +e.target.value })}
                />
              </div>
              <div>
                <label className="label">Unit</label>
                <select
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
              <label className="label">Estimated servings (meals)</label>
              <input
                type="number"
                min={1}
                className="input"
                value={form.servings}
                onChange={(e) => setForm({ ...form, servings: +e.target.value })}
              />
            </div>
            <div>
              <label className="label">Area / Locality</label>
              <select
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
              <label className="label">Ready for pickup at</label>
              <input
                type="datetime-local"
                className="input"
                value={toLocalInput(form.readyAt)}
                onChange={(e) => setForm({ ...form, readyAt: new Date(e.target.value).getTime() })}
              />
            </div>
            <div>
              <label className="label">Pickup deadline (safe before)</label>
              <input
                type="datetime-local"
                className="input"
                value={toLocalInput(form.pickupDeadline)}
                onChange={(e) => setForm({ ...form, pickupDeadline: new Date(e.target.value).getTime() })}
              />
            </div>

            <div className="sm:col-span-2 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="label mb-0 flex items-center gap-1.5">
                  <MapPin size={14} className="text-forest-600" /> Pin pickup location on map{' '}
                  <span className="text-xs font-normal text-forest-400">(click map or use GPS)</span>
                </label>
                <button
                  type="button"
                  onClick={useMyGpsLocation}
                  disabled={locating}
                  className="btn-secondary text-xs py-1 px-2.5 flex items-center gap-1"
                >
                  <Navigation size={12} /> {locating ? 'Detecting GPS...' : 'Use my current GPS'}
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
              <label className="label">
                Exact pickup address <span className="text-xs text-forest-400">(unlocked for NGO only after approval)</span>
              </label>
              <input
                className="input"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Building name, gate number, street, landmark"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Storage & food safety instructions</label>
              <input
                className="input"
                value={form.storage}
                onChange={(e) => setForm({ ...form, storage: e.target.value })}
                placeholder="e.g. Packed in sanitized hot containers; consume within 4 hours"
              />
            </div>
            <div>
              <label className="label">Allergens</label>
              <input
                className="input"
                value={form.allergens}
                onChange={(e) => setForm({ ...form, allergens: e.target.value })}
                placeholder="e.g. Contains dairy, nuts"
              />
            </div>
            <div>
              <label className="label">Food photo (optional)</label>
              <label className="input cursor-pointer flex items-center gap-2 text-forest-500 hover:bg-cream-50">
                <Camera size={16} /> {form.photo ? 'Change photo' : 'Upload food photo'}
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
          {err && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</p>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        title="Please confirm"
        message={confirm?.label ?? ''}
        tone={confirm?.type === 'cancel' || confirm?.type === 'decline' ? 'danger' : 'default'}
        confirmLabel={confirm?.type === 'approve' ? 'Approve' : confirm?.type === 'complete' ? 'Confirm' : 'Yes'}
        onConfirm={doConfirm}
        onCancel={() => setConfirm(null)}
      />

      <Modal
        open={!!recommendationOffer}
        onClose={() => setRecommendationOffer(null)}
        title={`NGO suggestions${recommendationOffer ? ` for ${recommendationOffer.title}` : ''}`}
      >
        <p className="mb-3 text-xs text-forest-600">
          Suggestions are ranked by food needs, quantity, distance, and pickup timing. You still review and approve every request.
        </p>
        {recommendationsLoading && <p className="text-sm text-forest-600">Finding suitable verified NGOs...</p>}
        {recommendationsError && <p role="alert" className="text-sm text-red-600">{recommendationsError}</p>}
        {!recommendationsLoading && !recommendationsError && recommendations.length === 0 && (
          <p className="text-sm text-forest-600">No verified NGOs are available for this offer yet.</p>
        )}
        <div className="space-y-2">
          {recommendations.map((recommendation) => (
            <div key={recommendation.ngoId} className="rounded-lg border border-cream-200 p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-forest-900">{recommendation.organization}</p>
                  <p className="text-xs text-forest-500">{recommendation.ngoName} · {recommendation.area}</p>
                </div>
                <Badge tone="green">{recommendation.score}% match</Badge>
              </div>
              <ul className="mt-2 list-disc pl-4 text-xs text-forest-600">
                {recommendation.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            </div>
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
    </div>
  );
}

function ImpactStat({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  icon: typeof Package;
  tone: 'forest' | 'amber';
}) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-1.5 mb-1">
        <Icon size={15} className={tone === 'forest' ? 'text-forest-600' : 'text-amber-500'} />
        <span className="text-xs text-forest-500">{label}</span>
      </div>
      <p className="text-2xl font-serif font-semibold text-forest-900">{value}</p>
    </div>
  );
}

function labelReq(s: PickupRequest['status']) {
  return {
    pending: 'Request received',
    approved: 'Approved for pickup',
    volunteer_assigned: 'Volunteer assigned',
    ready_for_pickup: 'Ready for pickup',
    picked_up: 'Picked up',
    handover: 'Collection submitted',
    completed: 'Completed',
    declined: 'Declined',
    cancelled: 'Cancelled',
  }[s];
}