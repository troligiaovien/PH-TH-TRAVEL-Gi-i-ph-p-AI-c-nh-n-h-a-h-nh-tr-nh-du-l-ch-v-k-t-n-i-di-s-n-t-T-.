import React from 'react';
import type { Destination } from '../types';
import {
  getDestinationHref,
  getItineraryHref,
  getMapHref,
} from '../lib/internalLinks';

interface InternalLinkedTextProps {
  text: string;
  destinations: Destination[];
  excludeDestinationId?: string;
  excludeMapLink?: boolean;
  excludeItineraryLink?: boolean;
  onSelectDestination?: (dest: Destination) => void;
  onNavigateToMap?: (destId?: string) => void;
  onNavigateToItinerary?: () => void;
  linkClassName?: string;
}

interface LinkRule {
  id: string;
  pattern: RegExp;
  type: 'destination' | 'map' | 'itinerary';
  targetId: string;
}

const DESTINATION_PHRASE_RULES: { id: string; phrases: string[] }[] = [
  {
    id: 'den-hung',
    phrases: [
      'Khu Di tích Lịch sử Đền Hùng',
      'Khu di tích lịch sử Đền Hùng',
      'Khu Di tích Đền Hùng',
      'Đền Hùng',
    ],
  },
  {
    id: 'tay-thien',
    phrases: ['Khu danh thắng Tây Thiên', 'Quốc Mẫu Tây Thiên', 'Tây Thiên'],
  },
  {
    id: 'doi-che-long-coc',
    phrases: ['Đồi chè Long Cốc', 'đồi chè Long Cốc', 'Long Cốc'],
  },
  {
    id: 'ho-dai-lai',
    phrases: ['Hồ Đại Lải', 'hồ Đại Lải'],
  },
  {
    id: 'tam-dao',
    phrases: ['Thị trấn Tam Đảo', 'thị trấn Tam Đảo', 'Tam Đảo'],
  },
];

const FEATURE_PHRASE_RULES: {
  id: string;
  type: 'map' | 'itinerary';
  phrases: string[];
}[] = [
  {
    id: 'map',
    type: 'map',
    phrases: ['Bản đồ số tương tác', 'Bản đồ du lịch số', 'Bản đồ số'],
  },
  {
    id: 'itinerary',
    type: 'itinerary',
    phrases: ['AI Kiến tạo Lịch trình', 'AI Travel Planner', 'lịch trình AI'],
  },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Safely transforms the first occurrence of known Phu Tho destinations and
 * core tools in plain text into semantic internal <a href="#/..."> links
 * using pure React elements (no raw HTML injection).
 */
export const InternalLinkedText: React.FC<InternalLinkedTextProps> = ({
  text,
  destinations,
  excludeDestinationId,
  excludeMapLink = false,
  excludeItineraryLink = false,
  onSelectDestination,
  onNavigateToMap,
  onNavigateToItinerary,
  linkClassName = 'underline decoration-amber-500/60 underline-offset-2 font-semibold text-amber-700 hover:text-amber-900 transition-colors',
}) => {
  if (!text) return null;

  const rules: LinkRule[] = [];

  for (const rule of DESTINATION_PHRASE_RULES) {
    if (excludeDestinationId && rule.id === excludeDestinationId) continue;
    const exists = destinations.some((d) => d.id === rule.id);
    if (!exists) continue;
    rules.push({
      id: `dest:${rule.id}`,
      pattern: new RegExp(`(${rule.phrases.map(escapeRegex).join('|')})`),
      type: 'destination',
      targetId: rule.id,
    });
  }

  for (const fRule of FEATURE_PHRASE_RULES) {
    if (fRule.type === 'map' && excludeMapLink) continue;
    if (fRule.type === 'itinerary' && excludeItineraryLink) continue;
    rules.push({
      id: `feat:${fRule.id}`,
      pattern: new RegExp(`(${fRule.phrases.map(escapeRegex).join('|')})`),
      type: fRule.type,
      targetId: fRule.id,
    });
  }

  if (rules.length === 0) {
    return <>{text}</>;
  }

  type Segment =
    | { kind: 'text'; value: string }
    | { kind: 'link'; value: string; rule: LinkRule };

  let segments: Segment[] = [{ kind: 'text', value: text }];

  // Replace only the first match per entity rule to maintain clean editorial density
  for (const rule of rules) {
    let matchedOnce = false;
    const nextSegments: Segment[] = [];

    for (const seg of segments) {
      if (seg.kind !== 'text' || matchedOnce) {
        nextSegments.push(seg);
        continue;
      }

      const match = rule.pattern.exec(seg.value);
      if (!match || match.index === undefined) {
        nextSegments.push(seg);
        continue;
      }

      const idx = match.index;
      const matchedStr = match[0];

      // Avoid splitting inside another word
      const charBefore = idx > 0 ? seg.value[idx - 1] : ' ';
      const charAfter =
        idx + matchedStr.length < seg.value.length
          ? seg.value[idx + matchedStr.length]
          : ' ';
      const isBoundaryBefore = !/[a-zA-ZÀ-ỹ0-9]/.test(charBefore);
      const isBoundaryAfter = !/[a-zA-ZÀ-ỹ0-9]/.test(charAfter);

      if (!isBoundaryBefore || !isBoundaryAfter) {
        nextSegments.push(seg);
        continue;
      }

      matchedOnce = true;
      if (idx > 0) {
        nextSegments.push({ kind: 'text', value: seg.value.slice(0, idx) });
      }
      nextSegments.push({ kind: 'link', value: matchedStr, rule });
      if (idx + matchedStr.length < seg.value.length) {
        nextSegments.push({
          kind: 'text',
          value: seg.value.slice(idx + matchedStr.length),
        });
      }
    }

    segments = nextSegments;
  }

  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === 'text') {
          return <React.Fragment key={i}>{seg.value}</React.Fragment>;
        }

        const { rule, value } = seg;

        if (rule.type === 'destination') {
          const dest = destinations.find((d) => d.id === rule.targetId);
          if (!dest) return <React.Fragment key={i}>{value}</React.Fragment>;
          return (
            <a
              key={i}
              href={getDestinationHref(dest)}
              onClick={(e) => {
                e.preventDefault();
                if (onSelectDestination) onSelectDestination(dest);
              }}
              className={linkClassName}
              title={`Xem hồ sơ chi tiết: ${dest.name}`}
            >
              {value}
            </a>
          );
        }

        if (rule.type === 'map') {
          return (
            <a
              key={i}
              href={getMapHref()}
              onClick={(e) => {
                e.preventDefault();
                if (onNavigateToMap) onNavigateToMap();
              }}
              className={linkClassName}
              title="Mở Bản đồ số tương tác Phú Thọ"
            >
              {value}
            </a>
          );
        }

        return (
          <a
            key={i}
            href={getItineraryHref({ mode: 'ai' })}
            onClick={(e) => {
              e.preventDefault();
              if (onNavigateToItinerary) onNavigateToItinerary();
            }}
            className={linkClassName}
            title="Mở công cụ AI Kiến tạo Lịch trình"
          >
            {value}
          </a>
        );
      })}
    </>
  );
};
