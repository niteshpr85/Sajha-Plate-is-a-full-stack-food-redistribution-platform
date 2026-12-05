import type { FoodOffer } from '@/lib/types';
import { Clock, MapPin, Users, AlertTriangle, Snowflake, Package } from 'lucide-react';
import Badge from './Badge';
import { offerStatusFor } from '@/lib/store';
import { useI18n } from '@/lib/i18n';

const fmtTime = (ts: number, language: string) => new Date(ts).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const inHours = (ts: number, language: string) => {
  const h = Math.round((ts - Date.now()) / 3600_000);
  if (language === 'hi') {
    if (h < 0) return `${Math.abs(h)} घंटे पहले`;
    if (h < 1) return 'एक घंटे के भीतर';
    return `${h} घंटे में`;
  }
  if (h < 0) return `${Math.abs(h)}h ago`;
  if (h < 1) return 'within 1h';
  return `in ${h}h`;
};

export default function OfferCard({ offer, footer }: { offer: FoodOffer; footer?: React.ReactNode }) {
  const { language, t } = useI18n();
  const status = offerStatusFor(offer);
  const tone = status === 'available' ? 'green' : status === 'matched' ? 'amber' : status === 'expired' ? 'red' : 'gray';
  return (
    <div className="card overflow-hidden flex flex-col">
      {offer.photo ? (
        <img src={offer.photo} alt={offer.title} className="h-36 w-full object-cover" />
      ) : (
        <div className="h-36 w-full bg-gradient-to-br from-forest-100 to-cream-200 flex items-center justify-center">
          <Package size={32} className="text-forest-400" />
        </div>
      )}
      <div className="p-4 flex flex-col flex-1">
        <div className="flex items-start justify-between gap-2 mb-1">
          <h3 className="font-serif font-semibold text-forest-900 leading-tight">{offer.title}</h3>
          <Badge tone={tone} className="shrink-0">{t(`status.${status}`)}</Badge>
        </div>
        <p className="text-xs text-forest-600 mb-2">{language === 'hi' ? 'दाता:' : 'By'} {offer.donorOrg} · {offer.area}</p>
        <div className="grid grid-cols-2 gap-2 text-xs text-forest-700 mb-3">
          <span className="flex items-center gap-1.5"><Package size={13} /> {offer.quantity} {offer.unit}</span>
          <span className="flex items-center gap-1.5"><Users size={13} /> ~{offer.servings} {t('dashboard.servings')}</span>
          <span className="flex items-center gap-1.5"><Clock size={13} /> {language === 'hi' ? 'तैयार:' : 'Ready'} {fmtTime(offer.readyAt, language)}</span>
          <span className="flex items-center gap-1.5"><MapPin size={13} /> {t('dashboard.pickupBy')} {inHours(offer.pickupDeadline, language)}</span>
        </div>
        <div className="space-y-1 text-xs text-forest-600 mb-3">
          <p className="flex items-start gap-1.5"><Snowflake size={13} className="mt-0.5 shrink-0" /> {offer.storage}</p>
          <p className="flex items-start gap-1.5 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {t('dashboard.allergens')}: {offer.allergens}</p>
        </div>
        {footer}
      </div>
    </div>
  );
}
