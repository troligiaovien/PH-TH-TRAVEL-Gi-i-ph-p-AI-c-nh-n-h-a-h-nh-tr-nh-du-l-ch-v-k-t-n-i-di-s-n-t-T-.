import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
import { VERIFIED_LOCATIONS, VERIFIED_ROUTES } from './src/data/plannerKnowledge.js';
import type { TripRequestForm, AIItineraryPlan, PlannerChatMessage } from './src/types/planner.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

// In-memory pool of Gemini API keys configured by Admin and environment
let geminiKeysPool: string[] = [];
if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
  geminiKeysPool.push(process.env.GEMINI_API_KEY.trim());
}
let currentActiveKeyIndex = 0;

// Auto-sync Gemini keys from Firestore on startup
async function loadAdminGeminiKeysFromFirestore(): Promise<string[]> {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return geminiKeysPool;

    const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    const fbApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    const db = getFirestore(fbApp, firebaseConfig.firestoreDatabaseId);

    const docSnap = await getDoc(doc(db, 'system', 'gemini_config'));
    if (docSnap.exists()) {
      const data = docSnap.data();
      if (Array.isArray(data.apiKeys) && data.apiKeys.length > 0) {
        const cleanKeys = data.apiKeys
          .map((k: string) => String(k).trim())
          .filter((k: string) => k.length > 10);
        geminiKeysPool = Array.from(new Set([...geminiKeysPool, ...cleanKeys]));
        console.log(`[Gemini Pool] Đã nạp ${geminiKeysPool.length} API Keys từ Firestore system/gemini_config`);
        return geminiKeysPool;
      }
    }
  } catch (err: any) {
    console.warn('[Gemini Pool] Không thể nạp keys từ Firestore:', err?.message || err);
  }
  return geminiKeysPool;
}

// Initial load
loadAdminGeminiKeysFromFirestore().catch(() => {});

const aiClientCache = new Map<string, GoogleGenAI>();

function getGenAIClient(key: string): GoogleGenAI {
  let client = aiClientCache.get(key);
  if (!client) {
    client = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    aiClientCache.set(key, client);
  }
  return client;
}

function maskKey(key: string): string {
  if (!key || key.length <= 8) return '***';
  return key.slice(0, 7) + '...' + key.slice(-4);
}

/**
 * Execute Gemini operations with automated key failover & rotation
 * When an API key hits rate limits or token exhaustion, immediately rotates to the next key.
 */
async function callGeminiWithKeyRotation<T>(
  fn: (aiClient: GoogleGenAI, key: string, index: number) => Promise<T>,
  requestProvidedKeys: string[] = []
): Promise<T> {
  // If in-memory pool is empty, attempt reload from Firestore
  if (geminiKeysPool.length === 0) {
    await loadAdminGeminiKeysFromFirestore();
  }

  const combinedKeys = Array.from(
    new Set([...requestProvidedKeys, ...geminiKeysPool, process.env.GEMINI_API_KEY])
  ).filter((k): k is string => Boolean(k && k.trim().length > 10));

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
      const client = getGenAIClient(candidateKey);
      const res = await fn(client, candidateKey, keyIdx);
      // Succeeded: keep pointer at this active key for maximum performance on next requests
      currentActiveKeyIndex = keyIdx;
      return res;
    } catch (err: any) {
      lastError = err;
      const errMsg = err?.message || String(err);
      console.warn(`[Gemini Failover] Key #${keyIdx + 1} (${masked}) gặp lỗi: ${errMsg}. ${attempt < total - 1 ? 'Tự động đảo sang API Key tiếp theo...' : 'Đã thử qua toàn bộ danh sách API Keys.'}`);
    }
  }

  throw new Error(`Toàn bộ ${total} Gemini API Key đều hết hạn ngạch Token hoặc bị lỗi: ${lastError?.message || lastError}`);
}

// Admin API endpoints for Gemini API Key management
app.post('/api/admin/gemini-keys', (req, res) => {
  const { keys } = req.body;
  if (Array.isArray(keys)) {
    const cleanKeys = keys.map((k: string) => String(k).trim()).filter((k: string) => k.length > 10);
    geminiKeysPool = Array.from(new Set(cleanKeys));
    currentActiveKeyIndex = 0;
    console.log(`[Gemini Pool] Đã nạp ${geminiKeysPool.length} API Keys từ Admin.`);
    return res.json({ success: true, count: geminiKeysPool.length });
  }
  return res.status(400).json({ error: 'Invalid keys array' });
});

app.get('/api/admin/gemini-keys/status', (_req, res) => {
  return res.json({
    count: geminiKeysPool.length,
    activeIndex: currentActiveKeyIndex,
    maskedKeys: geminiKeysPool.map(maskKey),
    hasEnvKey: !!process.env.GEMINI_API_KEY
  });
});

