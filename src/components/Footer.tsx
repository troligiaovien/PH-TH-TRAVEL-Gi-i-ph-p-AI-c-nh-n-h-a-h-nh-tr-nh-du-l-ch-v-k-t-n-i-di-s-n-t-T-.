import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { Compass, MapPin, ExternalLink, Award, ArrowRight } from 'lucide-react';
import { AppUISettings, Destination } from '../types';
import {
  GuideMainView,
  ItineraryPlannerMode,
  getDestinationHref,
  getGuideHref,
  getHomeHref,
  getItineraryHref,
  getMapHref,
} from '../lib/internalLinks';

interface FooterProps {
  destinations?: Destination[];
  currentUser?: User | null;
  onNavigateSection: (sectionId: string) => void;
  onSelectDestination?: (dest: Destination) => void;
  onOpenMap?: (destId?: string) => void;
  onOpenItinerary?: (mode?: ItineraryPlannerMode) => void;
  onOpenGuide?: (view?: GuideMainView) => void;
  onOpenArticle?: (slug: string) => void;
  uiSettings?: AppUISettings;
}

export const Footer: React.FC<FooterProps> = ({
  destinations = [],
  currentUser,
  onNavigateSection,
  onSelectDestination,
  onOpenMap,
  onOpenItinerary,
  onOpenGuide,
  uiSettings,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);
  const brandTitle = uiSettings?.logoText || 'PHÚ THỌ TRAVEL';
  const logoUrl = uiSettings?.logoUrl?.trim();

  const logoHeight = uiSettings?.logoHeight ?? 44;
  const logoScale = (uiSettings?.logoScale ?? 100) / 100;
  const logoScaleX = (uiSettings?.logoScaleX ?? 100) / 100;
  const logoScaleY = (uiSettings?.logoScaleY ?? 100) / 100;

  return (
    <footer className="bg-stone-100 dark:bg-stone-950 text-stone-700 dark:text-stone-300 border-t border-stone-200 dark:border-stone-800 text-xs transition-colors duration-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-8 mb-12">
          {/* Col 1: Brand & Slogan (Col 4) */}
          <div className="lg:col-span-4 space-y-4">
            <a
              href={getHomeHref()}
              onClick={(e) => {
                e.preventDefault();
                onNavigateSection('destinations');
              }}
              className="inline-flex items-center overflow-visible py-1 group cursor-pointer"
              aria-label={`${brandTitle} - Trang chủ`}
            >
              {logoUrl && !logoFailed ? (
                <img
                  src={logoUrl}
                  alt={brandTitle}
                  loading="lazy"
                  decoding="async"
                  style={{
                    height: `${Math.round(logoHeight * logoScale * logoScaleY)}px`,
                    transform: logoScaleX !== 1 ? `scaleX(${logoScaleX})` : undefined,
                    transformOrigin: 'left center',
                    backfaceVisibility: 'hidden',
                    WebkitBackfaceVisibility: 'hidden',
                  }}
                  className="w-auto max-w-[300px] sm:max-w-[380px] object-contain"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-900 text-amber-300 flex items-center justify-center font-serif text-lg font-bold group-hover:scale-105 transition-transform">
                    PT
                  </div>
                  <span className="font-serif text-lg font-bold text-stone-950 dark:text-white tracking-tight group-hover:text-emerald-900 dark:group-hover:text-amber-300 transition-colors">
                    {brandTitle}
                  </span>
                </div>
              )}
            </a>

            <p className="text-amber-800 dark:text-amber-400/90 font-serif italic text-sm font-medium">
              “Chạm vào cội nguồn – Khám phá vẻ đẹp Đất Tổ”
            </p>

            <p className="text-stone-600 dark:text-stone-400 text-xs leading-relaxed max-w-sm">
              Nền tảng du lịch số do nhóm học sinh phát triển, cung cấp bản đồ số tương tác, liên kết định vị chuẩn xác, thông tin di sản văn hóa và cẩm nang hành trình cho du khách muôn phương.
            </p>

            <div className="pt-1 flex items-center gap-2 text-stone-700 dark:text-stone-400">
              <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-500 shrink-0" />
              <a
                href={getMapHref()}
                onClick={(e) => {
                  e.preventDefault();
                  if (onOpenMap) {
                    onOpenMap();
                  } else {
                    onNavigateSection('map');
                  }
                }}
                className="hover:text-emerald-900 dark:hover:text-amber-300 transition-colors cursor-pointer font-medium"
              >
                Tỉnh Phú Thọ, Việt Nam — Mở Bản đồ số
              </a>
            </div>
          </div>

          {/* Col 2: Ecosystem Navigation Links (Col 3) */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="text-xs uppercase font-bold text-stone-950 dark:text-white tracking-wider">
              Khám phá nhanh
            </h4>
            <ul className="space-y-2">
              <li>
                <a
                  href={getHomeHref()}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateSection('destinations');
                  }}
                  className="text-stone-700 hover:text-emerald-900 dark:text-stone-400 dark:hover:text-amber-300 transition-colors cursor-pointer inline-block"
                >
                  {destinations.length || 5} Điểm đến tiêu biểu
                </a>
              </li>
              <li>
                <a
                  href={getMapHref()}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenMap) {
                      onOpenMap();
                    } else {
                      onNavigateSection('map');
                    }
                  }}
                  className="text-stone-700 hover:text-emerald-900 dark:text-stone-400 dark:hover:text-amber-300 transition-colors cursor-pointer inline-block"
                >
                  Bản đồ du lịch số GPS
                </a>
              </li>
              <li>
                <a
                  href={getItineraryHref({ mode: 'ai' })}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenItinerary) {
                      onOpenItinerary('ai');
                    } else {
                      onNavigateSection('itineraries');
                    }
                  }}
                  className="text-stone-700 hover:text-emerald-900 dark:text-stone-400 dark:hover:text-amber-300 transition-colors cursor-pointer inline-block"
                >
                  AI Kiến tạo Lịch trình
                </a>
              </li>
              <li>
                <a
                  href={getItineraryHref({ mode: 'curated' })}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenItinerary) {
                      onOpenItinerary('curated');
                    } else {
                      onNavigateSection('itineraries');
                    }
                  }}
                  className="text-stone-700 hover:text-emerald-900 dark:text-stone-400 dark:hover:text-amber-300 transition-colors cursor-pointer inline-block"
                >
                  Lịch trình mẫu gợi ý
                </a>
              </li>
              <li>
                <a
                  href={getGuideHref('articles')}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenGuide) {
                      onOpenGuide('articles');
                    } else {
                      onNavigateSection('guide');
                    }
                  }}
                  className="text-stone-700 hover:text-emerald-900 dark:text-stone-400 dark:hover:text-amber-300 transition-colors cursor-pointer inline-block"
                >
                  Cẩm nang du lịch Phú Thọ
                </a>
              </li>
              <li>
                <a
                  href={getGuideHref('projects')}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenGuide) {
                      onOpenGuide('projects');
                    } else {
                      onNavigateSection('guide');
                    }
                  }}
                  className="text-stone-700 hover:text-emerald-900 dark:text-stone-400 dark:hover:text-amber-300 transition-colors cursor-pointer inline-block"
                >
                  Dự án & Sáng kiến KHKT
                </a>
              </li>
              <li>
                <a
                  href="https://dulichphutho.com.vn/vi/explore360"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (!currentUser) {
                      e.preventDefault();
                      onNavigateSection('guide');
                    }
                  }}
                  className="text-amber-800 hover:text-amber-950 dark:text-amber-400 dark:hover:text-amber-300 font-semibold transition-colors inline-flex items-center gap-1.5"
                >
                  <Compass className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  <span>NGẮM PHÚ THỌ QUA 360°</span>
                  <ExternalLink className="w-3 h-3 opacity-70" />
                </a>
              </li>
            </ul>
          </div>

          {/* Col 3: Direct Destination Internal Links (Col 2) */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="text-xs uppercase font-bold text-stone-950 dark:text-white tracking-wider">
              Điểm đến Đất Tổ
            </h4>
            <ul className="space-y-2">
              {destinations.slice(0, 5).map((dest) => (
                <li key={dest.id}>
                  <a
                    href={getDestinationHref(dest)}
                    onClick={(e) => {
                      e.preventDefault();
                      if (onSelectDestination) {
                        onSelectDestination(dest);
                      } else {
                        onNavigateSection('destinations');
                      }
                    }}
                    className="text-stone-700 hover:text-emerald-900 dark:text-stone-400 dark:hover:text-amber-300 transition-colors cursor-pointer block truncate"
                    title={dest.name}
                  >
                    {dest.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Col 4: Research Project & Authors (Col 3) */}
          <div className="lg:col-span-3 space-y-2.5">
            <h4 className="text-xs uppercase font-bold text-amber-800 dark:text-amber-400 tracking-wider flex items-center gap-1.5">
              <Award className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <span>PHÚ THỌ TRAVEL</span>
            </h4>
            <p className="text-stone-950 dark:text-stone-200 font-semibold text-xs leading-snug">
              Nền tảng du lịch thông minh ứng dụng trí tuệ nhân tạo
            </p>
            <div className="text-stone-700 dark:text-stone-300 text-xs leading-relaxed space-y-1">
              <div className="text-stone-700 dark:text-stone-300">
                Sản phẩm nghiên cứu khoa học kỹ thuật của nhóm học sinh:
              </div>
              <ul className="text-stone-900 dark:text-stone-200 font-medium pl-2 space-y-0.5">
                <li>• Trần Mạnh Phong</li>
                <li>• Nguyễn Hải Đăng</li>
                <li>• Trần Thế Việt</li>
              </ul>
              <div className="text-stone-950 dark:text-white font-semibold pt-0.5">
                Trường: THCS Đội Cấn
              </div>
              <div className="pt-1">
                <a
                  href={getGuideHref('projects')}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenGuide) {
                      onOpenGuide('projects');
                    } else {
                      onNavigateSection('guide');
                    }
                  }}
                  className="inline-flex items-center gap-1 text-emerald-800 hover:text-emerald-950 dark:text-amber-400 dark:hover:text-amber-300 font-semibold transition-colors cursor-pointer"
                >
                  <span>Xem hồ sơ dự án KHKT</span>
                  <ArrowRight className="w-3 h-3" />
                </a>
              </div>
            </div>
            <p className="text-stone-600 dark:text-stone-400 text-[11px] leading-relaxed pt-1.5 border-t border-stone-200 dark:border-stone-800">
              © 2026 PHÚ THỌ TRAVEL. Bản quyền đối với các nội dung và thành phần do nhóm tự phát triển được bảo lưu và bảo mật.
            </p>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-stone-200 dark:border-stone-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-[11px] text-stone-600 dark:text-stone-500">
          <div>
            © {new Date().getFullYear()} PHÚ THỌ TRAVEL. Bản quyền dự án học sinh trường THCS Đội Cấn.
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] tracking-wider uppercase font-semibold text-stone-700 dark:text-stone-400/90 px-2.5 py-0.5 rounded-md bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-800/80 shadow-2xs">
              PHIÊN BẢN 2.5
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
};

