import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface MapPinItem {
  id: string;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  badge?: string;
  tone?: 'donor' | 'ngo' | 'selected';
}

interface LiveMapProps {
  center: { lat: number; lng: number };
  zoom?: number;
  pins?: MapPinItem[];
  selectable?: boolean;
  selectedPin?: { lat: number; lng: number } | null;
  onSelectLocation?: (coords: { lat: number; lng: number }) => void;
  onPinClick?: (id: string) => void;
  heightClass?: string;
}

function makePinIcon(tone: 'donor' | 'ngo' | 'selected' = 'donor') {
  const bg =
    tone === 'ngo' ? '#d97706' : tone === 'selected' ? '#dc2626' : '#166534';
  return L.divIcon({
    className: '',
    html: `<div style="
      width: 28px;
      height: 28px;
      border-radius: 9999px 9999px 9999px 0;
      background: ${bg};
      border: 3px solid #ffffff;
      box-shadow: 0 3px 10px rgba(0,0,0,0.28);
      transform: rotate(-45deg);
      display: flex;
      align-items: center;
      justify-content: center;
    "><div style="width:8px;height:8px;border-radius:9999px;background:#fff;"></div></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -26],
  });
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return value.replace(/[&<>"']/g, (character) => entities[character] ?? character);
}

export default function LiveMap({
  center,
  zoom = 12,
  pins = [],
  selectable = false,
  selectedPin = null,
  onSelectLocation,
  onPinClick,
  heightClass = 'h-72',
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const initialViewRef = useRef({ center, zoom });

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialView = initialViewRef.current;
    const map = L.map(containerRef.current, {
      center: [initialView.center.lat, initialView.center.lng],
      zoom: initialView.zoom,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (selectable && onSelectLocation) {
        onSelectLocation({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6)),
        });
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [selectable, onSelectLocation]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([center.lat, center.lng], map.getZoom(), { animate: true });
  }, [center.lat, center.lng]);

  useEffect(() => {
    const group = layerRef.current;
    if (!group) return;
    group.clearLayers();

    pins.forEach((p) => {
      const marker = L.marker([p.lat, p.lng], {
        icon: makePinIcon(p.tone || 'donor'),
      });
      const popupHtml = `
        <div style="font-family:sans-serif;min-width:150px;">
          <div style="font-weight:700;font-size:13px;color:#14532d;">${escapeHtml(p.title)}</div>
          ${p.subtitle ? `<div style="font-size:11px;color:#4b5563;margin-top:2px;">${escapeHtml(p.subtitle)}</div>` : ''}
          ${p.badge ? `<div style="font-size:11px;font-weight:600;color:#b45309;margin-top:4px;">${escapeHtml(p.badge)}</div>` : ''}
        </div>
      `;
      marker.bindPopup(popupHtml);
      if (onPinClick) {
        marker.on('click', () => onPinClick(p.id));
      }
      marker.addTo(group);
    });

    if (selectedPin) {
      L.marker([selectedPin.lat, selectedPin.lng], {
        icon: makePinIcon('selected'),
      })
        .bindPopup('<div style="font-size:12px;font-weight:600;">Selected Pickup Pin</div>')
        .addTo(group);
    }
  }, [pins, selectedPin, onPinClick]);

  return (
    <div className="rounded-2xl overflow-hidden border border-cream-200 shadow-sm relative z-0">
      <div ref={containerRef} className={`w-full ${heightClass}`} />
    </div>
  );
}