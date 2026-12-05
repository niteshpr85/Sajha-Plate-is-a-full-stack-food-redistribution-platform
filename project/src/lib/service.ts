import type { DB, FoodOffer, FoodNeed, User, PickupRequest, RequestStatus } from './types';
import { uid, recordId, pickupCode, notify, distanceKm } from './store';

export function createOffer(db: DB, donor: User, data: Partial<FoodOffer>): FoodOffer {
  const offer: FoodOffer = {
    id: uid('offer'),
    donorId: donor.id,
    donorName: donor.name,
    donorOrg: donor.organization,
    title: data.title ?? '',
    category: data.category ?? 'Cooked meal',
    quantity: data.quantity ?? 0,
    unit: data.unit ?? 'kg',
    servings: data.servings ?? 0,
    readyAt: data.readyAt ?? Date.now(),
    pickupDeadline: data.pickupDeadline ?? Date.now() + 6 * 3600_000,
    area: data.area ?? donor.area,
    address: data.address ?? '',
    storage: data.storage ?? '',
    allergens: data.allergens ?? 'None declared',
    photo: data.photo,
    status: 'available',
    createdAt: Date.now(),
    lat: data.lat ?? donor.lat,
    lng: data.lng ?? donor.lng,
  };
  db.offers.unshift(offer);
  return offer;
}

export function updateOffer(db: DB, offerId: string, patch: Partial<FoodOffer>) {
  const o = db.offers.find((x) => x.id === offerId);
  if (o) Object.assign(o, patch);
}

export function cancelOffer(db: DB, offerId: string) {
  const o = db.offers.find((x) => x.id === offerId);
  if (!o) return;
  o.status = 'cancelled';
  // cancel linked pending requests
  db.requests
    .filter((r) => r.offerId === offerId && r.status === 'pending')
    .forEach((r) => {
      r.status = 'cancelled';
      r.updatedAt = Date.now();
      notify(db, r.ngoId, `Offer "${o.title}" was cancelled by the donor. Your request was cancelled.`, 'warning');
    });
}

export function closeOffer(db: DB, offerId: string, byAdmin = true) {
  const o = db.offers.find((x) => x.id === offerId);
  if (!o) return;
  o.status = 'closed';
  if (byAdmin) notify(db, o.donorId, `Your offer "${o.title}" was closed by the admin.`, 'warning');
}

export function createNeed(db: DB, ngo: User, data: Partial<FoodNeed>): FoodNeed {
  const need: FoodNeed = {
    id: uid('need'),
    ngoId: ngo.id,
    ngoName: ngo.name,
    ngoOrg: ngo.organization,
    category: data.category ?? 'Cooked meal',
    minQty: data.minQty ?? 1,
    maxQty: data.maxQty ?? 10,
    unit: data.unit ?? 'kg',
    neededBy: data.neededBy ?? Date.now() + 24 * 3600_000,
    area: data.area ?? ngo.area,
    notes: data.notes ?? '',
    status: 'open',
    createdAt: Date.now(),
  };
  db.needs.unshift(need);
  return need;
}

