import { Link } from 'react-router-dom';
import { ArrowRight, HandHeart, HeartHandshake, Search, ShieldCheck, Clock, MapPin, Users, ChevronRight, Sparkles } from 'lucide-react';
import { useApp } from '@/lib/context';
import Badge from '@/components/Badge';

const steps = [
  { icon: HeartHandshake, title: 'NGO posts a need', desc: 'An NGO lists the food it needs, with category, quantity, and timing.' },
  { icon: HandHeart, title: 'Donor posts surplus', desc: 'A restaurant or caterer lists safe surplus food with pickup details.' },
  { icon: Search, title: 'NGO requests & matches', desc: 'NGOs find offers and send a pickup request, helped by a demo match score.' },
  { icon: ShieldCheck, title: 'Donor approves pickup', desc: 'Donor reviews the request and shares the pickup code and exact address.' },
  { icon: Users, title: 'Handover & confirmation', desc: 'NGO enters the code and actual quantity. Donor confirms completion.' },
  { icon: Sparkles, title: 'Donation record created', desc: 'A print-friendly donation record is generated for the completed transfer.' },
];

export default function Home() {
  const { user } = useApp();

  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-forest-50 via-cream-50 to-cream-100" />
        <div className="absolute -right-20 -top-20 w-72 h-72 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="absolute -left-20 bottom-0 w-80 h-80 rounded-full bg-forest-200/40 blur-3xl" />
        <div className="relative max-w-6xl mx-auto px-4 pt-12 pb-16 sm:pt-20 sm:pb-24 grid md:grid-cols-2 gap-10 items-center">
          <div>
            <Badge tone="green" className="mb-4">
              <ShieldCheck size={13} /> Trusted coordination · Demo platform
            </Badge>
            <h1 className="font-serif text-4xl sm:text-5xl font-semibold text-forest-900 leading-tight">
              Surplus food, <span className="text-forest-600">shared</span> before it's wasted.
            </h1>
            <p className="mt-4 text-forest-700 text-lg leading-relaxed max-w-md">
              Restaurants, caterers, and event organizers post safe surplus food. Verified NGOs find offers, request
              pickup, and coordinate directly with the donor — no middleman, no delivery app.
            </p>
            <div className="mt-7 flex flex-col sm:flex-row gap-3">
              <Link to="/register?role=donor" className="btn-primary">
                I'm a donor <ArrowRight size={16} />
              </Link>
              <Link to="/register?role=ngo" className="btn-accent">
                I'm an NGO <ArrowRight size={16} />
              </Link>
            </div>
            <p className="text-xs text-forest-500 mt-3">
              {user ? `Welcome back, ${user.name}.` : 'Or'}{' '}
              <Link to="/login" className="font-semibold text-forest-700 underline underline-offset-2">
                log in
              </Link>{' '}
              with a demo account.
            </p>
          </div>

          <div className="relative">
            <div className="card p-5 shadow-card bg-white/90">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-forest-500">How it works</span>
                <Badge tone="amber"><Sparkles size={11} /> 6 steps</Badge>
              </div>
              <ol className="space-y-2">
                {steps.map((s, i) => (
                  <li key={i} className="flex gap-3 items-start">
                    <div className="shrink-0 w-7 h-7 rounded-full bg-forest-100 text-forest-700 flex items-center justify-center text-xs font-bold">
                      {i + 1}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-forest-900">{s.title}</p>
                      <p className="text-xs text-forest-600">{s.desc}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </section>

      {/* Role CTAs */}
      <section className="max-w-6xl mx-auto px-4 py-14">
        <div className="grid md:grid-cols-2 gap-6">
          <div className="card p-6 sm:p-8">
            <div className="w-12 h-12 rounded-xl bg-forest-100 text-forest-700 flex items-center justify-center mb-3">
              <HandHeart size={24} />
            </div>
            <h2 className="font-serif text-xl font-semibold text-forest-900">For donors</h2>
            <p className="text-forest-600 mt-2 text-sm">
              Post your surplus food in minutes. NGOs send pickup requests. You approve the one that fits, share the
              pickup code, and confirm handover when the food is collected.
            </p>
            <ul className="mt-4 space-y-1.5 text-sm text-forest-700">
              <li className="flex gap-2"><ChevronRight size={16} className="text-forest-500 mt-0.5" /> Set category, quantity, allergens, storage</li>
              <li className="flex gap-2"><ChevronRight size={16} className="text-forest-500 mt-0.5" /> Approve or decline each request</li>
              <li className="flex gap-2"><ChevronRight size={16} className="text-forest-500 mt-0.5" /> Address shared only after approval</li>
            </ul>
            <Link to="/register?role=donor" className="btn-primary mt-5 w-full sm:w-auto">Register as donor</Link>
          </div>

          <div className="card p-6 sm:p-8">
            <div className="w-12 h-12 rounded-xl bg-amber-400/15 text-amber-600 flex items-center justify-center mb-3">
              <HeartHandshake size={24} />
            </div>
            <h2 className="font-serif text-xl font-semibold text-forest-900">For NGOs</h2>
            <p className="text-forest-600 mt-2 text-sm">
              Post your food needs in advance, search and filter available offers, and request the ones that fit. A
              demo match score explains why an offer suits your need.
            </p>
            <ul className="mt-4 space-y-1.5 text-sm text-forest-700">
              <li className="flex gap-2"><ChevronRight size={16} className="text-forest-500 mt-0.5" /> Search, filter, and demo match score</li>
              <li className="flex gap-2"><ChevronRight size={16} className="text-forest-500 mt-0.5" /> Enter pickup code & actual quantity</li>
              <li className="flex gap-2"><ChevronRight size={16} className="text-forest-500 mt-0.5" /> Print-friendly donation record</li>
            </ul>
            <Link to="/register?role=ngo" className="btn-accent mt-5 w-full sm:w-auto">Register as NGO</Link>
          </div>
        </div>
      </section>

      {/* Trust strip */}
      <section className="bg-forest-700 text-cream-50">
        <div className="max-w-6xl mx-auto px-4 py-12 grid sm:grid-cols-3 gap-6">
          {[
            { icon: ShieldCheck, t: 'Verified accounts', d: 'Donors and NGOs are demo-verified before posting or claiming.' },
            { icon: MapPin, t: 'Privacy-first pickup', d: 'Approximate area shown. Exact address only after approval.' },
            { icon: Clock, t: 'Time-aware listings', d: 'Pickup deadlines and expiry keep surplus from going to waste.' },
          ].map((f, i) => (
            <div key={i} className="flex gap-3">
              <f.icon size={22} className="shrink-0 text-amber-400 mt-0.5" />
              <div>
                <h3 className="font-serif font-semibold text-lg">{f.t}</h3>
                <p className="text-cream-200 text-sm">{f.d}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 py-14 text-center">
        <h2 className="font-serif text-2xl font-semibold text-forest-900">Ready to coordinate?</h2>
        <p className="text-forest-600 mt-2">Jump in with a demo account — no signup needed.</p>
        <Link to="/login" className="btn-primary mt-5">Try demo accounts <ArrowRight size={16} /></Link>
      </section>
    </div>
  );
}
