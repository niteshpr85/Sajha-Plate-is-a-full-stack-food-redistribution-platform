import type { ReactNode } from 'react';

interface BadgeProps {
  children: ReactNode;
  tone?: 'green' | 'amber' | 'gray' | 'red' | 'blue';
  className?: string;
}

const tones: Record<string, string> = {
  green: 'bg-forest-100 text-forest-700',
  amber: 'bg-amber-400/15 text-amber-600',
  gray: 'bg-forest-50 text-forest-600',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-sky-50 text-sky-700',
};

export default function Badge({ children, tone = 'gray', className = '' }: BadgeProps) {
  return <span className={`badge ${tones[tone]} ${className}`}>{children}</span>;
}
