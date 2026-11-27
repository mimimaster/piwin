import { describe, expect, it, vi } from 'vitest';
import {
  checkIdToken,
  createDpopKey,
  createDpopProof,
  finishSignIn,
  refreshGoogleAiPlanCredentials,
  TOKEN_URL,
  type GoogleAiPlanCredentials,
} from './oauth.js';

function fakeJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.sig`;
}

describe('google-ai-plan oauth', () => {
  it('generates a clean P-256 JWK and ES256 DPoP proof with raw 64-byte signature', async () => {
    const key = await createDpopKey();
    expect(Object.keys(key).sort()).toEqual(['crv', 'd', 'kty', 'x', 'y']);
    expect(key.kty).toBe('EC');
    expect(key.crv).toBe('P-256');

    const proof = await createDpopProof(key, { jti: 'jti-123', nonce: 'nonce-1', iat: 1_700_000_000 });
    const parts = proof.split('.');
    expect(parts).toHaveLength(3);

    const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as {
      typ: string;
      alg: string;
      jwk: Record<string, unknown>;
    };
    expect(header.typ).toBe('dpop+jwt');
    expect(header.alg).toBe('ES256');
    expect(header.jwk).toEqual({ kty: key.kty, crv: key.crv, x: key.x, y: key.y });

    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    expect(payload).toEqual({
      jti: 'jti-123',
      nonce: 'nonce-1',
      htm: 'POST',
      htu: TOKEN_URL,
      iat: 1_700_000_000,
    });

    const sigBytes = Buffer.from(parts[2]!, 'base64url');
    expect(sigBytes).toHaveLength(64);
  });

  it('validates ID token issuer, audience, nonce, and expiry', () => {
    const now = 1_700_000_000_000;
    const valid = fakeJwt({
      iss: 'https://accounts.google.com',
      aud: 'client-1',
      nonce: 'nonce-1',
      exp: 1_700_003_600,
    });
    expect(() => checkIdToken(valid, 'nonce-1', 'client-1', now)).not.toThrow();
    expect(() =>
      checkIdToken(
        fakeJwt({ iss: 'https://evil.test', aud: 'client-1', nonce: 'nonce-1', exp: 1_700_003_600 }),
        'nonce-1',
        'client-1',
        now,
      ),
    ).toThrow(/failed validation/);
    expect(() =>
      checkIdToken(
        fakeJwt({ iss: 'https://accounts.google.com', aud: 'other', nonce: 'nonce-1', exp: 1_700_003_600 }),
        'nonce-1',
        'client-1',
        now,
      ),
    ).toThrow(/failed validation/);
    expect(() =>
      checkIdToken(
        fakeJwt({ iss: 'https://accounts.google.com', aud: 'client-1', nonce: 'wrong', exp: 1_700_003_600 }),
        'nonce-1',
        'client-1',
        now,
      ),
    ).toThrow(/failed validation/);
    expect(() =>
      checkIdToken(
        fakeJwt({ iss: 'https://accounts.google.com', aud: 'client-1', nonce: 'nonce-1', exp: 1_699_999_000 }),
        'nonce-1',
        'client-1',
        now,
      ),
    ).toThrow(/failed validation/);
  });

  it('exchanges auth code with SHA-256(code) DPoP jti and checks peruserquota scope', async () => {
    const key = await createDpopKey();
    const client = { clientId: 'cid-1', clientSecret: 'csec-1' };
    const nonce = 'nonce-xyz';
    const idToken = fakeJwt({
      iss: 'accounts.google.com',
      aud: 'cid-1',
      nonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      const dpopParts = headers.DPoP!.split('.');
      const payload = JSON.parse(Buffer.from(dpopParts[1]!, 'base64url').toString('utf8')) as {
        jti: string;
      };
      const expectedJti = Buffer.from(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode('auth-code-1')),
      ).toString('base64url');
      expect(payload.jti).toBe(expectedJti);

      return new Response(
        JSON.stringify({
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 3600,
          scope: 'openid https://www.googleapis.com/auth/generative-language.peruserquota',
          id_token: idToken,
        }),
        { status: 200 },
      );
    });

    const cred = await finishSignIn(
      client,
      'auth-code-1',
      { verifier: 'ver-1', nonce, dpopKey: key, redirectUri: 'http://127.0.0.1:1234/oauth2callback' },
      { onProgress: () => undefined },
      fetchMock,
    );
    expect(cred.access).toBe('access-1');
    expect(cred.refresh).toBe('refresh-1');
    expect(cred.dpopKey).toEqual(key);

    const missingScopeFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          scope: 'openid email',
          id_token: idToken,
        }),
        { status: 200 },
      ),
    );
    await expect(
      finishSignIn(
        client,
        'auth-code-1',
        { verifier: 'ver-1', nonce, dpopKey: key, redirectUri: 'http://127.0.0.1:1234/oauth2callback' },
        {},
        missingScopeFetch,
      ),
    ).rejects.toThrow(/did not grant access/);
  });

  it('retries refresh on use_dpop_nonce and invalid_dpop_proof and preserves dpopKey/dpopNonce', async () => {
    const key = await createDpopKey();
    const creds: GoogleAiPlanCredentials = {
      access: 'old-access',
      refresh: 'refresh-1',
      expires: Date.now() - 1000,
      dpopKey: key,
    };

    let attempt = 0;
    const seenProofs: Array<{ nonce?: string; iat?: number }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      attempt += 1;
      const dpop = (init?.headers as Record<string, string>).DPoP!;
      const payload = JSON.parse(Buffer.from(dpop.split('.')[1]!, 'base64url').toString('utf8')) as {
        nonce?: string;
        iat?: number;
      };
      seenProofs.push(payload);

      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'use_dpop_nonce' }), {
          status: 400,
          headers: { 'dpop-nonce': 'nonce-fresh-1' },
        });
      }
      if (attempt === 2) {
        return new Response(JSON.stringify({ error: 'invalid_dpop_proof' }), {
          status: 400,
          headers: { date: 'Wed, 27 Nov 2026 12:00:00 GMT' },
        });
      }
      return new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), {
        status: 200,
        headers: { 'dpop-nonce': 'nonce-fresh-2' },
      });
    });

    const refreshed = await refreshGoogleAiPlanCredentials(creds, undefined, {
      client: { clientId: 'cid', clientSecret: 'csec' },
      fetchImpl: fetchMock,
    });
    expect(attempt).toBe(3);
    expect(seenProofs[1]?.nonce).toBe('nonce-fresh-1');
    expect(seenProofs[2]?.iat).toBe(Math.floor(Date.parse('Wed, 27 Nov 2026 12:00:00 GMT') / 1000));
    expect(refreshed.access).toBe('new-access');
    expect(refreshed.dpopKey).toEqual(key);
    expect(refreshed.dpopNonce).toBe('nonce-fresh-2');
  });

  it('asks user to re-login on invalid_grant or missing dpopKey', async () => {
    const key = await createDpopKey();
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    );
    await expect(
      refreshGoogleAiPlanCredentials(
        { access: 'a', refresh: 'r', expires: 0, dpopKey: key },
        undefined,
        { client: { clientId: 'c', clientSecret: 's' }, fetchImpl: fetchMock },
      ),
    ).rejects.toThrow(/Settings → OAuth/);

    await expect(
      refreshGoogleAiPlanCredentials({ access: 'a', refresh: 'r', expires: 0 }),
    ).rejects.toThrow(/Settings → OAuth/);
  });
});
