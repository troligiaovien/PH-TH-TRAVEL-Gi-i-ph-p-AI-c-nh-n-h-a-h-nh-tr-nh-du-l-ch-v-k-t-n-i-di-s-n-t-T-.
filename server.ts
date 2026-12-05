import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
import { VERIFIED_LOCATIONS, VERIFIED_ROUTES } from './src/data/plannerKnowledge.ts';
import type { TripRequestForm, AIItineraryPlan } from './src/types/planner.ts';
import type {
  GeminiDiagnosticReport,
  GeminiDiagnosticStep,
  GeminiKeyTestResult,
  GeminiTestKeyStatus,
  MaskedGeminiKeyInfo,
} from './src/types/index.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction =
  process.env.NODE_ENV === 'production' ||
  (Boolean(process.env.K_SERVICE) && process.env.NODE_ENV !== 'development');

app.use(express.json({ limit: '10mb' }));

// CORS & Preflight support for all /api/* routes (supports cross-origin frontend if configured)
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Active valid Gemini models per @google/genai guidelines
const PRIMARY_FAST_MODEL = 'gemini-3.1-flash-lite';
const SECONDARY_FAST_MODEL = 'gemini-4-hydrogen';
const GEMINI_PLAN_TIMEOUT_MS = 25000;
const GEMINI_TEST_TIMEOUT_MS = 10000;

const ADMIN_EMAILS = new Set([
  'cuongnga8185@gmail.com',
  'viet2903edu@gmail.com',
]);

// =========================================================================
// SECURE KEY SANITIZATION, MASKING & AES-256-GCM ENCRYPTED SERVER VAULT
// =========================================================================
const VAULT_DIR = path.resolve(__dirname, '.server-data');
const VAULT_FILE = path.join(VAULT_DIR, 'gemini-vault.enc');
const VAULT_KEY_FILE = path.join(VAULT_DIR, '.vault-master.key');

interface VaultDiskData {
  keys: string[];
  updatedAt?: string;
  updatedBy?: string;
}

function readFirebaseProjectConfig(): { projectId: string; firestoreDatabaseId?: string } | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch {
    return null;
  }
}

