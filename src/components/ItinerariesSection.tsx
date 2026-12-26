import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Clock,
  Calendar,
  Compass,
  MapPin,
  ExternalLink,
  Copy,
  Check,
  AlertCircle,
  Users,
  ChevronRight,
  Sparkles,
  BookMarked,
  BookOpen
} from 'lucide-react';
import { SuggestedItinerary, Destination } from '../types';
import { SUGGESTED_ITINERARIES } from '../data/itineraries';
import { MAGAZINE_ARTICLES_DATA } from '../data/magazineArticles';
import { AITravelPlanner } from './AITravelPlanner';
import {
  ItineraryPlannerMode,
  getArticleHref,
  getDestinationHref,
  getItineraryHref,
  getMapHref,
  getRelatedArticlesForDestination,
} from '../lib/internalLinks';

interface ItinerariesSectionProps {
  destinations: Destination[];
  currentUser?: User | null;
  plannerMode?: ItineraryPlannerMode;
  onChangePlannerMode?: (mode: ItineraryPlannerMode) => void;
  focusedItineraryId?: string;
  onChangeFocusedItinerary?: (id: string) => void;
  onSelectDestination: (dest: Destination) => void;
  onOpenMapAtDestination?: (destId?: string) => void;
  onOpenArticle?: (slug: string) => void;
  onShowToast: (message: string, type?: 'success' | 'info' | 'error') => void;
  onOpenAuth?: () => void;
  initialPrompt?: string | null;
}

