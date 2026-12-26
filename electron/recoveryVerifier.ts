import crypto from 'node:crypto';

/**
 * Offline Asymmetric Recovery Verifier for Klyia Technology (Stage 3).
 *
 * Security model:
 * - Uses Ed25519 digital signatures via Node's native `node:crypto`.
 * - ONLY the public key belongs in the desktop application.
 * - The corresponding private key is NEVER embedded in source code or installers;
 *   Klyia Technology signs customer reset tokens offline on a secured machine.
 * - Tokens are installation-specific, challenge-specific, time-limited, and single-use.
 * - Fails closed if no valid Ed25519 public key is configured for the build.
 */

/**
 * Production SPKI Ed25519 public key PEM for Klyia Technology offline recovery.
 * Intentionally empty until Klyia Technology supplies their offline public key
 * during Windows release packaging. Never place a private key here.
 */
export const KLYIA_RECOVERY_PUBLIC_KEY_SPKI_PEM = '';

export const RECOVERY_CHALLENGE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_SUPPORT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours max lifetime
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000; // 5 minutes

export interface SupportRecoveryTokenPayload {
  v: 1;
  jti: string;
  installationId: string;
  challengeCode: string;
  iat: number;
  exp: number;
  purpose: 'password_reset';
}

export interface VerifySupportTokenResult {
  ok: boolean;
  payload?: SupportRecoveryTokenPayload;
  error?: string;
}

const RECOVERY_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // Unambiguous uppercase (no 0/O/1/I)

/**
 * Generates a high-entropy unique Installation Recovery Code (e.g. HKR-XXXX-XXXX-XXXX-XXXX).
 * 16 characters from a 32-char alphabet = 80 bits of cryptographic entropy.
 */
export function generateInstallationRecoveryCode(): string {
  const bytes = crypto.randomBytes(16);
  const chars: string[] = [];
  for (let i = 0; i < 16; i++) {
    chars.push(RECOVERY_CODE_ALPHABET[bytes[i] % RECOVERY_CODE_ALPHABET.length]);
  }
  const code = chars.join('');
  return `HKR-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}-${code.slice(12, 16)}`;
}

/**
 * Normalizes a recovery code for consistent hash comparison (ignores spaces, dashes, and case).
 */
export function normalizeRecoveryCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Generates a one-time offline recovery challenge code (e.g. CHK-XXXX-XXXX-XXXX-XXXX).
 */
