// Near-duplicate product name detection (CLAUDE.md section 11, decision 8).
// Advisory only: the product forms warn and ask for confirmation, never block.
// Pure functions - the server action supplies the business's products.

/** Lowercase, accents stripped, punctuation to spaces, whitespace collapsed. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokens(normalized: string): Set<string> {
  return new Set(normalized ? normalized.split(" ") : []);
}

/** Edit distance where swapping two neighbouring letters counts as one edit. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** 1 = identical, 0 = nothing in common. */
export function similarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  return longest === 0 ? 1 : 1 - editDistance(a, b) / longest;
}

const FUZZY_MIN = 0.85;
const TOKEN_MIN = 0.8;
const hasDigit = (t: string) => /\p{N}/u.test(t);

export type NameMatch = "strong" | "soft";

/**
 * How alike two names are, or null when they're different products.
 * - strong: the same words in any order ("Hawas Ice" / "ice hawas"), or the
 *   same letters once spaces are ignored ("Goodgirl" / "Good Girl").
 * - soft: all words of one name appear in the other ("Aventus" /
 *   "Imag + Aventus"), or a near-identical spelling ("Blooming boquet" /
 *   "Blooming Bouquet"). A spelling match needs every differing word to be
 *   a near match of its own, so "for men" / "for women" is NOT flagged, and
 *   numbers must agree, so "50ml" / "100ml" is NOT flagged.
 * Words are compared whole, so "Oil" never matches "Soil".
 */
export function compareNames(a: string, b: string): NameMatch | null {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return null;
  const ta = tokens(na);
  const tb = tokens(nb);

  const onlyA = [...ta].filter((t) => !tb.has(t));
  const onlyB = [...tb].filter((t) => !ta.has(t));
  if (onlyA.length === 0 && onlyB.length === 0) return "strong";
  if (na.replace(/ /g, "") === nb.replace(/ /g, "")) return "strong";
  if (onlyA.length === 0 || onlyB.length === 0) return "soft";

  if (similarity(na, nb) < FUZZY_MIN) return null;
  if (onlyA.some(hasDigit) || onlyB.some(hasDigit)) return null;
  if (onlyA.length !== onlyB.length) return null;
  const unused = [...onlyB];
  for (const t of onlyA) {
    const i = unused.findIndex((u) => similarity(t, u) >= TOKEN_MIN);
    if (i === -1) return null;
    unused.splice(i, 1);
  }
  return "soft";
}

export type ProductNameCandidate = { id: number; name: string; active: boolean };
export type SimilarProduct = ProductNameCandidate & { match: NameMatch };

/** Products whose names look like `name`, strong matches first. */
export function findSimilarProducts(
  name: string,
  products: ProductNameCandidate[],
  excludeId?: number,
): SimilarProduct[] {
  const found: SimilarProduct[] = [];
  for (const p of products) {
    if (p.id === excludeId) continue;
    const match = compareNames(name, p.name);
    if (match) found.push({ ...p, match });
  }
  return found.sort((x, y) => (x.match === y.match ? x.name.localeCompare(y.name) : x.match === "strong" ? -1 : 1));
}
