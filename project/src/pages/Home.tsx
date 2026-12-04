import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowRight,
  BarChart3,
  Brain,
  CheckCircle2,
  Clock3,
  HandHeart,
  HeartHandshake,
  MapPin,
  PackageCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { apiFetch } from '@/lib/context';
import type { DonationRecord } from '@/lib/types';
import { useApp } from '@/lib/context';

type RecordsResponse = {
  ok: boolean;
  records?: DonationRecord[];
  error?: string;
};

const formatNumber = (value: number) => value.toLocaleString();

export default function Home() {
  const { user } = useApp();
  const [records, setRecords] = useState<DonationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;

    const loadRecords = async () => {
      setLoading(true);
      setLoadError(false);
      try {
        const response = await apiFetch('/api/records');
        if (!response.ok) throw new Error('Unable to load impact records');
        const data = (await response.json()) as RecordsResponse;
        if (!data.ok || !Array.isArray(data.records)) {
          throw new Error(data.error || 'Invalid impact records response');
        }
        if (active) setRecords(data.records);
      } catch {
        if (active) setLoadError(true);
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadRecords();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const stats = useMemo(() => {
    const servings = records.reduce((total, record) => total + (record.servings || 0), 0);
    const partnerNgos = new Set(records.map((record) => record.ngoId)).size;
    const quantities = new Map<string, number>();
    records.forEach((record) => {
      const unit = record.unit || 'units';
      quantities.set(unit, (quantities.get(unit) || 0) + (record.quantity || 0));
    });
    const quantitySummary = Array.from(quantities.entries())
      .map(([unit, quantity]) => `${Number(quantity.toFixed(1)).toLocaleString()} ${unit}`)
      .join(' · ');

    return [
      { label: 'Completed donations', value: formatNumber(records.length), icon: PackageCheck },
      { label: 'Estimated servings recorded', value: formatNumber(servings), icon: HandHeart },
      { label: 'Partner NGOs served', value: formatNumber(partnerNgos), icon: HeartHandshake },
      { label: 'Food shared by unit', value: quantitySummary || '0', icon: Sparkles },
    ];
  }, [records]);

  const features = [
    {
      icon: Brain,
      eyebrow: 'Smarter connections',
      title: 'AI Smart Matching',
      description:
        'Relevant food offers are ranked by need, quantity, area, and timing. People stay in control of every request.',
      to: '/register?role=ngo',
      link: 'Find a match',
      tone: 'green',
    },
    {
      icon: Sparkles,
      eyebrow: 'Helpful guidance',
      title: 'AI Food Assistant',
      description:
        'Get help with food listings and platform questions. Optional AI assistance is available when configured.',
      to: '/how-it-works',
      link: 'See how it works',
      tone: 'orange',
    },
    {
      icon: Users,
      eyebrow: 'People-powered',
      title: 'Volunteer Network',
      description:
        'Volunteers can join pickup coordination and help donors and NGOs complete a handover together.',
      to: '/register?role=volunteer',
      link: 'Join as a volunteer',
      tone: 'green',
    },
    {
      icon: BarChart3,
      eyebrow: 'Real, recorded outcomes',
      title: 'Impact Tracking',
      description:
        'Explore completed donation records, estimated servings, and quantities reported separately by unit.',
      to: '/impact',
      link: 'Explore the impact',
      tone: 'orange',
    },
  ];

  return (
    <div className="overflow-hidden">
      <section className="relative bg-cream-50">
        <div className="absolute -left-36 top-12 h-80 w-80 rounded-full bg-forest-100/70 blur-3xl" aria-hidden="true" />
        <div className="absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-amber-400/10 blur-3xl" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 pb-14 pt-12 sm:px-6 sm:pb-20 sm:pt-16 lg:grid-cols-[1fr_0.95fr] lg:gap-16 lg:px-8 lg:pb-24 lg:pt-20">
          <div className="max-w-2xl">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-forest-200 bg-white/80 px-3.5 py-2 text-xs font-semibold text-forest-700 shadow-soft">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-forest-100 text-forest-700">
                <HandHeart size={13} />
              </span>
              Good food. Shared with care.
            </div>
            <h1 className="font-serif text-5xl font-semibold leading-[1.08] tracking-tight text-forest-950 sm:text-6xl lg:text-7xl">
              A little extra
              <br />
              can mean <span className="text-forest-600">a lot.</span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-forest-700 sm:text-lg sm:leading-8">
              Bring good food and good people together. Sajha Plate helps donors and community organizations coordinate
              surplus food pickups—so more of what we make can be shared.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/register?role=donor" className="btn-primary min-h-12 justify-center px-6 text-sm">
                Donate food <ArrowRight size={17} />
              </Link>
              <Link to="/register?role=ngo" className="btn-secondary min-h-12 justify-center border-forest-300 bg-white px-6 text-sm hover:bg-forest-50">
                Request food <ArrowDownRight size={17} />
              </Link>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-forest-600 sm:text-sm">
              <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={15} className="text-forest-500" /> Local coordination</span>
              <span className="inline-flex items-center gap-1.5"><MapPin size={15} className="text-forest-500" /> Community first</span>
              {user ? (
                <span className="font-medium text-forest-700">Welcome back, {user.name}.</span>
              ) : (
                <span>Already a member? <Link to="/login" className="font-semibold text-forest-800 underline underline-offset-2">Log in</Link></span>
              )}
            </div>
            <p className="mt-3 max-w-lg text-xs leading-5 text-forest-500">
              Donors and NGOs arrange pickup directly. Sajha Plate helps coordinate—it is not a food delivery service.
            </p>
          </div>

          <div className="relative mx-auto w-full max-w-2xl lg:max-w-none">
            <div className="absolute -right-3 -top-3 h-full w-full rounded-[2rem] border border-amber-400/40 sm:-right-5 sm:-top-5" aria-hidden="true" />
            <figure className="relative aspect-[1.65/1] overflow-hidden rounded-[1.7rem] bg-cream-100 shadow-card">
              <img
                src="/donation-hero.jpg"
                alt="A shared plate of nourishing food passed between caring hands"
                className="h-full w-full object-contain"
                width="1424"
                height="752"
                loading="eager"
                decoding="async"
              />
              <figcaption className="absolute bottom-4 left-4 right-4 rounded-2xl border border-white/50 bg-cream-50/95 p-4 shadow-card backdrop-blur sm:bottom-5 sm:left-5 sm:right-auto sm:max-w-xs sm:p-5">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-forest-100 text-forest-700">
                    <HeartHandshake size={21} />
                  </span>
                  <div>
                    <p className="font-serif text-base font-semibold text-forest-900">A simple way to share more</p>
                    <p className="mt-1 text-xs leading-5 text-forest-600">Connect local food donors with the organizations serving their community.</p>
                  </div>
                </div>
              </figcaption>
            </figure>
            <div className="absolute -bottom-5 right-4 hidden items-center gap-2 rounded-full border border-cream-200 bg-white px-4 py-2.5 text-xs font-semibold text-forest-700 shadow-card sm:flex lg:-right-4">
              <Clock3 size={15} className="text-amber-600" /> Shared at the right time
            </div>
          </div>
        </div>
      </section>

      <section className="border-y border-cream-200 bg-white" aria-labelledby="impact-stats-title">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-14 lg:px-8">
          <div className="mb-7 flex flex-col gap-3 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-600">Our community, in action</p>
              <h2 id="impact-stats-title" className="mt-2 font-serif text-2xl font-semibold text-forest-950 sm:text-3xl">
                Every handover makes a difference.
              </h2>
            </div>
            <Link to="/impact" className="inline-flex items-center gap-2 text-sm font-semibold text-forest-700 hover:text-forest-900">
              See all impact <ArrowRight size={16} />
            </Link>
          </div>
          {loadError && (
            <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/50 bg-amber-50 px-4 py-3 text-sm text-forest-800">
              <span>Live impact figures are temporarily unavailable.</span>
              <button type="button" onClick={() => setRefreshKey((key) => key + 1)} className="font-semibold underline underline-offset-2">
                Try again
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-2xl border border-cream-200 bg-cream-50/70 p-4 sm:p-5">
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-forest-100 text-forest-700">
                  <stat.icon size={19} />
                </div>
                <p className="min-h-8 font-serif text-2xl font-semibold text-forest-950 sm:text-3xl">
                  {loading ? <span className="text-forest-300" aria-label="Loading">···</span> : loadError ? '—' : stat.value}
                </p>
                <p className="mt-1 text-xs leading-5 text-forest-600 sm:text-sm">{stat.label}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs leading-5 text-forest-500">
            Figures come from donor-confirmed records. Servings are estimates; quantities are shown in their original units.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8" aria-labelledby="features-title">
        <div className="mx-auto mb-9 max-w-2xl text-center sm:mb-12">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-600">A community-powered platform</p>
          <h2 id="features-title" className="mt-3 font-serif text-3xl font-semibold text-forest-950 sm:text-4xl">
            Small steps. Shared impact.
          </h2>
          <p className="mt-3 text-sm leading-6 text-forest-600 sm:text-base">
            Thoughtful tools help people find a match, coordinate a pickup, and see what their community has accomplished.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {features.map((feature) => (
            <article key={feature.title} className="group flex flex-col rounded-2xl border border-cream-200 bg-white p-5 shadow-soft transition duration-200 hover:-translate-y-1 hover:shadow-card sm:p-6">
              <div className={`mb-5 flex h-11 w-11 items-center justify-center rounded-xl ${feature.tone === 'green' ? 'bg-forest-100 text-forest-700' : 'bg-amber-400/15 text-amber-600'}`}>
                <feature.icon size={21} />
              </div>
              <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-forest-500">{feature.eyebrow}</p>
              <h3 className="mt-2 font-serif text-xl font-semibold text-forest-950">{feature.title}</h3>
              <p className="mt-2 flex-1 text-sm leading-6 text-forest-600">{feature.description}</p>
              <Link to={feature.to} className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-forest-700 group-hover:text-forest-900">
                {feature.link} <ArrowRight size={15} />
              </Link>
            </article>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 sm:pb-20 lg:px-8">
        <div className="relative overflow-hidden rounded-[2rem] bg-forest-800 px-6 py-10 sm:px-10 sm:py-12 lg:px-14">
          <div className="absolute -right-12 -top-24 h-72 w-72 rounded-full border-[36px] border-white/5" aria-hidden="true" />
          <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-400">There is room at the table</p>
              <h2 className="mt-3 font-serif text-3xl font-semibold text-cream-50 sm:text-4xl">Be part of the good we share.</h2>
              <p className="mt-3 text-sm leading-6 text-cream-100/80 sm:text-base">
                Whether you have food to give, a community to serve, or time to volunteer, you can help make a connection.
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
              <Link to="/register" className="btn-accent justify-center px-5">
                Join the community <ArrowRight size={16} />
              </Link>
              <Link to="/how-it-works" className="btn inline-flex justify-center border border-white/25 bg-white/10 px-5 text-white hover:bg-white/15">
                How it works
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