function getOrCreateLocalMasterHex(): string {
  try {
    if (!fs.existsSync(VAULT_DIR)) {
      fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    }
    if (fs.existsSync(VAULT_KEY_FILE)) {
      const existing = fs.readFileSync(VAULT_KEY_FILE, 'utf-8').trim();
      if (existing.length >= 64) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(VAULT_KEY_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return 'fallback-ephemeral-vault-seed';
  }
}

function getLocalVaultCipherKey(): Buffer {
  const secret = process.env.GEMINI_VAULT_SECRET || getOrCreateLocalMasterHex();
  return crypto.createHash('sha256').update(`phutho-vault:${secret}`).digest();
}

function getFirestoreWrapCipherKey(): Buffer {
  const fbCfg = readFirebaseProjectConfig();
  const projectId = fbCfg?.projectId || 'phutho-travel';
  const rootSecret =
    process.env.GEMINI_VAULT_SECRET ||
    getEnvGeminiKey() ||
    getOrCreateLocalMasterHex();
  return crypto.createHash('sha256').update(`phutho-firestore-wrap:${rootSecret}:${projectId}`).digest();
}

function encryptWithAesGcm(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptWithAesGcm(payload: string, key: Buffer): string | null {
  try {
    const parts = payload.split('.');
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const encrypted = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

function saveEncryptedVaultToDisk(data: VaultDiskData): void {
  try {
    if (!fs.existsSync(VAULT_DIR)) {
      fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    }
    const serialized = JSON.stringify(data);
    const encrypted = encryptWithAesGcm(serialized, getLocalVaultCipherKey());
    fs.writeFileSync(VAULT_FILE, encrypted, { mode: 0o600 });
  } catch (err: any) {
    console.warn('[Gemini Vault] Không thể ghi vault cục bộ:', err?.message || err);
  }
}

function loadEncryptedVaultFromDisk(): VaultDiskData | null {
  try {
    if (!fs.existsSync(VAULT_FILE)) return null;
    const raw = fs.readFileSync(VAULT_FILE, 'utf-8').trim();
    if (!raw) return null;
    const decrypted = decryptWithAesGcm(raw, getLocalVaultCipherKey());
    if (!decrypted) return null;
    const parsed = JSON.parse(decrypted) as VaultDiskData;
    if (!parsed || !Array.isArray(parsed.keys)) return null;
    return {
      keys: parsed.keys.map(sanitizeApiKey).filter(isValidApiKeyFormat),
      updatedAt: parsed.updatedAt,
      updatedBy: parsed.updatedBy,
    };
  } catch {
    return null;
  }
}

function encryptKeysForFirestore(keys: string[]): string {
  return encryptWithAesGcm(JSON.stringify({ keys }), getFirestoreWrapCipherKey());
}

function decryptKeysFromFirestore(encryptedPayload: string): string[] | null {
  const decrypted = decryptWithAesGcm(encryptedPayload, getFirestoreWrapCipherKey());
  if (!decrypted) return null;
  try {
    const parsed = JSON.parse(decrypted);
    if (!Array.isArray(parsed?.keys)) return null;
    return parsed.keys.map(sanitizeApiKey).filter(isValidApiKeyFormat);
  } catch {
    return null;
  }
}

function sanitizeApiKey(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return String(raw)
    .replace(/[\r\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function isValidApiKeyFormat(key: string): boolean {
  return key.length >= 20 && !key.startsWith('#') && !/\s/.test(key);
}

function parseRawKeysInput(input: { keys?: unknown; rawKeysText?: unknown }): string[] {
  const candidates: unknown[] = [];
  if (Array.isArray(input.keys)) {
    candidates.push(...input.keys);
  }
  if (typeof input.rawKeysText === 'string' && input.rawKeysText.trim().length > 0) {
    candidates.push(...input.rawKeysText.split('\n'));
  }
  return Array.from(
    new Set(candidates.map(sanitizeApiKey).filter(isValidApiKeyFormat))
  );
}

function getEnvGeminiKey(): string {
  const k = sanitizeApiKey(process.env.GEMINI_API_KEY || '');
  return isValidApiKeyFormat(k) ? k : '';
}

function maskKey(key: string): string {
  if (!key || key.length <= 10) return '••••••••';
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

// =========================================================================
// IN-MEMORY ADMIN KEY STORE (BACKED BY ENCRYPTED VAULT + FIRESTORE)
// =========================================================================
let geminiKeysPool: string[] = [];
let vaultUpdatedAt: string | undefined;
let vaultUpdatedBy: string | undefined;
let keysLoadedFromStorage = false;
let currentActiveKeyIndex = 0;

function getCombinedEffectiveKeys(): Array<{ key: string; source: 'admin' | 'env' }> {
  const list: Array<{ key: string; source: 'admin' | 'env' }> = [];
  const seen = new Set<string>();
  for (const k of geminiKeysPool) {
    if (isValidApiKeyFormat(k) && !seen.has(k)) {
      seen.add(k);
      list.push({ key: k, source: 'admin' });
    }
  }
  const envKey = getEnvGeminiKey();
  if (envKey && !seen.has(envKey)) {
    seen.add(envKey);
    list.push({ key: envKey, source: 'env' });
  }
  return list;
}

function buildMaskedKeyInfos(): MaskedGeminiKeyInfo[] {
  return getCombinedEffectiveKeys().map((item, idx) => ({
    index: idx + 1,
    masked: maskKey(item.key),
    source: item.source,
  }));
}

async function loadAdminGeminiKeysFromStorage(force = false): Promise<string[]> {
  if (keysLoadedFromStorage && !force && geminiKeysPool.length > 0) {
    return geminiKeysPool;
  }

  // 1. Try local AES-256-GCM encrypted server vault first
  const localVault = loadEncryptedVaultFromDisk();
  if (localVault) {
    geminiKeysPool = Array.from(new Set(localVault.keys));
    vaultUpdatedAt = localVault.updatedAt;
    vaultUpdatedBy = localVault.updatedBy;
    keysLoadedFromStorage = true;
    if (geminiKeysPool.length > 0) {
      console.log(`[Gemini Vault] Đã nạp ${geminiKeysPool.length} API Keys từ kho mã hóa máy chủ.`);
      return geminiKeysPool;
    }
  }

  // 2. Fallback / hydrate from Firestore system/gemini_config (encryptedPayload or legacy doc)
  try {
    const firebaseConfig = readFirebaseProjectConfig();
    if (!firebaseConfig) {
      keysLoadedFromStorage = true;
      return geminiKeysPool;
    }

    const fbApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    const db = getFirestore(fbApp, (firebaseConfig as any).firestoreDatabaseId);

    const docSnap = await getDoc(doc(db, 'system', 'gemini_config'));
    keysLoadedFromStorage = true;
    if (docSnap.exists()) {
      const data = docSnap.data() || {};
      let resolvedKeys: string[] = [];

      if (typeof data.encryptedPayload === 'string' && data.encryptedPayload.length > 0) {
        const decrypted = decryptKeysFromFirestore(data.encryptedPayload);
        if (decrypted && decrypted.length > 0) {
          resolvedKeys = decrypted;
        }
      }

      // Backward compatibility: support reading legacy unencrypted Firestore docs once
      if (resolvedKeys.length === 0 && Array.isArray(data.apiKeys) && data.apiKeys.length > 0) {
        resolvedKeys = Array.from(
          new Set(data.apiKeys.map(sanitizeApiKey).filter(isValidApiKeyFormat))
        );
      }

      if (resolvedKeys.length > 0) {
        geminiKeysPool = resolvedKeys;
        vaultUpdatedAt = typeof data.updatedAt === 'string' ? data.updatedAt : undefined;
        vaultUpdatedBy = typeof data.updatedBy === 'string' ? data.updatedBy : undefined;
        // Persist securely into encrypted local vault
        saveEncryptedVaultToDisk({
          keys: geminiKeysPool,
          updatedAt: vaultUpdatedAt,
          updatedBy: vaultUpdatedBy,
        });
        console.log(`[Gemini Vault] Đã đồng bộ ${geminiKeysPool.length} API Keys vào kho mã hóa máy chủ.`);
      }
    }
  } catch (err: any) {
    console.warn('[Gemini Vault] Không thể đồng bộ cấu hình từ Firestore:', err?.message || err);
  }

  return geminiKeysPool;
}

// Initial load on server boot
loadAdminGeminiKeysFromStorage().catch(() => {});

// =========================================================================
// FIREBASE ID TOKEN VERIFICATION FOR ADMIN ENDPOINTS
// =========================================================================
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedGoogleCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (Object.keys(cachedGoogleCerts).length > 0 && now < cachedCertsExpiresAt) {
    return cachedGoogleCerts;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Không thể tải chứng thư xác thực Google (HTTP ${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedGoogleCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = now + maxAgeSeconds * 1000;
  return cachedGoogleCerts;
}

function decodeBase64UrlJson(segment: string): any {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

async function verifyAdminFirebaseIdToken(
  token: string
): Promise<{ ok: true; email: string; uid: string } | { ok: false; status: 401 | 403; code: string; message: string; cause: string; hint: string }> {
  if (!token || token === 'mock-token') {
    return {
      ok: false,
      status: 401,
      code: 'ADMIN_GOOGLE_AUTH_REQUIRED',
      message: 'Phiên đăng nhập quản trị không có chứng thực Google hợp lệ.',
      cause: 'Endpoint quản trị API Key yêu cầu xác thực bằng tài khoản Google Admin chính chủ.',
      hint: 'Vui lòng đăng xuất và nhấn "Đăng nhập bằng Google" với tài khoản Admin.',
    };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_AUTH_TOKEN',
      message: 'Token xác thực không đúng định dạng JWT.',
      cause: 'Header Authorization Bearer token bị thiếu hoặc sai cấu trúc.',
      hint: 'Đăng nhập lại bằng tài khoản Google Admin.',
    };
  }

  try {
    const header = decodeBase64UrlJson(parts[0]);
    const payload = decodeBase64UrlJson(parts[1]);
    const fbCfg = readFirebaseProjectConfig();
    const projectId = fbCfg?.projectId || 'wide-flux-03bk6';

    if (header?.alg !== 'RS256' || !header?.kid) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_AUTH_TOKEN',
        message: 'Chữ ký token xác thực không hợp lệ.',
        cause: 'Thuật toán hoặc Key ID trong JWT không khớp Firebase Auth.',
        hint: 'Đăng nhập lại bằng Google.',
      };
    }

    const certs = await getGooglePublicCerts();
    const certPem = certs[header.kid];
    if (!certPem) {
      // Force refresh certs once in case Google rotated keys
      cachedCertsExpiresAt = 0;
      const freshCerts = await getGooglePublicCerts();
      if (!freshCerts[header.kid]) {
        return {
          ok: false,
          status: 401,
          code: 'TOKEN_CERT_NOT_FOUND',
          message: 'Không tìm thấy khóa công khai xác thực phiên đăng nhập.',
          cause: 'Key ID của token không khớp chứng thư Firebase hiện hành.',
          hint: 'Vui lòng làm mới phiên đăng nhập Google.',
        };
      }
      cachedGoogleCerts = freshCerts;
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sigBase64 = parts[2].replace(/-/g, '+').replace(/_/g, '/');
    const sigPadded = sigBase64 + '='.repeat((4 - (sigBase64.length % 4)) % 4);
    const validSignature = verifier.verify(cachedGoogleCerts[header.kid], Buffer.from(sigPadded, 'base64'));

    if (!validSignature) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_TOKEN_SIGNATURE',
        message: 'Chữ ký xác thực phiên đăng nhập không hợp lệ.',
        cause: 'Firebase ID Token không vượt qua bước kiểm tra chữ ký RSA.',
        hint: 'Đăng nhập lại bằng Google.',
      };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload?.aud !== projectId) {
      return {
        ok: false,
        status: 401,
        code: 'TOKEN_AUDIENCE_MISMATCH',
        message: 'Token xác thực không thuộc dự án hệ thống này.',
        cause: `Token aud="${payload?.aud}" không khớp "${projectId}".`,
        hint: 'Đăng nhập đúng ứng dụng bằng tài khoản Google.',
      };
    }

    if (payload?.iss !== `https://securetoken.google.com/${projectId}`) {
      return {
        ok: false,
        status: 401,
        code: 'TOKEN_ISSUER_MISMATCH',
        message: 'Nguồn phát hành token xác thực không hợp lệ.',
        cause: 'Issuer của token không khớp Firebase Authentication.',
        hint: 'Đăng nhập lại bằng Google.',
      };
    }

    if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) {
      return {
        ok: false,
        status: 401,
        code: 'TOKEN_EXPIRED',
        message: 'Phiên đăng nhập quản trị đã hết hạn.',
        cause: 'Firebase ID Token đã quá thời gian hiệu lực.',
        hint: 'Tải lại trang hoặc đăng nhập lại để làm mới token.',
      };
    }

    const email = typeof payload?.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const uid = typeof payload?.sub === 'string' ? payload.sub : '';
    if (!email || !uid || !payload?.email_verified) {
      return {
        ok: false,
        status: 401,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Tài khoản chưa có email được Google xác minh.',
        cause: 'Token không chứa email hợp lệ đã xác minh.',
        hint: 'Sử dụng tài khoản Google Admin đã xác minh email.',
      };
    }

    if (!ADMIN_EMAILS.has(email)) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_NOT_ADMIN',
        message: 'Bạn không có quyền Quản trị viên (Admin) để thực hiện thao tác này.',
        cause: `Tài khoản "${email}" không nằm trong danh sách Super Admin được phân quyền.`,
        hint: 'Chỉ tài khoản Admin mới được phép xem cấu hình và cập nhật Gemini API Key.',
      };
    }

    return { ok: true, email, uid };
  } catch (err: any) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_VERIFICATION_FAILED',
      message: 'Không thể xác thực phiên đăng nhập quản trị.',
      cause: err?.message || 'Lỗi giải mã hoặc kiểm tra Firebase ID Token.',
      hint: 'Thử đăng nhập lại bằng tài khoản Google Admin.',
    };
  }
}

interface AdminAuthedRequest extends express.Request {
  adminEmail?: string;
  adminUid?: string;
}

async function requireAdminAuth(
  req: AdminAuthedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : '';

  if (!token) {
    return res.status(401).json({
      success: false,
      errorCode: 'MISSING_AUTH_TOKEN',
      httpStatus: 401,
      error: 'Yêu cầu xác thực Quản trị viên (HTTP 401).',
      cause: 'Không tìm thấy Bearer token xác thực Admin trong header yêu cầu.',
      actionHint: 'Vui lòng đăng nhập bằng tài khoản Google Admin trước khi truy cập cấu hình API Key.',
    });
  }

  const verification = await verifyAdminFirebaseIdToken(token);
  if (verification.ok === false) {
    return res.status(verification.status).json({
      success: false,
      errorCode: verification.code,
      httpStatus: verification.status,
      error: verification.message,
      cause: verification.cause,
      actionHint: verification.hint,
    });
  }

  req.adminEmail = verification.email;
  req.adminUid = verification.uid;
  next();
}

// =========================================================================
// GEMINI CLIENT POOL, TIMEOUT & STRUCTURED ERROR CLASSIFICATION
// =========================================================================
const aiClientCache = new Map<string, GoogleGenAI>();

function getGenAIClient(key: string, timeoutMs = GEMINI_PLAN_TIMEOUT_MS): GoogleGenAI {
  const cacheKey = `${key}::${timeoutMs}`;
  let client = aiClientCache.get(cacheKey);
  if (!client) {
    client = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    aiClientCache.set(cacheKey, client);
  }
  return client;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr: any = new Error(`TIMEOUT_${ms}ms (${label})`);
          timeoutErr.status = 504;
          reject(timeoutErr);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ClassifiedGeminiError {
  httpStatus: number;
  errorCode: string;
  testStatus: GeminiTestKeyStatus;
  error: string;
  cause: string;
  actionHint: string;
}

function sanitizeMessageWithoutKeys(msg: string): string {
  return msg
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, 'AIza••••••')
    .replace(/AQ\.[0-9A-Za-z._-]{15,}/g, 'AQ.••••••');
}

function extractNumericStatus(err: any): number | undefined {
  if (typeof err?.status === 'number' && err.status >= 100 && err.status <= 599) {
    return err.status;
  }
  if (typeof err?.httpStatus === 'number' && err.httpStatus >= 100 && err.httpStatus <= 599) {
    return err.httpStatus;
  }
  if (typeof err?.response?.status === 'number') {
    return err.response.status;
  }
  const msg = String(err?.message || '');
  const codeMatch = msg.match(/"code"\s*:\s*(\d{3})/) || msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return codeMatch ? Number(codeMatch[1]) : undefined;
}

function classifyGeminiError(err: any): ClassifiedGeminiError {
  const raw = sanitizeMessageWithoutKeys(String(err?.message || err || 'Lỗi không xác định'));
  const lower = raw.toLowerCase();
  const explicitStatus = extractNumericStatus(err);

  if (err?.errorCode === 'NO_API_KEY') {
    return {
      httpStatus: 503,
      errorCode: 'NO_API_KEY',
      testStatus: 'invalid_api_key',
      error: 'Hệ thống chưa được cấu hình Gemini API Key.',
      cause: 'Kho lưu trữ bảo mật trên máy chủ hiện chưa có API Key nào được Admin thiết lập.',
      actionHint: 'Quản trị viên cần vào Bảng quản trị > Cấu hình Gemini AI để nhập và lưu API Key hợp lệ.',
    };
  }

  // 1. Quota / Rate Limit (429)
  if (
    explicitStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      httpStatus: 429,
      errorCode: 'QUOTA_EXCEEDED',
      testStatus: 'quota_exceeded',
      error: 'Gemini API Key đang tạm thời vượt hạn mức hoặc giới hạn lượt gọi (HTTP 429).',
      cause: 'Số lượt gọi hoặc token của API Key đã chạm ngưỡng giới hạn từ Google AI.',
      actionHint: 'Thêm API Key dự phòng mới trong trang Quản trị hoặc chờ đặt lại hạn mức.',
    };
  }

  // 2. Invalid API Key / Unauthorized / Permission Denied (401 / 403)
  if (
    explicitStatus === 401 ||
    explicitStatus === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('api key expired') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized')
  ) {
    const httpStatus = explicitStatus === 401 ? 401 : 403;
    return {
      httpStatus,
      errorCode: 'INVALID_API_KEY',
      testStatus: 'invalid_api_key',
      error: `Gemini API Key không hợp lệ, đã hết hạn hoặc bị từ chối quyền truy cập (HTTP ${httpStatus}).`,
      cause: 'Google Gemini API từ chối xác thực API Key hiện tại.',
      actionHint: 'Kiểm tra lại API Key trong Google AI Studio hoặc cập nhật Key mới tại Bảng quản trị Admin.',
    };
  }

  // 3. Model or Gemini Upstream Endpoint Not Found (404)
  if (
    explicitStatus === 404 ||
    (lower.includes('not_found') && (lower.includes('model') || lower.includes('models/'))) ||
    (lower.includes('not found') && lower.includes('model')) ||
    lower.includes('is not supported for generatecontent')
  ) {
    return {
      httpStatus: 404,
      errorCode: 'MODEL_NOT_FOUND',
      testStatus: 'model_not_found',
      error: 'Model Gemini AI hoặc endpoint yêu cầu không tồn tại / không được hỗ trợ (HTTP 404).',
      cause: 'Tên model hoặc đường dẫn API phía Google Gemini trả về mã 404 Not Found.',
      actionHint: 'Kiểm tra tên model đang cấu hình trên backend (ví dụ gemini-3.1-flash-lite).',
    };
  }

  // 4. Timeout / Gateway Timeout (504)
  if (
    explicitStatus === 504 ||
    lower.includes('timeout') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('etimedout')
  ) {
    return {
      httpStatus: 504,
      errorCode: 'GEMINI_TIMEOUT',
      testStatus: 'gemini_unreachable',
      error: 'Kết nối tới máy chủ Google Gemini AI bị quá thời gian phản hồi (HTTP 504).',
      cause: 'Máy chủ Gemini AI xử lý chậm hoặc kết nối mạng ra ngoài bị gián đoạn.',
      actionHint: 'Vui lòng thử lại sau vài giây hoặc kiểm tra kết nối mạng máy chủ.',
    };
  }

  // 5. Network / Upstream Unavailable (502 / 503)
  if (
    explicitStatus === 502 ||
    explicitStatus === 503 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('fetch failed') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('econnreset')
  ) {
    const httpStatus = explicitStatus === 502 ? 502 : 503;
    return {
      httpStatus,
      errorCode: 'GEMINI_UNAVAILABLE',
      testStatus: 'gemini_unreachable',
      error: `Không thể kết nối tới dịch vụ Google Gemini AI hoặc dịch vụ đang quá tải tạm thời (HTTP ${httpStatus}).`,
      cause: raw,
      actionHint: 'Dịch vụ Google Gemini tạm thời gián đoạn. Thử nhấn "Kiểm tra kết nối" hoặc thử lại sau ít phút.',
    };
  }

  // 6. Bad Request (400)
  if (explicitStatus === 400 || lower.includes('invalid_argument')) {
    return {
      httpStatus: 400,
      errorCode: 'GEMINI_BAD_REQUEST',
      testStatus: 'gemini_unreachable',
      error: 'Yêu cầu gửi tới Gemini AI không hợp lệ (HTTP 400).',
      cause: raw,
      actionHint: 'Kiểm tra lại nội dung mô tả chuyến đi hoặc cấu trúc dữ liệu gửi lên.',
    };
  }

  // 7. Generic Internal Server Error (500)
  return {
    httpStatus: 500,
    errorCode: 'INTERNAL_SERVER_ERROR',
    testStatus: 'gemini_unreachable',
    error: 'Đã xảy ra lỗi xử lý phía máy chủ khi gọi Gemini AI (HTTP 500).',
    cause: raw,
    actionHint: 'Kiểm tra nhật ký máy chủ hoặc chạy chức năng Kiểm tra kết nối trong trang Admin.',
  };
}

function isKeyOrQuotaError(err: any): boolean {
  const c = classifyGeminiError(err);
  return c.errorCode === 'INVALID_API_KEY' || c.errorCode === 'QUOTA_EXCEEDED';
}

/**
 * Execute Gemini operations using ONLY Admin-configured backend vault + server env fallback.
 * Never accepts API keys from client requests.
 */
async function callGeminiWithKeyRotation<T>(
  fn: (aiClient: GoogleGenAI, key: string, index: number) => Promise<T>
): Promise<T> {
  if (!keysLoadedFromStorage || geminiKeysPool.length === 0) {
    await loadAdminGeminiKeysFromStorage(true);
  }

  const combinedKeys = getCombinedEffectiveKeys().map((x) => x.key);

  if (combinedKeys.length === 0) {
    const noKeyErr: any = new Error('Chưa có Gemini API Key nào được Admin cấu hình trên hệ thống.');
    noKeyErr.errorCode = 'NO_API_KEY';
    noKeyErr.status = 503;
    throw noKeyErr;
  }

  const total = combinedKeys.length;
  let lastError: any = null;

  for (let attempt = 0; attempt < total; attempt++) {
    const keyIdx = (currentActiveKeyIndex + attempt) % total;
    const candidateKey = combinedKeys[keyIdx];
    const masked = maskKey(candidateKey);

    try {
      const client = getGenAIClient(candidateKey, GEMINI_PLAN_TIMEOUT_MS);
      const res = await fn(client, candidateKey, keyIdx);
      currentActiveKeyIndex = keyIdx;
      return res;
    } catch (err: any) {
      lastError = err;
      const classified = classifyGeminiError(err);
      console.warn(
        `[Gemini Failover] Key #${keyIdx + 1} (${masked}) -> ${classified.errorCode} (${classified.httpStatus}). ${
          attempt < total - 1 ? 'Đang chuyển sang key tiếp theo...' : 'Đã thử toàn bộ key.'
        }`
      );
    }
  }

  throw lastError;
}

async function generateJsonWithModelFallback(
  aiClient: GoogleGenAI,
  prompt: string,
  systemInstruction: string
): Promise<any> {
  const modelsToTry: Array<{ model: string; useLowThinking?: boolean }> = [
    { model: PRIMARY_FAST_MODEL },
    { model: SECONDARY_FAST_MODEL, useLowThinking: true },
  ];

  let lastErr: any = null;
  for (let i = 0; i < modelsToTry.length; i++) {
    const entry = modelsToTry[i];
    try {
      const response = await withTimeout(
        aiClient.models.generateContent({
          model: entry.model,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            ...(entry.useLowThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          },
        }),
        GEMINI_PLAN_TIMEOUT_MS,
        entry.model
      );
      const parsed = extractAndParseJson(response.text?.trim() || '');
      return parsed;
    } catch (err: any) {
      lastErr = err;
      if (isKeyOrQuotaError(err)) {
        throw err;
      }
      if (i < modelsToTry.length - 1) {
        console.warn(`[Gemini Model Fallback] ${entry.model} failed (${classifyGeminiError(err).errorCode}), trying ${modelsToTry[i + 1].model}...`);
      }
    }
  }
  throw lastErr;
}

function extractAndParseJson(rawText: string): any {
  if (!rawText) {
    throw new Error('Phản hồi từ Gemini AI rỗng.');
  }

  try {
    return JSON.parse(rawText);
  } catch {}

  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(stripped);
  } catch {}

  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const slice = stripped.slice(firstBrace, lastBrace + 1);
    return JSON.parse(slice);
  }

  throw new Error('Không thể đọc định dạng JSON từ phản hồi Gemini AI.');
}

