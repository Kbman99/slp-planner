import { Star } from 'lucide-react';

/**
 * The little star a mastered goal wears. `fresh` gives it a one-time pop (goal mastered just now; none under
 * reduced motion). `decorative` when "Mastered" is already written next to it, so screen readers don't hear it twice.
 */
export function MasteredSticker({ fresh, decorative }: { fresh?: boolean; decorative?: boolean }) {
  return (
    <span
      className={`mastered-sticker${fresh ? ' is-fresh' : ''}`}
      title="Mastered"
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': 'Mastered' })}
    >
      <Star size={14} strokeWidth={2.2} fill="currentColor" aria-hidden />
    </span>
  );
}
