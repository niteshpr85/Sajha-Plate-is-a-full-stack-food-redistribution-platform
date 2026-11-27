import { Link } from 'react-router-dom';
import { HandHeart, HeartHandshake, Search, ShieldCheck, Users, Sparkles, ArrowRight, ClipboardCheck, FileText } from 'lucide-react';

const steps = [
  { icon: HeartHandshake, title: 'NGO posts a need', desc: 'A verified NGO posts an advance food request — category, min/max quantity, needed-by time, and area.' },
  { icon: HandHeart, title: 'Donor posts surplus', desc: 'A verified donor lists surplus food with quantity, servings, ready time, pickup deadline, area, exact address, storage, and allergens.' },
  { icon: Search, title: 'NGO finds & requests', desc: 'The NGO searches and filters available offers. A transparent demo match score explains the fit by category, quantity, timing, and approximate distance.' },
  { icon: ShieldCheck, title: 'Donor approves pickup', desc: 'The donor reviews the request and approves. A demo pickup code is generated and the exact pickup address is revealed to the NGO.' },
  { icon: Users, title: 'NGO submits handover', desc: 'After pickup, the NGO enters the pickup code, actual quantity received, notes, and an optional proof photo.' },
  { icon: ClipboardCheck, title: 'Donor confirms completion', desc: 'The donor confirms the handover. The offer is marked complete and a donation record is created.' },
  { icon: FileText, title: 'Donation record', desc: 'A print-friendly platform donation record is generated — clearly not a government or tax certificate.' },
];

const statuses = [
  { label: 'Available', tone: 'green', desc: 'Offer is open for NGO requests.' },
  { label: 'Request received', tone: 'amber', desc: 'NGO has requested the offer, awaiting donor decision.' },
  { label: 'Approved for pickup', tone: 'blue', desc: 'Donor approved; address & pickup code shared.' },
  { label: 'Handover submitted', tone: 'amber', desc: 'NGO submitted pickup code and quantity.' },
  { label: 'Completed', tone: 'green', desc: 'Donor confirmed; record created.' },
  { label: 'Declined', tone: 'red', desc: 'Donor declined a request.' },
  { label: 'Expired', tone: 'red', desc: 'Pickup deadline passed without completion.' },
  { label: 'Cancelled', tone: 'gray', desc: 'Donor or NGO cancelled the offer/request.' },
];

export default function HowItWorks() {
  return (
    <div className="max-w-5xl mx-auto px-4 py-12">
      <div className="text-center mb-10">
        <span className="badge bg-forest-100 text-forest-700 mb-3"><Sparkles size={13} /> Coordination flow</span>
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-forest-900">How Sajha Plate works</h1>
        <p className="text-forest-600 mt-3 max-w-2xl mx-auto">
          Sajha Plate is a coordination platform — not a delivery service. Donors and NGOs arrange pickup directly. Here
          is the full flow, end to end.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        {steps.map((s, i) => (
          <div key={i} className="card p-5 flex gap-4">
            <div className="shrink-0">
              <div className="w-11 h-11 rounded-xl bg-forest-100 text-forest-700 flex items-center justify-center">
                <s.icon size={22} />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-amber-600">Step {i + 1}</span>
              </div>
              <h3 className="font-serif font-semibold text-forest-900">{s.title}</h3>
              <p className="text-sm text-forest-600 mt-1">{s.desc}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-12">
        <h2 className="font-serif text-xl font-semibold text-forest-900 mb-4">Status meanings</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          {statuses.map((s) => (
            <div key={s.label} className="card p-4 flex items-start gap-3">
              <span className={`badge bg-${s.tone === 'green' ? 'forest' : s.tone}-100 text-${s.tone === 'green' ? 'forest' : s.tone}-700`}>
                {s.label}
              </span>
              <p className="text-sm text-forest-600">{s.desc}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-12 card p-6 bg-forest-700 text-cream-50 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div>
          <h3 className="font-serif text-lg font-semibold">Try it now with demo accounts</h3>
          <p className="text-cream-200 text-sm">No signup needed — one-tap demo login for donor, NGO, and admin.</p>
        </div>
        <Link to="/login" className="btn bg-amber-500 text-white hover:bg-amber-600 shrink-0">
          Use demo accounts <ArrowRight size={16} />
        </Link>
      </div>
    </div>
  );
}
