export type Role = 'donor' | 'ngo' | 'volunteer' | 'admin';
export type AccountStatus = 'pending' | 'verified' | 'rejected';
export type OfferStatus = 'available' | 'matched' | 'closed' | 'expired' | 'cancelled';
export type RequestStatus =
  | 'pending'
  | 'approved'
  | 'volunteer_assigned'
  | 'ready_for_pickup'
  | 'heading_to_pickup'
  | 'arrived_at_donor'
  | 'picked_up'
  | 'in_transit'
  | 'arrived_at_ngo'
  | 'handover'
  | 'completed'
  | 'declined'
  | 'cancelled';

export interface User {
  id: string;
  role: Role;
  name: string;
  organization: string;
  email: string;
  phone: string;
  area: string;
  password: string;
  status: AccountStatus;
  createdAt: number;
  lat: number;
  lng: number;
  volunteerAvailable?: boolean;
}

export interface FoodOffer {
  id: string;
  donorId: string;
  donorName: string;
  donorOrg: string;
  donorPhone?: string;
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
  status: OfferStatus;
  createdAt: number;
  lat: number;
  lng: number;
}

export interface FoodNeed {
  id: string;
  ngoId: string;
  ngoName: string;
  ngoOrg: string;
  category: string;
  minQty: number;
  maxQty: number;
  unit: string;
  neededBy: number;
  area: string;
  notes: string;
  status: 'open' | 'fulfilled' | 'closed';
  createdAt: number;
}

export interface PickupRequest {
  id: string;
  offerId: string;
  offerTitle?: string;
  ngoId: string;
  ngoName: string;
  ngoOrg: string;
  ngoPhone?: string;
  donorId: string;
  donorOrg?: string;
  donorName?: string;
  status: RequestStatus;
  message: string;
  pickupCode?: string;
  volunteerId?: string | null;
  assignedToMe?: boolean;
  category?: string;
  quantity?: number | null;
  servings?: number | null;
  unit?: string;
  distanceKm?: number | null;
  donorReadyAt?: number | null;
  ngoArea?: string;
  ngoLat?: number | null;
  ngoLng?: number | null;
  offerArea?: string;
  pickupDeadline?: number;
  offerAddress?: string;
  offerLat?: number | null;
  offerLng?: number | null;
  donorPhone?: string;
  actualQty?: number;
  actualUnit?: string;
  handoverNotes?: string;
  ngoGreeting?: string;
  proofPhoto?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  recordId?: string;
}

export interface Notification {
  id: string;
  userId: string;
  text: string;
  messageKey?: string;
  messageParams?: Record<string, string | number>;
  read: boolean;
  createdAt: number;
  kind: 'info' | 'success' | 'warning';
}

export interface DonationRecord {
  id: string;
  offerId: string;
  donorId: string;
  donorOrg: string;
  donorName: string;
  ngoId: string;
  ngoOrg: string;
  ngoName: string;
  quantity: number;
  unit: string;
  servings: number;
  completedAt: number;
  title: string;
  category: string;
  ngoGreeting?: string;
  proofPhoto?: string;
}

export interface DB {
  users: User[];
  offers: FoodOffer[];
  needs: FoodNeed[];
  requests: PickupRequest[];
  records: DonationRecord[];
  notifications: Notification[];
  currentUserId: string | null;
}