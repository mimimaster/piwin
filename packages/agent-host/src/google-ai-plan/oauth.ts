/**
 * Google AI Ultra plan sign-in: Google OAuth for a `Desktop app` client with a loopback redirect,
 * PKCE, and DPoP (RFC 9449). Google binds the refresh token to a P-256 key pair created on this
 * machine; every call to the token endpoint carries a proof signed with that key. Model calls use
 * the access token as a plain Bearer token without DPoP.
 */

import type { OAuthCredentials, OAuthLoginCallbacks } from '@earendil-works/pi-ai';
import { resolveGoogleAiPlanClient, type GoogleAiPlanClient } from './protocol.js';

export const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const QUOTA_SCOPE = 'https://www.googleapis.com/auth/generative-language.peruserquota';
export const SCOPES = `openid email profile ${QUOTA_SCOPE}`;
const CALLBACK_PATH = '/oauth2callback';
const CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;
const SIGN_IN_AGAIN =
  'Your Google AI Ultra plan sign-in is no longer valid. Sign in again in Settings → OAuth.';

/**
 * P-256 private key stored in auth.json. The DPoP header takes only the public fields
 * `kty`, `crv`, `x`, `y`; WebCrypto also exports `ext` and `key_ops`, which Google rejects.
 */
export interface EcPrivateJwk {
  kty: string;
  crv: string;
  x: string;
  y: string;
  d: string;
}

export type GoogleAiPlanCredentials = OAuthCredentials & {
  dpopKey: EcPrivateJwk;
  dpopNonce?: string;
};

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}

const encoder = new TextEncoder();

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  return Buffer.from(new Uint8Array(bytes)).toString('base64url');
}

function randomToken(byteLength: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function generatePKCE(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(96);
  crypto.getRandomValues(bytes);
  const verifier = base64url(bytes);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
  return { verifier, challenge: base64url(digest) };
}

export async function createDpopKey(): Promise<EcPrivateJwk> {
  const { privateKey } = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign'],
  );
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', privateKey);
  if (!kty || !crv || !x || !y || !d) {
    throw new Error('Failed to export DPoP key');
  }
  return { kty, crv, x, y, d };
}

/**
 * Sign a DPoP proof for Google's token endpoint. WebCrypto ECDSA signatures are raw R||S
 * (64 bytes), which Google requires; DER signatures are rejected.
 */
export async function createDpopProof(
  key: EcPrivateJwk,
  claims: { jti: string; nonce?: string; iat?: number },
): Promise<string> {
  const { kty, crv, x, y } = key;
  const header = { typ: 'dpop+jwt', alg: 'ES256', jwk: { kty, crv, x, y } };
  const { iat = Math.floor(Date.now() / 1000), ...rest } = claims;
  const payload = { ...rest, htm: 'POST', htu: TOKEN_URL, iat };
  const input = `${base64url(encoder.encode(JSON.stringify(header)))}.${base64url(encoder.encode(JSON.stringify(payload)))}`;
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    key,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    encoder.encode(input),
  );
  return `${input}.${base64url(signature)}`;
}

async function postToken(
  client: GoogleAiPlanClient,
  params: Record<string, string>,
  dpop: string,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<{
  status: number;
  body: TokenResponse;
  nonce: string | undefined;
  serverTime: number | undefined;
}> {
  const timeout = AbortSignal.timeout(30_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      DPoP: dpop,
    },
    body: new URLSearchParams({
      ...params,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    }),
    signal: requestSignal,
  });
  const text = await response.text();
  let body: TokenResponse;
  try {
    body = JSON.parse(text) as TokenResponse;
  } catch {
    body = { error: `HTTP ${response.status}`, error_description: text };
  }
  const serverTime = Date.parse(response.headers.get('date') ?? '');
  return {
    status: response.status,
    body,
    nonce: response.headers.get('dpop-nonce') ?? undefined,
    serverTime: Number.isNaN(serverTime) ? undefined : Math.floor(serverTime / 1000),
  };
}

function describeTokenError(prefix: string, status: number, body: TokenResponse): Error {
  return new Error(
    `${prefix}: ${status} ${body.error ?? ''} ${body.error_description ?? ''}`.trim(),
  );
}

/** Validate the ID token's issuer, audience, expiry, and nonce. */
export function checkIdToken(
  idToken: string | undefined,
  nonce: string,
  clientId: string,
  nowMs: number = Date.now(),
): void {
  if (!idToken) {
    throw new Error('Google sign-in returned no ID token');
  }
  const claims = JSON.parse(
    Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
  ) as {
    iss?: string;
    aud?: string;
    exp?: number;
    nonce?: string;
  };
  const issuerOk =
    claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  const notExpired = (claims.exp ?? 0) * 1000 > nowMs - 60_000;
  if (!issuerOk || claims.aud !== clientId || claims.nonce !== nonce || !notExpired) {
    throw new Error('Google sign-in returned an ID token that failed validation');
  }
}

