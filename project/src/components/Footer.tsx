import { HandHeart, Heart } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function Footer() {
  return (
    <footer className="mt-16 border-t border-cream-200 bg-cream-100">
      <div className="max-w-6xl mx-auto px-4 py-10 grid gap-8 md:grid-cols-4">
        <div className="md:col-span-2">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-8 h-8 rounded-lg bg-forest-600 text-white flex items-center justify-center">
              <HandHeart size={18} />
            </div>
            <span className="font-serif font-semibold text-forest-900 text-lg">Sajha Plate</span>
          </div>
          <p className="text-sm text-forest-600 max-w-sm">
            A demo coordination platform connecting surplus food from donors with NGOs who can distribute it. Not a
            food delivery service — donors and NGOs coordinate pickup directly.
          </p>
        </div>
        <div>
          <h4 className="text-sm font-semibold text-forest-900 mb-3">Explore</h4>
          <ul className="space-y-2 text-sm text-forest-600">
            <li><Link to="/how-it-works" className="hover:text-forest-900">How it works</Link></li>
            <li><Link to="/impact" className="hover:text-forest-900">Impact</Link></li>
            <li><Link to="/register" className="hover:text-forest-900">Get started</Link></li>
            <li><Link to="/login" className="hover:text-forest-900">Log in</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-semibold text-forest-900 mb-3">Demo disclaimer</h4>
          <p className="text-xs text-forest-500">
            All accounts, offers, match scores, notifications, photos, certificates, and impact figures on this site
            are simulated demo data. No real verification or notification is performed.
          </p>
        </div>
      </div>
      <div className="border-t border-cream-200 py-4 text-center text-xs text-forest-500">
        <Heart size={12} className="inline mb-0.5 mr-1 text-amber-500" />
        Sajha Plate — a community surplus food coordination demo. Built for demonstration only.
      </div>
    </footer>
  );
}
