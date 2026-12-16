/**
 * Trusted Ed25519 public keys for verifying offline Official Feature Module
 * packages (ADR 0106 §5).
 *
 * Only public keys belong in the repository; the corresponding private signing
 * key lives outside source control (`~/.piwin/keys/official-module-v1.pem` or
 * `PIWIN_MODULE_SIGNING_PRIVATE_KEY(_PATH)` during release packaging).
 */
export const OFFICIAL_MODULE_DEFAULT_KEY_ID = 'official-v1';

export const OFFICIAL_MODULE_TRUSTED_PUBLIC_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'official-v1': [
    '-----BEGIN PUBLIC KEY-----',
    'MCowBQYDK2VwAyEAdrejX8GeWeBg66KULpN4lnWPTEOvpj8y6zgtntF2QXs=',
    '-----END PUBLIC KEY-----',
    '',
  ].join('\n'),
});

/**
 * Resolve the active trusted public key map (`keyId -> SPKI PEM`).
 * Allows additive test/CI overrides via `PIWIN_MODULE_TRUSTED_PUBLIC_KEYS_JSON`
 * without ever disabling signature enforcement.
 */
export function getTrustedModulePublicKeys(): Readonly<Record<string, string>> {
  const extraRaw = process.env.PIWIN_MODULE_TRUSTED_PUBLIC_KEYS_JSON?.trim();
  if (!extraRaw) {
    return OFFICIAL_MODULE_TRUSTED_PUBLIC_KEYS;
  }
  try {
    const parsed: unknown = JSON.parse(extraRaw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return OFFICIAL_MODULE_TRUSTED_PUBLIC_KEYS;
    }
    const merged: Record<string, string> = { ...OFFICIAL_MODULE_TRUSTED_PUBLIC_KEYS };
    for (const [keyId, pem] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        keyId.trim().length > 0 &&
        !Object.hasOwn(merged, keyId) &&
        typeof pem === 'string' && pem.includes('PUBLIC KEY')
      ) {
        merged[keyId] = pem;
      }
    }
    return merged;
  } catch {
    return OFFICIAL_MODULE_TRUSTED_PUBLIC_KEYS;
  }
}
