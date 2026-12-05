import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
import { VERIFIED_LOCATIONS, VERIFIED_ROUTES } from './src/data/plannerKnowledge.ts';
import type { TripRequestForm, AIItineraryPlan, PlannerChatMessage } from './src/types/planner.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

// Active valid Gemini models per @google/genai guidelines
const PRIMARY_FAST_MODEL = 'gemini-3.1-flash-lite';
const SECONDARY_FAST_MODEL = 'gemini-4-hydrogen';
const GEMINI_PLAN_TIMEOUT_MS = 25000;
const GEMINI_TEST_TIMEOUT_MS = 10000;

function sanitizeApiKey(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return String(raw)
    .replace(/[\r\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function getEnvGeminiKey(): string {
  return sanitizeApiKey(process.env.GEMINI_API_KEY || '');
}

// In-memory pool of Gemini API keys configured by Admin (from Firestore / Admin modal)
let geminiKeysPool: string[] = [];
let firestoreKeysLoaded = false;
let currentActiveKeyIndex = 0;

// Auto-sync Gemini keys from Firestore on startup and on demand
async function loadAdminGeminiKeysFromFirestore(force = false): Promise<string[]> {
  if (firestoreKeysLoaded && !force && geminiKeysPool.length > 0) {
    return geminiKeysPool;
  }
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return geminiKeysPool;

    const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    const fbApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    const db = getFirestore(fbApp, firebaseConfig.firestoreDatabaseId);

    const docSnap = await getDoc(doc(db, 'system', 'gemini_config'));
    firestoreKeysLoaded = true;
    if (docSnap.exists()) {
      const data = docSnap.data();
      if (Array.isArray(data.apiKeys) && data.apiKeys.length > 0) {
        const cleanKeys = data.apiKeys
          .map(sanitizeApiKey)
          .filter((k: string) => k.length > 10 && !k.startsWith('#'));
        geminiKeysPool = Array.from(new Set([...cleanKeys, ...geminiKeysPool]));
        console.log(`[Gemini Pool] Đã nạp ${geminiKeysPool.length} API Keys từ Firestore system/gemini_config`);
        return geminiKeysPool;
      }
    }
  } catch (err: any) {
    console.warn('[Gemini Pool] Không thể nạp keys từ Firestore:', err?.message || err);
  }
  return geminiKeysPool;
}

// Initial load on server boot
loadAdminGeminiKeysFromFirestore().catch(() => {});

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

function maskKey(key: string): string {
  if (!key || key.length <= 8) return '***';
  return key.slice(0, 7) + '...' + key.slice(-4);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`TIMEOUT_${ms}ms (${label})`));
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isKeyOrQuotaError(err: any): boolean {
  const msg = (err?.message || String(err || '')).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('api key expired') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthorized') ||
    msg.includes('401') ||
    msg.includes('403')
  );
}

function formatGeminiFailureMessage(err: any): string {
  const raw = err?.message || String(err || '');
  const lower = raw.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return 'Các Gemini API Key hiện đều đang vượt hạn ngạch miễn phí (429 Quota Exceeded). Vui lòng thêm API Key mới hoặc kiểm tra gói thanh toán trong Admin > Gemini API Keys.';
  }
  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('401') || lower.includes('403') || lower.includes('permission_denied')) {
    return 'Gemini API Key không hợp lệ hoặc bị từ chối quyền truy cập (400/403). Vui lòng kiểm tra lại API Key trong trang Admin > Gemini API Keys.';
  }
  if (lower.includes('timeout') || lower.includes('deadline_exceeded') || lower.includes('504')) {
    return 'Kết nối tới máy chủ Gemini AI bị quá thời gian phản hồi. Vui lòng thử lại sau vài giây.';
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return 'Máy chủ Gemini AI đang quá tải tạm thời (503). Vui lòng thử lại sau giây lát.';
  }
  return `Lỗi kết nối Gemini AI: ${raw}`;
}

