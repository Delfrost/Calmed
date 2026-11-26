export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function requiredText(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new ApiError(400, `${label} is required (maximum ${max} characters).`);
  }
  return value.trim();
}

export function amount(value: unknown, label: string, minimum = 0): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim()) || !Number.isFinite(Number(value)) || Number(value) < minimum || Number(value) > 99999999.99) {
    throw new ApiError(400, `${label} must be a valid amount of at least ${minimum}.`);
  }
  const number = Number(value);
  if (Math.abs(number * 100 - Math.round(number * 100)) > 0.000001) throw new ApiError(400, `${label} can have at most two decimal places.`);
  return number;
}

export function positiveInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' && typeof value !== 'string') throw new ApiError(400, `${label} must be a positive whole number.`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 1000000) throw new ApiError(400, `${label} must be a positive whole number.`);
  return number;
}

export function optionalNumber(value: unknown, label: string, minimum: number, maximum: number, integer = true): number | null {
  if (value === undefined || value === null || value === '') return null;
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) throw new ApiError(400, `Invalid ${label}.`);
  const number = Number(value);
  if (!Number.isFinite(number) || number < minimum || number > maximum || (integer && !Number.isInteger(number))) throw new ApiError(400, `Invalid ${label}.`);
  return number;
}
