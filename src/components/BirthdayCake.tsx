import { Cake } from 'lucide-react';

/** A small cake after a student's name on their birthday. */
export function BirthdayCake({ size = 15 }: { size?: number }) {
  return (
    <span className="bday-cake" role="img" aria-label="Birthday today" title="Birthday today">
      <Cake size={size} strokeWidth={2.4} aria-hidden />
    </span>
  );
}