export function generateSupportChallengeCode(): string {
  const bytes = crypto.randomBytes(16);
  const chars: string[] = [];
  for (let i = 0; i < 16; i++) {
    chars.push(RECOVERY_CODE_ALPHABET[bytes[i] % RECOVERY_CODE_ALPHABET.length]);
  }
  const code = chars.join('');
  return `CHK-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}-${code.slice(12, 16)}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function decodeBase64Url(segment: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    return null;
  }
  try {
    return Buffer.from(segment, 'base64url');
  } catch {
    return null;
  }
}

/**
 * Signs a recovery payload with an Ed25519 private key (utility for offline Klyia tooling & tests).
 * Private keys must only exist in Klyia Technology's offline signing environment or ephemeral test runs.
 */
export function signSupportRecoveryToken(
  payload: SupportRecoveryTokenPayload,
  privateKeyPem: string
): string {
  const payloadJson = JSON.stringify(payload);
  const payloadSegment = Buffer.from(payloadJson, 'utf8').toString('base64url');
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  const signature = crypto.sign(null, Buffer.from(payloadSegment, 'utf8'), privateKey);
  const signatureSegment = signature.toString('base64url');
  return `${payloadSegment}.${signatureSegment}`;
}

/**
 * Verifies a signed single-use Klyia Technology offline recovery token.
 * Checks:
 * - Public key is configured and valid Ed25519 SPKI.
 * - Token structure (`<payloadB64Url>.<signatureB64Url>`) and Ed25519 signature.
 * - Payload version, purpose, installationId match, challengeCode match.
 * - Time validity (`iat`, `exp`, max 24h TTL).
 * - Nonce (`jti`) has not been previously consumed.
 */
export function verifySignedSupportRecoveryToken(params: {
  signedToken: string;
  expectedInstallationId: string;
  expectedChallengeCode: string;
  usedNonces: readonly string[];
  publicKeyPem?: string;
  nowMs?: number;
}): VerifySupportTokenResult {
  const publicKeyPem = (params.publicKeyPem ?? KLYIA_RECOVERY_PUBLIC_KEY_SPKI_PEM).trim();
  if (!publicKeyPem) {
    return {
      ok: false,
      error:
        'Offline support recovery public key is not configured in this build. Please use your Installation Recovery Code.',
    };
  }

  let publicKey: crypto.KeyObject;
  try {
    publicKey = crypto.createPublicKey(publicKeyPem);
    if (publicKey.asymmetricKeyType !== 'ed25519') {
      return {
        ok: false,
        error: 'Configured recovery public key must be an Ed25519 public key.',
      };
    }
  } catch {
    return {
      ok: false,
      error: 'Configured recovery public key is invalid.',
    };
  }

  const trimmed = String(params.signedToken || '').trim();
  const parts = trimmed.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: 'Invalid or malformed recovery token.' };
  }

  const [payloadSegment, signatureSegment] = parts;
  const payloadBytes = decodeBase64Url(payloadSegment);
  const signatureBytes = decodeBase64Url(signatureSegment);
  if (!payloadBytes || !signatureBytes || signatureBytes.length !== 64) {
    return { ok: false, error: 'Invalid or malformed recovery token.' };
  }

  let sigValid = false;
  try {
    sigValid = crypto.verify(
      null,
      Buffer.from(payloadSegment, 'utf8'),
      publicKey,
      signatureBytes
    );
  } catch {
    sigValid = false;
  }

  if (!sigValid) {
    return { ok: false, error: 'Invalid recovery token signature.' };
  }

  let payload: Partial<SupportRecoveryTokenPayload>;
  try {
    payload = JSON.parse(payloadBytes.toString('utf8')) as Partial<SupportRecoveryTokenPayload>;
  } catch {
    return { ok: false, error: 'Invalid recovery token payload.' };
  }

  if (payload.v !== 1 || payload.purpose !== 'password_reset') {
    return { ok: false, error: 'Recovery token is not valid for password reset.' };
  }

  if (
    typeof payload.jti !== 'string' ||
    payload.jti.trim().length < 8 ||
    typeof payload.installationId !== 'string' ||
    typeof payload.challengeCode !== 'string' ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.iat) ||
    !Number.isFinite(payload.exp)
  ) {
    return { ok: false, error: 'Recovery token is missing required fields.' };
  }

  const now = params.nowMs ?? Date.now();
  if (payload.exp <= payload.iat) {
    return { ok: false, error: 'Recovery token validity window is invalid.' };
  }
  if (payload.exp - payload.iat > MAX_SUPPORT_TOKEN_TTL_MS) {
    return { ok: false, error: 'Recovery token lifetime exceeds the allowed maximum.' };
  }
  if (payload.iat > now + CLOCK_SKEW_TOLERANCE_MS) {
    return { ok: false, error: 'Recovery token issue time is in the future.' };
  }
  if (now > payload.exp) {
    return { ok: false, error: 'Recovery token has expired. Please generate a new challenge.' };
  }

  if (!timingSafeStringEqual(payload.installationId, params.expectedInstallationId)) {
    return { ok: false, error: 'Recovery token does not match this installation.' };
  }

  const normTokenChallenge = normalizeRecoveryCode(payload.challengeCode);
  const normExpectedChallenge = normalizeRecoveryCode(params.expectedChallengeCode);
  if (
    normExpectedChallenge.length === 0 ||
    !timingSafeStringEqual(normTokenChallenge, normExpectedChallenge)
  ) {
    return { ok: false, error: 'Recovery token does not match the active challenge code.' };
  }

  const nonceSet = new Set(params.usedNonces);
  if (nonceSet.has(payload.jti)) {
    return { ok: false, error: 'This recovery token has already been used.' };
  }

  return {
    ok: true,
    payload: payload as SupportRecoveryTokenPayload,
  };
}
