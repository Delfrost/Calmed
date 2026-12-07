import { isDisposableDatabase } from './demo-database';

export const demoClinic = 'jeevandeep-demo';
export const demoDoctor = 'jeevandeep-demo-doctor';
export const demoReceptionist = 'jeevandeep-demo-reception';
export const demoDoctorEmail = 'homeopathy@example.test';
export const demoReceptionEmail = 'jeevandeep-reception@example.test';
export const demoPharmacist = 'jeevandeep-demo-pharmacy';
export const demoPharmacyEmail = 'jeevandeep-pharmacy@example.test';
export const demoPassword = 'calmed-homeopathy-demo';

export function homeopathyEnabled() {
  return process.env.HOMEOPATHY_DEMO_ENABLED === 'true' &&
    isDisposableDatabase(process.env.DATABASE_URL);
}

export function isHomeopathyDoctor(user?: { id: string; clinicId: string; role: string; doctorProfileId: string | null }) {
  return homeopathyEnabled() && user?.id === demoDoctor && user.clinicId === demoClinic &&
    user.role === 'DOCTOR' && user.doctorProfileId === demoDoctor;
}

export function homeopathyStaffRole(user?: { id: string; clinicId: string; role: string; doctorProfileId: string | null }) {
  if (!user || !homeopathyEnabled() || user.clinicId !== demoClinic) return null;
  if (isHomeopathyDoctor(user)) return 'DOCTOR';
  if (user.id === demoReceptionist && user.role === 'RECEPTIONIST') return 'RECEPTIONIST';
  if (user.id === demoPharmacist && user.role === 'PHARMACIST') return 'PHARMACIST';
  return null;
}
