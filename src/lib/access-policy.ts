export type StaffRole = 'ADMIN' | 'DOCTOR' | 'RECEPTIONIST' | 'PHARMACIST' | 'NURSE';

const everyone: StaffRole[] = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PHARMACIST', 'NURSE'];
const clinical: StaffRole[] = ['DOCTOR', 'NURSE'];
const reception: StaffRole[] = ['RECEPTIONIST'];
const pharmacy: StaffRole[] = ['PHARMACIST'];

const policies: Record<string, { read: StaffRole[]; write: StaffRole[] }> = {
  clinic: { read: everyone, write: [] },
  patients: { read: everyone, write: ['RECEPTIONIST', 'DOCTOR'] },
  doctors: { read: everyone, write: [] },
  appointments: { read: everyone, write: ['RECEPTIONIST', 'DOCTOR'] },
  queue: { read: everyone, write: ['RECEPTIONIST', 'DOCTOR'] },
  prescriptions: { read: everyone, write: ['DOCTOR', 'PHARMACIST'] },
  inventory: { read: everyone, write: pharmacy },
  'lab-tests': { read: everyone, write: reception },
  billing: { read: ['RECEPTIONIST'], write: reception },
  'ipd/wards': { read: everyone, write: [] },
  'ipd/beds': { read: everyone, write: ['RECEPTIONIST', 'NURSE'] },
  'ipd/admissions': { read: everyone, write: ['RECEPTIONIST', 'DOCTOR'] },
  'ipd/vitals': { read: clinical, write: clinical },
  'ipd/progress-notes': { read: clinical, write: ['DOCTOR'] },
  'ipd/medication-orders': { read: clinical, write: ['DOCTOR'] },
  'ipd/mar': { read: clinical, write: ['NURSE'] },
  'ipd/handover': { read: clinical, write: ['NURSE'] },
  'ipd/surgery': { read: ['DOCTOR', 'RECEPTIONIST', 'NURSE'], write: ['DOCTOR'] },
  'ipd/tpa': { read: reception, write: reception },
  'ipd/billing': { read: reception, write: reception },
  'ipd/billing/accrue': { read: [], write: reception },
  'ai/clinical-assist': { read: [], write: ['DOCTOR'] },
  admin: { read: [], write: [] },
  'patient-access': { read: reception, write: reception },
};

export function canAccess(role: string, resource: string, method: string): boolean {
  const policy = Object.hasOwn(policies, resource) ? policies[resource] : undefined;
  if (!policy || !everyone.includes(role as StaffRole)) return false;
  if (role === 'ADMIN') return true;
  return policy[method === 'GET' || method === 'HEAD' ? 'read' : 'write'].includes(role as StaffRole);
}

export function pageForRole(role: string) {
  return ({ ADMIN: '/admin', DOCTOR: '/doctor', RECEPTIONIST: '/receptionist', PHARMACIST: '/pharmacist', NURSE: '/nurse' } as Record<string, string>)[role];
}
