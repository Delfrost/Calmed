import { ApiError, positiveInteger } from '@/lib/api-error';

export function validatePrescriptionItems(items: unknown) {
  if (!Array.isArray(items) || items.length > 50) throw new ApiError(400, 'Provide at most 50 prescription items.');
  for (const item of items) {
    if (!item || typeof item.medicineId !== 'string') throw new ApiError(400, 'Each medicine must come from the clinic inventory.');
    positiveInteger(item.quantity, 'Prescribed quantity');
    for (const field of ['dosage', 'frequency', 'duration', 'instructions']) {
      if (item[field] !== undefined && (typeof item[field] !== 'string' || item[field].length > 1000)) throw new ApiError(400, 'Invalid medicine instructions.');
    }
  }
}
