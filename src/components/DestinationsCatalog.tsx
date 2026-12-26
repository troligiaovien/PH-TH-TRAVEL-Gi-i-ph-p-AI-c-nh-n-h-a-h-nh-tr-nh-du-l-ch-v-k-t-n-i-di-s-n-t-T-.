import React, { useState } from 'react';
import {
  Bookmark,
  ExternalLink,
  MapPin,
  ArrowRight,
  Globe,
  Camera,
  Sparkles,
  Edit3,
  Plus,
  Shield
} from 'lucide-react';
import { Destination } from '../types';
import { CATEGORIES_FILTER_LIST } from '../data/destinations';
import { SwipeablePhotoShowcase } from './SwipeablePhotoShowcase';
import {
  getCategoryHref,
  getDestinationHref,
  getMapHref,
} from '../lib/internalLinks';

import type { User } from 'firebase/auth';

interface DestinationsCatalogProps {
  destinations: Destination[];
  favorites: string[];
  activeCategory?: string;
  onSelectCategory?: (categoryId: string) => void;
  onToggleFavorite: (id: string) => void;
  onSelectDestination: (dest: Destination, tab?: 'overview' | 'gallery' | 'activities' | 'location') => void;
  onOpenMapAtDestination?: (destId: string) => void;
  onOpenItineraryForDestination?: (dest: Destination) => void;
  isAdmin?: boolean;
  onEditDestination?: (dest: Destination) => void;
  onAddNewDestination?: () => void;
  currentUser?: User | null;
}