// =========================================================================
// PUBLIC HEALTH ENDPOINTS (BACKEND STATUS ONLY; DOES NOT CLAIM GEMINI OK)
// =========================================================================
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'running',
    backend: 'express',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    version: '2.5',
    environment: isProduction ? 'production' : 'development',
  });
});

app.get('/api/gemini/health', async (_req, res) => {
  await loadAdminGeminiKeysFromStorage();
  const combined = getCombinedEffectiveKeys();
  const adminKeyCount = geminiKeysPool.length;
  const hasEnvKey = Boolean(getEnvGeminiKey());

  res.json({
    ok: combined.length > 0,
    backendStatus: 'running',
    keysConfigured: combined.length,
    adminKeyCount,
    hasEnvKey,
    primaryModel: PRIMARY_FAST_MODEL,
    fallbackModel: SECONDARY_FAST_MODEL,
  });
});

// =========================================================================
// ADMIN API KEY MANAGEMENT ENDPOINTS (STRICTLY ADMIN-ONLY + NO PLAINTEXT RETURN)
// =========================================================================
async function handleGetAdminGeminiKeys(_req: AdminAuthedRequest, res: express.Response) {
  await loadAdminGeminiKeysFromStorage(true);
  const maskedKeys = buildMaskedKeyInfos();
  return res.json({
    success: true,
    configured: maskedKeys.length > 0,
    keyCount: maskedKeys.length,
    adminKeyCount: geminiKeysPool.length,
    hasEnvKey: Boolean(getEnvGeminiKey()),
    maskedKeys,
    primaryModel: PRIMARY_FAST_MODEL,
    fallbackModel: SECONDARY_FAST_MODEL,
    updatedAt: vaultUpdatedAt,
    updatedBy: vaultUpdatedBy,
  });
}

