import type {
  DB,
  FoodOffer,
  PickupRequest,
  Notification,
  RequestStatus,
  OfferStatus,
} from './types';

const STORAGE_KEY = 'sajha-plate-db-v2';

export const AREAS = [
  { name: 'Gomti Nagar', lat: 26.8496, lng: 81.0072 },
  { name: 'Hazratganj', lat: 26.8543, lng: 80.9448 },
  { name: 'Indira Nagar', lat: 26.8841, lng: 80.9946 },
  { name: 'Aliganj', lat: 26.8916, lng: 80.9462 },
  { name: 'Alambagh', lat: 26.8099, lng: 80.9016 },
  { name: 'Mahanagar', lat: 26.8756, lng: 80.9634 },
  { name: 'Aminabad', lat: 26.8442, lng: 80.9272 },
  { name: 'Jankipuram', lat: 26.9185, lng: 80.9498 },
  { name: 'Chinhat', lat: 26.8753, lng: 81.0456 },
  { name: 'Charbagh', lat: 26.8318, lng: 80.9197 },
];

const LEGACY_COORDS: Record<string, { lat: number; lng: number }> = {
  Lazimpat: { lat: 26.8543, lng: 80.9448 },
  Patan: { lat: 26.8496, lng: 81.0072 },
  Boudha: { lat: 26.8841, lng: 80.9946 },
  Thamel: { lat: 26.8916, lng: 80.9462 },
  Baneshwor: { lat: 26.8099, lng: 80.9016 },
  Kalanki: { lat: 26.8756, lng: 80.9634 },
};

export const CATEGORIES = [
  'Cooked meal',
  'Rice & grains',
  'Vegetables',
  'Fruits',
  'Bakery',
  'Dairy',
  'Beverages',
  'Packaged',
  'Other',
];

export const UNITS = ['kg', 'litres', 'portions', 'boxes', 'trays'];

const coordFor = (area: string) =>
  AREAS.find((a) => a.name.toLowerCase() === (area || '').toLowerCase()) ??
  LEGACY_COORDS[area] ??
  AREAS[0];

export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}

function emptyDB(): DB {
  return {
    users: [],
    offers: [],
    needs: [],
    requests: [],
    records: [],
    notifications: [],
    currentUserId: null,
  };
}

export function loadDB(): DB {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyDB();
    return JSON.parse(raw) as DB;
  } catch {
    return emptyDB();
  }
}

export function saveDB(db: DB) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

export function resetDB(): DB {
  const fresh = emptyDB();
  saveDB(fresh);
  return fresh;
}

export function notify(db: DB, userId: string, text: string, kind: Notification['kind'] = 'info') {
  db.notifications.unshift({
    id: uid('ntf'),
    userId,
    text,
    read: false,
    createdAt: Date.now(),
    kind,
  });
}

export function offerStatusFor(offer: FoodOffer): OfferStatus {
  if (offer.status === 'cancelled' || offer.status === 'closed') return offer.status;
  if (offer.pickupDeadline && Date.now() > offer.pickupDeadline) return 'expired';
  return offer.status;
}

export function reqStatusFor(req: PickupRequest): RequestStatus {
  return req.status;
}

export function recordId(): string {
  return 'SP-' + new Date().getFullYear() + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
}

export function pickupCode(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
}

export function coordForArea(area: string) {
  return coordFor(area);
}