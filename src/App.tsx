import React, { useState, useEffect } from 'react';
import type { User } from 'firebase/auth';
import {
  auth,
  subscribeToAuth,
  bootstrapSyncUsersToFirebase,
  subscribeToFavorites,
  saveFavoriteToCloud,
  removeFavoriteFromCloud,
  isUserAdmin,
  subscribeToDestinations,
  saveDestinationToCloud,
  deleteDestinationFromCloud,
  subscribeToAnnouncement,
  getInitialUISettings,
  subscribeToUISettings,
  DEFAULT_UI_SETTINGS,
  syncUserProfile,
  healAndMergeDestinations,
  getCachedDestinations,
  getCachedAnnouncement,
  clearLegacyGeminiClientStorage
} from './lib/firebase';
import { Navbar, MainTabType } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { InteractiveDigitalMap } from './components/InteractiveDigitalMap';
import { DestinationsCatalog } from './components/DestinationsCatalog';
import { ItinerariesSection } from './components/ItinerariesSection';
import { GuideAndProjectSection } from './components/GuideAndProjectSection';
import { Footer } from './components/Footer';
import { DestinationDetailModal } from './components/DestinationDetailModal';
import { FavoritesDrawer } from './components/FavoritesDrawer';
import { AuthModal } from './components/AuthModal';
import { ToastContainer, ToastMessage } from './components/Toast';
import { AnnouncementBanner } from './components/AnnouncementBanner';
import { AdminDashboardModal } from './components/AdminDashboardModal';
import { DestinationEditModal } from './components/DestinationEditModal';
import { LoginLockGate } from './components/LoginLockGate';

import { DESTINATIONS_DATA } from './data/destinations';
import { MAGAZINE_ARTICLES_DATA } from './data/magazineArticles';
import { Destination, AppAnnouncement, AppUISettings } from './types';
import type { ArticleCategory, MagazineArticle } from './types/magazine';
import { Compass, MapPin, Calendar, BookOpen, Shield, Sparkles, ExternalLink, Lock } from 'lucide-react';
import {
  DestinationModalTab,
  GuideMainView,
  ItineraryPlannerMode,
  ParsedInternalRoute,
  findArticleByKey,
  findDestinationByKey,
  getCategoryHref,
  getDestinationHref,
  getGuideHref,
  getHomeHref,
  getItineraryHref,
  getMapHref,
  getArticleHref,
  parseInternalHash,
} from './lib/internalLinks';
import { syncFaviconWithLogo } from './lib/favicon';

