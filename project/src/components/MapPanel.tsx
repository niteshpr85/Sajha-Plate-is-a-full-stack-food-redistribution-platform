import { useMemo } from 'react';
import { useApp } from '@/lib/context';
import { MapPin } from 'lucide-react';
import type { FoodOffer } from '@/lib/types';
import { AREAS } from '@/lib/store';

interface Props {
  offers: FoodOffer[];
  onSelect?: (id: string) => void;
  selectedId?: string;
}

// Lightweight demo map panel — no external tile service, no API key.
export default function MapPanel({ offers, onSelect, selectedId }: Props) {
  const { user } = useApp();
  const points = useMemo(() => {
    return offers.map((o) => ({ ...o, d: o.id }));
  }, [offers]);

  // project lat/lng to x/y on a fixed bounding box around Kathmandu
  const latMin = 27.66, latMax = 27.74, lngMin = 85.26, lngMax = 85.38;
  const toX = (lng: number) => ((lng - lngMin) / (lngMax - lngMin)) * 100;
  const toY = (lat: number) => 100 - ((lat - latMin) / (latMax - latMin)) * 100;

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-2.5 border-b border-cream-200 flex items-center justify-between">
        <p className="text-sm font-semibold text-forest-900 flex items-center gap-1.5">
          <MapPin size={15} className="text-amber-500" /> Demo map · Kathmandu area
        </p>
        <span className="text-xs text-forest-500">Approximate markers</span>
      </div>
      <div className="relative aspect-square sm:aspect-[4/3] bg-forest-50 overflow-hidden">
        <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full">
          <defs>
            <pattern id="grid" width="8" height="8" patternUnits="userSpaceOnUse">
              <path d="M 8 0 L 0 0 0 8" fill="none" stroke="rgba(35,80,59,0.06)" strokeWidth="0.5" />
            </pattern>
          </defs>
          <rect width="100" height="100" fill="url(#grid)" />
          {/* river line */}
          <path d="M 0 70 Q 30 60 50 65 T 100 55" fill="none" stroke="#bcd8c8" strokeWidth="2" opacity="0.6" />
          {AREAS.map((a) => (
            <g key={a.name}>
              <circle cx={toX(a.lng)} cy={toY(a.lat)} r="1.2" fill="#8fbfa6" />
              <text x={toX(a.lng) + 1.5} y={toY(a.lat) + 0.5} fontSize="2.2" fill="#5d9d7e" className="font-medium">
                {a.name}
              </text>
            </g>
          ))}
          {user && (
            <g>
              <circle cx={toX(user.lng)} cy={toY(user.lat)} r="2.5" fill="#2c6549" stroke="white" strokeWidth="0.8" />
              <text x={toX(user.lng) + 3} y={toY(user.lat)} fontSize="2.5" fill="#23503b" className="font-semibold">You</text>
            </g>
          )}
          {points.map((o) => (
            <g key={o.id} onClick={() => onSelect?.(o.id)} className="cursor-pointer">
              <circle
                cx={toX(o.lng)}
                cy={toY(o.lat)}
                r={selectedId === o.id ? 3 : 2.2}
                fill={selectedId === o.id ? '#e8902e' : '#f0a859'}
                stroke="white"
                strokeWidth="0.8"
              >
                <title>{o.title}</title>
              </circle>
            </g>
          ))}
        </svg>
      </div>
      <div className="px-4 py-2 text-xs text-forest-500 border-t border-cream-200">
        Approximate area only. Exact pickup address is shown after donor approval.
      </div>
    </div>
  );
}