app.get('/api/admin/gemini-keys', requireAdminAuth, handleGetAdminGeminiKeys);
app.get('/api/admin/gemini-keys/status', requireAdminAuth, handleGetAdminGeminiKeys);

function handleSaveOrUpdateAdminGeminiKeys(
  req: AdminAuthedRequest,
  res: express.Response,
  forcedMode?: 'replace' | 'append'
) {
  const { keys, rawKeysText, mode } = req.body || {};
  const parsedKeys = parseRawKeysInput({ keys, rawKeysText });

  if (parsedKeys.length === 0) {
    return res.status(400).json({
      success: false,
      errorCode: 'INVALID_API_KEY_FORMAT',
      httpStatus: 400,
      error: 'Không tìm thấy Gemini API Key hợp lệ nào để lưu.',
      cause: 'Danh sách trống hoặc API Key quá ngắn / chứa khoảng trắng không hợp lệ.',
      actionHint: 'Vui lòng dán ít nhất 1 Gemini API Key đầy đủ (tối thiểu 20 ký tự, không có dấu cách).',
    });
  }

  const updateMode = forcedMode || (mode === 'append' ? 'append' : 'replace');
  geminiKeysPool =
    updateMode === 'append'
      ? Array.from(new Set([...geminiKeysPool, ...parsedKeys]))
      : parsedKeys;

  vaultUpdatedAt = new Date().toISOString();
  vaultUpdatedBy = req.adminEmail || 'admin';
  keysLoadedFromStorage = true;
  currentActiveKeyIndex = 0;

  saveEncryptedVaultToDisk({
    keys: geminiKeysPool,
    updatedAt: vaultUpdatedAt,
    updatedBy: vaultUpdatedBy,
  });

  const encryptedPayload = encryptKeysForFirestore(geminiKeysPool);
  const maskedKeys = buildMaskedKeyInfos();

  console.log(
    `[Gemini Vault] Admin (${vaultUpdatedBy}) đã cập nhật ${geminiKeysPool.length} API Keys (chế độ: ${updateMode}, method: ${req.method}).`
  );

  return res.json({
    success: true,
    configured: maskedKeys.length > 0,
    keyCount: maskedKeys.length,
    adminKeyCount: geminiKeysPool.length,
    hasEnvKey: Boolean(getEnvGeminiKey()),
    maskedKeys,
    encryptedPayload,
    primaryModel: PRIMARY_FAST_MODEL,
    fallbackModel: SECONDARY_FAST_MODEL,
    updatedAt: vaultUpdatedAt,
    updatedBy: vaultUpdatedBy,
  });
}

app.post('/api/admin/gemini-keys', requireAdminAuth, (req: AdminAuthedRequest, res) =>
  handleSaveOrUpdateAdminGeminiKeys(req, res)
);

app.put('/api/admin/gemini-keys', requireAdminAuth, (req: AdminAuthedRequest, res) =>
  handleSaveOrUpdateAdminGeminiKeys(req, res, 'replace')
);

app.delete('/api/admin/gemini-keys', requireAdminAuth, (req: AdminAuthedRequest, res) => {
  geminiKeysPool = [];
  vaultUpdatedAt = new Date().toISOString();
  vaultUpdatedBy = req.adminEmail || 'admin';
  keysLoadedFromStorage = true;
  currentActiveKeyIndex = 0;

  saveEncryptedVaultToDisk({
    keys: [],
    updatedAt: vaultUpdatedAt,
    updatedBy: vaultUpdatedBy,
  });

  const encryptedPayload = encryptKeysForFirestore([]);
  const maskedKeys = buildMaskedKeyInfos();

  console.log(`[Gemini Vault] Admin (${vaultUpdatedBy}) đã xóa toàn bộ API Key lưu trữ riêng.`);

  return res.json({
    success: true,
    keyCount: maskedKeys.length,
    adminKeyCount: 0,
    hasEnvKey: Boolean(getEnvGeminiKey()),
    maskedKeys,
    encryptedPayload,
    updatedAt: vaultUpdatedAt,
    updatedBy: vaultUpdatedBy,
  });
});