export default function App() {
  const [destinations, setDestinations] = useState<Destination[]>(() => getCachedDestinations());
  const [selectedDestination, setSelectedDestination] = useState<Destination | null>(null);
  const [modalInitialTab, setModalInitialTab] = useState<DestinationModalTab>('overview');
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<MainTabType>('destinations');
  const [catalogCategory, setCatalogCategory] = useState<string>('all');
  const [focusedMapDestId, setFocusedMapDestId] = useState<string | undefined>(undefined);
  const [itineraryPlannerMode, setItineraryPlannerMode] = useState<ItineraryPlannerMode>('ai');
  const [focusedItineraryId, setFocusedItineraryId] = useState<string | undefined>(undefined);
  const [guideView, setGuideView] = useState<GuideMainView>('articles');
  const [guideCategory, setGuideCategory] = useState<ArticleCategory>('all');
  const [selectedArticleSlug, setSelectedArticleSlug] = useState<string | null>(null);
  const [pendingRoute, setPendingRoute] = useState<ParsedInternalRoute | null>(null);
  const [plannerInitialPrompt, setPlannerInitialPrompt] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [authNoticeMessage, setAuthNoticeMessage] = useState<string | null>(null);
  const initialHashAppliedRef = React.useRef(false);
  const isApplyingHashRef = React.useRef(false);

  // Admin, System & UI Appearance state
  const [isAdminDashboardOpen, setIsAdminDashboardOpen] = useState(false);
  const [editingDestination, setEditingDestination] = useState<Destination | null | 'new'>(null);
  const [announcement, setAnnouncement] = useState<AppAnnouncement | null>(() => getCachedAnnouncement());
  const [uiSettings, setUiSettings] = useState<AppUISettings>(() => getInitialUISettings());
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('phutho_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('phutho_theme', theme);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const isAdmin = isUserAdmin(currentUser?.email);

  // Track Auth state (Firebase & Resilient Cloud Session) & notify Admin
  useEffect(() => {
    const unsubscribe = subscribeToAuth((user) => {
      setCurrentUser(user);
      setAuthLoading(false);
      if (user) {
        // Sync full profile directly to Firestore 'users' collection
        syncUserProfile(user).catch((e) => console.warn('Sync profile error:', e));
        if (isUserAdmin(user.email)) {
          addToast(
            `Chào mừng Quản trị viên ${user.displayName || user.email}! Bạn có toàn quyền quản trị và chỉnh sửa hệ thống.`,
            'success'
          );
        } else {
          addToast(`Chào mừng ${user.displayName || user.email}!`, 'success');
        }
      }
    });

    // Proactively sync registered and admin accounts into Firebase Firestore
    bootstrapSyncUsersToFirebase().catch((e) => console.warn('Bootstrap sync notice:', e));

    return () => unsubscribe();
  }, []);

  // Subscribe to real-time destinations, announcements & UI settings from Cloud Firestore
  useEffect(() => {
    const unsubDests = subscribeToDestinations(
      (cloudDests) => {
        if (cloudDests && cloudDests.length > 0) {
          setDestinations(healAndMergeDestinations(cloudDests));
        }
      },
      (err) => {
        console.warn('Destinations Firestore sync notice:', err);
      }
    );

    const unsubAnn = subscribeToAnnouncement(
      (ann) => {
        setAnnouncement(ann);
      },
      (err) => {
        console.warn('Announcement sync notice:', err);
      }
    );

    const unsubUi = subscribeToUISettings(
      (settings) => {
        setUiSettings(settings);
      },
      (err) => {
        console.warn('UI Settings sync notice:', err);
      }
    );

    // Remove any legacy API key entries from browser storage for security
    clearLegacyGeminiClientStorage();

    return () => {
      unsubDests();
      unsubAnn();
      unsubUi();
    };
  }, []);

  // Synchronize browser tab icon (favicon) with active website logo
  useEffect(() => {
    return syncFaviconWithLogo(uiSettings?.logoUrl);
  }, [uiSettings?.logoUrl]);

  const applyParsedRoute = (
    parsed: ParsedInternalRoute,
    options?: { allowLockedPrompt?: boolean; availableDestinations?: Destination[] }
  ) => {
    const destList = options?.availableDestinations || destinations;
    const needsAuth =
      parsed.tab !== 'destinations' || Boolean(parsed.destinationKey);

    if (!currentUser && needsAuth) {
      setPendingRoute(parsed);
      if (options?.allowLockedPrompt) {
        const lockLabel = parsed.destinationKey
          ? 'Xem chi tiết điểm đến'
          : parsed.tab === 'map'
          ? 'Bản đồ số & Chỉ đường GPS'
          : parsed.tab === 'itineraries'
          ? 'AI Kiến tạo Lịch trình'
          : 'Cẩm nang & Dự án du lịch';
        setAuthNoticeMessage(
          `Tính năng "${lockLabel}" đã bị khóa. Vui lòng đăng nhập để truy cập liên kết này.`
        );
        addToast(`🔒 Vui lòng đăng nhập để mở "${lockLabel}".`, 'error');
        setIsAuthModalOpen(true);
      }
      return;
    }

    isApplyingHashRef.current = true;
    try {
      if (parsed.tab === 'destinations') {
        setActiveTab('destinations');
        setCatalogCategory(parsed.category || 'all');
        setSelectedArticleSlug(null);

        if (parsed.destinationKey) {
          const matched = findDestinationByKey(destList, parsed.destinationKey);
          if (matched) {
            setSelectedDestination(matched);
            setModalInitialTab(parsed.destinationTab || 'overview');
          } else {
            setSelectedDestination(null);
          }
        } else {
          setSelectedDestination(null);
        }
      } else if (parsed.tab === 'map') {
        setSelectedDestination(null);
        setSelectedArticleSlug(null);
        setActiveTab('map');
        if (parsed.mapDestKey) {
          const matched = findDestinationByKey(destList, parsed.mapDestKey);
          setFocusedMapDestId(matched?.id || parsed.mapDestKey);
        }
      } else if (parsed.tab === 'itineraries') {
        setSelectedDestination(null);
        setSelectedArticleSlug(null);
        setActiveTab('itineraries');
        setItineraryPlannerMode(parsed.itineraryMode || 'ai');
        if (parsed.itineraryId) {
          setFocusedItineraryId(parsed.itineraryId);
        }
      } else if (parsed.tab === 'guide') {
        setSelectedDestination(null);
        setActiveTab('guide');
        if (parsed.articleKey) {
          const matchedArt = findArticleByKey(MAGAZINE_ARTICLES_DATA, parsed.articleKey);
          setGuideView('articles');
          setSelectedArticleSlug(matchedArt ? matchedArt.slug : null);
        } else {
          setSelectedArticleSlug(null);
          setGuideView(parsed.guideView || 'articles');
          if (parsed.guideCategory) {
            setGuideCategory(parsed.guideCategory);
          }
        }
      }
    } finally {
      setTimeout(() => {
        isApplyingHashRef.current = false;
      }, 0);
    }
  };

  // Initial deep-link parse once auth finishes settling
  useEffect(() => {
    if (authLoading || initialHashAppliedRef.current) return;
    initialHashAppliedRef.current = true;
    const parsed = parseInternalHash(window.location.hash);
    if (parsed.isExplicit) {
      applyParsedRoute(parsed, { allowLockedPrompt: false });
    }
  }, [authLoading]);

  // Complete queued pending route automatically after user logs in
  useEffect(() => {
    if (currentUser && pendingRoute) {
      const next = pendingRoute;
      setPendingRoute(null);
      setIsAuthModalOpen(false);
      setAuthNoticeMessage(null);
      applyParsedRoute(next, { allowLockedPrompt: false });
    }
  }, [currentUser, pendingRoute]);

  // Browser Back / Forward hash navigation
  useEffect(() => {
    const onHashChange = () => {
      if (isApplyingHashRef.current) return;
      const parsed = parseInternalHash(window.location.hash);
      applyParsedRoute(parsed, { allowLockedPrompt: true });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [currentUser, destinations]);

  // Sync canonical hash URL & document title whenever active route state changes
  useEffect(() => {
    if (authLoading || !initialHashAppliedRef.current || isApplyingHashRef.current) return;
    const activeDest = selectedDestination
      ? destinations.find((d) => d.id === selectedDestination.id) || selectedDestination
      : null;

    let targetHash = getHomeHref();
    let targetTitle = 'PHÚ THỌ TRAVEL | Khám Phá Du Lịch Đất Tổ';

    if (activeDest && currentUser) {
      targetHash = getDestinationHref(activeDest, modalInitialTab);
      targetTitle = `${activeDest.name} | PHÚ THỌ TRAVEL`;
    } else if (activeTab === 'guide' && currentUser) {
      if (selectedArticleSlug) {
        const art = findArticleByKey(MAGAZINE_ARTICLES_DATA, selectedArticleSlug);
        targetHash = art ? getArticleHref(art) : getGuideHref(guideView, guideCategory);
        if (art) {
          targetTitle = `${art.title} | Cẩm nang PHÚ THỌ TRAVEL`;
        }
      } else {
        targetHash = getGuideHref(guideView, guideCategory);
        targetTitle =
          guideView === 'projects'
            ? 'Dự án & Sáng kiến KHKT | PHÚ THỌ TRAVEL'
            : guideView === 'bookmarks'
            ? 'Bài viết đã lưu | PHÚ THỌ TRAVEL'
            : 'Cẩm nang Du lịch Phú Thọ | PHÚ THỌ TRAVEL';
      }
    } else if (activeTab === 'map' && currentUser) {
      targetHash = getMapHref(focusedMapDestId);
      targetTitle = 'Bản đồ số Du lịch Phú Thọ | PHÚ THỌ TRAVEL';
    } else if (activeTab === 'itineraries' && currentUser) {
      targetHash = getItineraryHref({
        mode: itineraryPlannerMode,
        itineraryId: itineraryPlannerMode === 'curated' ? focusedItineraryId : undefined,
      });
      targetTitle =
        itineraryPlannerMode === 'curated'
          ? 'Lịch trình mẫu Phú Thọ | PHÚ THỌ TRAVEL'
          : 'AI Kiến tạo Lịch trình Phú Thọ | PHÚ THỌ TRAVEL';
    } else {
      targetHash = getCategoryHref(catalogCategory);
    }

    document.title = targetTitle;
    if (window.location.hash !== targetHash) {
      try {
        window.history.pushState(null, '', targetHash);
      } catch {
        window.location.hash = targetHash;
      }
    }
  }, [
    authLoading,
    currentUser,
    activeTab,
    catalogCategory,
    selectedDestination,
    modalInitialTab,
    focusedMapDestId,
    itineraryPlannerMode,
    focusedItineraryId,
    guideView,
    guideCategory,
    selectedArticleSlug,
    destinations,
  ]);

  const handleOpenDestination = (
    dest: Destination,
    tab: DestinationModalTab = 'overview'
  ) => {
    if (!currentUser) {
      const tabLabels: Record<string, string> = {
        overview: 'Xem chi tiết',
        gallery: 'Bộ sưu tập ảnh',
        location: 'Bản đồ định vị & Chỉ đường',
        activities: 'Trải nghiệm & Hoạt động',
      };
      const label = tabLabels[tab] || 'Xem chi tiết điểm đến';
      setPendingRoute({
        tab: 'destinations',
        destinationKey: dest.slug || dest.id,
        destinationTab: tab,
        isExplicit: true,
      });
      setAuthNoticeMessage(`Tính năng "${label}" của "${dest.name}" đã bị khóa. Vui lòng đăng nhập để mở khóa xem đầy đủ thông tin.`);
      addToast(`🔒 Tính năng "${label}" đã bị khóa! Vui lòng đăng nhập để tiếp tục.`, 'error');
      setIsAuthModalOpen(true);
      return;
    }
    setSelectedArticleSlug(null);
    setSelectedDestination(dest);
    setModalInitialTab(tab);
  };

  const handleOpenMapAtDestination = (destId?: string) => {
    if (!currentUser) {
      setPendingRoute({
        tab: 'map',
        mapDestKey: destId,
        isExplicit: true,
      });
      setAuthNoticeMessage('Tính năng "Bản đồ số & Chỉ đường GPS" đã bị khóa. Vui lòng đăng nhập để mở khóa sử dụng.');
      addToast('🔒 Tính năng "Bản đồ số & Chỉ đường GPS" đã bị khóa! Vui lòng đăng nhập để sử dụng.', 'error');
      setIsAuthModalOpen(true);
      return;
    }
    setSelectedDestination(null);
    setSelectedArticleSlug(null);
    if (destId) setFocusedMapDestId(destId);
    setActiveTab('map');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenItinerary = (options?: {
    mode?: ItineraryPlannerMode;
    itineraryId?: string;
    prompt?: string;
  }) => {
    if (!currentUser) {
      setPendingRoute({
        tab: 'itineraries',
        itineraryMode: options?.mode || 'ai',
        itineraryId: options?.itineraryId,
        isExplicit: true,
      });
      setAuthNoticeMessage('Tính năng "AI Kiến tạo Lịch trình" đã bị khóa. Vui lòng đăng nhập để mở khóa sử dụng.');
      addToast('🔒 Tính năng "AI Kiến tạo Lịch trình" đã bị khóa! Vui lòng đăng nhập để sử dụng.', 'error');
      setIsAuthModalOpen(true);
      return;
    }
    setSelectedDestination(null);
    setSelectedArticleSlug(null);
    if (options?.prompt) setPlannerInitialPrompt(options.prompt);
    setItineraryPlannerMode(options?.mode || 'ai');
    if (options?.itineraryId) setFocusedItineraryId(options.itineraryId);
    setActiveTab('itineraries');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenGuide = (view: GuideMainView = 'articles', category: ArticleCategory = 'all') => {
    if (!currentUser) {
      setPendingRoute({
        tab: 'guide',
        guideView: view,
        guideCategory: category,
        isExplicit: true,
      });
      setAuthNoticeMessage('Tính năng "Cẩm nang & Dự án du lịch" đã bị khóa. Vui lòng đăng nhập để mở khóa sử dụng.');
      addToast('🔒 Tính năng "Cẩm nang & Dự án du lịch" đã bị khóa! Vui lòng đăng nhập để sử dụng.', 'error');
      setIsAuthModalOpen(true);
      return;
    }
    setSelectedDestination(null);
    setSelectedArticleSlug(null);
    setGuideView(view);
    setGuideCategory(category);
    setActiveTab('guide');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenArticle = (articleOrSlug: MagazineArticle | string) => {
    const slug = typeof articleOrSlug === 'string' ? articleOrSlug : articleOrSlug.slug || articleOrSlug.id;
    if (!currentUser) {
      setPendingRoute({
        tab: 'guide',
        guideView: 'articles',
        articleKey: slug,
        isExplicit: true,
      });
      setAuthNoticeMessage('Tính năng "Cẩm nang & Dự án du lịch" đã bị khóa. Vui lòng đăng nhập để mở khóa đọc bài viết.');
      addToast('🔒 Vui lòng đăng nhập để đọc toàn văn bài viết cẩm nang.', 'error');
      setIsAuthModalOpen(true);
      return;
    }
    setSelectedDestination(null);
    setGuideView('articles');
    setActiveTab('guide');
    setSelectedArticleSlug(slug);
  };

  const handleSelectCatalogCategory = (catId: string) => {
    setSelectedDestination(null);
    setSelectedArticleSlug(null);
    setActiveTab('destinations');
    setCatalogCategory(catId || 'all');
  };

  // Load favorites from localStorage (default is empty [])
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('phutho_travel_favorites');
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      // Clean up legacy hardcoded default locations
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        parsed.includes('den-hung') &&
        parsed.includes('doi-che-long-coc')
      ) {
        localStorage.removeItem('phutho_travel_favorites');
        return [];
      }
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  // Real-time Firestore sync when user is authenticated
  useEffect(() => {
    if (!currentUser) return;

    // Upload existing local favorites to cloud only if user has saved items
    if (favorites.length > 0) {
      favorites.forEach((favId) => {
        const dest = destinations.find((d) => d.id === favId);
        saveFavoriteToCloud(currentUser.uid, favId, dest?.name || favId).catch(() => {});
      });
    }

    // Listen to real-time changes from Firestore
    const unsubscribeFavs = subscribeToFavorites(
      currentUser.uid,
      (cloudFavs) => {
        if (cloudFavs && cloudFavs.length > 0) {
          setFavorites((prev) => {
            const merged = Array.from(new Set([...prev, ...cloudFavs]));
            return merged;
          });
        }
      },
      (err) => {
        console.warn('Firestore real-time sync warning:', err);
      }
    );

    return () => unsubscribeFavs();
  }, [currentUser]);

  // Save favorites to localStorage whenever updated
  useEffect(() => {
    try {
      localStorage.setItem('phutho_travel_favorites', JSON.stringify(favorites));
    } catch {
      // localStorage error fallback
    }
  }, [favorites]);

  const addToast = (message: string, type: 'success' | 'info' | 'error' = 'success') => {
    const id = Date.now().toString() + Math.random().toString(36).substring(2, 5);
    setToasts((prev) => [...prev, { id, message, type }]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  };

  const handleDismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const handleToggleFavorite = (id: string) => {
    if (!currentUser) {
      setAuthNoticeMessage('Tính năng Lưu điểm đến yêu thích đã bị khóa. Vui lòng đăng nhập để lưu trữ và đồng bộ đám mây.');
      addToast('🔒 Tính năng Lưu điểm đến yêu thích đã bị khóa! Vui lòng đăng nhập để lưu trữ.', 'error');
      setIsAuthModalOpen(true);
      return;
    }
    setFavorites((prev) => {
      const exists = prev.includes(id);
      const dest = destinations.find((d) => d.id === id);
      if (exists) {
        removeFavoriteFromCloud(currentUser.uid, id).catch(console.error);
        addToast(`Đã bỏ "${dest?.name || id}" khỏi danh sách yêu thích`, 'info');
        return prev.filter((item) => item !== id);
      } else {
        saveFavoriteToCloud(currentUser.uid, id, dest?.name || id).catch(console.error);
        addToast(`Đã lưu "${dest?.name || id}" vào danh sách yêu thích (Đã đồng bộ Cloud)`, 'success');
        return [...prev, id];
      }
    });
  };

  const handleClearFavorites = () => {
    if (currentUser) {
      favorites.forEach((id) => {
        removeFavoriteFromCloud(currentUser.uid, id).catch(console.error);
      });
    }
    setFavorites([]);
  };

  const handleTabChange = (tab: MainTabType) => {
    if (!currentUser && tab !== 'destinations') {
      const tabNames: Record<string, string> = {
        map: 'Bản đồ số & Chỉ đường GPS',
        itineraries: 'AI Kiến tạo Lịch trình',
        guide: 'Cẩm nang & Dự án du lịch'
      };
      const label = tabNames[tab] || tab;
      setPendingRoute({ tab, isExplicit: true });
      setAuthNoticeMessage(`Tính năng "${label}" đã bị khóa. Vui lòng đăng nhập để mở khóa sử dụng.`);
      addToast(`🔒 Tính năng "${label}" đã bị khóa! Vui lòng đăng nhập để sử dụng.`, 'error');
      setIsAuthModalOpen(true);
      return;
    }
    setSelectedDestination(null);
    if (tab !== 'guide') {
      setSelectedArticleSlug(null);
    }
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Admin Destination Operations
  const handleSaveDestination = async (destData: Destination) => {
    try {
      const savedDest = await saveDestinationToCloud(destData, currentUser?.email || 'admin', true);
      setDestinations((prev) => {
        const idx = prev.findIndex((d) => d.id === savedDest.id);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = savedDest;
          return updated;
        }
        return [...prev, savedDest];
      });

      // Update selectedDestination if currently viewing it
      if (selectedDestination?.id === savedDest.id) {
        setSelectedDestination(savedDest);
      }

      addToast(`Đã lưu "${savedDest.name}" thành công!`, 'success');
    } catch (err: any) {
      console.error(err);
      addToast(`Lỗi lưu điểm đến: ${err.message || err}`, 'error');
      throw err;
    }
  };

  const handleDeleteDestination = async (destId: string) => {
    try {
      await deleteDestinationFromCloud(destId);
      setDestinations((prev) => prev.filter((d) => d.id !== destId));
      if (selectedDestination?.id === destId) {
        setSelectedDestination(null);
      }
      addToast('Đã xóa di tích khỏi cơ sở dữ liệu.', 'info');
    } catch (err: any) {
      console.error(err);
      addToast(`Lỗi xóa: ${err.message || err}`, 'error');
      throw err;
    }
  };

  const activeSelectedDestination = selectedDestination
    ? destinations.find((d) => d.id === selectedDestination.id) || selectedDestination
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f9f7] dark:bg-[#070d0b] text-stone-950 dark:text-stone-100 selection:bg-amber-400 selection:text-stone-950 relative overflow-x-hidden transition-colors duration-200">
      {/* Radiant Imperial Heritage Ambient Glow Orbs */}
      <div className="fixed top-0 left-1/4 w-[600px] h-[600px] bg-emerald-300/15 dark:bg-emerald-600/10 blur-[180px] pointer-events-none rounded-full -z-10" />
      <div className="fixed top-1/3 right-10 w-[550px] h-[550px] bg-amber-300/15 dark:bg-amber-500/10 blur-[180px] pointer-events-none rounded-full -z-10" />
      <div className="fixed bottom-10 left-10 w-[600px] h-[600px] bg-emerald-300/15 dark:bg-emerald-700/10 blur-[200px] pointer-events-none rounded-full -z-10" />

      {/* System Announcement Banner if active */}
      <AnnouncementBanner
        announcement={announcement}
        isAdmin={isAdmin}
        onOpenAdminDashboard={() => setIsAdminDashboardOpen(true)}
      />

      {/* Top Bar Navigation */}
      <Navbar
        favoritesCount={favorites.length}
        onOpenFavorites={() => setIsFavoritesOpen(true)}
        activeTab={activeTab}
        onSelectTab={handleTabChange}
        currentUser={currentUser}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        isAdmin={isAdmin}
        onOpenAdmin={() => setIsAdminDashboardOpen(true)}
        destinationsCount={destinations.length}
        uiSettings={uiSettings}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      {/* Main Content Area: Always renders full UI like when logged in */}
      <main className="flex-1">
        {/* Compact Hero Banner */}
        <HeroSection
          destinations={destinations}
          currentUser={currentUser}
          onSelectDestination={(dest) => handleOpenDestination(dest, 'overview')}
          onOpenDigitalMap={() => handleOpenMapAtDestination()}
          onOpenDestinations={() => {
            handleSelectCatalogCategory('all');
            const el = document.getElementById('destinations-catalog');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          onOpenItineraryPlanner={() => handleOpenItinerary({ mode: 'ai' })}
          onOpenAuth={() => {
            setAuthNoticeMessage('Tính năng "Ngắm Phú Thọ qua 360° VR" đã bị khóa. Vui lòng đăng nhập để mở khóa trải nghiệm.');
            addToast('🔒 Tính năng "Ngắm Phú Thọ qua 360° VR" đã bị khóa! Vui lòng đăng nhập.', 'error');
            setIsAuthModalOpen(true);
          }}
          uiSettings={uiSettings}
          theme={theme}
        />

        {/* Elevated View Tabs Switcher Bar with Dual-Theme Depth Dock */}
        <div className="bg-white/95 dark:bg-[#09120e]/95 backdrop-blur-xl border-b border-stone-200 dark:border-emerald-950/90 sticky top-16 z-30 shadow-[0_6px_24px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_35px_rgba(0,0,0,0.7)] transition-colors duration-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between overflow-x-auto gap-4">
            <nav aria-label="Điều hướng chuyên mục chính" className="flex items-center gap-1.5 p-1 bg-stone-100/95 dark:bg-[#050907]/90 backdrop-blur-md rounded-2xl border border-stone-200 dark:border-emerald-900/70 shadow-inner shrink-0">
              <a
                href={getHomeHref()}
                onClick={(e) => {
                  e.preventDefault();
                  handleTabChange('destinations');
                }}
                data-cursor="Điểm đến"
                className={`interactive-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'destinations'
                    ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:via-emerald-850 dark:to-emerald-900 dark:text-amber-300 shadow-xs dark:shadow-[0_2px_15px_rgba(16,185,129,0.35)] ring-1 ring-emerald-800 dark:ring-amber-400/60'
                    : 'text-stone-800 hover:text-stone-950 hover:bg-white dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800/60'
                }`}
              >
                <Compass className={`w-3.5 h-3.5 ${activeTab === 'destinations' ? 'text-amber-300 dark:text-amber-400' : 'text-stone-600 dark:text-stone-400'}`} />
                <span>{destinations.length} Điểm đến</span>
              </a>

              <a
                href={getMapHref(focusedMapDestId)}
                onClick={(e) => {
                  e.preventDefault();
                  handleTabChange('map');
                }}
                data-cursor="Bản đồ"
                className={`interactive-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'map'
                    ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:via-emerald-850 dark:to-emerald-900 dark:text-amber-300 shadow-xs dark:shadow-[0_2px_15px_rgba(16,185,129,0.35)] ring-1 ring-emerald-800 dark:ring-amber-400/60'
                    : 'text-stone-800 hover:text-stone-950 hover:bg-white dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800/60'
                }`}
              >
                <MapPin className={`w-3.5 h-3.5 ${activeTab === 'map' ? 'text-amber-300 dark:text-amber-400' : 'text-stone-600 dark:text-stone-400'}`} />
                <span>Bản đồ số & Chỉ đường</span>
                {!currentUser && <Lock className="w-3 h-3 text-stone-500" />}
              </a>

              <a
                href={getItineraryHref({ mode: itineraryPlannerMode })}
                onClick={(e) => {
                  e.preventDefault();
                  handleTabChange('itineraries');
                }}
                data-cursor="AI Lịch trình"
                className={`interactive-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'itineraries'
                    ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:via-emerald-850 dark:to-emerald-900 dark:text-amber-300 shadow-xs dark:shadow-[0_2px_15px_rgba(16,185,129,0.35)] ring-1 ring-emerald-800 dark:ring-amber-400/60'
                    : 'text-stone-800 hover:text-stone-950 hover:bg-white dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800/60'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 animate-pulse" />
                <span>AI Kiến tạo Lịch trình</span>
                {!currentUser && <Lock className="w-3 h-3 text-stone-500" />}
              </a>

              <a
                href={getGuideHref(guideView, guideCategory)}
                onClick={(e) => {
                  e.preventDefault();
                  handleTabChange('guide');
                }}
                data-cursor="Cẩm nang"
                className={`interactive-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'guide'
                    ? 'bg-emerald-900 text-amber-200 dark:bg-gradient-to-r dark:from-emerald-900 dark:via-emerald-850 dark:to-emerald-900 dark:text-amber-300 shadow-xs dark:shadow-[0_2px_15px_rgba(16,185,129,0.35)] ring-1 ring-emerald-800 dark:ring-amber-400/60'
                    : 'text-stone-800 hover:text-stone-950 hover:bg-white dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800/60'
                }`}
              >
                <BookOpen className={`w-3.5 h-3.5 ${activeTab === 'guide' ? 'text-amber-300 dark:text-amber-400' : 'text-stone-600 dark:text-stone-400'}`} />
                <span>Cẩm nang & Dự án</span>
                {!currentUser && <Lock className="w-3 h-3 text-stone-500" />}
              </a>

              {/* NGẮM PHÚ THỌ QUA 360 Link */}
              <a
                href="https://dulichphutho.com.vn/vi/explore360"
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (!currentUser) {
                    e.preventDefault();
                    setAuthNoticeMessage('Tính năng "Ngắm Phú Thọ qua 360° VR" đã bị khóa. Vui lòng đăng nhập để mở khóa trải nghiệm.');
                    addToast('🔒 Tính năng "Ngắm Phú Thọ qua 360° VR" đã bị khóa! Vui lòng đăng nhập.', 'error');
                    setIsAuthModalOpen(true);
                  }
                }}
                data-cursor="360°"
                className="interactive-btn px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-400/80 dark:bg-gradient-to-r dark:from-amber-500/20 dark:via-amber-400/30 dark:to-amber-500/20 dark:hover:from-amber-400/40 dark:hover:to-amber-300/50 dark:text-amber-300 dark:border-amber-400/70 group shadow-2xs dark:shadow-[0_0_15px_rgba(245,158,11,0.25)] ml-0.5"
                title={currentUser ? "Khám phá toàn cảnh 360 độ du lịch Phú Thọ" : "Khám phá toàn cảnh 360 độ du lịch Phú Thọ (Cần đăng nhập)"}
              >
                <Compass className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 group-hover:rotate-90 transition-transform duration-500" />
                <span>NGẮM PHÚ THỌ QUA 360°</span>
                {currentUser ? (
                  <>
                    <span className="text-[9px] bg-amber-500 dark:bg-amber-400 text-stone-950 font-black px-1.5 py-0.2 rounded-full">VR</span>
                    <ExternalLink className="w-3 h-3 text-amber-700 dark:text-amber-300" />
                  </>
                ) : (
                  <span className="text-[9px] bg-stone-900 text-amber-300 font-bold px-1.5 py-0.2 rounded-full flex items-center gap-0.5 border border-amber-400/30">
                    <Lock className="w-2.5 h-2.5" /> Khóa
                  </span>
                )}
              </a>
            </nav>

            <div className="flex items-center gap-3 shrink-0">
              {isAdmin && (
                <button
                  onClick={() => setIsAdminDashboardOpen(true)}
                  className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400/70 dark:bg-amber-400/20 dark:hover:bg-amber-400/30 dark:text-amber-300 font-bold text-[11px] flex items-center gap-1.5 cursor-pointer dark:border-amber-400/40 transition-colors shadow-2xs"
                >
                  <Shield className="w-3 h-3 text-amber-700 dark:text-amber-400" />
                  <span>Admin ({currentUser?.email?.split('@')[0]})</span>
                </button>
              )}
              <div className="text-[11px] text-stone-700 dark:text-stone-400 hidden lg:inline-flex items-center gap-1.5 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400 inline-block animate-pulse" />
                <span>Cổng thông tin Du lịch & Di sản Thông minh</span>
              </div>
            </div>
          </div>
        </div>

            {/* View 1: Destination Cards Catalog */}
            {activeTab === 'destinations' && (
              <DestinationsCatalog
                destinations={destinations}
                favorites={favorites}
                activeCategory={catalogCategory}
                onSelectCategory={handleSelectCatalogCategory}
                onToggleFavorite={handleToggleFavorite}
                onSelectDestination={handleOpenDestination}
                onOpenMapAtDestination={handleOpenMapAtDestination}
                onOpenItineraryForDestination={(dest) =>
                  handleOpenItinerary({
                    mode: 'ai',
                    prompt: `Lập lịch trình tham quan chi tiết kết hợp ${dest.name} (${dest.district}) trong 1 đến 2 ngày, tối ưu di chuyển và ăn uống đặc sản Phú Thọ.`,
                  })
                }
                isAdmin={isAdmin}
                onEditDestination={(dest) => setEditingDestination(dest)}
                onAddNewDestination={() => setEditingDestination('new')}
                currentUser={currentUser}
              />
            )}

            {/* View 2: Interactive Digital Map & Route Guidance */}
            {activeTab === 'map' && (
              <InteractiveDigitalMap
                destinations={destinations}
                focusedDestId={focusedMapDestId}
                onFocusDestChange={(destId) => setFocusedMapDestId(destId)}
                onSelectDestination={(dest) => handleOpenDestination(dest, 'overview')}
                onOpenArticle={handleOpenArticle}
                onOpenItinerary={(prompt) => handleOpenItinerary({ mode: 'ai', prompt })}
                onOpenEarth={() => {}}
              />
            )}

            {/* View 3: Suggested Itineraries & AI Travel Planner */}
            {activeTab === 'itineraries' && (
              <ItinerariesSection
                destinations={destinations}
                currentUser={currentUser}
                plannerMode={itineraryPlannerMode}
                onChangePlannerMode={(mode) => setItineraryPlannerMode(mode)}
                focusedItineraryId={focusedItineraryId}
                onChangeFocusedItinerary={(id) => setFocusedItineraryId(id)}
                onSelectDestination={(dest) => handleOpenDestination(dest, 'overview')}
                onOpenMapAtDestination={handleOpenMapAtDestination}
                onOpenArticle={handleOpenArticle}
                onShowToast={addToast}
                onOpenAuth={() => setIsAuthModalOpen(true)}
                initialPrompt={plannerInitialPrompt}
              />
            )}

            {/* View 4: Concise Travel Handbook & Project Profile */}
            {activeTab === 'guide' && (
              <GuideAndProjectSection
                destinations={destinations}
                activeMainView={guideView}
                onChangeMainView={(v) => {
                  setGuideView(v);
                  setSelectedArticleSlug(null);
                }}
                selectedCategory={guideCategory}
                onChangeCategory={(cat) => setGuideCategory(cat)}
                selectedArticleSlug={selectedArticleSlug}
                onSelectArticleSlug={(slug) => setSelectedArticleSlug(slug)}
                onSelectDestination={(dest) => handleOpenDestination(dest, 'overview')}
                onOpenMapAtDestination={handleOpenMapAtDestination}
                onNavigateToTab={(tab) => handleTabChange(tab)}
                onShowToast={addToast}
                onTriggerAiPlannerWithPrompt={(prompt) => {
                  handleOpenItinerary({ mode: 'ai', prompt });
                }}
              />
            )}
      </main>

      {/* Footer */}
      <Footer
        destinations={destinations}
        currentUser={currentUser}
        onNavigateSection={(tabId) => handleTabChange(tabId as MainTabType)}
        onSelectDestination={(dest) => handleOpenDestination(dest, 'overview')}
        onOpenMap={handleOpenMapAtDestination}
        onOpenItinerary={(mode) => handleOpenItinerary({ mode })}
        onOpenGuide={handleOpenGuide}
        onOpenArticle={handleOpenArticle}
        uiSettings={uiSettings}
      />

      {/* Destination Detail Modal - Only visible when logged in */}
      {currentUser && (
        <DestinationDetailModal
          destination={activeSelectedDestination}
          allDestinations={destinations}
          initialTab={modalInitialTab}
          onTabChange={(nextTab) => setModalInitialTab(nextTab)}
          isFavorite={activeSelectedDestination ? favorites.includes(activeSelectedDestination.id) : false}
          onToggleFavorite={handleToggleFavorite}
          onClose={() => setSelectedDestination(null)}
          onSelectRelated={(dest) => handleOpenDestination(dest, 'overview')}
          onSelectCategoryFilter={(catId) => handleSelectCatalogCategory(catId)}
          onOpenDigitalMap={(destId) => handleOpenMapAtDestination(destId)}
          onOpenItineraryPlanner={(dest) =>
            handleOpenItinerary({
              mode: 'ai',
              prompt: `Tạo lịch trình trải nghiệm trọn vẹn tại ${dest.name} (${dest.district}) và các điểm lân cận, kèm gợi ý ẩm thực đặc sản địa phương.`,
            })
          }
          onOpenArticle={handleOpenArticle}
          onShowToast={addToast}
          isAdmin={isAdmin}
          onEditDestination={(dest) => {
            setSelectedDestination(null);
            setEditingDestination(dest);
          }}
        />
      )}

      {/* Bookmarked Favorites Drawer - Only visible when logged in */}
      {currentUser && (
        <FavoritesDrawer
          isOpen={isFavoritesOpen}
          onClose={() => setIsFavoritesOpen(false)}
          favoriteIds={favorites}
          destinations={destinations}
          onRemoveFavorite={handleToggleFavorite}
          onClearAll={handleClearFavorites}
          onSelectDestination={(dest) => setSelectedDestination(dest)}
          onShowToast={addToast}
          currentUser={currentUser}
          onOpenAuth={() => {
            setIsFavoritesOpen(false);
            setIsAuthModalOpen(true);
          }}
        />
      )}

      {/* Google Auth & Firebase Cloud Sync Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => {
          setIsAuthModalOpen(false);
          setAuthNoticeMessage(null);
        }}
        currentUser={currentUser}
        onShowToast={addToast}
        favoritesCount={favorites.length}
        onOpenAdmin={() => setIsAdminDashboardOpen(true)}
        lockNotice={authNoticeMessage}
      />

      {/* Admin Dashboard Modal */}
      <AdminDashboardModal
        isOpen={isAdminDashboardOpen}
        onClose={() => setIsAdminDashboardOpen(false)}
        currentUser={currentUser}
        destinations={destinations}
        onOpenEditDestination={(dest) => setEditingDestination(dest || 'new')}
        onShowToast={addToast}
        announcement={announcement}
        onRefreshData={() => {
          setDestinations((prev) => healAndMergeDestinations([...prev]));
        }}
        onUpdateDestination={(updatedDest) => {
          setDestinations((prev) => {
            const idx = prev.findIndex((d) => d.id === updatedDest.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = updatedDest;
              return healAndMergeDestinations(next);
            }
            return healAndMergeDestinations([...prev, updatedDest]);
          });
        }}
        uiSettings={uiSettings}
        onUpdateUISettings={(updated) => setUiSettings(updated)}
      />

      {/* Destination Edit Modal (Admin Create / Edit) */}
      <DestinationEditModal
        isOpen={editingDestination !== null}
        destination={editingDestination === 'new' ? null : editingDestination}
        onClose={() => setEditingDestination(null)}
        onSave={handleSaveDestination}
        onDelete={handleDeleteDestination}
      />

      {/* Toast Notification Container */}
      <ToastContainer toasts={toasts} onDismiss={handleDismissToast} />
    </div>
  );
}
