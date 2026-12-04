import { HandHeart, Heart, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function Footer() {
  return (
    <footer className="mt-8 bg-forest-950 text-cream-50">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 sm:py-14 md:grid-cols-[1.4fr_0.7fr_0.9fr] lg:px-8">
        <div>
          <Link to="/" aria-label="Sajha Plate home" className="mb-4 inline-flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-forest-600 text-white">
              <HandHeart size={21} />
            </span>
            <span className="font-serif text-xl font-semibold">Sajha Plate</span>
          </Link>
          <p className="max-w-md text-sm leading-6 text-cream-100/75">
            A good meal brings people together. We help local food donors, community organizations, and volunteers
            coordinate surplus food pickups—one thoughtful connection at a time.
          </p>
          <Link to="/register" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-amber-400 hover:text-amber-300">
            Be part of the community <ArrowRight size={15} />
          </Link>
        </div>

        <nav aria-label="Footer navigation">
          <h2 className="mb-4 text-xs font-bold uppercase tracking-[0.16em] text-cream-200">Explore</h2>
          <ul className="space-y-3 text-sm text-cream-100/75">
            <li><Link to="/how-it-works" className="hover:text-white">How it works</Link></li>
            <li><Link to="/impact" className="hover:text-white">Community impact</Link></li>
            <li><Link to="/register?role=donor" className="hover:text-white">Donate food</Link></li>
            <li><Link to="/register?role=ngo" className="hover:text-white">Request food</Link></li>
          </ul>
        </nav>

        <div>
          <h2 className="mb-4 text-xs font-bold uppercase tracking-[0.16em] text-cream-200">Made for sharing</h2>
          <p className="text-sm leading-6 text-cream-100/75">
            Sajha Plate is a coordination platform, not a delivery service. Donors and NGOs arrange pickup directly.
          </p>
          <p className="mt-3 text-xs leading-5 text-cream-100/55">
            Demo accounts, sample listings, and platform activity are simulated. Impact figures reflect recorded
            donor-confirmed handovers.
          </p>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 py-4 text-center text-xs text-cream-100/60 sm:flex-row sm:px-6 sm:text-left lg:px-8">
          <span>© {new Date().getFullYear()} Sajha Plate. Sharing good, together.</span>
          <span><Heart size={12} className="mr-1 inline text-amber-400" /> Community comes first.</span>
        </div>
      </div>
    </footer>
  );
}