export function createRequest(db: DB, offer: FoodOffer, ngo: User, message: string): PickupRequest | { error: string } {
  const existing = db.requests.find(
    (r) => r.offerId === offer.id && r.ngoId === ngo.id && !['declined', 'cancelled'].includes(r.status),
  );
  if (existing) return { error: 'You already have an active request for this offer.' };
  if (offer.status === 'cancelled' || offer.status === 'closed')
    return { error: 'This offer is no longer available.' };
  if (Date.now() > offer.pickupDeadline) return { error: 'This offer has passed its pickup deadline.' };

  const req: PickupRequest = {
    id: uid('req'),
    offerId: offer.id,
    ngoId: ngo.id,
    ngoName: ngo.name,
    ngoOrg: ngo.organization,
    donorId: offer.donorId,
    status: 'pending',
    message,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  db.requests.unshift(req);
  // Mark offer as matched if at least one pending request
  offer.status = 'matched';
  notify(db, offer.donorId, `${ngo.organization} requested your offer "${offer.title}". Review and approve.`, 'info');
  notify(db, ngo.id, `Your request for "${offer.title}" was sent to ${offer.donorOrg}.`, 'success');
  return req;
}

export function approveRequest(db: DB, reqId: string): PickupRequest | undefined {
  const req = db.requests.find((r) => r.id === reqId);
  if (!req || req.status !== 'pending') return;
  req.status = 'approved';
  req.pickupCode = pickupCode();
  req.updatedAt = Date.now();
  notify(db, req.ngoId, `Your request for an offer was approved. Pickup code: ${req.pickupCode}.`, 'success');
  // decline other pending requests on same offer with note
  db.requests
    .filter((r) => r.offerId === req.offerId && r.id !== reqId && r.status === 'pending')
    .forEach((r) => {
      r.status = 'declined';
      r.updatedAt = Date.now();
      notify(db, r.ngoId, `Another NGO was approved for the offer you requested.`, 'warning');
    });
  return req;
}

export function declineRequest(db: DB, reqId: string) {
  const req = db.requests.find((r) => r.id === reqId);
  if (!req || req.status !== 'pending') return;
  req.status = 'declined';
  req.updatedAt = Date.now();
  notify(db, req.ngoId, `Your request was declined by the donor.`, 'warning');
}

export function submitHandover(
  db: DB,
  reqId: string,
  actualQty: number,
  actualUnit: string,
  notes: string,
  proofPhoto?: string,
): PickupRequest | undefined {
  const req = db.requests.find((r) => r.id === reqId);
  if (!req || req.status !== 'approved') return;
  req.status = 'handover';
  req.actualQty = actualQty;
  req.actualUnit = actualUnit;
  req.handoverNotes = notes;
  req.proofPhoto = proofPhoto;
  req.updatedAt = Date.now();
  notify(db, req.donorId, `${req.ngoOrg} submitted handover details. Please confirm completion.`, 'info');
  return req;
}

export function confirmCompletion(db: DB, reqId: string): PickupRequest | undefined {
  const req = db.requests.find((r) => r.id === reqId);
  if (!req || req.status !== 'handover') return;
  req.status = 'completed';
  req.completedAt = Date.now();
  req.updatedAt = Date.now();
  const offer = db.offers.find((o) => o.id === req.offerId);
  if (offer) offer.status = 'closed';
  const rid = recordId();
  req.recordId = rid;
  db.records.unshift({
    id: rid,
    offerId: req.offerId,
    donorId: req.donorId,
    donorOrg: offer?.donorOrg ?? req.ngoOrg,
    donorName: offer?.donorName ?? '',
    ngoId: req.ngoId,
    ngoOrg: req.ngoOrg,
    ngoName: req.ngoName,
    quantity: req.actualQty ?? 0,
    unit: req.actualUnit ?? '',
    servings: offer?.servings ?? 0,
    completedAt: req.completedAt,
    title: offer?.title ?? '',
    category: offer?.category ?? '',
  });
  notify(db, req.donorId, `Donation completed. Record ${rid} created.`, 'success');
  notify(db, req.ngoId, `Donation completed. Record ${rid} created.`, 'success');
  return req;
}

export function cancelRequest(db: DB, reqId: string) {
  const req = db.requests.find((r) => r.id === reqId);
  if (!req || !['pending', 'approved'].includes(req.status)) return;
  req.status = 'cancelled';
  req.updatedAt = Date.now();
  notify(db, req.donorId, `${req.ngoOrg} cancelled their request.`, 'info');
}

export type MatchReason = { label: string; ok: boolean };

export function matchScore(
  offer: FoodOffer,
  need: FoodNeed,
  ngo: User,
): { score: number; reasons: MatchReason[] } {
  let score = 0;
  const reasons: MatchReason[] = [];
  if (offer.category === need.category) {
    score += 40;
    reasons.push({ label: 'Category matches your need', ok: true });
  } else {
    reasons.push({ label: 'Category differs from your need', ok: false });
  }
  const inRange = offer.quantity >= need.minQty && offer.quantity <= need.maxQty;
  if (inRange) {
    score += 25;
    reasons.push({ label: 'Quantity is within your requested range', ok: true });
  } else if (offer.quantity >= need.minQty) {
    score += 12;
    reasons.push({ label: 'Quantity meets your minimum but exceeds max', ok: false });
  } else {
    reasons.push({ label: 'Quantity below your minimum', ok: false });
  }
  // timing overlap
  if (offer.readyAt <= need.neededBy && offer.pickupDeadline <= need.neededBy + 2 * 3600_000) {
    score += 20;
    reasons.push({ label: 'Pickup window fits your needed-by time', ok: true });
  } else {
    reasons.push({ label: 'Pickup window may not fit your needed-by time', ok: false });
  }
  const d = distanceKm({ lat: ngo.lat, lng: ngo.lng }, { lat: offer.lat, lng: offer.lng });
  if (d <= 3) {
    score += 15;
    reasons.push({ label: `Close by — about ${d} km away`, ok: true });
  } else if (d <= 8) {
    score += 8;
    reasons.push({ label: `Moderate distance — about ${d} km away`, ok: false });
  } else {
    reasons.push({ label: `Far away — about ${d} km away`, ok: false });
  }
  return { score: Math.min(100, score), reasons };
}

export function statusLabel(s: RequestStatus): string {
  return {
    pending: 'Request received',
    approved: 'Approved for pickup',
    volunteer_assigned: 'Volunteer assigned',
    ready_for_pickup: 'Ready for pickup',
    heading_to_pickup: 'Heading to pickup',
    arrived_at_donor: 'Arrived at donor',
    picked_up: 'Picked up',
    in_transit: 'In transit',
    arrived_at_ngo: 'Arrived at NGO',
    handover: 'Handover submitted',
    completed: 'Completed',
    declined: 'Declined',
    cancelled: 'Cancelled',
  }[s];
}
