import type { DonationRecord, User } from '@/lib/types';

export interface ImpactTotals {
  totalDonations: number;
  totalQuantity: number;
  totalServings: number;
  donorCount: number;
  ngoCount: number;
  mealsEquivalent: number;
}

export function computeImpact(records: DonationRecord[], users: User[]): ImpactTotals {
  const totalQuantity = records.reduce((s, r) => s + (r.quantity || 0), 0);
  const totalServings = records.reduce((s, r) => s + (r.servings || 0), 0);
  return {
    totalDonations: records.length,
    totalQuantity,
    totalServings,
    donorCount: users.filter((u) => u.role === 'donor' && u.status === 'verified').length,
    ngoCount: users.filter((u) => u.role === 'ngo' && u.status === 'verified').length,
    mealsEquivalent: totalServings || totalQuantity,
  };
}
