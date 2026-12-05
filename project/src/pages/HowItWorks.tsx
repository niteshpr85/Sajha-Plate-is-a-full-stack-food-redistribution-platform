import { Link } from 'react-router-dom';
import { HandHeart, HeartHandshake, Search, ShieldCheck, Users, Sparkles, ArrowRight, ClipboardCheck, FileText } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

export default function HowItWorks() {
  const { t } = useI18n();
  const steps = [
    { icon: HeartHandshake, title: t('how.step1Title'), desc: t('how.step1Desc') },
    { icon: HandHeart, title: t('how.step2Title'), desc: t('how.step2Desc') },
    { icon: Search, title: t('how.step3Title'), desc: t('how.step3Desc') },
    { icon: ShieldCheck, title: t('how.step4Title'), desc: t('how.step4Desc') },
    { icon: Users, title: t('how.step5Title'), desc: t('how.step5Desc') },
    { icon: ClipboardCheck, title: t('how.step6Title'), desc: t('how.step6Desc') },
    { icon: FileText, title: t('how.step7Title'), desc: t('how.step7Desc') },
  ];
  const statuses = [
    { label: t('how.available'), tone: 'green', desc: t('how.availableDesc') },
    { label: t('how.received'), tone: 'amber', desc: t('how.receivedDesc') },
    { label: t('how.approved'), tone: 'blue', desc: t('how.approvedDesc') },
    { label: t('how.handover'), tone: 'amber', desc: t('how.handoverDesc') },
    { label: t('how.completed'), tone: 'green', desc: t('how.completedDesc') },
    { label: t('how.declined'), tone: 'red', desc: t('how.declinedDesc') },
    { label: t('how.expired'), tone: 'red', desc: t('how.expiredDesc') },
    { label: t('how.cancelled'), tone: 'gray', desc: t('how.cancelledDesc') },
  ];

  return (
    <div className="max-w-5xl mx-auto px-4 py-12">
      <div className="text-center mb-10">
        <span className="badge bg-forest-100 text-forest-700 mb-3"><Sparkles size={13} /> {t('how.tag')}</span>
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-forest-900">{t('how.title')}</h1>
        <p className="text-forest-600 mt-3 max-w-2xl mx-auto">
          {t('how.intro')}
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
                <span className="text-xs font-bold text-amber-700">{t('how.step')} {i + 1}</span>
              </div>
              <h3 className="font-serif font-semibold text-forest-900">{s.title}</h3>
              <p className="text-sm text-forest-600 mt-1">{s.desc}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-12">
        <h2 className="font-serif text-xl font-semibold text-forest-900 mb-4">{t('how.statusTitle')}</h2>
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
          <h3 className="font-serif text-lg font-semibold">{t('how.demoTitle')}</h3>
          <p className="text-cream-200 text-sm">{t('how.demoDesc')}</p>
        </div>
        <Link to="/login" className="btn bg-amber-500 text-white hover:bg-amber-600 shrink-0">
          {t('how.demoButton')} <ArrowRight size={16} />
        </Link>
      </div>
    </div>
  );
}
