/**
 * fuzzy — VS Code's quick-pick scoring chain, ported 1:1 from the reference
 * tree (task 12-F2; "copy pixel-for-pixel where feasible" — scoring included).
 *
 * Sources (READ-ONLY reference, src/vs):
 *   · base/common/fuzzyScorer.ts  — scoreFuzzy (query×target DP matrix with
 *     consecutive-run tracking), computeCharScore (char +1, same-case +1,
 *     consecutive bonus min(seq,3)*6 + remainder*3, start-of-word +8,
 *     after-separator +5/+4, camelCase-hump +2), the item scorer
 *     (label-prefix threshold boost, description+label joined scoring with
 *     match splitting) and the 7-step item comparer.
 *   · base/common/filters.ts      — matchesWords (beginnings-of-words match,
 *     memoized recursion) + word separators, used by the command palette's
 *     WORD_FILTER (or(matchesBaseContiguousSubString, matchesWords)); and
 *     fuzzyScore (WAVE13-S4) — the DP symbol-picker scorer wrapped by
 *     fuzzyScorer.ts scoreFuzzy2, now used by the '@'/'#' symbol pipelines
 *     (previously they reused the quick-pick matrix scorer — semantics now
 *     match the reference exactly, see the scoreFuzzy2 section below).
 *   · prepareQuery — path normalization, wildcard/quote/ellipsis stripping,
 *     space-split multi-query values, quoted-exact-match flag.
 *
 * The previous ad-hoc scorer (position-aware DP with gap penalties) is fully
 * replaced; ordering semantics now match VS Code exactly:
 *   1. path-identity matches first (PATH_IDENTITY_SCORE),
 *   2. label-prefix matches (elevated base score + prefixLengthBoost),
 *   3. label-only matches over label+description matches,
 *   4. compact matches over scattered ones, shorter labels, shorter paths.
 *
 * All functions are pure; the only state is a bounded memo for item scores
 * (VS Code's FuzzyScorerCache) and the matchesWords recursion memo. The old
 * export surface (scoreFuzzyPath/fuzzyFilter) is gone — its sole consumer
 * (quick-open-store) was rewritten in the same task.
 *
 * Salvage notes (12-F2 retry): the dead attempt left this file complete
 * except for an unused matchesCamelCase helper (removed) and a stubbed
 * compareAnything — the fallback chain now ports comparers.ts faithfully
 * (prefix → suffix → numeric file-name collator → localeCompare).
 */

// ── Query preparation (fuzzyScorer.ts — Query Normalizer) ────────────────────

/** Path separator on the web target ('/' everywhere; VS Code picks '/' or
 *  '\\' per platform — we always normalize backslashes to '/'). */
const SEP = '/';
const MULTIPLE_QUERY_VALUES_SEPARATOR = ' ';

export interface IPreparedQueryPiece {
  /** The original query as provided. */
  original: string;
  /** Original normalized to platform path separators ('\\' → '/'). */
  pathNormalized: string;
  /** pathNormalized minus wildcards, quotes, whitespace, ellipsis and a
   *  trailing '#' modifier. */
  normalized: string;
  normalizedLowercase: string;
  /** The query was wrapped in quotes → match as a contiguous substring. */
  expectContiguousMatch: boolean;
}

export interface IPreparedQuery extends IPreparedQueryPiece {
  /** Query split by spaces into pieces (undefined = single query). */
  values: IPreparedQueryPiece[] | undefined;
  /** The query contains a path separator (enables path scoring). */
  containsPathSeparator: boolean;
}

/** If a query is wrapped in quotes the user does not want fuzzy matching. */
function queryExpectsExactMatch(query: string): boolean {
  return query.startsWith('"') && query.endsWith('"');
}