export const DestinationsCatalog: React.FC<DestinationsCatalogProps> = ({
  destinations,
  favorites,
  activeCategory: controlledCategory,
  onSelectCategory,
  onToggleFavorite,
  onSelectDestination,
  onOpenMapAtDestination,
  isAdmin = false,
  onEditDestination,
  onAddNewDestination,
  currentUser,
}) => {
  const [localCategory, setLocalCategory] = useState<string>('all');
  const activeCategory = controlledCategory !== undefined ? controlledCategory : localCategory;

  const handleCategoryChange = (catId: string) => {
    setLocalCategory(catId);
    if (onSelectCategory) onSelectCategory(catId);
  };
  const [showcaseDestId, setShowcaseDestId] = useState<string>('den-hung');

  const filtered = destinations.filter((dest) => {
    if (activeCategory !== 'all' && dest.category !== activeCategory) {
      return false;
    }
    return true;
  });

  const destinationsWithGallery = destinations.filter((d) => d.gallery && d.gallery.length > 0);
  const showcaseDest =
    destinationsWithGallery.find((d) => d.id === showcaseDestId) ||
    destinationsWithGallery.find((d) => d.id === 'den-hung') ||
    destinationsWithGallery[0];

  return (
    <div id="destinations-catalog" className="py-10 bg-gradient-to-b from-[#f8f9f7] via-white to-[#f2f5f2] dark:bg-gradient-to-b dark:from-[#08100d] dark:via-[#0b1612] dark:to-[#060b09] text-stone-950 dark:text-stone-100 relative overflow-hidden transition-colors duration-200">
      {/* Soft atmospheric ambient light blooms for depth */}
      <div className="absolute top-12 left-1/4 w-[500px] h-[500px] bg-amber-300/15 dark:bg-amber-400/10 blur-[150px] pointer-events-none rounded-full" />
      <div className="absolute top-1/2 right-10 w-[500px] h-[500px] bg-emerald-300/15 dark:bg-emerald-600/15 blur-[160px] pointer-events-none rounded-full" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Section Header & Clean Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-6 border-b border-stone-200 dark:border-emerald-950/90 mb-8 gap-4">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-2xl sm:text-3xl font-serif font-black text-stone-950 dark:text-transparent dark:bg-clip-text dark:bg-gradient-to-r dark:from-amber-100 dark:via-amber-200 dark:to-amber-400 tracking-tight dark:drop-shadow-sm">
                {destinations.length} DI TÍCH & DANH THẮNG TIÊU BIỂU
              </h2>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950 dark:text-amber-300 font-bold dark:border-emerald-700/80 shadow-2xs">
                Hồ sơ Di sản xác minh
              </span>
              {isAdmin && onAddNewDestination && (
                <button
                  type="button"
                  onClick={onAddNewDestination}
                  className="px-3 py-1 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-stone-950 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 shadow-xs cursor-pointer border border-amber-300 transition-all"
                  title="Thêm điểm di tích mới (Admin)"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm điểm đến</span>
                </button>
              )}
            </div>
            <p className="mt-1 text-xs sm:text-sm text-stone-700 dark:text-stone-300 max-w-2xl leading-relaxed">
              Khám phá danh thắng Đất Tổ và dãy Tam Đảo với ảnh bìa thực địa, định vị tọa độ GPS và bộ sưu tập cảnh sắc trọn vẹn.
            </p>
          </div>

          {/* Clean Segmented Category Filters with Inset Depth */}
          <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-[#060a08]/90 rounded-2xl border border-stone-200 dark:border-emerald-900/80 shadow-inner overflow-x-auto">
            {CATEGORIES_FILTER_LIST.map((cat) => (
              <a
                key={cat.id}
                href={getCategoryHref(cat.id)}
                onClick={(e) => {
                  e.preventDefault();
                  handleCategoryChange(cat.id);
                }}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  activeCategory === cat.id
                    ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:via-emerald-850 dark:to-emerald-900 dark:text-amber-300 shadow-xs dark:shadow-[0_2px_12px_rgba(16,185,129,0.35)] ring-1 ring-emerald-800 dark:ring-amber-400/60'
                    : 'text-stone-800 hover:text-stone-950 hover:bg-white/90 dark:text-stone-300 dark:hover:text-white dark:hover:bg-stone-800/60'
                }`}
              >
                {cat.label}
              </a>
            ))}
          </div>
        </div>

        {/* 5 Destination Cards Grid with Rich Dimensional Depth */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {filtered.map((dest) => {
            const isFavorite = favorites.includes(dest.id);
            const hasGallery = dest.gallery && dest.gallery.length > 0;

            return (
              <div
                key={dest.id}
                data-cursor="Khám phá"
                className="interactive-card bg-white dark:bg-gradient-to-b dark:from-[#111c18] dark:via-[#0e1714] dark:to-[#090f0d] rounded-3xl border border-stone-200/90 hover:border-emerald-600/60 dark:border-emerald-900/70 dark:hover:border-amber-400/80 overflow-hidden flex flex-col justify-between dark:hover:shadow-[0_25px_60px_rgba(6,78,59,0.4)] transition-all duration-400 group relative before:absolute before:top-0 before:left-0 before:right-0 before:h-1 before:bg-gradient-to-r before:from-emerald-700 before:via-amber-400 before:to-emerald-700 before:opacity-0 group-hover:before:opacity-100 before:transition-opacity before:duration-400"
              >
                <div>
                  {/* Card Visual Banner WITH REAL COVER PHOTO */}
                  <div className="relative aspect-[16/10] bg-stone-900 overflow-hidden flex flex-col justify-between text-white p-5 rounded-t-3xl">
                    <a
                      href={getDestinationHref(dest)}
                      onClick={(e) => {
                        e.preventDefault();
                        onSelectDestination(dest, 'overview');
                      }}
                      className="absolute inset-0 z-0 cursor-pointer"
                      aria-label={`Xem chi tiết ${dest.name}`}
                    >
                      {dest.coverImage ? (
                        <img
                          src={dest.coverImage}
                          alt={dest.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-108"
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = '/images/den-hung/cover.jpg';
                          }}
                        />
                      ) : (
                        <div
                          className={`w-full h-full bg-gradient-to-br ${dest.imagePlaceholder.colorGradient}`}
                        />
                      )}
                    </a>

                    {/* Multi-layered dark gradient vignette */}
                    <div className="absolute inset-0 bg-gradient-to-t from-stone-950 via-stone-950/25 to-stone-950/40 pointer-events-none group-hover:from-stone-950/90 transition-all duration-400" />

                    {/* Top kicker and bookmark button */}
                    <div className="relative z-10 flex items-center justify-between pointer-events-none">
                      <span className="px-3 py-1 rounded-xl bg-stone-950/85 backdrop-blur-md text-[11px] font-bold tracking-wider uppercase text-amber-300 border border-amber-400/40 shadow-sm">
                        {dest.kicker}
                      </span>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(dest.id);
                        }}
                        className={`pointer-events-auto interactive-btn p-2.5 rounded-full transition-all cursor-pointer ${
                          isFavorite
                            ? 'bg-amber-400 text-stone-950 shadow-md ring-2 ring-amber-300/80 scale-105'
                            : 'bg-stone-950/70 backdrop-blur-md text-stone-200 hover:bg-amber-400 hover:text-stone-950 hover:scale-105 border border-white/10'
                        }`}
                        title={isFavorite ? 'Bỏ lưu địa điểm' : 'Lưu địa điểm yêu thích'}
                        aria-label="Lưu yêu thích"
                      >
                        <Bookmark className="w-4 h-4 fill-current" />
                      </button>
                    </div>

                    {/* Bottom info on cover photo */}
                    <div className="relative z-10 flex items-end justify-between text-[11px] pointer-events-none">
                      <div className="text-white drop-shadow-sm">
                        <span className="text-sm mr-1.5">{dest.imagePlaceholder.symbol}</span>
                        <span className="text-stone-100 text-xs font-semibold">
                          {dest.imagePlaceholder.title}
                        </span>
                      </div>
                      {hasGallery && (
                        <a
                          href={getDestinationHref(dest, 'gallery')}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onSelectDestination(dest, 'gallery');
                          }}
                          className="pointer-events-auto px-2.5 py-1 rounded-full bg-stone-950/85 backdrop-blur-md text-amber-300 text-[11px] font-bold border border-amber-300/40 hover:bg-amber-400 hover:text-stone-950 transition-all cursor-pointer flex items-center gap-1.5 shadow-sm"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>{dest.gallery?.length} ảnh</span>
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Card Content Body */}
                  <div className="p-6">
                    {/* Clean Metadata (Zero-pill) */}
                    <div className="flex items-center gap-2 text-xs text-stone-600 dark:text-stone-400 mb-2 font-medium">
                      <span className="text-amber-700 dark:text-amber-400 font-bold">{dest.district}</span>
                      <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">·</span>
                      <span className="text-stone-800 dark:text-stone-300">{dest.categoryLabel}</span>
                    </div>

                    {/* Title */}
                    <h3 className="text-xl font-serif font-black text-stone-950 dark:text-stone-100 group-hover:text-emerald-900 dark:group-hover:text-amber-300 transition-colors tracking-tight">
                      <a
                        href={getDestinationHref(dest)}
                        onClick={(e) => {
                          e.preventDefault();
                          onSelectDestination(dest, 'overview');
                        }}
                        className="cursor-pointer hover:underline decoration-emerald-700/50 dark:decoration-amber-400/50 underline-offset-4"
                      >
                        {dest.name}
                      </a>
                    </h3>

                    {/* Short Description */}
                    <p className="mt-2 text-xs text-stone-700 dark:text-stone-300/90 leading-relaxed line-clamp-2">
                      {dest.shortDescription}
                    </p>

                    {/* Mini photo highlight strip showing actual uploaded images on every card */}
                    {hasGallery && (
                      <div className="mt-3.5 pt-3 border-t border-stone-200 dark:border-emerald-950/80">
                        <div className="flex items-center justify-between text-[11px] text-stone-600 dark:text-stone-400 mb-2">
                          <span className="font-bold text-amber-800 dark:text-amber-300">Góc cảnh sắc nổi bật:</span>
                          <a
                            href={getDestinationHref(dest, 'gallery')}
                            onClick={(e) => {
                              e.preventDefault();
                              onSelectDestination(dest, 'gallery');
                            }}
                            className="text-emerald-900 dark:text-white font-bold hover:text-amber-700 dark:hover:text-amber-300 hover:underline cursor-pointer flex items-center gap-1"
                          >
                            <span>Xem tất cả ({dest.gallery?.length})</span>
                            <ArrowRight className="w-3 h-3" />
                          </a>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {dest.gallery?.slice(0, 4).map((g, gIdx) => (
                            <a
                              key={g.id}
                              href={getDestinationHref(dest, 'gallery')}
                              onClick={(e) => {
                                e.preventDefault();
                                onSelectDestination(dest, 'gallery');
                              }}
                              className="group/thumb relative aspect-4/3 rounded-lg overflow-hidden bg-stone-100 dark:bg-[#060a08] border border-stone-200 dark:border-emerald-900/80 hover:border-amber-500 dark:hover:border-amber-400/80 transition-all cursor-pointer block"
                              title={g.title || g.tag}
                            >
                              {g.url ? (
                                <img
                                  src={g.url}
                                  alt={g.title || dest.name}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover group-hover/thumb:scale-110 transition-transform duration-300"
                                  onError={(e) => {
                                    e.currentTarget.onerror = null;
                                    e.currentTarget.src = dest.coverImage || '/images/den-hung/cover.jpg';
                                  }}
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-xs text-stone-600 dark:text-stone-300">
                                  {g.symbol || '📸'}
                                </div>
                              )}
                              {gIdx === 3 && (dest.gallery?.length || 0) > 4 && (
                                <div className="absolute inset-0 bg-stone-950/65 flex items-center justify-center text-[10px] font-bold text-amber-300">
                                  +{(dest.gallery?.length || 0) - 4}
                                </div>
                              )}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Action Footer with Layered Contrast */}
                <div className="px-6 pb-5 pt-3.5 border-t border-stone-200/90 dark:border-emerald-950/80 flex items-center justify-between gap-2 bg-stone-50 dark:bg-[#060a08]/90 rounded-b-3xl">
                  <div className="flex items-center gap-2">
                    <a
                      href={getDestinationHref(dest)}
                      onClick={(e) => {
                        e.preventDefault();
                        onSelectDestination(dest, 'overview');
                      }}
                      data-cursor="Chi tiết"
                      className="interactive-btn group/btn px-4 py-2 text-xs font-bold text-stone-950 bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 hover:from-amber-400 hover:to-amber-300 rounded-xl transition-all cursor-pointer inline-flex items-center gap-1.5 shadow-[0_4px_14px_rgba(245,158,11,0.28)] hover:shadow-amber-400/50 border border-amber-400 dark:border-amber-300"
                    >
                      <span>Xem chi tiết</span>
                      <ArrowRight className="w-3.5 h-3.5 text-stone-950 group-hover/btn:translate-x-1 transition-transform" />
                    </a>

                    {hasGallery && (
                      <a
                        href={getDestinationHref(dest, 'gallery')}
                        onClick={(e) => {
                          e.preventDefault();
                          onSelectDestination(dest, 'gallery');
                        }}
                        data-cursor="Xem ảnh"
                        className="interactive-btn px-3 py-2 text-xs font-bold text-emerald-950 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 dark:text-white dark:bg-emerald-950/80 dark:hover:bg-emerald-900 dark:border-emerald-700/60 rounded-xl transition-all cursor-pointer inline-flex items-center gap-1.5 shadow-2xs dark:hover:border-emerald-500"
                        title="Lướt xem ảnh cảnh đẹp"
                      >
                        <Camera className="w-3.5 h-3.5 text-emerald-800 dark:text-white" />
                        <span>Ảnh</span>
                      </a>
                    )}

                    {isAdmin && onEditDestination && (
                      <button
                        onClick={() => onEditDestination(dest)}
                        data-cursor="Sửa"
                        className="interactive-btn px-2.5 py-2 text-xs font-bold text-amber-950 bg-amber-400 hover:bg-amber-300 border border-amber-300 rounded-xl transition-all cursor-pointer inline-flex items-center gap-1 shadow-xs"
                        title="Chỉnh sửa di tích này (Admin)"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Sửa</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <a
                      href={getMapHref(dest.id)}
                      onClick={(e) => {
                        e.preventDefault();
                        if (onOpenMapAtDestination) {
                          onOpenMapAtDestination(dest.id);
                        } else {
                          onSelectDestination(dest, 'location');
                        }
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:text-amber-950 bg-white hover:bg-amber-50 border border-stone-300 hover:border-amber-400 dark:text-amber-300 dark:hover:text-amber-200 dark:bg-stone-900/90 dark:hover:bg-emerald-950 dark:border-emerald-800/70 dark:hover:border-amber-400/50 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                      title={`Định vị ${dest.name} trên Bản đồ số Phú Thọ`}
                    >
                      <MapPin className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      <span className="hidden sm:inline font-semibold">Bản đồ</span>
                    </a>
                    <a
                      href={currentUser ? dest.googleMapsUrl : '#'}
                      onClick={(e) => {
                        if (!currentUser) {
                          e.preventDefault();
                          onSelectDestination(dest, 'location');
                        }
                      }}
                      target={currentUser ? "_blank" : undefined}
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 text-xs font-medium text-stone-900 hover:text-emerald-900 bg-white hover:bg-stone-100 border border-stone-300 hover:border-stone-400 dark:text-stone-200 dark:hover:text-amber-300 dark:bg-stone-900/90 dark:hover:bg-stone-850 dark:border-stone-800 dark:hover:border-amber-400/40 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                      title={currentUser ? "Mở Google Maps" : "Đăng nhập để xem bản đồ chỉ đường"}
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-stone-600 dark:text-stone-400" />
                      <span className="hidden sm:inline font-semibold">Maps</span>
                    </a>
                    <a
                      href={currentUser ? dest.googleEarthUrl : '#'}
                      onClick={(e) => {
                        if (!currentUser) {
                          e.preventDefault();
                          onSelectDestination(dest, 'location');
                        }
                      }}
                      target={currentUser ? "_blank" : undefined}
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 border border-emerald-800 dark:bg-emerald-950/70 dark:hover:bg-emerald-900 dark:border-emerald-800/80 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                      title={currentUser ? "Xem 3D trên Google Earth" : "Đăng nhập để xem 3D Google Earth"}
                    >
                      <Globe className="w-3.5 h-3.5 text-white" />
                      <span className="hidden sm:inline font-semibold">3D</span>
                    </a>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 1-SCREEN SWIPEABLE PHOTO SHOWCASE SECTION FOR ALL DESTINATIONS */}
        {showcaseDest && showcaseDest.gallery && showcaseDest.gallery.length > 0 && (
          <div className="mt-16 bg-gradient-to-br from-stone-50 via-white to-emerald-50/70 dark:from-stone-900 dark:via-stone-950 dark:to-emerald-950 text-stone-950 dark:text-white border border-stone-200 dark:border-amber-400/35 rounded-3xl p-6 sm:p-9 shadow-xl dark:shadow-2xl relative overflow-hidden" id="den-hung-photo-showcase">
            {/* Ambient decorative lighting */}
            <div className="absolute top-0 right-0 w-96 h-96 bg-amber-300/15 dark:bg-amber-400/10 blur-[100px] pointer-events-none rounded-full" />
            <div className="absolute bottom-0 left-0 w-80 h-80 bg-emerald-300/15 dark:bg-emerald-500/10 blur-[120px] pointer-events-none rounded-full" />

            <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between mb-5 gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-400/15 dark:text-amber-300 text-xs font-bold mb-2.5 dark:border-amber-400/30 backdrop-blur-md">
                  <Camera className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  <span>Trải nghiệm ảnh 1 màn hình</span>
                </div>
                <h3 className="text-xl sm:text-2xl lg:text-3xl font-serif font-black text-stone-950 dark:text-white tracking-tight uppercase">
                  LƯỚT NGẮM CẢNH SẮC: {showcaseDest.name}
                </h3>
                <p className="text-xs sm:text-sm text-stone-700 dark:text-stone-300 mt-1.5 leading-relaxed max-w-2xl">
                  Chạm vuốt lướt ngón tay trên màn hình điện thoại hoặc dùng chuột kéo/bấm phím mũi tên để xem trọn bộ ảnh của từng địa điểm.
                </p>
              </div>

              <a
                href={getDestinationHref(showcaseDest, 'gallery')}
                onClick={(e) => {
                  e.preventDefault();
                  onSelectDestination(showcaseDest, 'gallery');
                }}
                className="interactive-btn px-4 py-2.5 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:from-amber-300 hover:to-amber-200 text-stone-950 rounded-xl text-xs font-black self-start sm:self-auto cursor-pointer shadow-md inline-flex items-center gap-2 transition-all border border-amber-400 dark:border-amber-300 shrink-0"
              >
                <span>Mở thư viện ảnh đầy đủ ({showcaseDest.gallery.length} ảnh)</span>
                <ArrowRight className="w-4 h-4 text-stone-950" />
              </a>
            </div>

            {/* Destination switcher for the 1-screen showcase */}
            {destinationsWithGallery.length > 1 && (
              <div className="relative z-10 flex items-center gap-2 overflow-x-auto pb-4 mb-2">
                {destinationsWithGallery.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setShowcaseDestId(d.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
                      showcaseDest.id === d.id
                        ? 'bg-emerald-900 text-amber-200 border-emerald-800 dark:bg-amber-400 dark:text-stone-950 dark:border-amber-300 shadow-sm'
                        : 'bg-white text-stone-800 border-stone-300 hover:bg-stone-100 hover:border-emerald-600/50 dark:bg-stone-900/80 dark:text-stone-300 dark:border-stone-700/80 dark:hover:text-white dark:hover:border-amber-400/50'
                    }`}
                  >
                    {d.name} ({d.gallery?.length || 0})
                  </button>
                ))}
              </div>
            )}

            {/* The 1-Screen Swipeable Slider */}
            <div className="relative z-10">
              <SwipeablePhotoShowcase
                images={showcaseDest.gallery}
                title={showcaseDest.name}
                subtitle="Lướt tay để di chuyển qua từng góc ảnh thực tế"
                onSelectImage={() => onSelectDestination(showcaseDest, 'gallery')}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
