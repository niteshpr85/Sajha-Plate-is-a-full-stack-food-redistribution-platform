import { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';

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
  const [offers, setOffers] = useState<FoodOffer[]>([]);
  const [needs, setNeeds] = useState<FoodNeed[]>([]);
  const [requests, setRequests] = useState<PickupRequest[]>([]);
  const [loading, setLoading] = useState(true);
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
    greeting: 'Thank you so much for sharing safe surplus food! Every meal reached people in need today.',
    notes: '',
    photo: undefined as string | undefined,
  });
  const [hoErr, setHoErr] = useState('');

  const loadNgoData = async () => {
    try {
      setLoading(true);
      await refreshMe();
      const [offRes, needRes, reqRes, predictionRes] = await Promise.all([
        apiFetch('/api/offers'),
        apiFetch('/api/needs'),
        apiFetch('/api/requests'),
        apiFetch('/api/needs/predictions'),
      ]);
      const offData = await offRes.json();
      const needData = await needRes.json();
      const reqData = await reqRes.json();
      const predictionData = await predictionRes.json();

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
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) {
      setNgoCoords(coordForArea(user.area));
      loadNgoData();
    }
  }, [user?.id]);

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
    } finally {
      setSubmitting(false);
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
        greeting: 'Thank you so much for sharing safe surplus food! Every meal reached people in need today.',
        notes: '',
        photo: undefined,
      });
      await loadNgoData();
    } finally {
      setSubmitting(false);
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
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-forest-900">NGO dashboard</h1>
          <p className="text-sm text-forest-500">
            Welcome, {user.name} ({user.organization}) — locate nearby surplus food on the live map and coordinate pickups.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={isVerified ? 'green' : 'amber'}>
            <ShieldCheck size={12} /> {isVerified ? 'Verified NGO' : 'Pending verification'}
          </Badge>
          <button
            onClick={detectMyLocation}
            disabled={locating}
            className="btn-secondary text-sm flex items-center gap-1.5"
          >
            <Navigation size={14} /> {locating ? 'Locating...' : 'Use my GPS'}
          </button>
          <button onClick={() => setShowNeedForm(true)} disabled={!isVerified} className="btn-accent">
            <Plus size={16} /> Post a food need
          </button>
        </div>
      </div>

      {!isVerified && (
        <div className="card p-4 mb-6 bg-amber-400/10 border-amber-400/30 flex items-start gap-3">
          <ShieldCheck size={18} className="text-amber-600 mt-0.5 shrink-0" />
          <p className="text-sm text-forest-700">
            Your NGO account is currently <strong>pending admin verification</strong>. You can explore the live map
            below, and once verified you will be able to request food pickups.
          </p>
        </div>
      )}

      {/* My needs */}
      {myNeeds.length > 0 && (
        <section className="mb-8">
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
      )}

      {isVerified && forecast && (
        <section className="card p-4 mb-8">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-serif text-lg font-semibold text-forest-900">Need planning estimate</h2>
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

      {/* Available offers with Live Map & Distance */}
      <section className="mb-10">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="font-serif text-lg font-semibold text-forest-900 flex items-center gap-2">
            <HandHeart size={18} className="text-forest-600" /> Available surplus food nearby
          </h2>
          <div className="flex items-center bg-cream-100 rounded-lg p-1">
            <button
              onClick={() => setView('map')}
              className={`px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-1.5 ${
                view === 'map' ? 'bg-white text-forest-900 shadow-soft' : 'text-forest-600'
              }`}
            >
              <MapIcon size={14} /> Live Map
            </button>
            <button
              onClick={() => setView('list')}
              className={`px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-1.5 ${
                view === 'list' ? 'bg-white text-forest-900 shadow-soft' : 'text-forest-600'
              }`}
            >
              <List size={14} /> Cards
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="card p-3 mb-4 flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-forest-400" />
            <input
              className="input pl-9"
              placeholder="Search food title, donor, area..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select className="input max-w-[150px]" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select className="input max-w-[150px]" value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">All areas</option>
            {AREAS.map((a) => (
              <option key={a.name}>{a.name}</option>
            ))}
          </select>
          <select
            className="input max-w-[170px]"
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
          >
            <option value="distance">Sort: Nearest first</option>
            <option value="deadline">Sort: Urgent deadline</option>
            <option value="recent">Sort: Most recent</option>
            <option value="match">Sort: Need match</option>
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
              <X size={14} /> Clear
            </button>
          )}
        </div>

        {loading ? (
          <div className="card p-6 text-sm text-forest-500">Loading live food offers...</div>
        ) : availableOffers.length === 0 ? (
          <EmptyState
            icon={<Search size={26} />}
            title="No available food offers right now"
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
      <section>
        <h2 className="font-serif text-lg font-semibold text-forest-900 mb-3">Your pickup requests</h2>
        {requests.length === 0 ? (
          <EmptyState
            icon={<HeartHandshake size={26} />}
            title="No pickup requests yet"
            message="Select any food offer on the map or list above to send a pickup request to the donor."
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
                          : ['ready_for_pickup', 'picked_up'].includes(r.status)
                          ? 'green'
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

                  {r.status === 'volunteer_assigned' && (
                    <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                      A volunteer accepted this pickup. The donor still needs to mark the food ready.
                    </p>
                  )}

                  {['approved', 'ready_for_pickup', 'picked_up'].includes(r.status) && (
                    <div className="mt-3 p-4 rounded-xl bg-forest-50 border border-forest-200 space-y-2">
                      <p className="text-sm text-forest-800 flex items-center gap-1.5">
                        <KeyRound size={14} /> Pickup verification code:{' '}
                        <span className="font-mono font-bold tracking-wider">{r.pickupCode}</span>
                      </p>
                      {offer?.address && (
                        <p className="text-xs text-forest-700">
                          <strong>Exact pickup address:</strong> {offer.address} ({offer.area})
                        </p>
                      )}
                      {offer?.donorPhone && (
                        <p className="text-xs text-forest-700">
                          <strong>Donor phone:</strong> {offer.donorPhone}
                        </p>
                      )}
                      {r.status === 'picked_up' && (
                        <p className="text-xs font-medium text-forest-700">
                          Volunteer collection is confirmed. Submit the quantity and handover details.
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
                            <ExternalLink size={13} /> Open Directions in Maps
                          </a>
                        )}
                        {(!r.volunteerId || r.status === 'picked_up') && (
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
                            <Camera size={13} /> Submit handover details
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {r.status === 'handover' && (
                    <div className="mt-3 p-3 rounded-lg bg-amber-400/10 border border-amber-400/30">
                      <p className="text-sm text-forest-800">
                        Collection photo and thank-you greeting sent! Waiting for the donor to confirm final completion.
                      </p>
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
        title="Post a food need"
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
              <label className="label">Category</label>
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
              <label className="label">Unit</label>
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
                <label className="label">Min quantity</label>
                <input
                  type="number"
                  min={1}
                  className="input"
                  value={needForm.minQty}
                  onChange={(e) => setNeedForm({ ...needForm, minQty: +e.target.value })}
                />
              </div>
              <div>
                <label className="label">Max quantity</label>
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
              <label className="label">Needed by</label>
              <input
                type="datetime-local"
                className="input"
                value={toLocalInput(needForm.neededBy)}
                onChange={(e) => setNeedForm({ ...needForm, neededBy: new Date(e.target.value).getTime() })}
              />
            </div>
            <div>
              <label className="label">Area</label>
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
              <label className="label">Notes</label>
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
        title="Confirm Food Collection & Thank the Donor"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setHandoverReq(null)}>
              Cancel
            </button>
            <button disabled={submitting} className="btn-primary" form="ho-form" type="submit">
              {submitting ? 'Submitting...' : 'Submit Collection & Greeting'}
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
              <label className="label">Actual quantity collected</label>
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
              <label className="label">Unit</label>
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
              <Heart size={14} className="text-amber-500 fill-amber-500" /> Heartfelt thank-you greeting for the donor
            </label>
            <textarea
              className="input"
              rows={2}
              value={handover.greeting}
              onChange={(e) => setHandover({ ...handover, greeting: e.target.value })}
              placeholder="Write a warm message thanking the donor..."
            />
          </div>

          <div>
            <label className="label">Upload collection / distribution photo</label>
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
            <label className="label">Additional handover remarks (optional)</label>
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
    </div>
  );
}

function labelReq(s: PickupRequest['status']) {
  return {
    pending: 'Request sent',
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

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-forest-500">{label}</p>
      <p className="text-forest-800 font-medium">{value}</p>
    </div>
  );
}