export const ItinerariesSection: React.FC<ItinerariesSectionProps> = ({
  destinations,
  currentUser = null,
  plannerMode: controlledMode,
  onChangePlannerMode,
  focusedItineraryId,
  onChangeFocusedItinerary,
  onSelectDestination,
  onOpenMapAtDestination,
  onOpenArticle,
  onShowToast,
  onOpenAuth = () => {},
  initialPrompt = null,
}) => {
  const [localPlannerMode, setLocalPlannerMode] = useState<ItineraryPlannerMode>('ai');
  const plannerMode = controlledMode !== undefined ? controlledMode : localPlannerMode;

  const handleSetPlannerMode = (mode: ItineraryPlannerMode) => {
    setLocalPlannerMode(mode);
    if (onChangePlannerMode) onChangePlannerMode(mode);
  };

  const [activeDuration, setActiveDuration] = useState<string>('all');
  const [activeTheme, setActiveTheme] = useState<string>('all');
  const [expandedItineraryId, setExpandedItineraryId] = useState<string>(
    focusedItineraryId || SUGGESTED_ITINERARIES[0].id
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  React.useEffect(() => {
    if (focusedItineraryId) {
      setExpandedItineraryId(focusedItineraryId);
    }
  }, [focusedItineraryId]);

  const filteredItineraries = SUGGESTED_ITINERARIES.filter((it) => {
    if (activeDuration !== 'all' && it.duration !== activeDuration) return false;
    if (activeTheme !== 'all' && it.theme !== activeTheme) return false;
    return true;
  });

  const getDestinationById = (id: string): Destination | undefined => {
    return destinations.find((d) => d.id === id);
  };

  const handleCopyItinerary = (itinerary: SuggestedItinerary) => {
    const textPlan = `HÀNH TRÌNH: ${itinerary.title}\nThời lượng: ${itinerary.durationLabel}\nPhù hợp: ${itinerary.suitableFor}\n\n` +
      itinerary.stops
        .map((s) => {
          const dest = getDestinationById(s.destinationId);
          return `Chặng ${s.order} (${s.timeEstimate}): ${dest?.name || s.destinationId}\n- Hoạt động: ${s.activityTitle}\n- Di chuyển: ${s.recommendedTransport}\n- Vị trí Maps: ${dest?.googleMapsUrl || ''}\n`;
        })
        .join('\n') +
      `\nLưu ý: ${itinerary.advisoryNote}\n(Nguồn: PHÚ THỌ TRAVEL)`;

    navigator.clipboard.writeText(textPlan).then(() => {
      setCopiedId(itinerary.id);
      setTimeout(() => setCopiedId(null), 2500);
      onShowToast(`Đã sao chép lịch trình "${itinerary.title}"`, 'success');
    });
  };

  return (
    <section id="itineraries" className="min-h-screen bg-[#f8f9f7] dark:bg-transparent pb-16 transition-colors duration-200">
      {/* Top Planner Mode Navigation Bar */}
      <div className="bg-white/95 dark:bg-[#09120e]/95 backdrop-blur-md border-b border-stone-200 dark:border-emerald-950/90 sticky top-28 z-20 shadow-2xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <a
              href={getItineraryHref({ mode: 'ai' })}
              onClick={(e) => {
                e.preventDefault();
                handleSetPlannerMode('ai');
              }}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                plannerMode === 'ai'
                  ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:to-emerald-950 dark:text-amber-300 shadow-sm ring-1 ring-emerald-800'
                  : 'bg-stone-100 text-stone-800 hover:text-stone-950 hover:bg-stone-200 border border-stone-200 dark:bg-stone-900/90 dark:text-stone-300 dark:hover:text-white dark:hover:bg-stone-800 dark:border-stone-800'
              }`}
            >
              <Sparkles className="w-4 h-4 text-amber-300 animate-pulse" />
              <span>AI KIẾN TẠO HÀNH TRÌNH (Tự Động)</span>
              <span className="hidden sm:inline text-[10px] bg-amber-400 text-stone-950 px-1.5 py-0.2 rounded-full font-extrabold uppercase">
                Mới
              </span>
            </a>

            <a
              href={getItineraryHref({ mode: 'curated', itineraryId: expandedItineraryId || undefined })}
              onClick={(e) => {
                e.preventDefault();
                handleSetPlannerMode('curated');
              }}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                plannerMode === 'curated'
                  ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:to-emerald-950 dark:text-white shadow-sm ring-1 ring-emerald-800'
                  : 'bg-stone-100 text-stone-800 hover:text-stone-950 hover:bg-stone-200 border border-stone-200 dark:bg-stone-900/90 dark:text-stone-300 dark:hover:text-white dark:hover:bg-stone-800 dark:border-stone-800'
              }`}
            >
              <BookMarked className="w-4 h-4" />
              <span>Lịch trình mẫu tham khảo</span>
            </a>
          </div>

          <div className="text-xs text-stone-600 dark:text-stone-400 hidden md:block">
            {plannerMode === 'ai'
              ? 'Tùy chỉnh riêng cho gia đình, nhóm bạn & người cao tuổi'
              : `${SUGGESTED_ITINERARIES.length} Lịch trình mẫu định sẵn`}
          </div>
        </div>
      </div>

      {/* Main Mode View */}
      {plannerMode === 'ai' ? (
        <AITravelPlanner
          destinations={destinations}
          currentUser={currentUser}
          onSelectDestination={onSelectDestination}
          onOpenMapAtDestination={onOpenMapAtDestination}
          onOpenArticle={onOpenArticle}
          onShowToast={onShowToast}
          onOpenAuth={onOpenAuth}
          initialPrompt={initialPrompt}
        />
      ) : (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 text-stone-950 dark:text-stone-100">
          {/* Header */}
          <div className="max-w-3xl mb-10">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-400 uppercase tracking-wider mb-2">
              <span>Kế hoạch hành trình</span>
              <span aria-hidden="true">·</span>
              <span>Lịch trình mẫu tham khảo</span>
            </div>
            <h2 className="text-3xl sm:text-4xl font-serif font-black text-stone-950 dark:text-transparent dark:bg-clip-text dark:bg-gradient-to-r dark:from-amber-100 dark:via-amber-200 dark:to-amber-400 tracking-tight">
              LỊCH TRÌNH KHÁM PHÁ GỢI Ý
            </h2>
            <p className="mt-3 text-base text-stone-700 dark:text-stone-300 leading-relaxed">
              Các cung đường được thiết kế hợp lý theo cung đường di chuyển thực tế từ Hà Nội và trung tâm Việt Trì, tối ưu thời gian và phù hợp cho từng mục đích chuyến đi.
            </p>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2 mb-8 p-3.5 bg-white dark:bg-[#0b1612]/95 rounded-2xl border border-stone-200 dark:border-emerald-900/80 shadow-sm dark:shadow-2xl">
            <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 mr-2">Thời lượng:</span>
            {[
              { id: 'all', label: 'Tất cả' },
              { id: '1_day', label: '1 Ngày' },
              { id: '2_days_1_night', label: '2 Ngày 1 Đêm' },
            ].map((dur) => (
              <button
                key={dur.id}
                onClick={() => setActiveDuration(dur.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                  activeDuration === dur.id
                    ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:to-emerald-950 dark:text-amber-300 border border-emerald-800 dark:border-amber-400/50 shadow-xs font-bold'
                    : 'bg-stone-100 text-stone-800 hover:text-stone-950 hover:bg-stone-200 border border-stone-200 dark:bg-[#060a08] dark:text-stone-300 dark:hover:text-white dark:border-emerald-900/60'
                }`}
              >
                {dur.label}
              </button>
            ))}

            <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 ml-4 mr-2">Chủ đề:</span>
            {[
              { id: 'all', label: 'Tất cả' },
              { id: 'culture', label: 'Lịch sử & Tâm linh' },
              { id: 'nature', label: 'Thiên nhiên sinh thái' },
              { id: 'wellness', label: 'Nghỉ dưỡng' },
            ].map((th) => (
              <button
                key={th.id}
                onClick={() => setActiveTheme(th.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                  activeTheme === th.id
                    ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:to-emerald-950 dark:text-amber-300 border border-emerald-800 dark:border-amber-400/50 shadow-xs font-bold'
                    : 'bg-stone-100 text-stone-800 hover:text-stone-950 hover:bg-stone-200 border border-stone-200 dark:bg-[#060a08] dark:text-stone-300 dark:hover:text-white dark:border-emerald-900/60'
                }`}
              >
                {th.label}
              </button>
            ))}
          </div>

          {/* Itinerary Cards */}
          <div className="space-y-6">
            {filteredItineraries.map((itinerary) => {
              const isExpanded = expandedItineraryId === itinerary.id;

              return (
                <div
                  key={itinerary.id}
                  className="bg-white dark:bg-gradient-to-b dark:from-[#111d18] dark:via-[#0d1713] dark:to-[#090f0d] rounded-2xl border border-stone-200 dark:border-emerald-900/70 overflow-hidden shadow-md dark:shadow-2xl hover:border-emerald-600/50 dark:hover:border-amber-400/60 transition-all text-stone-950 dark:text-stone-100"
                >
                  {/* Header Summary Bar */}
                  <div
                    className="p-6 cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-4 bg-stone-50 dark:bg-[#060a08]/85 border-b border-stone-100 dark:border-transparent"
                    onClick={() => {
                      const nextId = isExpanded ? '' : itinerary.id;
                      setExpandedItineraryId(nextId);
                      if (onChangeFocusedItinerary && nextId) {
                        onChangeFocusedItinerary(nextId);
                      }
                    }}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-xs text-stone-600 dark:text-stone-400 font-medium">
                        <span className="text-amber-800 dark:text-amber-400 font-bold">{itinerary.durationLabel}</span>
                        <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">·</span>
                        <span>{itinerary.themeLabel}</span>
                        <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">·</span>
                        <span className="text-stone-800 dark:text-stone-300">{itinerary.suitableFor}</span>
                      </div>

                      <h3 className="text-xl font-serif font-black text-stone-950 dark:text-stone-100">
                        {itinerary.title}
                      </h3>
                      <p className="text-xs text-stone-700 dark:text-stone-300 line-clamp-1">{itinerary.tagline}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyItinerary(itinerary);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold text-stone-900 bg-white hover:bg-stone-100 border border-stone-300 dark:text-stone-200 dark:bg-stone-900 dark:hover:bg-stone-800 dark:border-stone-700 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        {copiedId === itinerary.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Đã sao chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Sao chép lịch trình</span>
                          </>
                        )}
                      </button>

                      <button
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-900 hover:bg-emerald-800 border border-emerald-800 dark:bg-emerald-900/80 dark:hover:bg-emerald-800 dark:border-emerald-700/60 rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <span>{isExpanded ? 'Thu gọn' : 'Chi tiết các chặng'}</span>
                        <ChevronRight
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            isExpanded ? 'rotate-90' : ''
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Details: Timeline of Stops */}
                  {isExpanded && (
                    <div className="p-6 border-t border-stone-200 space-y-6 animate-in slide-in-from-top-1">
                      <p className="text-xs text-stone-700 leading-relaxed bg-stone-50 p-4 rounded-xl border border-stone-200">
                        {itinerary.overview}
                      </p>

                      {/* Timeline stops */}
                      <div className="space-y-6 relative before:absolute before:inset-0 before:left-3.5 before:w-0.5 before:bg-stone-200">
                        {itinerary.stops.map((stop) => {
                          const dest = getDestinationById(stop.destinationId);

                          return (
                            <div key={stop.order} className="relative flex items-start gap-4">
                              {/* Step Badge */}
                              <div className="w-7 h-7 rounded-full bg-emerald-900 text-white font-bold text-xs flex items-center justify-center shrink-0 z-10 shadow-xs">
                                {stop.order}
                              </div>

                              {/* Step Content */}
                              <div className="flex-1 bg-white p-4 rounded-xl border border-stone-200 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
                                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                                    <span>{stop.timeEstimate}</span>
                                  </div>

                                  {dest && (
                                    <a
                                      href={getDestinationHref(dest)}
                                      onClick={(e) => {
                                        e.preventDefault();
                                        onSelectDestination(dest);
                                      }}
                                      className="text-xs font-bold text-stone-900 hover:text-amber-600 hover:underline flex items-center gap-1 cursor-pointer"
                                    >
                                      <MapPin className="w-3.5 h-3.5 text-amber-600" />
                                      <span>{dest.name}</span>
                                      <span>→</span>
                                    </a>
                                  )}
                                </div>

                                <h4 className="text-sm font-semibold text-stone-900">
                                  {stop.activityTitle}
                                </h4>

                                <p className="text-xs text-stone-600 leading-relaxed">
                                  {stop.description}
                                </p>

                                <div className="pt-2 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
                                  <div>
                                    <span className="font-medium text-stone-700">Di chuyển: </span>
                                    {stop.recommendedTransport}
                                  </div>

                                  {dest && (
                                    <div className="flex flex-wrap items-center gap-3">
                                      {onOpenMapAtDestination && (
                                        <a
                                          href={getMapHref(dest.id)}
                                          onClick={(e) => {
                                            e.preventDefault();
                                            onOpenMapAtDestination(dest.id);
                                          }}
                                          className="text-emerald-800 hover:text-emerald-950 hover:underline inline-flex items-center gap-1 font-semibold cursor-pointer"
                                        >
                                          <Compass className="w-3 h-3" />
                                          <span>Định vị Bản đồ số</span>
                                        </a>
                                      )}
                                      {onOpenArticle &&
                                        getRelatedArticlesForDestination(dest.id, MAGAZINE_ARTICLES_DATA, 1).map((art) => (
                                          <a
                                            key={art.id}
                                            href={getArticleHref(art)}
                                            onClick={(e) => {
                                              e.preventDefault();
                                              onOpenArticle(art.slug);
                                            }}
                                            className="text-amber-700 hover:text-amber-900 hover:underline inline-flex items-center gap-1 font-semibold cursor-pointer"
                                          >
                                            <BookOpen className="w-3 h-3" />
                                            <span>Cẩm nang chuẩn bị</span>
                                          </a>
                                        ))}
                                      <a
                                        href={dest.googleMapsUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-stone-700 hover:text-stone-950 hover:underline inline-flex items-center gap-1 font-semibold"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                        <span>Google Maps</span>
                                      </a>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Advisory & Pace Note */}
                      <div className="p-4 bg-amber-50/70 border border-amber-200/80 rounded-xl text-xs space-y-1">
                        <div className="font-semibold text-amber-900 flex items-center gap-1.5">
                          <AlertCircle className="w-4 h-4 text-amber-700" />
                          <span>Lưu ý quan trọng cho hành trình:</span>
                        </div>
                        <p className="text-stone-700 leading-relaxed">{itinerary.advisoryNote}</p>
                        <div className="text-stone-500 pt-1">
                          <strong>Cường độ di chuyển:</strong> {itinerary.estimatedPacing}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