function normalizeQuery(original: string): {
  pathNormalized: string;
  normalized: string;
  normalizedLowercase: string;
} {
  // Help users to search for paths when using the opposite separator.
  const pathNormalized = original.replace(/\\/g, SEP);
  // Remove characters that help find better results:
  //  · quotes — exact match search
  //  · wildcards '*'
  //  · whitespace — query separators
  //  · ellipsis '…' — "any path segment"
  //  · trailing '#' — language-server query modifier
  const normalized = pathNormalized
    .replace(/[\*\u2026\s"]/g, '')
    .replace(/(?<=.)#$/, '');
  return {
    pathNormalized,
    normalized,
    normalizedLowercase: normalized.toLowerCase(),
  };
}

/** Prepare a search value for scoring (fuzzyScorer.ts prepareQuery). */
export function prepareQuery(original: string): IPreparedQuery {
  if (typeof original !== 'string') original = '';
  const { pathNormalized, normalized, normalizedLowercase } = normalizeQuery(original);
  const containsPathSeparator = pathNormalized.indexOf(SEP) >= 0;
  const expectContiguousMatch = queryExpectsExactMatch(original);

  let values: IPreparedQueryPiece[] | undefined;
  const originalSplit = original.split(MULTIPLE_QUERY_VALUES_SEPARATOR);
  if (originalSplit.length > 1) {
    for (const piece of originalSplit) {
      const {
        pathNormalized: p,
        normalized: n,
        normalizedLowercase: nl,
      } = normalizeQuery(piece);
      if (n) {
        if (!values) values = [];
        values.push({
          original: piece,
          pathNormalized: p,
          normalized: n,
          normalizedLowercase: nl,
          expectContiguousMatch: queryExpectsExactMatch(piece),
        });
      }
    }
  }

  return {
    original,
    pathNormalized,
    normalized,
    normalizedLowercase,
    values,
    containsPathSeparator,
    expectContiguousMatch,
  };
}

// ── scoreFuzzy (fuzzyScorer.ts — the quick-pick matrix scorer) ───────────────

/** [score, matched target offsets (ascending)]. Empty query → [0, []]. */
export type FuzzyScore = [number, number[]];

const NO_MATCH = 0;

function scoreSeparatorAtPos(charCode: number): number {
  switch (charCode) {
    case 47: // '/'
    case 92: // '\\'
      return 5; // prefer path separators...
    case 95: // '_'
    case 45: // '-'
    case 46: // '.'
    case 32: // ' '
    case 39: // '\''
    case 34: // '"'
    case 58: // ':'
      return 4; // ...over other separators
    default:
      return 0;
  }
}

function isUpper(code: number): boolean {
  return code >= 65 && code <= 90;
}

function considerAsEqual(a: string, b: string): boolean {
  if (a === b) return true;
  // Special case path separators: ignore platform differences
  if (a === '/' || a === '\\') return b === '/' || b === '\\';
  return false;
}

function computeCharScore(
  queryCharAtIndex: string,
  queryLowerCharAtIndex: string,
  target: string,
  targetLower: string,
  targetIndex: number,
  matchesSequenceLength: number,
): number {
  let score = 0;

  if (!considerAsEqual(queryLowerCharAtIndex, targetLower[targetIndex])) {
    return score; // no match of characters
  }

  // Character match bonus
  score += 1;

  // Consecutive match bonus: sequences up to 3 get the full bonus (6) and
  // the remainder gets half the bonus (3).
  if (matchesSequenceLength > 0) {
    score += Math.min(matchesSequenceLength, 3) * 6 + Math.max(0, matchesSequenceLength - 3) * 3;
  }

  // Same case bonus
  if (queryCharAtIndex === target[targetIndex]) {
    score += 1;
  }

  // Start of word bonus
  if (targetIndex === 0) {
    score += 8;
  } else {
    // After separator bonus
    const separatorBonus = scoreSeparatorAtPos(target.charCodeAt(targetIndex - 1));
    if (separatorBonus) {
      score += separatorBonus;
    }
    // Inside word upper case bonus (camel case) — only when not in a
    // contiguous sequence (NPE => NullPointerException boosts, HTTP => HTTP not).
    else if (isUpper(target.charCodeAt(targetIndex)) && matchesSequenceLength === 0) {
      score += 2;
    }
  }

  return score;
}

function doScoreFuzzy(
  query: string,
  queryLower: string,
  queryLength: number,
  target: string,
  targetLower: string,
  targetLength: number,
  allowNonContiguousMatches: boolean,
): FuzzyScore {
  const scores: number[] = [];
  const matches: number[] = [];

  // Build the scorer matrix: for each (queryIndex, targetIndex) cell keep the
  // best score and the length of the consecutive match run leading to it.
  for (let queryIndex = 0; queryIndex < queryLength; queryIndex++) {
    const queryIndexOffset = queryIndex * targetLength;
    const queryIndexPreviousOffset = queryIndexOffset - targetLength;
    const queryIndexGtNull = queryIndex > 0;
    const queryCharAtIndex = query[queryIndex];
    const queryLowerCharAtIndex = queryLower[queryIndex];

    for (let targetIndex = 0; targetIndex < targetLength; targetIndex++) {
      const targetIndexGtNull = targetIndex > 0;

      const currentIndex = queryIndexOffset + targetIndex;
      const leftIndex = currentIndex - 1;
      const diagIndex = queryIndexPreviousOffset + targetIndex - 1;

      const leftScore = targetIndexGtNull ? scores[leftIndex] : 0;
      const diagScore = queryIndexGtNull && targetIndexGtNull ? scores[diagIndex] : 0;
      const matchesSequenceLength =
        queryIndexGtNull && targetIndexGtNull ? matches[diagIndex] : 0;

      // Past the first query char, a score only exists when the previous
      // query char scored here (keeps the query matched in sequence).
      let score: number;
      if (!diagScore && queryIndexGtNull) {
        score = 0;
      } else {
        score = computeCharScore(
          queryCharAtIndex,
          queryLowerCharAtIndex,
          target,
          targetLower,
          targetIndex,
          matchesSequenceLength,
        );
      }

      const isValidScore = score > 0 && diagScore + score >= leftScore;
      if (
        isValidScore &&
        (allowNonContiguousMatches ||
          queryIndexGtNull || // contiguous by construction
          targetLower.startsWith(queryLower, targetIndex))
      ) {
        matches[currentIndex] = matchesSequenceLength + 1;
        scores[currentIndex] = diagScore + score;
      } else {
        matches[currentIndex] = NO_MATCH;
        scores[currentIndex] = leftScore;
      }
    }
  }

  // Restore positions (bottom-right of the matrix, walking up-left).
  const positions: number[] = [];
  let queryIndex = queryLength - 1;
  let targetIndex = targetLength - 1;
  while (queryIndex >= 0 && targetIndex >= 0) {
    const currentIndex = queryIndex * targetLength + targetIndex;
    const match = matches[currentIndex];
    if (match === NO_MATCH) {
      targetIndex--; // go left
    } else {
      positions.push(targetIndex);
      queryIndex--;
      targetIndex--; // go up and left
    }
  }

  return [scores[queryLength * targetLength - 1], positions.reverse()];
}

/** Score `query` against `target` (VS Code scoreFuzzy — TARGET FIRST).
 *  Returns [0, []] when either side is empty. */
export function scoreFuzzy(
  target: string,
  query: string,
  queryLower: string,
  allowNonContiguousMatches: boolean,
): FuzzyScore {
  if (!target || !query) return [0, []];
  const targetLength = target.length;
  const queryLength = query.length;
  if (targetLength < queryLength) return [0, []]; // impossible to contain
  const targetLower = target.toLowerCase();
  return doScoreFuzzy(
    query,
    queryLower,
    queryLength,
    target,
    targetLower,
    targetLength,
    allowNonContiguousMatches,
  );
}

/** Compact ascending offsets → [{start,end}] match ranges. */
export function createMatches(offsets: number[] | undefined): IMatch[] {
  const ret: IMatch[] = [];
  if (!offsets) return ret;
  let last: IMatch | undefined;
  for (const pos of offsets) {
    if (last && last.end === pos) {
      last.end += 1;
    } else {
      last = { start: pos, end: pos + 1 };
      ret.push(last);
    }
  }
  return ret;
}

// ── Item scorer (fuzzyScorer.ts — Item (label, description, path) scorer) ────

export interface IMatch {
  start: number;
  end: number;
}

export interface IItemScore {
  score: number;
  labelMatch?: IMatch[];
  descriptionMatch?: IMatch[];
}

export interface IItemAccessor<T> {
  getItemLabel(item: T): string | undefined;
  getItemDescription(item: T): string | undefined;
  getItemPath(item: T): string | undefined;
}

const PATH_IDENTITY_SCORE = 1 << 18;
const LABEL_PREFIX_SCORE_THRESHOLD = 1 << 17;
const LABEL_SCORE_THRESHOLD = 1 << 16;

const NO_ITEM_SCORE: IItemScore = Object.freeze({ score: 0 });

/** Bounded memo (VS Code FuzzyScorerCache). Key = query + flags + label +
 *  description; survives across keystrokes like upstream. */
const itemScoreCache = new Map<string, IItemScore>();
const ITEM_SCORE_CACHE_MAX = 4096;

function cacheKey(label: string, description: string | undefined, allowNonContiguous: boolean, query: IPreparedQuery): string {
  let key = allowNonContiguous ? '1' : '0';
  key += '\u0000' + query.normalized;
  const values = query.values ? query.values : [query];
  for (const value of values) {
    key += '\u0001' + (value.expectContiguousMatch ? 1 : 0) + '\u0002' + value.normalized;
  }
  key += '\u0003' + label;
  key += '\u0004' + (description ?? '');
  return key;
}

export function scoreItemFuzzy<T>(
  item: T,
  query: IPreparedQuery,
  allowNonContiguousMatches: boolean,
  accessor: IItemAccessor<T>,
): IItemScore {
  if (!item || !query.normalized) {
    return NO_ITEM_SCORE; // we need an item and a query to score at least
  }

  const label = accessor.getItemLabel(item);
  if (!label) return NO_ITEM_SCORE;

  const description = accessor.getItemDescription(item);

  const key = cacheKey(label, description, allowNonContiguousMatches, query);
  const cached = itemScoreCache.get(key);
  if (cached) return cached;

  let itemScore = doScoreItemFuzzy(
    label,
    description,
    accessor.getItemPath(item),
    query,
    allowNonContiguousMatches,
  );
  if (itemScore === NO_ITEM_SCORE) itemScore = NO_ITEM_SCORE; // share the frozen empty

  if (itemScoreCache.size >= ITEM_SCORE_CACHE_MAX) itemScoreCache.clear();
  itemScoreCache.set(key, itemScore);
  return itemScore;
}

function doScoreItemFuzzy(
  label: string,
  description: string | undefined,
  path: string | undefined,
  query: IPreparedQuery,
  allowNonContiguousMatches: boolean,
): IItemScore {
  const preferLabelMatches = !path || !query.containsPathSeparator;

  // Treat identity matches on the full path highest. Upstream compares with
  // equalsIgnoreCase when !isLinux; this app ships a Windows shell (see
  // keybindings.ts) and receives web traffic from Windows/macOS, so the
  // case-insensitive branch is always taken here (Linux fidelity deviation,
  // deliberate — document in the 12-F2 worklog).
  if (path && query.pathNormalized.toLowerCase() === path.toLowerCase()) {
    return {
      score: PATH_IDENTITY_SCORE,
      labelMatch: [{ start: 0, end: label.length }],
      descriptionMatch: description ? [{ start: 0, end: description.length }] : undefined,
    };
  }

  // Score: multiple inputs (space-separated pieces — all must match)
  if (query.values && query.values.length > 1) {
    let totalScore = 0;
    const totalLabelMatches: IMatch[] = [];
    const totalDescriptionMatches: IMatch[] = [];
    for (const piece of query.values) {
      const pieceScore = doScoreItemFuzzySingle(
        label,
        description,
        path,
        piece,
        preferLabelMatches,
        allowNonContiguousMatches,
      );
      if (pieceScore.score === 0) return NO_ITEM_SCORE;
      totalScore += pieceScore.score;
      if (pieceScore.labelMatch) totalLabelMatches.push(...pieceScore.labelMatch);
      if (pieceScore.descriptionMatch) {
        totalDescriptionMatches.push(...pieceScore.descriptionMatch);
      }
    }
    return {
      score: totalScore,
      labelMatch: normalizeMatches(totalLabelMatches),
      descriptionMatch: normalizeMatches(totalDescriptionMatches),
    };
  }

  return doScoreItemFuzzySingle(
    label,
    description,
    path,
    query,
    preferLabelMatches,
    allowNonContiguousMatches,
  );
}

function doScoreItemFuzzySingle(
  label: string,
  description: string | undefined,
  path: string | undefined,
  query: IPreparedQueryPiece,
  preferLabelMatches: boolean,
  allowNonContiguousMatches: boolean,
): IItemScore {
  const allowNonContiguous = allowNonContiguousMatches && !query.expectContiguousMatch;

  // Prefer label matches if told so or we have no description
  if (preferLabelMatches || !description) {
    const [labelScore, labelPositions] = scoreFuzzy(
      label,
      query.normalized,
      query.normalizedLowercase,
      allowNonContiguous,
    );
    if (labelScore) {
      // A prefix match on the label gets a much higher base score to elevate
      // these matches over matches deeper in the label; short labels get a
      // further boost so "window.ts" outranks "windowActions.ts" for "window".
      const labelPrefixMatch = matchesPrefix(query.normalized, label);
      let baseScore: number;
      if (labelPrefixMatch) {
        baseScore = LABEL_PREFIX_SCORE_THRESHOLD;
        const prefixLengthBoost = Math.round((query.normalized.length / label.length) * 100);
        baseScore += prefixLengthBoost;
      } else {
        baseScore = LABEL_SCORE_THRESHOLD;
      }
      return {
        score: baseScore + labelScore,
        labelMatch: labelPrefixMatch || createMatches(labelPositions),
      };
    }
  }

  // Finally compute description + label scores if we have a description
  if (description) {
    let descriptionPrefix = description;
    if (!!path) {
      descriptionPrefix = `${description}${SEP}`; // assume this is a file path
    }
    const descriptionPrefixLength = descriptionPrefix.length;
    const descriptionAndLabel = `${descriptionPrefix}${label}`;

    const [labelDescriptionScore, labelDescriptionPositions] = scoreFuzzy(
      descriptionAndLabel,
      query.normalized,
      query.normalizedLowercase,
      allowNonContiguous,
    );
    if (labelDescriptionScore) {
      const labelDescriptionMatches = createMatches(labelDescriptionPositions);
      const labelMatch: IMatch[] = [];
      const descriptionMatch: IMatch[] = [];
      // Split the matches back onto the label and description portions
      labelDescriptionMatches.forEach((h) => {
        if (h.start < descriptionPrefixLength && h.end > descriptionPrefixLength) {
          labelMatch.push({ start: 0, end: h.end - descriptionPrefixLength });
          descriptionMatch.push({ start: h.start, end: descriptionPrefixLength });
        } else if (h.start >= descriptionPrefixLength) {
          labelMatch.push({
            start: h.start - descriptionPrefixLength,
            end: h.end - descriptionPrefixLength,
          });
        } else {
          descriptionMatch.push(h);
        }
      });
      return { score: labelDescriptionScore, labelMatch, descriptionMatch };
    }
  }

  return NO_ITEM_SCORE;
}

function matchesPrefix(query: string, label: string): IMatch[] | null {
  if (!label || label.length < query.length) return null;
  const index = label.toLowerCase().indexOf(query.toLowerCase());
  if (index !== 0) return null;
  return query.length > 0 ? [{ start: 0, end: query.length }] : [];
}

function normalizeMatches(matches: IMatch[]): IMatch[] {
  const sortedMatches = matches.sort((a, b) => a.start - b.start);
  const normalizedMatches: IMatch[] = [];
  let currentMatch: IMatch | undefined;
  for (const match of sortedMatches) {
    if (!currentMatch || matchOverlaps(currentMatch, match) === false) {
      currentMatch = match;
      normalizedMatches.push(match);
    } else {
      currentMatch.start = Math.min(currentMatch.start, match.start);
      currentMatch.end = Math.max(currentMatch.end, match.end);
    }
  }
  return normalizedMatches;
}

function matchOverlaps(matchA: IMatch, matchB: IMatch): boolean {
  if (matchA.end < matchB.start) return false;
  if (matchB.end < matchA.start) return false;
  return true;
}

// ── Comparers (fuzzyScorer.ts — 7-step chain) ────────────────────────────────

export function compareItemsByFuzzyScore<T>(
  itemA: T,
  itemB: T,
  query: IPreparedQuery,
  allowNonContiguousMatches: boolean,
  accessor: IItemAccessor<T>,
): number {
  const itemScoreA = scoreItemFuzzy(itemA, query, allowNonContiguousMatches, accessor);
  const itemScoreB = scoreItemFuzzy(itemB, query, allowNonContiguousMatches, accessor);

  const scoreA = itemScoreA.score;
  const scoreB = itemScoreB.score;

  // 1.) identity matches have highest score
  if (scoreA === PATH_IDENTITY_SCORE || scoreB === PATH_IDENTITY_SCORE) {
    if (scoreA !== scoreB) return scoreA === PATH_IDENTITY_SCORE ? -1 : 1;
  }

  // 2.) matches on label are considered higher compared to label+description
  if (scoreA > LABEL_SCORE_THRESHOLD || scoreB > LABEL_SCORE_THRESHOLD) {
    if (scoreA !== scoreB) return scoreA > scoreB ? -1 : 1;

    // prefer more compact matches over longer ones in the label (unless this
    // is a prefix match, where longer prefix matches are actually preferred)
    if (scoreA < LABEL_PREFIX_SCORE_THRESHOLD && scoreB < LABEL_PREFIX_SCORE_THRESHOLD) {
      const comparedByMatchLength = compareByMatchLength(
        itemScoreA.labelMatch,
        itemScoreB.labelMatch,
      );
      if (comparedByMatchLength !== 0) return comparedByMatchLength;
    }

    // prefer shorter labels over longer labels
    const labelA = accessor.getItemLabel(itemA) || '';
    const labelB = accessor.getItemLabel(itemB) || '';
    if (labelA.length !== labelB.length) return labelA.length - labelB.length;
  }

  // 3.) compare by score in label+description
  if (scoreA !== scoreB) return scoreA > scoreB ? -1 : 1;

  // 4.) scores are identical: prefer matches in label over non-label matches
  const itemAHasLabelMatches = Array.isArray(itemScoreA.labelMatch) && itemScoreA.labelMatch.length > 0;
  const itemBHasLabelMatches = Array.isArray(itemScoreB.labelMatch) && itemScoreB.labelMatch.length > 0;
  if (itemAHasLabelMatches && !itemBHasLabelMatches) return -1;
  else if (itemBHasLabelMatches && !itemAHasLabelMatches) return 1;

  // 5.) scores are identical: prefer more compact matches (label + description)
  const itemAMatchDistance = computeLabelAndDescriptionMatchDistance(itemA, itemScoreA, accessor);
  const itemBMatchDistance = computeLabelAndDescriptionMatchDistance(itemB, itemScoreB, accessor);
  if (itemAMatchDistance && itemBMatchDistance && itemAMatchDistance !== itemBMatchDistance) {
    return itemBMatchDistance > itemAMatchDistance ? -1 : 1;
  }

  // 6.) scores are identical: fallback compare
  return fallbackCompare(itemA, itemB, query, accessor);
}

function computeLabelAndDescriptionMatchDistance<T>(
  item: T,
  score: IItemScore,
  accessor: IItemAccessor<T>,
): number {
  let matchStart = -1;
  let matchEnd = -1;

  if (score.descriptionMatch?.length) {
    matchStart = score.descriptionMatch[0].start;
  } else if (score.labelMatch?.length) {
    matchStart = score.labelMatch[0].start;
  }

  if (score.labelMatch?.length) {
    matchEnd = score.labelMatch[score.labelMatch.length - 1].end;
    if (score.descriptionMatch?.length) {
      const itemDescription = accessor.getItemDescription(item);
      if (itemDescription) matchEnd += itemDescription.length;
    }
  } else if (score.descriptionMatch?.length) {
    matchEnd = score.descriptionMatch[score.descriptionMatch.length - 1].end;
  }

  return matchEnd - matchStart;
}

function compareByMatchLength(matchesA?: IMatch[], matchesB?: IMatch[]): number {
  if ((!matchesA && !matchesB) || (!matchesA?.length && !matchesB?.length)) return 0;
  if (!matchesB?.length) return -1;
  if (!matchesA?.length) return 1;

  const matchStartA = matchesA[0].start;
  const matchEndA = matchesA[matchesA.length - 1].end;
  const matchLengthA = matchEndA - matchStartA;

  const matchStartB = matchesB[0].start;
  const matchEndB = matchesB[matchesB.length - 1].end;
  const matchLengthB = matchEndB - matchStartB;

  // Prefer shorter match length
  return matchLengthA === matchLengthB ? 0 : matchLengthB < matchLengthA ? 1 : -1;
}

function fallbackCompare<T>(
  itemA: T,
  itemB: T,
  query: IPreparedQuery,
  accessor: IItemAccessor<T>,
): number {
  // check for label + description length and prefer shorter
  const labelA = accessor.getItemLabel(itemA) || '';
  const labelB = accessor.getItemLabel(itemB) || '';
  const descriptionA = accessor.getItemDescription(itemA);
  const descriptionB = accessor.getItemDescription(itemB);
  const labelDescriptionALength = labelA.length + (descriptionA ? descriptionA.length : 0);
  const labelDescriptionBLength = labelB.length + (descriptionB ? descriptionB.length : 0);
  if (labelDescriptionALength !== labelDescriptionBLength) {
    return labelDescriptionALength - labelDescriptionBLength;
  }

  // check for path length and prefer shorter
  const pathA = accessor.getItemPath(itemA);
  const pathB = accessor.getItemPath(itemB);
  if (pathA && pathB && pathA.length !== pathB.length) return pathA.length - pathB.length;

  // 7.) equal scores and equal lengths → compare by label (locale-aware)
  if (labelA !== labelB) return compareAnything(labelA, labelB, query.normalized);
  if (descriptionA && descriptionB && descriptionA !== descriptionB) {
    return compareAnything(descriptionA, descriptionB, query.normalized);
  }
  if (pathA && pathB && pathA !== pathB) return compareAnything(pathA, pathB, query.normalized);
  return 0;
}

// ── comparers.ts (the reference compareAnything chain) ───────────────────────

/** numeric:true + sensitivity:'base' collator (comparers.ts
 *  intlFileNameCollatorBaseNumeric, created lazily upstream). */
let fileNameCollator: Intl.Collator | null = null;
let fileNameCollatorNumeric: boolean | null = null;

function getFileNameCollator(): { compare(a: string, b: string): number; numeric: boolean } {
  if (!fileNameCollator) {
    fileNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    fileNameCollatorNumeric = fileNameCollator.resolvedOptions().numeric === true;
  }
  return { compare: (a, b) => fileNameCollator!.compare(a, b), numeric: fileNameCollatorNumeric === true };
}

/** comparers.ts compareFileNames — numeric collator, unicode-disambiguated. */
function compareFileNames(one: string, other: string): number {
  const collator = getFileNameCollator();
  const result = collator.compare(one, other);
  // Using the numeric option will make compare(`foo1`, `foo01`) === 0. Disambiguate.
  if (collator.numeric && result === 0 && one !== other) {
    return one < other ? -1 : 1;
  }
  return result;
}

/** comparers.ts compareByPrefix — prefix matches first, shorter first. */
function compareByPrefix(one: string, other: string, lookFor: string): number {
  const elementAName = one.toLowerCase();
  const elementBName = other.toLowerCase();
  const elementAPrefixMatch = elementAName.startsWith(lookFor);
  const elementBPrefixMatch = elementBName.startsWith(lookFor);
  if (elementAPrefixMatch !== elementBPrefixMatch) {
    return elementAPrefixMatch ? -1 : 1;
  }
  if (elementAPrefixMatch && elementBPrefixMatch) {
    // Same prefix: sort shorter matches to the top (more precise).
    if (elementAName.length < elementBName.length) return -1;
    if (elementAName.length > elementBName.length) return 1;
  }
  return 0;
}

/** comparers.ts compareAnything — prefix → suffix → file name → name. */
function compareAnything(labelA: string, labelB: string, query: string): number {
  const elementAName = labelA.toLowerCase();
  const elementBName = labelB.toLowerCase();

  // Sort prefix matches over non prefix matches
  const prefixCompare = compareByPrefix(labelA, labelB, query);
  if (prefixCompare) return prefixCompare;

  // Sort suffix matches over non suffix matches
  const elementASuffixMatch = elementAName.endsWith(query);
  const elementBSuffixMatch = elementBName.endsWith(query);
  if (elementASuffixMatch !== elementBSuffixMatch) {
    return elementASuffixMatch ? -1 : 1;
  }

  // Understand file names
  const r = compareFileNames(elementAName, elementBName);
  if (r !== 0) return r;

  // Compare by name
  return elementAName.localeCompare(elementBName);
}

// ── scoreFuzzy2 (filters.ts fuzzyScore — the symbol-picker scorer) ───────────
//
// WAVE13-S4: the '@'/'#' symbol pickers in the reference do NOT reuse the
// quick-pick matrix scorer above — gotoSymbolQuickAccess.ts:303 and the
// abstract editor provider (editor/contrib/quickAccess/browser/
// gotoSymbolQuickAccess.ts:302-312) call scoreFuzzy2 (fuzzyScorer.ts:291),
// which is a thin wrapper over filters.ts fuzzyScore with the options
// { firstMatchCanBeWeak: true, boostFullMatch: true } (fuzzyScorer.ts:325)
// and converts the FuzzyScore table into IMatch[] through filters.ts
// createMatches(score) (fuzzyScorer.ts:8 imports it as createFuzzyMatches,
// fuzzyScorer.ts:330). Ported 1:1 below (filters.ts:503-914):
//   · isPatternInWord — in-order subsequence precheck, filling the min-word-
//     position table (filters.ts:631-643);
//   · _fillInMaxWordMatchPos (filters.ts:835-845);
//   · _doScore — common-prefix +7/+5, upper-case hump +7/+5 + gap location,
//     separator hit +5, post-separator +5 + gap location, first-char gap
//     penalty −3/−5, new-match +2 at a gap location, contiguous +1 (not at a
//     gap), trailing gap normalization −3/−5 (filters.ts:847-914);
//   · fuzzyScore — the DP walk with LeftLeft/Left/Diag arrows, −5 gap-start
//     penalties, contiguous-run overturn, full-match boost +2 and −1 per
//     skipped leading word char (filters.ts:683-833).

/** filters.ts:656 — [score, wordStart, …match positions (reversed)]. */
export type FuzzyScore2Table = [score: number, wordStart: number, ...matches: number[]];

const FUZZY_MAX_LEN = 128; // filters.ts:521 _maxLen

function initFuzzyTable(): number[][] {
  const table: number[][] = [];
  const row: number[] = [];
  for (let i = 0; i <= FUZZY_MAX_LEN; i++) row[i] = 0;
  for (let i = 0; i <= FUZZY_MAX_LEN; i++) table.push(row.slice(0));
  return table;
}

function initFuzzyArr(maxLen: number): number[] {
  const row: number[] = [];
  for (let i = 0; i <= maxLen; i++) row[i] = 0;
  return row;
}

const _minWordMatchPos = initFuzzyArr(2 * FUZZY_MAX_LEN);
const _maxWordMatchPos = initFuzzyArr(2 * FUZZY_MAX_LEN);
const _diag = initFuzzyTable();
const _table = initFuzzyTable();
const _arrows = initFuzzyTable();

const ARROW_DIAG = 1;
const ARROW_LEFT = 2;
const ARROW_LEFT_LEFT = 3;

/** filters.ts:631 isPatternInWord (optionally filling the min table). */
function isPatternInWord(
  patternLow: string,
  patternPos: number,
  patternLen: number,
  wordLow: string,
  wordPos: number,
  wordLen: number,
  fillMinWordPosArr = false,
): boolean {
  while (patternPos < patternLen && wordPos < wordLen) {
    if (patternLow[patternPos] === wordLow[wordPos]) {
      if (fillMinWordPosArr) {
        _minWordMatchPos[patternPos] = wordPos;
      }
      patternPos += 1;
    }
    wordPos += 1;
  }
  return patternPos === patternLen; // pattern must be exhausted
}

/** filters.ts:835 _fillInMaxWordMatchPos. */
function fillInMaxWordMatchPos(
  patternLen: number,
  wordLen: number,
  patternStart: number,
  wordStart: number,
  patternLow: string,
  wordLow: string,
): void {
  let patternPos = patternLen - 1;
  let wordPos = wordLen - 1;
  while (patternPos >= patternStart && wordPos >= wordStart) {
    if (patternLow[patternPos] === wordLow[wordPos]) {
      _maxWordMatchPos[patternPos] = wordPos;
      patternPos--;
    }
    wordPos--;
  }
}

/** filters.ts:578 isSeparatorAtPos (emoji check elided — plain ASCII set). */
function isSeparatorAtPos(value: string, index: number): boolean {
  if (index < 0 || index >= value.length) return false;
  switch (value.charCodeAt(index)) {
    case 95: // _
    case 45: // -
    case 46: // .
    case 32: // ' '
    case 47: // /
    case 92: // '\'
    case 39: // '\''
    case 34: // '"'
    case 58: // :
    case 36: // $
    case 60: // <
    case 62: // >
    case 40: // (
    case 41: // )
    case 91: // [
    case 93: // ]
    case 123: // {
    case 125: // }
      return true;
    default:
      return false;
  }
}

/** filters.ts:613 isWhitespaceAtPos. */
function isWhitespaceAtPos(value: string, index: number): boolean {
  if (index < 0 || index >= value.length) return false;
  const code = value.charCodeAt(index);
  return code === 32 || code === 9;
}

/** filters.ts:627 isUpperCaseAtPos. */
function isUpperCaseAtPos(pos: number, word: string, wordLow: string): boolean {
  return word[pos] !== wordLow[pos];
}

/** filters.ts:847 _doScore — one (patternPos, wordPos) cell score. */
function doScoreCell(
  pattern: string,
  patternLow: string,
  patternPos: number,
  patternStart: number,
  word: string,
  wordLow: string,
  wordPos: number,
  wordLen: number,
  wordStart: number,
  newMatchStart: boolean,
  outFirstMatchStrong: boolean[],
): number {
  if (patternLow[patternPos] !== wordLow[wordPos]) {
    return Number.MIN_SAFE_INTEGER;
  }

  let score = 1;
  let isGapLocation = false;
  if (wordPos === patternPos - patternStart) {
    // common prefix: `foobar <-> foobaz`
    score = pattern[patternPos] === word[wordPos] ? 7 : 5;
  } else if (
    isUpperCaseAtPos(wordPos, word, wordLow) &&
    (wordPos === 0 || !isUpperCaseAtPos(wordPos - 1, word, wordLow))
  ) {
    // hitting upper-case: `foo <-> forOthers`
    score = pattern[patternPos] === word[wordPos] ? 7 : 5;
    isGapLocation = true;
  } else if (isSeparatorAtPos(wordLow, wordPos) && (wordPos === 0 || !isSeparatorAtPos(wordLow, wordPos - 1))) {
    // hitting a separator: `. <-> foo.bar`
    score = 5;
  } else if (isSeparatorAtPos(wordLow, wordPos - 1) || isWhitespaceAtPos(wordLow, wordPos - 1)) {
    // post separator: `foo <-> bar_foo`
    score = 5;
    isGapLocation = true;
  }

  if (score > 1 && patternPos === patternStart) {
    outFirstMatchStrong[0] = true;
  }

  if (!isGapLocation) {
    isGapLocation =
      isUpperCaseAtPos(wordPos, word, wordLow) ||
      isSeparatorAtPos(wordLow, wordPos - 1) ||
      isWhitespaceAtPos(wordLow, wordPos - 1);
  }

  if (patternPos === patternStart) {
    // first character in pattern
    if (wordPos > wordStart) {
      // the first pattern character would match a word character that is not
      // at the word start, so introduce a penalty for the gap before it.
      score -= isGapLocation ? 3 : 5;
    }
  } else if (newMatchStart) {
    // beginning of a new match (gap before this location)
    score += isGapLocation ? 2 : 0;
  } else {
    // part of a contiguous match — slight bonus unless a gap location.
    score += isGapLocation ? 0 : 1;
  }

  if (wordPos + 1 === wordLen) {
    // normalize for matches that end at the last word character.
    score -= isGapLocation ? 3 : 5;
  }

  return score;
}

/**
 * filters.ts:683 fuzzyScore — pattern×word DP with gap penalties.
 * Returns undefined when there is no match.
 */
function fuzzyScoreFilters(
  pattern: string,
  patternLow: string,
  patternStart: number,
  word: string,
  wordLow: string,
  wordStart: number,
  options: { firstMatchCanBeWeak: boolean; boostFullMatch: boolean },
): FuzzyScore2Table | undefined {
  const patternLen = pattern.length > FUZZY_MAX_LEN ? FUZZY_MAX_LEN : pattern.length;
  const wordLen = word.length > FUZZY_MAX_LEN ? FUZZY_MAX_LEN : word.length;

  if (patternStart >= patternLen || wordStart >= wordLen || patternLen - patternStart > wordLen - wordStart) {
    return undefined;
  }

  // In-order subsequence precheck (fills the min-word-position table).
  if (!isPatternInWord(patternLow, patternStart, patternLen, wordLow, wordStart, wordLen, true)) {
    return undefined;
  }

  fillInMaxWordMatchPos(patternLen, wordLen, patternStart, wordStart, patternLow, wordLow);

  let row: number = 1;
  let column: number = 1;
  let patternPos = patternStart;
  let wordPos = wordStart;

  const hasStrongFirstMatch = [false];

  for (row = 1, patternPos = patternStart; patternPos < patternLen; row++, patternPos++) {
    const minWordMatchPos = _minWordMatchPos[patternPos];
    const maxWordMatchPos = _maxWordMatchPos[patternPos];
    const nextMaxWordMatchPos = patternPos + 1 < patternLen ? _maxWordMatchPos[patternPos + 1] : wordLen;

    for (column = minWordMatchPos - wordStart + 1, wordPos = minWordMatchPos; wordPos < nextMaxWordMatchPos; column++, wordPos++) {
      let score = Number.MIN_SAFE_INTEGER;
      let canComeDiag = false;

      if (wordPos <= maxWordMatchPos) {
        score = doScoreCell(
          pattern,
          patternLow,
          patternPos,
          patternStart,
          word,
          wordLow,
          wordPos,
          wordLen,
          wordStart,
          _diag[row - 1][column - 1] === 0,
          hasStrongFirstMatch,
        );
      }

      let diagScore = 0;
      if (score !== Number.MIN_SAFE_INTEGER) {
        canComeDiag = true;
        diagScore = score + _table[row - 1][column - 1];
      }

      const canComeLeft = wordPos > minWordMatchPos;
      const leftScore = canComeLeft ? _table[row][column - 1] + (_diag[row][column - 1] > 0 ? -5 : 0) : 0; // penalty for a gap start

      const canComeLeftLeft = wordPos > minWordMatchPos + 1 && _diag[row][column - 1] > 0;
      const leftLeftScore = canComeLeftLeft ? _table[row][column - 2] + (_diag[row][column - 2] > 0 ? -5 : 0) : 0; // penalty for a gap start

      if (canComeLeftLeft && (!canComeLeft || leftLeftScore >= leftScore) && (!canComeDiag || leftLeftScore >= diagScore)) {
        // always prefer choosing left left to jump over a diagonal because that
        // means a match is earlier in the word
        _table[row][column] = leftLeftScore;
        _arrows[row][column] = ARROW_LEFT_LEFT;
        _diag[row][column] = 0;
      } else if (canComeLeft && (!canComeDiag || leftScore >= diagScore)) {
        // always prefer choosing left since that means a match is earlier in the word
        _table[row][column] = leftScore;
        _arrows[row][column] = ARROW_LEFT;
        _diag[row][column] = 0;
      } else if (canComeDiag) {
        _table[row][column] = diagScore;
        _arrows[row][column] = ARROW_DIAG;
        _diag[row][column] = _diag[row - 1][column - 1] + 1;
      } else {
        // filters.ts throws "not possible"; a defensive no-op keeps the port
        // total (the state machine above covers every reachable combination).
        _table[row][column] = 0;
        _arrows[row][column] = ARROW_LEFT;
        _diag[row][column] = 0;
      }
    }
  }

  if (!hasStrongFirstMatch[0] && !options.firstMatchCanBeWeak) {
    return undefined;
  }

  row--;
  column--;

  const result: FuzzyScore2Table = [_table[row][column], wordStart];

  let backwardsDiagLength = 0;
  let maxMatchColumn = 0;

  while (row >= 1) {
    // Find the column where we go diagonally up
    let diagColumn = column;
    do {
      const arrow = _arrows[row][diagColumn];
      if (arrow === ARROW_LEFT_LEFT) {
        diagColumn = diagColumn - 2;
      } else if (arrow === ARROW_LEFT) {
        diagColumn = diagColumn - 1;
      } else {
        // found the diagonal
        break;
      }
    } while (diagColumn >= 1);

    // Overturn the "forwards" decision if keeping the "backwards" diagonal
    // would give a better match
    if (
      backwardsDiagLength > 1 && // only if we would have a contiguous match of 3 characters
      patternLow[patternStart + row - 1] === wordLow[wordStart + column - 1] && // only if we can do a contiguous match diagonally
      !isUpperCaseAtPos(diagColumn + wordStart - 1, word, wordLow) && // only if the forwards chosen diagonal is not an uppercase
      backwardsDiagLength + 1 > _diag[row][diagColumn] // only if our contiguous match would be longer
    ) {
      diagColumn = column;
    }

    if (diagColumn === column) {
      // this is a contiguous match
      backwardsDiagLength++;
    } else {
      backwardsDiagLength = 1;
    }

    if (!maxMatchColumn) {
      // remember the last matched column
      maxMatchColumn = diagColumn;
    }

    row--;
    column = diagColumn - 1;
    result.push(column);
  }

  if (wordLen - wordStart === patternLen && options.boostFullMatch) {
    // the word matches the pattern with all characters!
    result[0] += 2;
  }

  // Add 1 penalty for each skipped character in the word
  const skippedCharsCount = maxMatchColumn - patternLen;
  result[0] -= skippedCharsCount;

  return result;
}

/** filters.ts:503 createMatches(score) — FuzzyScore table → IMatch[]. */
function createMatchesFromFuzzyScore(score: FuzzyScore2Table | undefined): IMatch[] {
  if (typeof score === 'undefined') return [];
  const res: IMatch[] = [];
  const wordPos = score[1];
  for (let i = score.length - 1; i > 1; i--) {
    const pos = score[i] + wordPos;
    const last = res[res.length - 1];
    if (last && last.end === pos) {
      last.end = pos + 1;
    } else {
      res.push({ start: pos, end: pos + 1 });
    }
  }
  return res;
}

/**
 * scoreFuzzy2 — fuzzyScorer.ts:291: filters.fuzzyScore with the symbol-picker
 * options { firstMatchCanBeWeak: true, boostFullMatch: true } (fuzzyScorer.ts:325),
 * multi-value queries scored per piece and merged (fuzzyScorer.ts:295-322).
 * Returns [undefined, []] when there is no match.
 */
export function scoreFuzzy2(
  target: string,
  query: IPreparedQuery | IPreparedQueryPiece,
): [number | undefined, IMatch[]] {
  const preparedQuery = query as IPreparedQuery;
  if (preparedQuery.values && preparedQuery.values.length > 1) {
    let totalScore = 0;
    const totalMatches: IMatch[] = [];
    for (const queryPiece of preparedQuery.values) {
      const [score, matches] = scoreFuzzy2Single(target, queryPiece);
      if (typeof score !== 'number') {
        // if a single query value does not match, return with no score
        return [undefined, []];
      }
      totalScore += score;
      totalMatches.push(...matches);
    }
    return [totalScore, normalizeMatches(totalMatches)];
  }
  return scoreFuzzy2Single(target, query);
}

function scoreFuzzy2Single(
  target: string,
  query: IPreparedQueryPiece,
): [number | undefined, IMatch[]] {
  const score = fuzzyScoreFilters(
    query.normalized,
    query.normalizedLowercase,
    0,
    target,
    target.toLowerCase(),
    0,
    { firstMatchCanBeWeak: true, boostFullMatch: true },
  );
  if (!score) {
    return [undefined, []];
  }
  return [score[0], createMatchesFromFuzzyScore(score)];
}

// ── Word matching (filters.ts — the command palette WORD_FILTER) ─────────────

function isWhitespaceCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

/** Natural word separators (subset of the monaco editor word separators). */
const WORD_SEPARATORS = new Set<number>();
'()[]{}<>`\'"-/;:,.?!'
  .split('')
  .forEach((s) => WORD_SEPARATORS.add(s.charCodeAt(0)));

function isWordSeparator(code: number): boolean {
  return isWhitespaceCode(code) || WORD_SEPARATORS.has(code);
}

function charactersMatch(codeA: number, codeB: number): boolean {
  return codeA === codeB || (isWordSeparator(codeA) && isWordSeparator(codeB));
}

function joinMatch(head: IMatch, tail: IMatch[]): IMatch[] {
  if (tail.length === 0) {
    tail = [head];
  } else if (head.end === tail[0].start) {
    tail[0].start = head.start;
  } else {
    tail.unshift(head);
  }
  return tail;
}

function _matchesWords(
  word: string,
  target: string,
  wordIndex: number,
  targetIndex: number,
  contiguous: boolean,
  memo: Map<number, IMatch[] | null>,
): IMatch[] | null {
  if (wordIndex === word.length) {
    return [];
  } else if (targetIndex === target.length) {
    return null;
  }

  const memoKey = wordIndex * (target.length + 1) + targetIndex;
  const cached = memo.get(memoKey);
  if (cached !== undefined) {
    return cached ? cached.map((m) => ({ start: m.start, end: m.end })) : null;
  }

  const computed = _matchesWordsCompute(word, target, wordIndex, targetIndex, contiguous, memo);
  memo.set(memoKey, computed ? computed.map((m) => ({ start: m.start, end: m.end })) : null);
  return computed;
}

function _matchesWordsCompute(
  word: string,
  target: string,
  wordIndex: number,
  targetIndex: number,
  contiguous: boolean,
  memo: Map<number, IMatch[] | null>,
): IMatch[] | null {
  if (!charactersMatch(word.charCodeAt(wordIndex), target.charCodeAt(targetIndex))) {
    return null;
  }

  // rest of the word must match starting at the next target character; when
  // not matching contiguously, keep retrying the rest at each word start
  // (the current char may be standing in for a word separator).
  let result = _matchesWords(word, target, wordIndex + 1, targetIndex + 1, contiguous, memo);
  if (!contiguous) {
    let nextWordIndex = targetIndex + 1;
    while (!result && (nextWordIndex = nextWord(target, nextWordIndex)) < target.length) {
      result = _matchesWords(word, target, wordIndex + 1, nextWordIndex, contiguous, memo);
      nextWordIndex++;
    }
  }

  if (!result) {
    return null;
  }

  // If the characters don't exactly match they must be word separators (see
  // charactersMatch) — keep the tail result but exclude this position.
  if (word.charCodeAt(wordIndex) !== target.charCodeAt(targetIndex)) {
    return result;
  }

  return joinMatch({ start: targetIndex, end: targetIndex + 1 }, result);
}

function nextWord(word: string, start: number): number {
  for (let i = start; i < word.length; i++) {
    if (isWordSeparator(word.charCodeAt(i)) || (i > 0 && isWordSeparator(word.charCodeAt(i - 1)))) {
      return i;
    }
  }
  return word.length;
}

/** Match `word` against beginnings of the words in `target` (filters.ts
 *  matchesWords) — 'gp' / 'g p' match "Git: Pull". */
export function matchesWords(word: string, target: string, contiguous = false): IMatch[] | null {
  if (!target || target.length === 0) return null;
  if (!word) return null;

  let result: IMatch[] | null = null;
  let targetIndex = 0;
  const memo = new Map<number, IMatch[] | null>();
  while (targetIndex < target.length) {
    result = _matchesWords(word.toLowerCase(), target.toLowerCase(), 0, targetIndex, contiguous, memo);
    if (result !== null) break;
    targetIndex = nextWord(target, targetIndex + 1);
  }
  return result;
}

/** Case-insensitive contiguous substring match (filters.ts
 *  matchesBaseContiguousSubString minus unicode normalization). */
export function matchesBaseContiguousSubString(word: string, target: string): IMatch[] | null {
  if (word.length > target.length) return null;
  const index = target.toLowerCase().indexOf(word.toLowerCase());
  if (index === -1) return null;
  return [{ start: index, end: index + word.length }];
}
