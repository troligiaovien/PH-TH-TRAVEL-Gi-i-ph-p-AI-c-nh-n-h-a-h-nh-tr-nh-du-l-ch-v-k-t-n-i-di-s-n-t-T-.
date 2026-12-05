import type { Destination } from '../types';
import type { ArticleCategory, MagazineArticle } from '../types/magazine';

export type MainTabType = 'destinations' | 'map' | 'itineraries' | 'guide';
export type DestinationModalTab = 'overview' | 'gallery' | 'activities' | 'location';
export type GuideMainView = 'articles' | 'projects' | 'bookmarks';
export type ItineraryPlannerMode = 'ai' | 'curated';

// Canonical slug fallback map for built-in destinations so URLs stay semantic
const DEFAULT_DESTINATION_SLUGS: Record<string, string> = {
  'den-hung': 'khu-di-tich-lich-su-den-hung',
  'tay-thien': 'khu-danh-thang-tay-thien',
  'tam-dao': 'khu-du-lich-tam-dao',
  'doi-che-long-coc': 'doi-che-long-coc-tan-son',
  'ho-dai-lai': 'khu-du-lich-ho-dai-lai',
};

export interface ParsedInternalRoute {
  tab: MainTabType;
  category?: string;
  destinationKey?: string;
  destinationTab?: DestinationModalTab;
  mapDestKey?: string;
  itineraryMode?: ItineraryPlannerMode;
  itineraryId?: string;
  guideView?: GuideMainView;
  guideCategory?: ArticleCategory;
  articleKey?: string;
  isExplicit?: boolean;
}

export function getHomeHref(): string {
  return '#/diem-den';
}

export function getCategoryHref(categoryId: string): string {
  if (!categoryId || categoryId === 'all') {
    return '#/diem-den';
  }
  return `#/diem-den?loai=${encodeURIComponent(categoryId)}`;
}

export function resolveDestinationSlug(
  destOrKey: Pick<Destination, 'id' | 'slug'> | string
): string {
  if (typeof destOrKey === 'string') {
    return DEFAULT_DESTINATION_SLUGS[destOrKey] || destOrKey;
  }
  return destOrKey.slug || DEFAULT_DESTINATION_SLUGS[destOrKey.id] || destOrKey.id;
}

export function getDestinationHref(
  destOrKey: Pick<Destination, 'id' | 'slug'> | string,
  tab: DestinationModalTab = 'overview'
): string {
  const slug = resolveDestinationSlug(destOrKey);
  if (tab && tab !== 'overview') {
    return `#/diem-den/${encodeURIComponent(slug)}?tab=${encodeURIComponent(tab)}`;
  }
  return `#/diem-den/${encodeURIComponent(slug)}`;
}

export function getMapHref(
  destOrKey?: Pick<Destination, 'id' | 'slug'> | string
): string {
  if (!destOrKey) {
    return '#/ban-do-so';
  }
  const idOrSlug = typeof destOrKey === 'string' ? destOrKey : destOrKey.id || destOrKey.slug;
  return `#/ban-do-so?diem=${encodeURIComponent(idOrSlug)}`;
}

export function getItineraryHref(options?: {
  mode?: ItineraryPlannerMode;
  itineraryId?: string;
}): string {
  const params = new URLSearchParams();
  if (options?.mode === 'curated') {
    params.set('che-do', 'mau');
  }
  if (options?.itineraryId) {
    params.set('lich-trinh', options.itineraryId);
  }
  const qs = params.toString();
  return qs ? `#/ai-lich-trinh?${qs}` : '#/ai-lich-trinh';
}

export function getGuideHref(
  view: GuideMainView = 'articles',
  category?: ArticleCategory
): string {
  if (view === 'projects') {
    return '#/du-an-khkt';
  }
  if (view === 'bookmarks') {
    return '#/bai-viet-da-luu';
  }
  if (category && category !== 'all') {
    return `#/cam-nang?chuyen-de=${encodeURIComponent(category)}`;
  }
  return '#/cam-nang';
}

