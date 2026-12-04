import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/context';
import type { DonationRecord } from '@/lib/types';
import { Link } from 'react-router-dom';
import {
  HandHeart,
  HeartHandshake,
  Utensils,
  Package,
  TrendingUp,
  Award,
  ArrowRight,
  Heart,
} from 'lucide-react';
import EmptyState from '@/components/EmptyState';

const fmt = (n: number | string) => typeof n === 'number' ? n.toLocaleString() : n;

export default function Impact() {
  const [records, setRecords] = useState<DonationRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch('/api/records');
        const data = await res.json();
        if (data.ok) {
          setRecords(data.records || []);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const totals = useMemo(() => {
    const totalDonations = records.length;
    const mealsServed = records.reduce((s, r) => s + (r.servings || 0), 0);
    const quantitiesByUnit = new Map<string, number>();
    records.forEach((record) => {
      const unit = record.unit || 'unspecified';
      quantitiesByUnit.set(unit, (quantitiesByUnit.get(unit) || 0) + (record.quantity || 0));
    });
    const quantitySummary = Array.from(quantitiesByUnit.entries())
      .map(([unit, quantity]) => `${Math.round(quantity * 10) / 10} ${unit}`)
      .join(' · ') || '0';
    const activeNgos = new Set(records.map((r) => r.ngoId)).size;
    return { totalDonations, mealsServed, quantitySummary, activeNgos };
  }, [records]);

  const cards = [
    { icon: HandHeart, label: 'Completed donations', value: totals.totalDonations, suffix: '', tone: 'forest' as const },
    { icon: Utensils, label: 'Estimated servings recorded', value: totals.mealsServed, suffix: '', tone: 'amber' as const },
    { icon: Package, label: 'Completed quantity by unit', value: totals.quantitySummary, suffix: '', tone: 'forest' as const },
    { icon: HeartHandshake, label: 'Partner NGOs served', value: totals.activeNgos, suffix: '', tone: 'amber' as const },
  ];

  const storiesWithGreetingOrPhoto = useMemo(
    () => records.filter((r) => r.ngoGreeting || r.proofPhoto).slice(0, 6),
    [records]
  );

  return (
    <div className="max-w-6xl mx-auto px-4 py-12">
      <div className="text-center mb-8">
        <span className="badge bg-forest-100 text-forest-700 mb-3">
          <Award size={13} /> Verified Community Impact
        </span>
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-forest-900">
          Every surplus plate shared counts
        </h1>
        <p className="text-forest-600 mt-3 max-w-2xl mx-auto text-sm">
          Live figures recorded from donor-confirmed surplus food handovers coordinated between donors and partner NGOs on
          Sajha Plate.
        </p>
        <p className="mx-auto mt-2 max-w-2xl text-xs text-forest-500">
          Serving counts are estimates entered during offer creation; food quantities remain separated by unit and are not converted into environmental claims.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c, i) => (
          <div key={i} className="card p-5">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${
                c.tone === 'forest' ? 'bg-forest-100 text-forest-700' : 'bg-amber-400/15 text-amber-600'
              }`}
            >
              <c.icon size={20} />
            </div>
            <p className="text-2xl sm:text-3xl font-serif font-semibold text-forest-900">
              {fmt(c.value)}
              {c.suffix ?? ''}
            </p>
            <p className="text-xs text-forest-500 mt-1">{c.label}</p>
          </div>
        ))}
      </div>

      {/* NGO Greeting & Photo Wall */}
      {storiesWithGreetingOrPhoto.length > 0 && (
        <section className="mt-10">
          <h2 className="font-serif text-xl font-semibold text-forest-900 mb-4 flex items-center gap-2">
            <Heart size={20} className="text-amber-500 fill-amber-500" /> Community gratitude & distribution highlights
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {storiesWithGreetingOrPhoto.map((r) => (
              <div key={r.id} className="card overflow-hidden flex flex-col">
                {r.proofPhoto && (
                  <img
                    src={r.proofPhoto}
                    alt={r.title}
                    className="h-40 w-full object-cover"
                    loading="lazy"
                    decoding="async"
                  />
                )}
                <div className="p-4 flex-1 flex flex-col">
                  <p className="text-xs font-semibold text-amber-700">
                    {r.ngoOrg} thanked {r.donorOrg}
                  </p>
                  <p className="font-serif font-semibold text-forest-900 mt-0.5">
                    {r.title} ({r.quantity} {r.unit} · ~{r.servings} meals)
                  </p>
                  {r.ngoGreeting && (
                    <p className="text-xs italic text-forest-700 mt-2 bg-cream-50 p-2.5 rounded-lg border border-cream-200">
                      “{r.ngoGreeting}”
                    </p>
                  )}
                  <p className="text-[11px] text-forest-400 mt-auto pt-3 font-mono">
                    {r.id} · {new Date(r.completedAt).toLocaleDateString()}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="mt-10">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-serif text-xl font-semibold text-forest-900 flex items-center gap-2">
            <TrendingUp size={20} className="text-forest-600" /> Verified donation ledger
          </h2>
          <span className="text-xs text-forest-500">Live SQLite records</span>
        </div>

        {loading ? (
          <div className="card p-6 text-sm text-forest-500">Loading verified impact records...</div>
        ) : records.length === 0 ? (
          <EmptyState
            icon={<HandHeart size={26} />}
            title="No completed donations recorded yet"
            message="Once a verified donor and NGO complete a food handover, the certified record appears here automatically."
            action={
              <Link to="/register" className="btn-primary">
                Join as Donor, NGO, or Volunteer <ArrowRight size={15} />
              </Link>
            }
          />
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-cream-100 text-forest-700 text-left">
                <tr>
                  <th className="px-4 py-3 font-semibold">Certificate ID</th>
                  <th className="px-4 py-3 font-semibold">Donor</th>
                  <th className="px-4 py-3 font-semibold">Receiving NGO</th>
                  <th className="px-4 py-3 font-semibold">Food & Quantity</th>
                  <th className="px-4 py-3 font-semibold hidden sm:table-cell">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cream-200">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-cream-50">
                    <td className="px-4 py-3 font-mono text-xs text-forest-700">{r.id}</td>
                    <td className="px-4 py-3 text-forest-800">{r.donorOrg}</td>
                    <td className="px-4 py-3 text-forest-800">{r.ngoOrg}</td>
                    <td className="px-4 py-3 text-forest-700">
                      {r.title} ({r.quantity} {r.unit})
                    </td>
                    <td className="px-4 py-3 text-forest-600 hidden sm:table-cell">
                      {new Date(r.completedAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}