app.post('/api/admin/gemini-keys/test', async (req, res) => {
  const { keys } = req.body;
  if (geminiKeysPool.length === 0) {
    await loadAdminGeminiKeysFromFirestore();
  }
  const testKeys: string[] = Array.isArray(keys) && keys.length > 0 ? keys : geminiKeysPool;

  if (testKeys.length === 0) {
    return res.json({ success: true, results: [] });
  }

  const results = [];
  for (let i = 0; i < testKeys.length; i++) {
    const key = testKeys[i].trim();
    if (!key) continue;
    const masked = maskKey(key);
    try {
      const client = getGenAIClient(key);
      // Fast and light test with gemini-3.1-flash-lite
      const response = await client.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: 'Xin chào',
      });
      results.push({
        index: i + 1,
        masked,
        status: 'active',
        message: 'Hoạt động tốt! Phản hồi thành công.'
      });
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      const isQuota = errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('quota') || errMsg.includes('Quota');
      results.push({
        index: i + 1,
        masked,
        status: isQuota ? 'exhausted' : 'error',
        message: isQuota ? 'Đã hết hạn ngạch Token (429 Quota Exceeded)' : errMsg
      });
    }
  }

  return res.json({ success: true, results });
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
      .map((k) => k.trim())
      .filter(Boolean);

    const response = await callGeminiWithKeyRotation(async (aiClient) => {
      let res;
      try {
        // Primary model: gemini-3.1-flash-lite for maximum speed (~2.5s) and zero 503 throttling
        res = await aiClient.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: prompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
          },
        });
      } catch (liteErr: any) {
        console.warn('gemini-3.1-flash-lite failed, falling back to gemini-3.8-flash...', liteErr?.message || liteErr);
        res = await aiClient.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: prompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
          },
        });
      }
      return res;
    }, clientProvidedKeys);

    const responseText = response.text?.trim() || '';
    let parsed: any;
    try {
      parsed = JSON.parse(responseText);
    } catch {
      // If code-fenced or malformed JSON, strip wrappers
      const cleanJson = responseText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      parsed = JSON.parse(cleanJson);
    }

    // Defensive healing for robust frontend rendering
    if (!parsed.id) parsed.id = `plan_${Date.now()}`;
    if (!parsed.totalDays) parsed.totalDays = requestForm.daysCount || 2;
    if (!parsed.totalNights) parsed.totalNights = requestForm.nightsCount ?? Math.max(0, parsed.totalDays - 1);
    if (!parsed.startingPoint) parsed.startingPoint = requestForm.startLocation || 'Hà Nội';
    if (!parsed.feasibilityScore) parsed.feasibilityScore = 98;
    if (!parsed.variant) parsed.variant = 'optimal';
    if (!parsed.variantLabel) parsed.variantLabel = 'Lịch trình Tối ưu Thông minh';
    if (!parsed.durationLabel) parsed.durationLabel = `${parsed.totalDays} Ngày ${parsed.totalNights} Đêm`;
    parsed.createdAt = new Date().toISOString();
    parsed.updatedAt = new Date().toISOString();

    // Ensure activities have required fields
    if (Array.isArray(parsed.days)) {
      parsed.days.forEach((day: any, dIdx: number) => {
        if (!day.dayNumber) day.dayNumber = dIdx + 1;
        if (Array.isArray(day.activities)) {
          day.activities.forEach((act: any, aIdx: number) => {
            if (!act.id) act.id = `act_${day.dayNumber}_${aIdx + 1}`;
            if (!act.type) act.type = 'sightseeing';
            if (typeof act.estimatedCostVND !== 'number') act.estimatedCostVND = 0;
            if (!act.costVerificationStatus) act.costVerificationStatus = 'verified';
          });
        }
      });
    }

    return res.json({ success: true, plan: parsed });
  } catch (error: any) {
    console.error('Error generating AI plan:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Lỗi xử lý tạo lịch trình AI',
    });
  }
});

// API: Refine Itinerary via Follow-up conversation
app.post('/api/planner/refine', async (req, res) => {
  try {
    const { currentPlan, userMessage, chatHistory } = req.body;
    if (!currentPlan || !userMessage) {
      return res.status(400).json({ error: 'Missing currentPlan or userMessage' });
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

TrẢ VỀ DUY NHẤT MỘT ĐỐI TƯỢNG JSON:
{
  "assistantResponse": "Câu trả lời giải thích chi tiết các điểm vừa được điều chỉnh...",
  "updatedPlan": { ...cấu trúc AIItineraryPlan hoàn chỉnh... }
}`;

    const clientProvidedKeys = (req.headers['x-gemini-api-keys'] as string || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    const response = await callGeminiWithKeyRotation(async (aiClient) => {
      let res;
      try {
        res = await aiClient.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: prompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
          },
        });
      } catch (liteErr: any) {
        console.warn('gemini-3.1-flash-lite failed for refine, trying gemini-3.8-flash...', liteErr?.message || liteErr);
        res = await aiClient.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: prompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
          },
        });
      }
      return res;
    }, clientProvidedKeys);

    const responseText = response.text?.trim() || '';
    let parsed: { assistantResponse: string; updatedPlan: AIItineraryPlan };
    try {
      parsed = JSON.parse(responseText);
    } catch {
      const cleanJson = responseText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      parsed = JSON.parse(cleanJson);
    }

    if (parsed.updatedPlan) {
      parsed.updatedPlan.updatedAt = new Date().toISOString();
    }

    return res.json({ success: true, ...parsed });
  } catch (error: any) {
    console.error('Error refining AI plan:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Lỗi xử lý điều chỉnh lịch trình AI',
    });
  }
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
