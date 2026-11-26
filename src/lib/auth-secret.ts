export function assertProductionSecret(secret: string | undefined) {
  if (!secret || secret.length < 32 || /medflow-dev-secret|replace[-_ ]with|generate[-_ ]a[-_ ]private|change[-_ ]?me|your[-_ ]secret/i.test(secret) || new Set(secret).size < 12) {
    throw new Error('Set a strong, private AUTH_SECRET before starting a production build or server.');
  }
}