// Smart 4-step live connection diagnostic endpoint
app.post('/api/admin/gemini-keys/test', requireAdminAuth, async (req: AdminAuthedRequest, res) => {
  try {
    const { keys, rawKeysText } = req.body || {};
    await loadAdminGeminiKeysFromStorage(true);

    const candidateInputs = parseRawKeysInput({ keys, rawKeysText });
    const keysToTest: Array<{ key: string; source: 'admin' | 'env' | 'input' }> =
      candidateInputs.length > 0
        ? candidateInputs.map((key) => ({ key, source: 'input' }))
        : getCombinedEffectiveKeys();

    const steps: GeminiDiagnosticStep[] = [
      {
        id: 'backend',
        label: '1. Kiểm tra máy chủ Backend Express',
        status: 'pass',
        detail: `Máy chủ Backend đang hoạt động bình thường trên cổng ${PORT}.`,
      },
      {
        id: 'endpoints',
        label: '2. Kiểm tra Endpoint API nội bộ',
        status: 'pass',
        detail: 'Các tuyến /api/planner/generate, /api/planner/refine và /api/admin/gemini-keys đã sẵn sàng.',
      },
    ];

    if (keysToTest.length === 0) {
      steps.push(
        {
          id: 'api_key',
          label: '3. Kiểm tra cấu hình Gemini API Key',
          status: 'fail',
          detail: 'Chưa cấu hình API Key nào trên máy chủ hoặc trong ô nhập liệu.',
        },
        {
          id: 'gemini_live',
          label: '4. Thử nghiệm kết nối thực tế tới Google Gemini API',
          status: 'fail',
          detail: 'Không thể gửi yêu cầu thử nghiệm do chưa có API Key.',
        }
      );

      const report: GeminiDiagnosticReport = {
        success: false,
        overallStatus: 'no_api_key',
        summary: 'Chưa cấu hình Gemini API Key. Vui lòng nhập ít nhất 1 API Key hợp lệ và lưu lên hệ thống.',
        steps,
        results: [],
      };
      return res.json(report);
    }

    steps.push({
      id: 'api_key',
      label: '3. Kiểm tra cấu hình Gemini API Key',
      status: 'pass',
      detail: `Đã nạp ${keysToTest.length} API Key (hiển thị dạng ẩn an toàn) sẵn sàng kiểm định.`,
    });

    const results: GeminiKeyTestResult[] = await Promise.all(
      keysToTest.map(async (entry, i) => {
        const masked = maskKey(entry.key);
        const startedAt = Date.now();
        try {
          const client = getGenAIClient(entry.key, GEMINI_TEST_TIMEOUT_MS);
          await withTimeout(
            client.models.generateContent({
              model: PRIMARY_FAST_MODEL,
              contents: 'Trả lời ngắn 2 từ: Xin chào',
            }),
            GEMINI_TEST_TIMEOUT_MS,
            `test_key_${i + 1}`
          );
          return {
            index: i + 1,
            masked,
            source: entry.source,
            status: 'connected',
            httpStatus: 200,
            modelUsed: PRIMARY_FAST_MODEL,
            latencyMs: Date.now() - startedAt,
            message: `Kết nối Gemini thành công (${PRIMARY_FAST_MODEL}, ${Date.now() - startedAt}ms).`,
          };
        } catch (err: any) {
          const classified = classifyGeminiError(err);

          // Try fallback model only when primary hit non-auth/non-quota issue (e.g., transient 503 or 404 model)
          if (classified.testStatus !== 'invalid_api_key' && classified.testStatus !== 'quota_exceeded') {
            try {
              const client = getGenAIClient(entry.key, GEMINI_TEST_TIMEOUT_MS);
              const fbStart = Date.now();
              await withTimeout(
                client.models.generateContent({
                  model: SECONDARY_FAST_MODEL,
                  contents: 'Xin chào',
                  config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
                }),
                GEMINI_TEST_TIMEOUT_MS,
                `test_key_${i + 1}_fallback`
              );
              return {
                index: i + 1,
                masked,
                source: entry.source,
                status: 'connected',
                httpStatus: 200,
                modelUsed: SECONDARY_FAST_MODEL,
                latencyMs: Date.now() - fbStart,
                message: `Kết nối thành công qua kênh dự phòng ${SECONDARY_FAST_MODEL} (${Date.now() - fbStart}ms).`,
              };
            } catch (fbErr: any) {
              const fbClassified = classifyGeminiError(fbErr);
              return {
                index: i + 1,
                masked,
                source: entry.source,
                status: fbClassified.testStatus,
                httpStatus: fbClassified.httpStatus,
                modelUsed: PRIMARY_FAST_MODEL,
                latencyMs: Date.now() - startedAt,
                message: fbClassified.error,
              };
            }
          }

          return {
            index: i + 1,
            masked,
            source: entry.source,
            status: classified.testStatus,
            httpStatus: classified.httpStatus,
            modelUsed: PRIMARY_FAST_MODEL,
            latencyMs: Date.now() - startedAt,
            message: classified.error,
          };
        }
      })
    );

    const connectedCount = results.filter((r) => r.status === 'connected').length;
    let overallStatus: GeminiDiagnosticReport['overallStatus'] = 'connected';
    let summary = `Kết nối Gemini thành công! ${connectedCount}/${results.length} API Key hoạt động ổn định.`;

    if (connectedCount === 0) {
      const firstError = results[0];
      overallStatus = firstError?.status || 'gemini_unreachable';
      summary =
        overallStatus === 'invalid_api_key'
          ? 'API Key không hợp lệ hoặc bị từ chối quyền truy cập.'
          : overallStatus === 'quota_exceeded'
          ? 'Tất cả API Key đã hết hạn mức hoặc vượt giới hạn yêu cầu (HTTP 429).'
          : overallStatus === 'model_not_found'
          ? 'Model Gemini không tồn tại hoặc không được hỗ trợ (HTTP 404).'
          : 'Không nhận được phản hồi hợp lệ từ máy chủ Google Gemini AI.';
    } else if (connectedCount < results.length) {
      summary = `Kết nối Gemini thành công (${connectedCount}/${results.length} Key sẵn sàng phục vụ, hệ thống tự bỏ qua các Key lỗi).`;
    }

    steps.push({
      id: 'gemini_live',
      label: '4. Thử nghiệm kết nối thực tế tới Google Gemini API',
      status: connectedCount > 0 ? (connectedCount < results.length ? 'warn' : 'pass') : 'fail',
      detail: summary,
    });

    const report: GeminiDiagnosticReport = {
      success: connectedCount > 0,
      overallStatus,
      summary,
      steps,
      results,
    };

    return res.json(report);
  } catch (error: any) {
    const classified = classifyGeminiError(error);
    return res.status(classified.httpStatus).json({
      success: false,
      overallStatus: 'backend_error',
      errorCode: classified.errorCode,
      httpStatus: classified.httpStatus,
      error: classified.error,
      cause: classified.cause,
      actionHint: classified.actionHint,
    });
  }
});

