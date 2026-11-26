import { ApiError } from './api-error';

export function validateNewPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 12 || Buffer.byteLength(value, 'utf8') > 72) {
    throw new ApiError(400, 'Use a private password of at least 12 characters and at most 72 UTF-8 bytes.');
  }
  return value;
}
