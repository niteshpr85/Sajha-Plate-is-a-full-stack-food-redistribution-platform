import { HandHeart, Heart, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useI18n } from '@/lib/i18n';

export default function Footer() {
  const { t } = useI18n();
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
            {t('footer.description')}
          </p>
          <Link to="/register" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-amber-400 hover:text-amber-300">
            {t('footer.join')} <ArrowRight size={15} />
          </Link>
        </div>

        <nav aria-label={t('footer.navigation')}>
          <h2 className="mb-4 text-xs font-bold uppercase tracking-[0.16em] text-cream-200">{t('footer.explore')}</h2>
          <ul className="space-y-3 text-sm text-cream-100/75">
            <li><Link to="/how-it-works" className="hover:text-white">{t('footer.how')}</Link></li>
            <li><Link to="/impact" className="hover:text-white">{t('footer.impact')}</Link></li>
            <li><Link to="/register?role=donor" className="hover:text-white">{t('footer.donate')}</Link></li>
            <li><Link to="/register?role=ngo" className="hover:text-white">{t('footer.request')}</Link></li>
          </ul>
        </nav>

        <div>
          <h2 className="mb-4 text-xs font-bold uppercase tracking-[0.16em] text-cream-200">{t('footer.sharing')}</h2>
          <p className="text-sm leading-6 text-cream-100/75">
            {t('footer.notice')}
          </p>
          <p className="mt-3 text-xs leading-5 text-cream-100/55">
            {t('footer.demoNotice')}
          </p>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 py-4 text-center text-xs text-cream-100/60 sm:flex-row sm:px-6 sm:text-left lg:px-8">
          <span>{t('footer.copyright', { year: new Date().getFullYear() })}</span>
          <span><Heart size={12} className="mr-1 inline text-amber-400" /> {t('footer.community')}</span>
        </div>
      </div>
    </footer>
  );
}