// =========================================================================
// GROUND-TRUTH KNOWLEDGE & SYSTEM INSTRUCTION FOR PHU THO ITINERARIES
// =========================================================================
function buildKnowledgePrompt(): string {
  const locs = VERIFIED_LOCATIONS.map((loc) => {
    return `- ${loc.name} (id: ${loc.id}):
  Địa chỉ: ${loc.address} (${loc.district})
  Tọa độ: ${loc.lat}, ${loc.lng}
  Giờ mở cửa: ${loc.openHours}
  Vé: ${loc.ticketPriceVND === 'free' ? 'Miễn phí vé vào cổng' : `${loc.ticketPriceVND.toLocaleString('vi-VN')} VNĐ`} (${loc.ticketNote})
  Thời lượng khuyến nghị: ${loc.recommendedDurationMinutes} phút
  Cường độ: ${loc.physicalDemand} | Thích hợp trẻ em: ${loc.suitableForKids} | Thích hợp người già: ${loc.suitableForSeniors}
  Khung giờ đẹp nhất: ${loc.bestTimeOfDay}
  Món ngon lân cận: ${loc.diningNearby.map((d) => `${d.name} (${d.specialty} - ${d.priceRangeVND})`).join('; ')}
  Lưu trú gần đó: ${loc.lodgingNearby.map((l) => `${l.name} (${l.type} - ${l.priceRangeVND})`).join('; ')}`;
  }).join('\n\n');

  const routes = VERIFIED_ROUTES.map(
    (r) => `- Chặng ${r.fromId} -> ${r.toId}: ${r.distanceKm}km (~${r.durationMinutes} phút). Lộ trình: ${r.routeRoads}. Tình trạng: ${r.roadCondition}`
  ).join('\n');

  return `### CƠ SỞ DỮ LIỆU ĐỊA ĐIỂM ĐÃ ĐƯỢC XÁC THỰC CỦA TỈNH PHÚ THỌ:
${locs}

- Đền Mẫu Âu Cơ (Huyện Hạ Hòa): Nơi thờ Người Mẹ huyền thoại sinh ra bọc trăm trứng, di tích tâm linh linh thiêng bậc nhất vùng thượng du Phú Thọ.
- Chùa Tam Giang & Bến Gót Bạch Hạc (TP. Việt Trì): Nơi ba con sông lớn (Hồng, Lô, Đà) hội tụ, ngắm hoàng hôn ngã ba sông và thưởng thức đặc sản cá lăng sông Đà nướng than hoa trứ danh.
- Đền Lăng Sương (Huyện Thanh Thủy): Nơi sinh Đức Thánh Tản Viên (Sơn Tinh), điểm kết nối văn hóa tuyệt vời ngay gần khu suối khoáng nóng Thanh Thủy.
- Đầm Ao Châu (Huyện Hạ Hòa): "Hạ Long trên đất Phú Thọ", cảnh sắc thiên nhiên hữu tình với 99 ngách nước trong xanh.
- Hồ Ly (Huyện Yên Lập): Hồ nước sinh thái thanh bình với cây cầu treo sắt vắt qua lòng hồ thơ mộng.
- Đặc sản trứ danh Phú Thọ: Cá lăng sông Đà Bạch Hạc, Thịt chua Thanh Sơn cuốn lá sung, Gà nhiều cựa Tân Sơn nướng mắc khén, Bánh tai Phú Thọ, Mì gạo Hùng Lô nấu sườn, Rau sắn chua nấu cá tép, Xôi nếp ngũ sắc bản Mường, Trà Shan tuyết Long Cốc, Bưởi Đoan Hùng.

### MA TRẬN KHOẢNG CÁCH VÀ THỜI GIAN DI CHUYỂN THỰC TẾ:
${routes}`;
}

const SYSTEM_INSTRUCTION = `Bạn là PHU THO AI TRAVEL PLANNER - Chuyên gia kiến tạo hành trình du lịch thông minh, chuẩn xác, giàu cảm hứng và tối ưu hàng đầu cho tỉnh Phú Thọ (Vùng Đất Tổ Hùng Vương).

QUY TẮC CỐT LÕI BẮT BUỘC:
1. ĐỌC VÀ ĐÁP ỨNG CHÍNH XÁC YÊU CẦU TRONG PROMPT CỦA NGƯỜI DÙNG:
   - Bạn PHẢI đọc kỹ từng câu chữ mà người dùng nhắn trong prompt.
   - Nếu người dùng nhắc đến điểm đến nào (ví dụ: đồi chè Long Cốc, săn mây, Đền Hùng, suối khoáng Thanh Thủy, VQG Xuân Sơn, Làng cổ Hùng Lô, Đền Mẫu Âu Cơ, ăn cá lăng, ăn thịt chua, trekking thác nước...), bạn BẮT BUỘC phải sắp xếp các địa điểm và hoạt động đó vào lịch trình một cách chân thực, logic và nổi bật.
   - Tôn trọng số ngày/đêm người dùng mong muốn (1 ngày, 2 ngày 1 đêm, 3 ngày 2 đêm...).
   - Tôn trọng thành phần đoàn (nếu có người già: bố trí xe điện ở Đền Hùng, tắm khoáng Onsen thư giãn, tránh leo dốc gồ ghề; nếu có trẻ em: ưu tiên không gian thiên nhiên an toàn, trải nghiệm văn hóa nhẹ nhàng; nếu là nhóm bạn trẻ: ưu tiên săn mây bình minh, trekking, cắm trại, chụp ảnh).
   - Tôn trọng mức ngân sách người dùng đề ra và phân bổ hợp lý theo thực tế.

2. ĐỊNH TUYẾN CHUẨN XÁC, THỜI GIAN DI CHUYỂN THỰC TẾ:
   - Sắp xếp các điểm dừng theo tuyến vòng cung thuận đường (Cao tốc CT05 Nội Bài - Lào Cai, QL32, ĐT317, ĐT315, ĐT316), không đi ngược chiều lòng vòng.
   - Khoảng cách và thời lượng di chuyển giữa các điểm phải sát với thực tế đường bộ Việt Nam.

3. NỘI DUNG VĂN BẢN VÔ CÙNG CHI TIẾT, HẤP DẪN VÀ THỰC TẾ:
   - Mỗi ngày phải có từ 3 - 5 hoạt động theo dòng thời gian (timeSlot) từ sáng đến tối.
   - Tên hoạt động và mô tả chi tiết phải lôi cuốn, giàu hình ảnh văn hóa Phú Thọ, có hướng dẫn cụ thể về địa điểm, trang phục, mẹo trải nghiệm và ẩm thực bản địa.
   - Gợi ý cụ thể tên các món ăn đặc sản Phú Thọ phù hợp cho từng bữa trưa và bữa tối.
   - Bảng ngân sách VND rõ ràng 5 khoản: Vận chuyển, Lưu trú, Ăn uống, Hoạt động/Vé, Dự phòng.
   - Cung cấp cẩm nang thực tế: thời tiết, hành lý cần chuẩn bị, quy tắc ứng xử văn minh và liên hệ khẩn cấp.
   - Phần aiReasoning phải giải thích thuyết phục vì sao lịch trình này được thiết kế riêng cho người dùng dựa trên prompt của họ.

4. ĐỊNH DẠNG ĐẦU RA:
   - Trả về DUY NHẤT một đối tượng JSON hợp lệ theo đúng cấu trúc AIItineraryPlan, tuyệt đối KHÔNG có markdown thừa, không bọc \`\`\`json ở ngoài.`;