export function getArticleHref(
  articleOrSlug: Pick<MagazineArticle, 'id' | 'slug'> | string
): string {
  const slug =
    typeof articleOrSlug === 'string'
      ? articleOrSlug
      : articleOrSlug.slug || articleOrSlug.id;
  return `#/cam-nang/${encodeURIComponent(slug)}`;
}

export function findDestinationByKey(
  destinations: Destination[],
  key: string
): Destination | undefined {
  if (!key) return undefined;
  const normalized = key.trim().toLowerCase();
  return destinations.find(
    (d) =>
      d.id.toLowerCase() === normalized ||
      (d.slug && d.slug.toLowerCase() === normalized)
  );
}

export function findArticleByKey(
  articles: MagazineArticle[],
  key: string
): MagazineArticle | undefined {
  if (!key) return undefined;
  const normalized = key.trim().toLowerCase();
  return articles.find(
    (a) =>
      a.id.toLowerCase() === normalized ||
      (a.slug && a.slug.toLowerCase() === normalized)
  );
}

/**
 * Returns relevant handbook articles for a specific destination,
 * prioritizing articles dedicated to fewer destinations first for high relevance.
 */
export function getRelatedArticlesForDestination(
  destId: string,
  articles: MagazineArticle[],
  limit = 3
): MagazineArticle[] {
  const matched = articles.filter((a) => a.relatedDestinationIds.includes(destId));
  return [...matched]
    .sort((a, b) => a.relatedDestinationIds.length - b.relatedDestinationIds.length)
    .slice(0, limit);
}

export function parseInternalHash(rawHash: string): ParsedInternalRoute {
  if (!rawHash || rawHash === '#' || rawHash === '#/') {
    return { tab: 'destinations', isExplicit: false };
  }

  const cleaned = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const [rawPath, rawQuery = ''] = cleaned.split('?');
  const path = rawPath.replace(/^\/+|\/+$/g, '');
  const segments = path ? path.split('/').map((s) => decodeURIComponent(s)) : [];
  const params = new URLSearchParams(rawQuery);

  const section = segments[0] || '';
  const subSlug = segments[1];

  if (!section || section === 'diem-den') {
    const tabParam = params.get('tab');
    const validModalTab: DestinationModalTab | undefined =
      tabParam === 'gallery' ||
      tabParam === 'activities' ||
      tabParam === 'location' ||
      tabParam === 'overview'
        ? tabParam
        : undefined;

    return {
      tab: 'destinations',
      category: params.get('loai') || undefined,
      destinationKey: subSlug || undefined,
      destinationTab: validModalTab,
      isExplicit: true,
    };
  }

  if (section === 'ban-do-so') {
    return {
      tab: 'map',
      mapDestKey: params.get('diem') || subSlug || undefined,
      isExplicit: true,
    };
  }

  if (section === 'ai-lich-trinh' || section === 'lich-trinh') {
    const modeParam = params.get('che-do');
    const itineraryId = params.get('lich-trinh') || subSlug || undefined;
    const mode: ItineraryPlannerMode =
      modeParam === 'mau' || modeParam === 'curated' || Boolean(itineraryId)
        ? 'curated'
        : 'ai';

    return {
      tab: 'itineraries',
      itineraryMode: mode,
      itineraryId,
      isExplicit: true,
    };
  }

  if (section === 'du-an-khkt') {
    return {
      tab: 'guide',
      guideView: 'projects',
      isExplicit: true,
    };
  }

  if (section === 'bai-viet-da-luu') {
    return {
      tab: 'guide',
      guideView: 'bookmarks',
      isExplicit: true,
    };
  }

  if (section === 'cam-nang') {
    const cat = params.get('chuyen-de') as ArticleCategory | null;
    return {
      tab: 'guide',
      guideView: 'articles',
      guideCategory: cat || undefined,
      articleKey: subSlug || undefined,
      isExplicit: true,
    };
  }

  return { tab: 'destinations', isExplicit: false };
}