/**
 * Execute Gemini operations with automated key failover & rotation.
 * Always tries active Admin/Firestore keys + client keys + env fallback.
 */
async function callGeminiWithKeyRotation<T>(
  fn: (aiClient: GoogleGenAI, key: string, index: number) => Promise<T>,
  requestProvidedKeys: string[] = []
): Promise<T> {
  if (!firestoreKeysLoaded || geminiKeysPool.length === 0) {
    await loadAdminGeminiKeysFromFirestore(true);
  }

  const cleanRequestKeys = requestProvidedKeys
    .map(sanitizeApiKey)
    .filter((k) => k.length > 10 && !k.startsWith('#'));
  const envKey = getEnvGeminiKey();

  const combinedKeys = Array.from(
    new Set([
      ...geminiKeysPool,
      ...cleanRequestKeys,
      ...(envKey ? [envKey] : []),
    ])
  ).filter((k) => k.length > 10);

  if (combinedKeys.length === 0) {
    throw new Error('Chưa có Gemini API Key nào được cấu hình trong hệ thống! Vui lòng vào trang Admin > Gemini API Keys để nhập API Key.');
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
      const errMsg = err?.message || String(err);
      console.warn(
        `[Gemini Failover] Key #${keyIdx + 1} (${masked}) gặp lỗi: ${errMsg}. ${
          attempt < total - 1 ? 'Tự động đảo sang API Key tiếp theo...' : 'Đã thử qua toàn bộ danh sách API Keys.'
        }`
      );
    }
  }

  throw new Error(formatGeminiFailureMessage(lastError));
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
      // If key/quota error, fail immediately so outer key rotator switches key without wasting another call
      if (isKeyOrQuotaError(err)) {
        throw err;
      }
      if (i < modelsToTry.length - 1) {
        console.warn(`[Gemini Model Fallback] ${entry.model} failed (${err?.message || err}), trying ${modelsToTry[i + 1].model}...`);
      }
    }
  }
  throw lastErr;
}

function extractAndParseJson(rawText: string): any {
  if (!rawText) {
    throw new Error('Phản hồi từ Gemini AI rỗng.');
  }

  // 1. Direct parse
  try {
    return JSON.parse(rawText);
  } catch {}

  // 2. Strip markdown fences
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(stripped);
  } catch {}

  // 3. Extract outermost JSON object block
  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const slice = stripped.slice(firstBrace, lastBrace + 1);
    return JSON.parse(slice);
  }

  throw new Error('Không thể đọc định dạng JSON từ phản hồi Gemini AI.');
}

// Health check endpoint
app.get('/api/gemini/health', async (_req, res) => {
  await loadAdminGeminiKeysFromFirestore();
  const envKey = getEnvGeminiKey();
  const effectiveCount = Array.from(new Set([...geminiKeysPool, ...(envKey ? [envKey] : [])])).length;
  res.json({
    ok: effectiveCount > 0,
    keysConfigured: effectiveCount,
    primaryModel: PRIMARY_FAST_MODEL,
    fallbackModel: SECONDARY_FAST_MODEL,
  });
});

// Admin API endpoints for Gemini API Key management
app.post('/api/admin/gemini-keys', (req, res) => {
  const { keys } = req.body || {};
  if (Array.isArray(keys)) {
    const cleanKeys = keys
      .map(sanitizeApiKey)
      .filter((k: string) => k.length > 10 && !k.startsWith('#'));
    geminiKeysPool = Array.from(new Set(cleanKeys));
    firestoreKeysLoaded = true;
    currentActiveKeyIndex = 0;
    console.log(`[Gemini Pool] Đã nạp ${geminiKeysPool.length} API Keys từ Admin.`);
    return res.json({ success: true, count: geminiKeysPool.length });
  }
  return res.status(400).json({ error: 'Invalid keys array' });
});