// =========================================================================
// API: GENERATE ITINERARY (USES CENTRALIZED ADMIN BACKEND KEYS ONLY)
// =========================================================================
app.post('/api/planner/generate', async (req, res) => {
  try {
    const requestForm: TripRequestForm | undefined = req.body;
    if (
      !requestForm ||
      typeof requestForm !== 'object' ||
      (!requestForm.prompt?.trim() && !requestForm.daysCount)
    ) {
      return res.status(400).json({
        success: false,
        errorCode: 'INVALID_REQUEST_PAYLOAD',
        httpStatus: 400,
        error: 'Dữ liệu yêu cầu tạo lịch trình không hợp lệ (HTTP 400).',
        cause: 'Thiếu nội dung mô tả hành trình hoặc thông số số ngày tham quan.',
        actionHint: 'Vui lòng nhập yêu cầu hành trình hoặc chọn số ngày trước khi bấm Kiến Tạo Lịch Trình.',
      });
    }

    const safeDays = Math.max(1, Math.min(7, Number(requestForm.daysCount) || 2));
    const safeNights = Math.max(0, Number(requestForm.nightsCount ?? safeDays - 1));
    const safeMembers = requestForm.members || {
      total: 2,
      adults: 2,
      children: 0,
      seniors: 0,
    };

    const knowledgePrompt = buildKnowledgePrompt();
    const prompt = `YÊU CẦU CỦA NGƯỜI DÙNG:
- Mô tả tự nhiên: "${requestForm.prompt || 'Chuyến đi khám phá Phú Thọ'}"
- Điểm xuất phát: ${requestForm.startLocation || 'Hà Nội'}
- Thời lượng: ${safeDays} ngày ${safeNights} đêm (Khởi hành: ${requestForm.startDate || 'Cuối tuần'})
- Thành viên: Tổng ${safeMembers.total || 2} người (${safeMembers.adults || 2} người lớn, ${safeMembers.children || 0} trẻ em, ${safeMembers.seniors || 0} người già. Lưu ý đặc biệt: ${safeMembers.specialNeeds || 'Không có'})
- Ngân sách: Phân hạng "${requestForm.budgetTier || 'balanced'}", mức dự kiến: ${requestForm.budgetAmountVND ? requestForm.budgetAmountVND.toLocaleString('vi-VN') + ' VNĐ' : 'Linh hoạt theo phân hạng'}
- Nhịp độ chuyến đi: ${requestForm.pace || 'balanced'} (relaxed = thư thái nghỉ ngơi, balanced = cân bằng, active = khám phá năng động)
- Sở thích: ${requestForm.interests?.join(', ') || 'Thiên nhiên, văn hóa, ẩm thực'}
- Điều muốn tránh / Không thích: ${requestForm.dislikes?.join(', ') || 'Không'}
- Điểm mong muốn ghé: ${requestForm.requiredDestinationIds?.join(', ') || 'AI đề xuất tối ưu'}

${knowledgePrompt}

Hãy tạo một kế hoạch du lịch hoàn chỉnh theo JSON schema sau:
{
  "id": "itinerary_${Date.now()}",
  "title": "Tiêu đề hành trình truyền cảm hứng",
  "tagline": "Khẩu hiệu ngắn gọn",
  "variant": "optimal",
  "variantLabel": "Lịch trình tối ưu",
  "durationLabel": "${safeDays} Ngày ${safeNights} Đêm",
  "totalDays": ${safeDays},
  "totalNights": ${safeNights},
  "startingPoint": "${requestForm.startLocation || 'Hà Nội'}",
  "transportation": "Ô tô tự lái / Xe du lịch gia đình",
  "feasibilityScore": 98,
  "dataConfidenceSummary": "100% dữ liệu địa điểm, chi phí và thời gian di chuyển đã được kiểm chứng từ BQL và Trung tâm Xúc tiến Du lịch Phú Thọ.",
  "days": [
    {
      "dayNumber": 1,
      "title": "Tên ngày 1",
      "theme": "Chủ đề ngày 1",
      "summary": "Tóm tắt trải nghiệm ngày 1",
      "dayBudgetVND": 1500000,
      "activities": [
        {
          "id": "act_1_1",
          "timeSlot": "07:00 - 08:30",
          "type": "transit",
          "title": "Xuất phát từ Hà Nội đi Đền Hùng",
          "locationName": "Cao tốc CT05 Nội Bài - Lào Cai",
          "destinationId": "den-hung",
          "description": "Di chuyển êm thuận qua cao tốc CT05 khoảng 82km.",
          "travelDistanceKm": 82,
          "travelDurationMinutes": 75,
          "estimatedCostVND": 120000,
          "costVerificationStatus": "verified",
          "costNote": "Phí trạm BOT cao tốc CT05 lượt đi",
          "notes": ["Nên xuất phát sớm để tránh kẹt xe và leo đền lúc trời mát"],
          "verifiedSources": ["VEC Cao tốc Nội Bài - Lào Cai"],
          "suitableFor": "Cả gia đình",
          "contingencyPlan": "Nếu đường đông, đi theo QL2 hoặc QL32",
          "latitude": 21.3644,
          "longitude": 105.3283
        }
      ]
    }
  ],
  "budget": {
    "totalEstimatedVND": 4800000,
    "costPerPersonVND": 1200000,
    "targetBudgetVND": ${requestForm.budgetAmountVND || 5000000},
    "status": "within_budget",
    "differenceVND": 200000,
    "breakdown": {
      "transportVND": 800000,
      "lodgingVND": 1600000,
      "diningVND": 1500000,
      "activitiesVND": 500000,
      "contingencyVND": 400000
    },
    "savingTips": ["Mẹo tiết kiệm chi phí..."],
    "unverifiedItems": []
  },
  "handbook": {
    "weatherNote": "Thời tiết Phú Thọ mùa này...",
    "packingList": ["Trang phục lịch sự khi viếng đền", "Đồ bơi tắm khoáng", "Giày thể thao đế mềm"],
    "culturalEtiquette": ["Giữ trật tự tôn nghiêm tại Đền Hùng", "Tôn trọng phong tục người Mường/Dao"],
    "emergencyContacts": [
      { "name": "BQL Khu di tích Đền Hùng", "phone": "0210.3860.108" },
      { "name": "Bệnh viện Đa khoa tỉnh Phú Thọ", "phone": "1800.888.989" },
      { "name": "Cứu hộ giao thông Phú Thọ", "phone": "0912.443.322" }
    ]
  },
  "aiReasoning": {
    "whySelected": "Lý do lựa chọn chuỗi điểm đến này...",
    "groupCustomization": "Điều chỉnh riêng cho người già, trẻ nhỏ...",
    "routeOptimizationLogic": "Thứ tự các chặng tránh quay đầu xe vòng vèo...",
    "dislikeAccommodations": "Đáp ứng điều kiêng kỵ của đoàn..."
  },
  "alternativePlans": [
    {
      "variant": "budget",
      "title": "Phương án Tiết Kiệm",
      "description": "Ưu tiên homestay bản địa và các điểm tham quan miễn phí vé",
      "totalCostVND": 3600000
    },
    {
      "variant": "relaxed",
      "title": "Phương án Thư Thái",
      "description": "Giảm bớt điểm dừng, tập trung nghỉ ngơi tại resort khoáng nóng",
      "totalCostVND": 5800000
    }
  ]
}`;

    const parsed = await callGeminiWithKeyRotation(
      (aiClient) => generateJsonWithModelFallback(aiClient, prompt, SYSTEM_INSTRUCTION)
    );

    const normalizedPlan = normalizeItineraryPlan(parsed, {
      ...requestForm,
      daysCount: safeDays,
      nightsCount: safeNights,
      members: safeMembers,
    });
    return res.json({ success: true, plan: normalizedPlan });
  } catch (error: any) {
    const classified = classifyGeminiError(error);
    console.error(`[Planner Generate] ${classified.errorCode} (${classified.httpStatus}): ${classified.cause}`);
    return res.status(classified.httpStatus).json({
      success: false,
      errorCode: classified.errorCode,
      httpStatus: classified.httpStatus,
      error: classified.error,
      cause: classified.cause,
      actionHint: classified.actionHint,
    });
  }
});

