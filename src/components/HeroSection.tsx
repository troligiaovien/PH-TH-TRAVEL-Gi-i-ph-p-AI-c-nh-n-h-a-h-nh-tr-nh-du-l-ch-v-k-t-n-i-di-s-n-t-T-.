import React, { useState, useEffect } from 'react';
import type { User } from 'firebase/auth';
import { Search, ArrowRight, X } from 'lucide-react';
import { Destination, AppUISettings } from '../types';
import {
  getDestinationHref,
  getHomeHref,
  getItineraryHref,
  getMapHref,
} from '../lib/internalLinks';

interface HeroSectionProps {
  destinations: Destination[];
  currentUser?: User | null;
  onSelectDestination: (destination: Destination) => void;
  onOpenDigitalMap: () => void;
  onOpenDestinations?: () => void;
  onOpenItineraryPlanner?: () => void;
  onOpenAuth?: () => void;
  uiSettings?: AppUISettings;
  theme?: 'light' | 'dark';
}

export const HeroSection: React.FC<HeroSectionProps> = ({
  destinations,
  currentUser = null,
  onSelectDestination,
  onOpenDigitalMap,
  onOpenDestinations,
  onOpenItineraryPlanner,
  onOpenAuth,
  uiSettings,
  theme = 'dark',
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [bgImgError, setBgImgError] = useState(false);

  // Parse title into lines (support multi-line stylized heading with full Vietnamese NFC normalization)
  let rawTitle = (uiSettings?.heroTitle?.trim() || 'Chạm miền di sản\nChạm lối hành trình').normalize('NFC');
  rawTitle = rawTitle
    .replace(/CHẠM MIÊN DI SẴN/gi, 'Chạm miền Di sản')
    .replace(/CHẠM MIỀN DI SẢN/gi, 'Chạm miền Di sản')
    .replace(/CHẠM MIÊN/gi, 'Chạm miền')
    .replace(/DI SẴN/gi, 'Di sản')
    .replace(/MỠ LÔI HÀNH TRÌNH/gi, 'Mở lối Hành trình')
    .replace(/MỞ LỐI HÀNH TRÌNH/gi, 'Mở lối Hành trình')
    .replace(/CHẠM LỐI HÀNH TRÌNH/gi, 'Mở lối Hành trình')
    .replace(/MỠ LÔI/gi, 'Mở lối')
    .replace(/MỠ LỐI/gi, 'Mở lối')
    .replace(/MỞ LÔI/gi, 'Mở lối');

  const titleLines = rawTitle
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      // If line is ALL CAPS, convert to Sentence Case (first letter capitalized, rest lowercase)
      if (trimmed === trimmed.toUpperCase() && trimmed !== trimmed.toLowerCase()) {
        return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
      }
      return trimmed;
    });

  const kicker = uiSettings?.heroKicker || 'CỔNG THÔNG TIN DU LỊCH & DI SẢN THÔNG MINH TỈNH PHÚ THỌ';
  const subtitle = uiSettings?.heroSubtitle || 'Khám phá Đất Tổ Hùng Vương qua lăng kính công nghệ số. Lập lịch trình thông minh, tra cứu di sản văn hóa, ẩm thực danh tiếng và chỉ dẫn bản đồ chính xác.';
  const removeTextBg = uiSettings?.removeTextBg !== false; // Default true: remove blurry background blob
  const fontTheme = uiSettings?.heroFontTheme || 'sharp_gold';

  const isLightTheme = theme === 'light';
  const activeHeroBgUrl = isLightTheme
    ? (uiSettings?.heroBgLightUrl?.trim() || '')
    : (uiSettings?.heroBgDarkUrl?.trim() || uiSettings?.heroBgUrl?.trim() || '');
  const overlayOpacity = isLightTheme
    ? Math.min(95, Math.max(20, uiSettings?.heroBgLightOverlayOpacity ?? 65))
    : Math.min(95, Math.max(20, uiSettings?.heroBgDarkOverlayOpacity ?? uiSettings?.heroBgOverlayOpacity ?? 65));

  // Reset image load error state whenever the active background URL changes (including theme toggles)
  useEffect(() => {
    setBgImgError(false);
  }, [activeHeroBgUrl]);

  const hasCustomBg = Boolean(activeHeroBgUrl && !bgImgError);
  // Dark custom background requires light ink; light custom background keeps crisp dark ink
  const useLightTextOnPhoto = hasCustomBg && !isLightTheme;

  // Determine typography classes based on theme and photo mode
  const getTitleThemeClass = () => {
    if (useLightTextOnPhoto) {
      switch (fontTheme) {
        case 'luminous_white':
          return 'text-transparent bg-clip-text bg-gradient-to-b from-white via-stone-100 to-stone-300 drop-shadow-[0_4px_20px_rgba(0,0,0,0.9)]';
        case 'emerald_modern':
          return 'text-transparent bg-clip-text bg-gradient-to-r from-emerald-100 via-emerald-300 to-amber-200 drop-shadow-[0_4px_20px_rgba(0,0,0,0.9)]';
        case 'sharp_gold':
        default:
          return 'text-transparent bg-clip-text bg-gradient-to-r from-amber-100 via-amber-200 to-amber-400 drop-shadow-[0_4px_24px_rgba(0,0,0,0.9)]';
      }
    }
    switch (fontTheme) {
      case 'luminous_white':
        return 'text-stone-950 dark:text-transparent dark:bg-clip-text dark:bg-gradient-to-b dark:from-white dark:via-stone-100 dark:to-stone-300 dark:drop-shadow-[0_4px_20px_rgba(0,0,0,0.9)]';
      case 'emerald_modern':
        return 'text-transparent bg-clip-text bg-gradient-to-r from-emerald-950 via-emerald-800 to-amber-700 dark:from-emerald-100 dark:via-emerald-300 dark:to-amber-200 dark:drop-shadow-[0_4px_20px_rgba(0,0,0,0.9)]';
      case 'sharp_gold':
      default:
        return 'text-transparent bg-clip-text bg-gradient-to-r from-stone-950 via-emerald-950 to-amber-700 dark:from-amber-100 dark:via-amber-200 dark:to-amber-400 dark:drop-shadow-[0_4px_24px_rgba(0,0,0,0.9)]';
    }
  };

  const filteredSuggestions = searchTerm.trim()
    ? destinations.filter((dest) => {
        const query = searchTerm.toLowerCase();
        return (
          dest.name.toLowerCase().includes(query) ||
          dest.district.toLowerCase().includes(query) ||
          dest.categoryLabel.toLowerCase().includes(query) ||
          dest.shortDescription.toLowerCase().includes(query)
        );
      })
    : [];

  return (
    <section
      className={`relative overflow-hidden py-12 sm:py-18 border-b border-stone-200/90 dark:border-stone-800 transition-colors duration-200 ${
        useLightTextOnPhoto
          ? 'bg-stone-950 text-stone-100'
          : hasCustomBg && isLightTheme
            ? 'bg-[#f8f9f7] text-stone-950'
            : 'bg-gradient-to-b from-white via-[#f1f6f3] to-[#f8f9f7] text-stone-950 dark:bg-gradient-to-b dark:from-stone-950 dark:via-emerald-950/85 dark:to-stone-900 dark:text-stone-100'
      }`}
    >
      {/* Subtle porcelain botanical wash in light mode when no custom background */}
      {!hasCustomBg && (
        <div className="absolute inset-0 pointer-events-none dark:hidden">
          <div className="absolute -top-24 left-1/4 w-[520px] h-[360px] bg-emerald-200/35 blur-[110px] rounded-full" />
          <div className="absolute -bottom-24 right-1/4 w-[480px] h-[320px] bg-amber-200/30 blur-[110px] rounded-full" />
        </div>
      )}

      {/* Theme-Specific Custom Hero Cover Photo with Harmonized Scrim */}
      {hasCustomBg && (
        <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
          <img
            src={activeHeroBgUrl}
            alt={isLightTheme ? 'Ảnh nền trang chủ giao diện sáng' : 'Ảnh nền trang chủ giao diện tối'}
            className="w-full h-full object-cover object-center scale-105 transition-opacity duration-500"
            onError={() => setBgImgError(true)}
          />
          {isLightTheme ? (
            <>
              {/* Dynamic bright porcelain veil according to light overlay slider */}
              <div
                className="absolute inset-0 bg-[#f8f9f7] transition-opacity duration-300"
                style={{ opacity: overlayOpacity / 100 }}
              />
              {/* Soft top & bottom bright gradient fades for seamless blending with light navbar & tabs */}
              <div className="absolute inset-0 bg-gradient-to-b from-white/85 via-white/25 to-[#f8f9f7]/92" />
            </>
          ) : (
            <>
              {/* Dynamic dark overlay according to dark overlay slider */}
              <div
                className="absolute inset-0 bg-stone-950 transition-opacity duration-300"
                style={{ opacity: overlayOpacity / 100 }}
              />
              {/* Top & bottom gentle gradient fades for flawless navbar and tabs blending */}
              <div className="absolute inset-0 bg-gradient-to-b from-stone-950/80 via-transparent to-stone-950/90" />
            </>
          )}
        </div>
      )}

      {/* Radiant Bronze Drum Ambient Glows (Only displayed if removeTextBg is false) */}
      {!removeTextBg && (
        <>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[300px] bg-gradient-to-r from-amber-500/15 via-emerald-500/20 to-amber-600/10 blur-[100px] pointer-events-none rounded-full animate-pulse-glow" />
          <div className="absolute inset-0 opacity-20 pointer-events-none">
            <svg className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <pattern id="heritage-grid" width="48" height="48" patternUnits="userSpaceOnUse">
                  <path d="M 48 0 L 0 48 M 0 0 L 48 48" fill="none" stroke="currentColor" strokeWidth="0.6" className="text-amber-600/30 dark:text-amber-500/40" />
                  <circle cx="24" cy="24" r="2" fill="currentColor" className="text-emerald-600/30 dark:text-emerald-400/40" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#heritage-grid)" />
            </svg>
          </div>
        </>
      )}

      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 text-center">
        {/* Subtle kicker with golden dot - ample margin to guarantee no overlap */}
        <div
          className={`inline-flex items-center gap-2 text-[10px] sm:text-xs uppercase tracking-widest font-bold mb-5 sm:mb-7 lg:mb-8 px-4 py-1.5 rounded-full backdrop-blur-md shadow-xs border ${
            useLightTextOnPhoto
              ? 'text-amber-300/95 bg-gradient-to-r from-amber-500/15 via-emerald-500/15 to-amber-500/15 border-amber-400/35'
              : 'text-emerald-950 bg-white/90 border-emerald-800/20 dark:text-amber-300/95 dark:bg-gradient-to-r dark:from-amber-500/15 dark:via-emerald-500/15 dark:to-amber-500/15 dark:border-amber-400/35'
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full animate-ping ${useLightTextOnPhoto ? 'bg-amber-400' : 'bg-amber-600 dark:bg-amber-400'}`} />
          <span>{kicker}</span>
        </div>

        {/* Hero Headline: Playfair Display Italic - Sentence Case, soaring ("bay bổng"), closer line gap */}
        <h1 className="relative z-20 select-none overflow-visible pt-0.5 sm:pt-1">
          {titleLines.map((line, idx) => (
            <span
              key={idx}
              className={`block transition-all duration-300 overflow-visible italic font-hero-playfair ${getTitleThemeClass()} ${
                idx === 0
                  ? "text-4xl sm:text-6xl md:text-7xl lg:text-[72px] font-bold tracking-[0.01em] sm:tracking-[0.02em] pt-1 pb-0 sm:pb-0.5 leading-[1.08] sm:leading-[1.12]"
                  : "mt-0.5 sm:mt-1 md:mt-1.5 text-3xl sm:text-5xl md:text-[48px] lg:text-[56px] font-semibold tracking-[0.01em] sm:tracking-[0.02em] pt-0 pb-1 sm:pb-1.5 leading-[1.08] sm:leading-[1.12]"
              }`}
              style={{
                fontFamily: "'Playfair Display', Georgia, serif",
                fontStyle: 'italic',
                textRendering: 'geometricPrecision'
              }}
            >
              {line}
            </span>
          ))}
        </h1>

        {/* Concise Subtitle with high legibility */}
        <p
          className={`mt-3.5 sm:mt-4 text-xs sm:text-sm max-w-2xl mx-auto leading-relaxed ${
            useLightTextOnPhoto
              ? 'text-stone-100/95 drop-shadow-md'
              : hasCustomBg && isLightTheme
                ? 'text-stone-900 font-semibold drop-shadow-[0_1px_2px_rgba(255,255,255,0.85)]'
                : 'text-stone-700 font-medium dark:text-stone-200/90 dark:font-normal dark:drop-shadow-md'
          }`}
        >
          {subtitle}
        </p>

        {/* Curatorial Heritage Utility Strip with Interactive Internal Links */}
        <div
          className={`mt-5 flex items-center justify-center flex-wrap gap-x-4 gap-y-2 text-[11px] sm:text-xs font-semibold ${
            useLightTextOnPhoto ? 'text-stone-200' : 'text-stone-800 dark:text-stone-300/90'
          }`}
        >
          <a
            href={getHomeHref()}
            onClick={(e) => {
              e.preventDefault();
              if (onOpenDestinations) onOpenDestinations();
            }}
            className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-md backdrop-blur-xs transition-colors cursor-pointer border ${
              useLightTextOnPhoto
                ? 'bg-stone-900/65 hover:bg-emerald-950/90 border-stone-700/80 hover:border-amber-400/50 hover:text-amber-300'
                : 'bg-white/90 hover:bg-emerald-50 border-stone-200 hover:border-emerald-400/70 text-stone-900 hover:text-emerald-950 shadow-2xs dark:bg-stone-900/60 dark:hover:bg-emerald-950/90 dark:border-stone-800/80 dark:hover:border-amber-400/50 dark:text-stone-300 dark:hover:text-amber-300'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 dark:bg-amber-400" />
            <span>{destinations.length} Di tích & Danh thắng xác minh</span>
          </a>
          <span className={`hidden sm:inline ${useLightTextOnPhoto ? 'text-stone-500' : 'text-stone-400 dark:text-stone-600'}`}>·</span>
          <a
            href={getMapHref()}
            onClick={(e) => {
              e.preventDefault();
              onOpenDigitalMap();
            }}
            className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-md backdrop-blur-xs transition-colors cursor-pointer border ${
              useLightTextOnPhoto
                ? 'bg-stone-900/65 hover:bg-emerald-950/90 border-stone-700/80 hover:border-emerald-400/50 hover:text-amber-300'
                : 'bg-white/90 hover:bg-emerald-50 border-stone-200 hover:border-emerald-400/70 text-stone-900 hover:text-emerald-950 shadow-2xs dark:bg-stone-900/60 dark:hover:bg-emerald-950/90 dark:border-stone-800/80 dark:hover:border-emerald-400/50 dark:text-stone-300 dark:hover:text-amber-300'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
            <span>Định vị GPS thực địa</span>
          </a>
          <span className={`hidden sm:inline ${useLightTextOnPhoto ? 'text-stone-500' : 'text-stone-400 dark:text-stone-600'}`}>·</span>
          <a
            href="https://dulichphutho.com.vn/vi/explore360"
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (!currentUser) {
                e.preventDefault();
                if (onOpenAuth) onOpenAuth();
              }
            }}
            className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-md backdrop-blur-xs transition-colors cursor-pointer border ${
              useLightTextOnPhoto
                ? 'bg-stone-900/65 hover:bg-emerald-950/90 border-stone-700/80 hover:border-amber-300/50 hover:text-amber-300'
                : 'bg-white/90 hover:bg-amber-50 border-stone-200 hover:border-amber-400/70 text-stone-900 hover:text-amber-900 shadow-2xs dark:bg-stone-900/60 dark:hover:bg-emerald-950/90 dark:border-stone-800/80 dark:hover:border-amber-300/50 dark:text-stone-300 dark:hover:text-amber-300'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-600 dark:bg-amber-300" />
            <span>Trải nghiệm 360° VR Đất Tổ</span>
          </a>
          <span className={`hidden sm:inline ${useLightTextOnPhoto ? 'text-stone-500' : 'text-stone-400 dark:text-stone-600'}`}>·</span>
          <a
            href={getItineraryHref({ mode: 'ai' })}
            onClick={(e) => {
              e.preventDefault();
              if (onOpenItineraryPlanner) onOpenItineraryPlanner();
            }}
            className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-md backdrop-blur-xs transition-colors cursor-pointer border ${
              useLightTextOnPhoto
                ? 'bg-stone-900/65 hover:bg-emerald-950/90 border-stone-700/80 hover:border-emerald-300/50 hover:text-amber-300'
                : 'bg-white/90 hover:bg-emerald-50 border-stone-200 hover:border-emerald-400/70 text-stone-900 hover:text-emerald-950 shadow-2xs dark:bg-stone-900/60 dark:hover:bg-emerald-950/90 dark:border-stone-800/80 dark:hover:border-emerald-300/50 dark:text-stone-300 dark:hover:text-amber-300'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-700 dark:bg-emerald-300" />
            <span>AI Lập lịch trình thông minh</span>
          </a>
        </div>

        {/* Premium Live Search Bar */}
        <div className="mt-6 sm:mt-7 max-w-xl mx-auto relative text-left">
          <div className="relative flex items-center bg-white dark:bg-stone-950/90 backdrop-blur-xl border border-stone-300 dark:border-stone-700/80 hover:border-emerald-600/60 dark:hover:border-amber-400/60 focus-within:border-emerald-700 dark:focus-within:border-amber-400 focus-within:ring-4 focus-within:ring-emerald-600/15 dark:focus-within:ring-amber-400/20 rounded-2xl shadow-[0_14px_38px_-12px_rgba(15,23,42,0.14)] dark:shadow-[0_20px_50px_-10px_rgba(0,0,0,0.8),inset_0_1px_2px_rgba(255,255,255,0.08)] p-1.5 transition-all">
            <div className="pl-3.5 pr-2.5 text-stone-500 dark:text-stone-400">
              <Search className="w-4 h-4 text-emerald-800 dark:text-amber-400/90" />
            </div>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm kiếm di tích, đồi chè, đầm nước, ẩm thực Đất Tổ..."
              className="w-full bg-transparent text-xs sm:text-sm text-stone-950 dark:text-stone-100 placeholder:text-stone-500 dark:placeholder:text-stone-400/80 py-2 pr-6 focus:outline-none"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="p-1.5 text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:text-stone-400 dark:hover:text-stone-200 dark:hover:bg-stone-800 transition-colors cursor-pointer rounded-lg"
                aria-label="Xóa"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => {
                if (filteredSuggestions.length > 0) {
                  onSelectDestination(filteredSuggestions[0]);
                } else {
                  onOpenDigitalMap();
                }
              }}
              className="interactive-btn hidden sm:inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-800 via-emerald-900 to-emerald-950 hover:from-emerald-700 hover:to-emerald-800 text-amber-200 dark:text-amber-300 text-xs font-bold shrink-0 cursor-pointer transition-all border border-emerald-700 dark:border-emerald-600/70 shadow-sm"
            >
              <span>Khám phá</span>
              <ArrowRight className="w-3.5 h-3.5 text-amber-200 dark:text-amber-300" />
            </button>
          </div>

          {/* Quick Discovery Tags */}
          <div
            className={`mt-3.5 flex items-center justify-center flex-wrap gap-1.5 text-[11px] ${
              useLightTextOnPhoto ? 'text-stone-200' : 'text-stone-600 dark:text-stone-400'
            }`}
          >
            <span className="font-medium mr-0.5">Gợi ý tìm nhanh:</span>
            {destinations.slice(0, 4).map((d) => (
              <a
                key={d.id}
                href={getDestinationHref(d)}
                onClick={(e) => {
                  e.preventDefault();
                  onSelectDestination(d);
                }}
                className={`interactive-btn px-3 py-1 rounded-full backdrop-blur-xs transition-all cursor-pointer border shadow-2xs ${
                  useLightTextOnPhoto
                    ? 'bg-stone-900/85 hover:bg-emerald-950 text-stone-100 hover:text-amber-300 border-stone-700 hover:border-amber-400/50'
                    : 'bg-white hover:bg-emerald-900 text-stone-900 hover:text-amber-200 border-stone-300/90 hover:border-emerald-800 dark:bg-stone-900/90 dark:hover:bg-emerald-950 dark:text-stone-300 dark:hover:text-amber-300 dark:border-stone-800 dark:hover:border-amber-400/50'
                }`}
              >
                {d.name}
              </a>
            ))}
          </div>

          {/* Search Dropdown */}
          {searchTerm.trim().length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-stone-900/95 backdrop-blur-md border border-stone-200 dark:border-stone-700/80 rounded-2xl shadow-2xl overflow-hidden z-30 divide-y divide-stone-100 dark:divide-stone-800">
              {filteredSuggestions.length > 0 ? (
                <div className="py-1">
                  {filteredSuggestions.map((dest) => (
                    <a
                      key={dest.id}
                      href={getDestinationHref(dest)}
                      onClick={(e) => {
                        e.preventDefault();
                        onSelectDestination(dest);
                        setSearchTerm('');
                      }}
                      className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-emerald-50/70 dark:hover:bg-stone-800/80 transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-stone-800 flex items-center justify-center text-sm shrink-0 border border-stone-200 dark:border-stone-700">
                          {dest.imagePlaceholder.symbol}
                        </div>
                        <div>
                          <div className="text-xs sm:text-sm font-semibold text-stone-950 dark:text-stone-100 group-hover:text-emerald-900 dark:group-hover:text-amber-300 transition-colors">
                            {dest.name}
                          </div>
                          <div className="text-[11px] text-stone-600 dark:text-stone-400 flex items-center gap-1.5">
                            <span className="text-stone-800 dark:text-stone-300 font-medium">{dest.district}</span>
                            <span>·</span>
                            <span>{dest.categoryLabel}</span>
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-emerald-800 dark:text-amber-400 font-semibold group-hover:translate-x-1 transition-transform flex items-center gap-1">
                        Chi tiết <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </a>
                  ))}
                </div>
              ) : (
                <div className="p-5 text-center text-xs text-stone-600 dark:text-stone-400">
                  Không tìm thấy điểm đến nào phù hợp với "<span className="text-stone-950 dark:text-stone-200 font-semibold">{searchTerm}</span>".
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