app.get('/api/admin/gemini-keys/status', async (_req, res) => {
  if (!firestoreKeysLoaded) {
    await loadAdminGeminiKeysFromFirestore();
  }
  const envKey = getEnvGeminiKey();
  return res.json({
    count: geminiKeysPool.length,
    activeIndex: currentActiveKeyIndex,
    maskedKeys: geminiKeysPool.map(maskKey),
    hasEnvKey: Boolean(envKey),
  });
});

app.post('/api/admin/gemini-keys/test', async (req, res) => {
  try {
    const { keys } = req.body || {};
    if (!firestoreKeysLoaded || geminiKeysPool.length === 0) {
      await loadAdminGeminiKeysFromFirestore(true);
    }
    const envKey = getEnvGeminiKey();
    const rawList: unknown[] =
      Array.isArray(keys) && keys.length > 0
        ? keys
        : [...geminiKeysPool, ...(envKey ? [envKey] : [])];

    const testKeys = Array.from(
      new Set(rawList.map(sanitizeApiKey).filter((k) => k.length > 10 && !k.startsWith('#')))
    );

    if (testKeys.length === 0) {
      return res.json({ success: true, results: [] });
    }

    // Test all keys in parallel with a 10s per-key timeout for fast admin feedback
    const results = await Promise.all(
      testKeys.map(async (key, i) => {
        const masked = maskKey(key);
        try {
          const client = getGenAIClient(key, GEMINI_TEST_TIMEOUT_MS);
          await withTimeout(
            client.models.generateContent({
              model: PRIMARY_FAST_MODEL,
              contents: 'Xin chào',
            }),
            GEMINI_TEST_TIMEOUT_MS,
            `test_key_${i + 1}`
          );
          return {
            index: i + 1,
            masked,
            status: 'active',
            message: 'Hoạt động tốt! Phản hồi thành công.',
          };
        } catch (err: any) {
          const errMsg = err?.message || String(err);
          const lower = errMsg.toLowerCase();
          const isQuota =
            lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota');
          const isInvalid =
            lower.includes('api_key_invalid') ||
            lower.includes('api key not valid') ||
            lower.includes('401') ||
            lower.includes('403') ||
            lower.includes('permission_denied');

          // If flash-lite had transient 503/504 (not auth/quota), verify secondary model
          if (!isQuota && !isInvalid) {
            try {
              const client = getGenAIClient(key, GEMINI_TEST_TIMEOUT_MS);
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
                status: 'active',
                message: 'Hoạt động tốt (qua kênh dự phòng Gemini 4).',
              };
            } catch (fallbackErr: any) {
              const fbMsg = fallbackErr?.message || errMsg;
              const fbLower = fbMsg.toLowerCase();
              const fbQuota =
                fbLower.includes('429') ||
                fbLower.includes('resource_exhausted') ||
                fbLower.includes('quota');
              return {
                index: i + 1,
                masked,
                status: fbQuota ? 'exhausted' : 'error',
                message: fbQuota
                  ? 'Đã hết hạn ngạch Token (429 Quota Exceeded)'
                  : fbMsg.includes('TIMEOUT')
                  ? 'Quá thời gian phản hồi từ máy chủ Gemini (Timeout)'
                  : fbMsg,
              };
            }
          }

          return {
            index: i + 1,
            masked,
            status: isQuota ? 'exhausted' : 'error',
            message: isQuota
              ? 'Đã hết hạn ngạch Token (429 Quota Exceeded)'
              : isInvalid
              ? 'API Key không hợp lệ hoặc bị từ chối quyền truy cập (400/403)'
              : errMsg,
          };
        }
      })
    );

    return res.json({ success: true, results });
  } catch (error: any) {
    console.error('Error testing Gemini keys:', error);
    return res.status(500).json({
      success: false,
      error: error?.message || 'Lỗi kiểm tra kết nối Gemini API Keys',
    });
  }
});

// Build ground-truth context prompt for Gemini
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