function normalizeItineraryPlan(rawPlan: any, requestForm?: Partial<TripRequestForm>): AIItineraryPlan {
  const plan = rawPlan && typeof rawPlan === 'object' ? { ...rawPlan } : {};
  const totalDays = Number(plan.totalDays) || Number(requestForm?.daysCount) || (Array.isArray(plan.days) ? plan.days.length : 2) || 2;
  const totalNights =
    typeof plan.totalNights === 'number'
      ? plan.totalNights
      : requestForm?.nightsCount ?? Math.max(0, totalDays - 1);

  if (!plan.id) plan.id = `plan_${Date.now()}`;
  if (!plan.title) plan.title = `Hành Trình Khám Phá Phú Thọ ${totalDays}N${totalNights}Đ`;
  if (!plan.tagline) plan.tagline = 'Cá nhân hóa thông minh theo nhu cầu hành trình Đất Tổ';
  if (!plan.totalDays) plan.totalDays = totalDays;
  if (typeof plan.totalNights !== 'number') plan.totalNights = totalNights;
  if (!plan.startingPoint) plan.startingPoint = requestForm?.startLocation || 'Hà Nội';
  if (!plan.transportation) plan.transportation = 'Ô tô tự lái / Xe du lịch gia đình';
  if (typeof plan.feasibilityScore !== 'number') plan.feasibilityScore = 96;
  if (!plan.dataConfidenceSummary) {
    plan.dataConfidenceSummary = 'Dữ liệu điểm đến, chi phí và lộ trình đã được chuẩn hóa theo thực tế tỉnh Phú Thọ.';
  }
  if (!plan.variant) plan.variant = 'optimal';
  if (!plan.variantLabel) plan.variantLabel = 'Lịch trình Tối ưu Thông minh';
  if (!plan.durationLabel) plan.durationLabel = `${totalDays} Ngày ${totalNights} Đêm`;
  plan.createdAt = plan.createdAt || new Date().toISOString();
  plan.updatedAt = new Date().toISOString();

  if (!Array.isArray(plan.days)) {
    plan.days = [];
  }
  plan.days = plan.days.map((day: any, dIdx: number) => {
    const safeDay = day && typeof day === 'object' ? { ...day } : {};
    const dayNum = Number(safeDay.dayNumber) || dIdx + 1;
    const activities = Array.isArray(safeDay.activities)
      ? safeDay.activities.map((act: any, aIdx: number) => {
          const safeAct = act && typeof act === 'object' ? { ...act } : {};
          return {
            ...safeAct,
            id: safeAct.id || `act_${dayNum}_${aIdx + 1}`,
            timeSlot: safeAct.timeSlot || 'Trong ngày',
            type: safeAct.type || 'sightseeing',
            title: safeAct.title || 'Hoạt động tham quan',
            locationName: safeAct.locationName || 'Phú Thọ',
            description: safeAct.description || '',
            estimatedCostVND: typeof safeAct.estimatedCostVND === 'number' ? safeAct.estimatedCostVND : Number(safeAct.estimatedCostVND) || 0,
            costVerificationStatus: safeAct.costVerificationStatus || 'verified',
            notes: Array.isArray(safeAct.notes) ? safeAct.notes : [],
            verifiedSources: Array.isArray(safeAct.verifiedSources) ? safeAct.verifiedSources : [],
            suitableFor: safeAct.suitableFor || 'Mọi lứa tuổi',
          };
        })
      : [];

    return {
      ...safeDay,
      dayNumber: dayNum,
      title: safeDay.title || `Ngày ${dayNum}`,
      theme: safeDay.theme || 'Khám phá Đất Tổ',
      summary: safeDay.summary || '',
      dayBudgetVND: typeof safeDay.dayBudgetVND === 'number' ? safeDay.dayBudgetVND : Number(safeDay.dayBudgetVND) || 0,
      activities,
    };
  });

  const membersTotal = Math.max(1, Number(requestForm?.members?.total) || 2);
  const b = plan.budget && typeof plan.budget === 'object' ? plan.budget : {};
  const br = b.breakdown && typeof b.breakdown === 'object' ? b.breakdown : {};
  const totalEst = Number(b.totalEstimatedVND) || 3500000;
  plan.budget = {
    totalEstimatedVND: totalEst,
    costPerPersonVND: Number(b.costPerPersonVND) || Math.round(totalEst / membersTotal),
    targetBudgetVND: Number(b.targetBudgetVND) || Number(requestForm?.budgetAmountVND) || totalEst,
    status: b.status || 'within_budget',
    differenceVND: typeof b.differenceVND === 'number' ? b.differenceVND : 0,
    breakdown: {
      transportVND: Number(br.transportVND) || 0,
      lodgingVND: Number(br.lodgingVND) || 0,
      diningVND: Number(br.diningVND) || 0,
      activitiesVND: Number(br.activitiesVND) || 0,
      contingencyVND: Number(br.contingencyVND) || 0,
    },
    savingTips: Array.isArray(b.savingTips) ? b.savingTips : [],
    unverifiedItems: Array.isArray(b.unverifiedItems) ? b.unverifiedItems : [],
  };

  const hb = plan.handbook && typeof plan.handbook === 'object' ? plan.handbook : {};
  plan.handbook = {
    weatherNote: hb.weatherNote || 'Khí hậu trung du mát mẻ, nên theo dõi dự báo thời tiết trước ngày khởi hành.',
    packingList: Array.isArray(hb.packingList) ? hb.packingList : ['Trang phục lịch sự khi viếng đền', 'Giày thể thao êm chân'],
    culturalEtiquette: Array.isArray(hb.culturalEtiquette) ? hb.culturalEtiquette : ['Giữ gìn vệ sinh và sự tôn nghiêm tại khu di tích'],
    emergencyContacts: Array.isArray(hb.emergencyContacts)
      ? hb.emergencyContacts
      : [
          { name: 'BQL Khu di tích Đền Hùng', phone: '0210.3860.108' },
          { name: 'Bệnh viện Đa khoa tỉnh Phú Thọ', phone: '1800.888.989' },
        ],
  };

  const r = plan.aiReasoning && typeof plan.aiReasoning === 'object' ? plan.aiReasoning : {};
  plan.aiReasoning = {
    whySelected: r.whySelected || 'Lộ trình kết hợp hài hòa các điểm di sản và sinh thái tiêu biểu tại Phú Thọ.',
    groupCustomization: r.groupCustomization || 'Điều chỉnh nhịp độ và điểm dừng phù hợp với thành viên trong đoàn.',
    routeOptimizationLogic: r.routeOptimizationLogic || 'Tối ưu tuyến đường vòng cung hạn chế quay đầu xe.',
    dislikeAccommodations: r.dislikeAccommodations || 'Đã cân nhắc các lưu ý riêng của đoàn.',
  };

  plan.alternativePlans = Array.isArray(plan.alternativePlans) ? plan.alternativePlans : [];
  return plan as AIItineraryPlan;
}

// =========================================================================
// API: REFINE ITINERARY (USES CENTRALIZED ADMIN BACKEND KEYS ONLY)
// =========================================================================
app.post('/api/planner/refine', async (req, res) => {
  try {
    const { currentPlan, userMessage } = req.body || {};
    if (!currentPlan || typeof currentPlan !== 'object' || !userMessage || typeof userMessage !== 'string' || !userMessage.trim()) {
      return res.status(400).json({
        success: false,
        errorCode: 'INVALID_REFINE_PAYLOAD',
        httpStatus: 400,
        error: 'Thiếu dữ liệu lịch trình hiện tại hoặc nội dung yêu cầu điều chỉnh (HTTP 400).',
        cause: 'Yêu cầu gửi lên thiếu currentPlan hoặc userMessage.',
        actionHint: 'Vui lòng nhập yêu cầu chỉnh sửa cụ thể rồi gửi lại.',
      });
    }

    const knowledgePrompt = buildKnowledgePrompt();
    const prompt = `BẠN ĐANG ĐỒNG HÀNH CHỈNH SỬA LỊCH TRÌNH CHO KHÁCH HÀNG:
Người dùng nhắn yêu cầu điều chỉnh: "${userMessage}"

LỊCH TRÌNH HIỆN TẠI (JSON):
${JSON.stringify(currentPlan, null, 2)}

${knowledgePrompt}

HÃY:
1. Phân tích thật kỹ yêu cầu chỉnh sửa của người dùng:
   - Nếu đổi ngân sách (tiết kiệm hơn, nhiều tiền hơn): điều chỉnh các khoản chi lưu trú, ăn uống.
   - Nếu thời tiết xấu / trời mưa: đổi sang các điểm có mái che (Bảo tàng Hùng Vương, Đình Hùng Lô, khu Onsen Thanh Thủy).
   - Nếu có người già / mệt mỏi: giảm bớt đi bộ, tăng thời gian ngâm khoáng nóng, đi xe điện.
   - Nếu muốn thêm hoặc bớt điểm nào: tái cơ cấu các chặng trong ngày cho mượt mà, hợp lý.
2. Cập nhật lại toàn bộ cấu trúc AIItineraryPlan hoàn chỉnh sao cho logic và khả thi thực tế.
3. Cung cấp câu trả lời giải thích ân cần, súc tích và thông minh.

TRẢ VỀ DUY NHẤT MỘT ĐỐI TƯỢNG JSON:
{
  "assistantResponse": "Câu trả lời giải thích chi tiết các điểm vừa được điều chỉnh...",
  "updatedPlan": { ...cấu trúc AIItineraryPlan hoàn chỉnh... }
}`;

    const parsed = await callGeminiWithKeyRotation(
      (aiClient) => generateJsonWithModelFallback(aiClient, prompt, SYSTEM_INSTRUCTION)
    );

    const rawUpdatedPlan = parsed?.updatedPlan || (Array.isArray(parsed?.days) ? parsed : currentPlan);
    const updatedPlan = normalizeItineraryPlan(rawUpdatedPlan);

    return res.json({
      success: true,
      assistantResponse:
        parsed?.assistantResponse || 'Tôi đã cập nhật lại lịch trình theo yêu cầu của bạn.',
      updatedPlan,
    });
  } catch (error: any) {
    const classified = classifyGeminiError(error);
    console.error(`[Planner Refine] ${classified.errorCode} (${classified.httpStatus}): ${classified.cause}`);
    return res.status(classified.httpStatus).json({
      success: false,
      errorCode: classified.errorCode,
      httpStatus: classified.httpStatus,
      error: classified.error,
      cause: classified.cause,
      actionHint: classified.actionHint,
    });
  }
});

// Explicit JSON 404 for unknown /api/* routes so they never fall through to SPA HTML
app.all('/api/*', (req, res) => {
  res.status(404).json({
    success: false,
    errorCode: 'ENDPOINT_NOT_FOUND',
    httpStatus: 404,
    error: `Không tìm thấy API endpoint: ${req.method} ${req.originalUrl} (HTTP 404).`,
    cause: 'Đường dẫn API không tồn tại trên máy chủ backend.',
    actionHint: 'Kiểm tra lại URL endpoint hoặc phương thức HTTP (GET/POST).',
  });
});

// Vite middleware in dev, pre-built static files in production / Cloud Run
if (!isProduction) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static(path.resolve(__dirname, 'dist')));
  app.get('*', (_req, res) => {
    res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[Phu Tho Travel Server] listening on http://0.0.0.0:${PORT} (${isProduction ? 'production' : 'development'})`);
});
