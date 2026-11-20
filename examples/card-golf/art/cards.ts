/** Playing cards as SVG strings (rasterised by art.fromSVG). */
export const SUITS = ['S', 'H', 'D', 'C'] as const;
export type Suit = (typeof SUITS)[number];
export const RANK_LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const GLYPH: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RED = '#d6334a';
const BLACK = '#1d2433';

export const cardKey = (suit: Suit, rank: number) => `card-${suit}${rank}`;

export function cardSVG(suit: Suit, rank: number, w: number, h: number): string {
  const color = suit === 'H' || suit === 'D' ? RED : BLACK;
  const label = RANK_LABEL[rank];
  const g = GLYPH[suit];
  const face = rank > 10
    ? `<rect x="${w * 0.22}" y="${h * 0.4}" width="${w * 0.56}" height="${h * 0.46}" rx="6" fill="${color}" opacity="0.1"/>
       <text x="${w / 2}" y="${h * 0.75}" font-size="${h * 0.3}" text-anchor="middle" fill="${color}" font-family="Georgia, 'Times New Roman', serif" font-weight="700">${label}</text>`
    : `<text x="${w / 2}" y="${h * 0.8}" font-size="${h * 0.38}" text-anchor="middle" fill="${color}" font-family="system-ui, sans-serif">${g}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="9" fill="#fbfaf6" stroke="#c9c3b5" stroke-width="1.5"/>
    <text x="7" y="22" font-size="19" font-weight="700" fill="${color}" font-family="system-ui, -apple-system, sans-serif">${label}</text>
    <text x="7" y="40" font-size="16" fill="${color}" font-family="system-ui, sans-serif">${g}</text>
    ${face}
  </svg>`;
}

export function cardBackSVG(w: number, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <pattern id="p" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="12" height="12" fill="#2a5db0"/><rect width="6" height="12" fill="#2f68c4"/>
      </pattern>
    </defs>
    <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="9" fill="#fbfaf6" stroke="#c9c3b5" stroke-width="1.5"/>
    <rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="6" fill="url(#p)"/>
    <circle cx="${w / 2}" cy="${h / 2}" r="${w * 0.18}" fill="none" stroke="#fbfaf6" stroke-width="3" opacity="0.8"/>
  </svg>`;
}

export function slotSVG(w: number, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="9" fill="none" stroke="#ffffff" stroke-opacity="0.25" stroke-width="2.5" stroke-dasharray="7 6"/>
  </svg>`;
}