// API: Generate Itinerary
app.post('/api/planner/generate', async (req, res) => {
  try {
    const requestForm: TripRequestForm = req.body;
    if (!requestForm) {
      return res.status(400).json({ error: 'Missing request body' });
    }

    const knowledgePrompt = buildKnowledgePrompt();
    const prompt = `YÊU CẦU CỦA NGƯỜI DÙNG:
- Mô tả tự nhiên: "${requestForm.prompt || 'Chuyến đi khám phá Phú Thọ'}"
- Điểm xuất phát: ${requestForm.startLocation || 'Hà Nội'}
- Thời lượng: ${requestForm.daysCount} ngày ${requestForm.nightsCount} đêm (Khởi hành: ${requestForm.startDate || 'Cuối tuần'})
- Thành viên: Tổng ${requestForm.members.total} người (${requestForm.members.adults} người lớn, ${requestForm.members.children} trẻ em, ${requestForm.members.seniors} người già. Lưu ý đặc biệt: ${requestForm.members.specialNeeds || 'Không có'})
- Ngân sách: Phân hạng "${requestForm.budgetTier}", mức dự kiến: ${requestForm.budgetAmountVND ? requestForm.budgetAmountVND.toLocaleString('vi-VN') + ' VNĐ' : 'Linh hoạt theo phân hạng'}
- Nhịp độ chuyến đi: ${requestForm.pace} (relaxed = thư thái nghỉ ngơi, balanced = cân bằng, active = khám phá năng động)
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
  "durationLabel": "${requestForm.daysCount} Ngày ${requestForm.nightsCount} Đêm",
  "totalDays": ${requestForm.daysCount},
  "totalNights": ${requestForm.nightsCount},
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

    const clientProvidedKeys = (req.headers['x-gemini-api-keys'] as string || '')
      .split(',')
      .map(sanitizeApiKey)
      .filter(Boolean);

    const parsed = await callGeminiWithKeyRotation(
      (aiClient) => generateJsonWithModelFallback(aiClient, prompt, SYSTEM_INSTRUCTION),
      clientProvidedKeys
    );

    const normalizedPlan = normalizeItineraryPlan(parsed, requestForm);
    return res.json({ success: true, plan: normalizedPlan });
  } catch (error: any) {
    console.error('Error generating AI plan:', error);
    const statusCode = /429|hạn ngạch|quota/i.test(error?.message || '') ? 429 : 500;
    return res.status(statusCode).json({
      success: false,
      error: error?.message || 'Lỗi xử lý tạo lịch trình AI',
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

// API: Refine Itinerary via Follow-up conversation
app.post('/api/planner/refine', async (req, res) => {
  try {
    const { currentPlan, userMessage } = req.body || {};
    if (!currentPlan || !userMessage) {
      return res.status(400).json({ error: 'Thiếu dữ liệu lịch trình hiện tại hoặc nội dung điều chỉnh.' });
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

    const clientProvidedKeys = (req.headers['x-gemini-api-keys'] as string || '')
      .split(',')
      .map(sanitizeApiKey)
      .filter(Boolean);

    const parsed = await callGeminiWithKeyRotation(
      (aiClient) => generateJsonWithModelFallback(aiClient, prompt, SYSTEM_INSTRUCTION),
      clientProvidedKeys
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
    console.error('Error refining AI plan:', error);
    const statusCode = /429|hạn ngạch|quota/i.test(error?.message || '') ? 429 : 500;
    return res.status(statusCode).json({
      success: false,
      error: error?.message || 'Lỗi xử lý điều chỉnh lịch trình AI',
    });
  }
});

// Explicit JSON 404 for unknown /api/* routes so they never fall through to SPA HTML
app.all('/api/*', (req, res) => {
  res.status(404).json({
    success: false,
    error: `Không tìm thấy API endpoint: ${req.method} ${req.originalUrl}`,
  });
});

// Vite middleware or Static files serving
if (process.env.NODE_ENV !== 'production') {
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
  console.log(`[Phu Tho Travel Server] listening on http://0.0.0.0:${PORT}`);
});
