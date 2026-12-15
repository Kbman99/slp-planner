import type { Student } from './types';

/** Speech-only students are managed by the planner user, without a Staff directory link. */
export function speechOnlyFields(student: Student, speechOnly: boolean, userName: string) {
  const self = userName.trim() || 'Me';
  if (speechOnly) return { speechOnly, caseManager: self, caseManagerStaffId: '' };
  if (student.speechOnly && student.caseManager === self)
    return { speechOnly, caseManager: '', caseManagerStaffId: '' };
  return { speechOnly };
}