interface CallbackServer {
  redirectUri: string;
  waitForResult: Promise<GoogleAiPlanCredentials>;
  close: () => Promise<void>;
}

async function startGoogleCallbackServer(
  expectedState: string,
  complete: (code: string) => Promise<GoogleAiPlanCredentials>,
  signal?: AbortSignal,
): Promise<CallbackServer> {
  const { createServer } = await import('node:http');
  let settled = false;
  let resolveResult: ((credentials: GoogleAiPlanCredentials) => void) | undefined;
  let rejectResult: ((reason?: unknown) => void) | undefined;

  const waitForResult = new Promise<GoogleAiPlanCredentials>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  const settleError = (error: unknown) => {
    if (settled) return;
    settled = true;
    rejectResult?.(error);
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== CALLBACK_PATH) {
      response.writeHead(404).end('Not found');
      return;
    }
    const receivedState = url.searchParams.get('state') ?? '';
    if (receivedState !== expectedState) {
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end(
        'Invalid Google sign-in state. Please try again.',
      );
      settleError(new Error('Sign-in state mismatch'));
      return;
    }
    const authError = url.searchParams.get('error');
    if (authError) {
      const error =
        authError === 'access_denied'
          ? new Error('Sign-in was canceled')
          : new Error(`Google sign-in failed: ${authError}`);
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end(
        error.message,
      );
      settleError(error);
      return;
    }
    const code = url.searchParams.get('code');
    if (!code) {
      const error = new Error('Missing authorization code');
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end(
        error.message,
      );
      settleError(error);
      return;
    }
    void complete(code).then(
      (credentials) => {
        if (!settled) {
          settled = true;
          resolveResult?.(credentials);
        }
        response
          .writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
          .end('Google AI Ultra sign-in completed. You can close this tab.');
      },
      (error) => {
        const message = error instanceof Error ? error.message : String(error);
        response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end(message);
        settleError(error);
      },
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Google OAuth callback did not bind a TCP port');
  }

  const timeout = setTimeout(() => {
    settleError(new Error('Google OAuth login timed out'));
  }, CALLBACK_TIMEOUT_MS);

  const onAbort = () => {
    settleError(new Error('Google OAuth login cancelled'));
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  return {
    redirectUri: `http://127.0.0.1:${address.port}${CALLBACK_PATH}`,
    waitForResult,
    close: async () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function parseManualCallbackInput(
  input: string,
  expectedState: string,
): { code: string } {
  const trimmed = input.trim();
  const url = new URL(trimmed);
  if (url.searchParams.get('state') !== expectedState) {
    throw new Error('Sign-in state mismatch');
  }
  const error = url.searchParams.get('error');
  if (error === 'access_denied') {
    throw new Error('Sign-in was canceled');
  }
  if (error) {
    throw new Error(`Google sign-in failed: ${error}`);
  }
  const code = url.searchParams.get('code');
  if (!code) {
    throw new Error('Missing authorization code');
  }
  return { code };
}

export async function loginGoogleAiPlan(
  callbacks: OAuthLoginCallbacks,
  options: {
    client?: GoogleAiPlanClient;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<GoogleAiPlanCredentials> {
  const client = options.client ?? resolveGoogleAiPlanClient();
  const fetchImpl = options.fetchImpl ?? fetch;
  const { verifier, challenge } = await generatePKCE();
  const state = randomToken(32);
  const nonce = randomToken(32);
  const dpopKey = await createDpopKey();

  let redirectUri = '';
  const finish = (code: string) =>
    finishSignIn(
      client,
      code,
      { verifier, nonce, dpopKey, redirectUri },
      callbacks,
      fetchImpl,
    );

  const callbackServer = await startGoogleCallbackServer(state, finish, callbacks.signal);
  redirectUri = callbackServer.redirectUri;

  try {
    const params = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPES,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      nonce,
    });
    callbacks.onAuth({
      url: `${AUTHORIZE_URL}?${params.toString()}`,
      instructions:
        'Continue with Google in your browser. If the browser is on another machine, paste the final redirect URL below.',
    });
    callbacks.onProgress?.('Waiting for Google browser authentication...');

    if (!callbacks.onManualCodeInput) {
      return await callbackServer.waitForResult;
    }

    const manualPromise = callbacks.onManualCodeInput().then(
      (input) => ({ type: 'manual' as const, input }),
      (error: unknown) => ({ type: 'manual-error' as const, error }),
    );
    const callbackPromise = callbackServer.waitForResult.then(
      (credentials) => ({ type: 'callback' as const, credentials }),
      (error: unknown) => ({ type: 'callback-error' as const, error }),
    );

    const winner = await Promise.race([callbackPromise, manualPromise]);
    if (winner.type === 'callback') {
      return winner.credentials;
    }
    if (winner.type === 'callback-error') {
      throw winner.error;
    }
    if (winner.type === 'manual-error') {
      throw winner.error;
    }
    const { code } = parseManualCallbackInput(winner.input, state);
    return await finish(code);
  } finally {
    await callbackServer.close();
  }
}

export async function finishSignIn(
  client: GoogleAiPlanClient,
  code: string,
  session: { verifier: string; nonce: string; dpopKey: EcPrivateJwk; redirectUri: string },
  callbacks: Pick<OAuthLoginCallbacks, 'onProgress' | 'signal'>,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleAiPlanCredentials> {
  callbacks.onProgress?.('Finishing sign-in...');
  // Code-exchange proof uses SHA-256(code) as jti; a random jti fails and burns the single-use code.
  const jti = base64url(await crypto.subtle.digest('SHA-256', encoder.encode(code)));
  const { status, body } = await postToken(
    client,
    {
      grant_type: 'authorization_code',
      code,
      code_verifier: session.verifier,
      redirect_uri: session.redirectUri,
    },
    await createDpopProof(session.dpopKey, { jti }),
    callbacks.signal,
    fetchImpl,
  );
  if (status !== 200 || !body.access_token || !body.refresh_token) {
    throw describeTokenError('Google sign-in failed', status, body);
  }
  if (!(body.scope ?? '').split(' ').includes(QUOTA_SCOPE)) {
    throw new Error(
      'Google did not grant access to the Google AI Ultra plan. Try signing in again.',
    );
  }
  checkIdToken(body.id_token, session.nonce, client.clientId);
  return {
    access: body.access_token,
    refresh: body.refresh_token,
    expires: accessExpiry(body),
    dpopKey: session.dpopKey,
  };
}

export async function refreshGoogleAiPlanCredentials(
  credentials: OAuthCredentials,
  signal?: AbortSignal,
  options: {
    client?: GoogleAiPlanClient;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<GoogleAiPlanCredentials> {
  const client = options.client ?? resolveGoogleAiPlanClient();
  const fetchImpl = options.fetchImpl ?? fetch;
  const dpopKey = readDpopKey(credentials);
  const storedNonce =
    typeof credentials.dpopNonce === 'string' ? credentials.dpopNonce : undefined;
  const proof: { nonce?: string; iat?: number } = storedNonce ? { nonce: storedNonce } : {};

  let result = await postRefresh(client, credentials.refresh, dpopKey, proof, signal, fetchImpl);
  for (let retry = 0; retry < 2; retry++) {
    if (
      result.body.error === 'use_dpop_nonce' &&
      result.nonce &&
      proof.nonce !== result.nonce
    ) {
      proof.nonce = result.nonce;
    } else if (
      result.body.error === 'invalid_dpop_proof' &&
      proof.iat === undefined &&
      result.serverTime
    ) {
      proof.iat = result.serverTime;
    } else {
      break;
    }
    result = await postRefresh(client, credentials.refresh, dpopKey, proof, signal, fetchImpl);
  }

  const { status, body, nonce } = result;
  if (status !== 200 || !body.access_token) {
    if (body.error === 'invalid_grant' || body.error === 'unauthorized_client') {
      throw new Error(SIGN_IN_AGAIN);
    }
    throw describeTokenError('Google token refresh failed', status, body);
  }
  const dpopNonce = nonce ?? proof.nonce;
  return {
    ...credentials,
    access: body.access_token,
    expires: accessExpiry(body),
    dpopKey,
    ...(dpopNonce ? { dpopNonce } : {}),
  };
}

function readDpopKey(credentials: OAuthCredentials): EcPrivateJwk {
  const key = credentials.dpopKey as Partial<Record<keyof EcPrivateJwk, unknown>> | undefined;
  const fields = [key?.kty, key?.crv, key?.x, key?.y, key?.d];
  if (!fields.every((field) => typeof field === 'string' && field.length > 0)) {
    throw new Error(SIGN_IN_AGAIN);
  }
  return key as EcPrivateJwk;
}

async function postRefresh(
  client: GoogleAiPlanClient,
  refreshToken: string,
  dpopKey: EcPrivateJwk,
  claims: { nonce?: string; iat?: number },
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
) {
  const proof = await createDpopProof(dpopKey, { jti: randomToken(24), ...claims });
  return postToken(
    client,
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    proof,
    signal,
    fetchImpl,
  );
}

function accessExpiry(body: TokenResponse): number {
  return Date.now() + (body.expires_in ?? 3599) * 1000;
}
