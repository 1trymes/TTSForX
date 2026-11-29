/** Language conditioning supported by the official Supertonic 3 release. */

export const DEFAULT_TTS_LANGUAGE = 'en';

export const SUPPORTED_TTS_LANGUAGES = [
  'en',
  'ko',
  'ja',
  'ar',
  'bg',
  'cs',
  'da',
  'de',
  'el',
  'es',
  'et',
  'fi',
  'fr',
  'hi',
  'hr',
  'hu',
  'id',
  'it',
  'lt',
  'lv',
  'nl',
  'pl',
  'pt',
  'ro',
  'ru',
  'sk',
  'sl',
  'sv',
  'tr',
  'uk',
  'vi',
] as const;

const SUPPORTED = new Set<string>(SUPPORTED_TTS_LANGUAGES);

/**
 * Lightweight Unicode-script fallback when X omits `lang` or reports `und`
 * (common on X Articles, Notes, and short non-Latin posts).
 */
export function detectScriptLanguage(text: string): string | null {
  if (!text) return null;
  if (/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/u.test(text)) return 'ko';
  if (/[\u3040-\u30FF]/u.test(text)) return 'ja';
  if (/[\u0600-\u06FF]/u.test(text)) return 'ar';
  if (/[\u0900-\u097F]/u.test(text)) return 'hi';
  if (/[\u0370-\u03FF]/u.test(text)) return 'el';
  if (/[\u0400-\u04FF]/u.test(text)) {
    return /[іїєґІЇЄҐ]/u.test(text) ? 'uk' : 'ru';
  }
  return null;
}

/** Normalize a BCP-47 value from X (for example en-GB → en). */
export function normalizeTtsLanguage(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_TTS_LANGUAGE;
  const primary = value.trim().toLowerCase().split(/[-_]/, 1)[0] ?? '';
  return SUPPORTED.has(primary) ? primary : DEFAULT_TTS_LANGUAGE;
}

/**
 * Resolve the Supertonic 3 conditioning language from X's `lang` metadata,
 * falling back to script detection when X leaves `lang` empty or `und`.
 */
export function resolveTtsLanguage(
  value: unknown,
  fallbackText?: string,
): string {
  if (typeof value === 'string') {
    const primary = value.trim().toLowerCase().split(/[-_]/, 1)[0] ?? '';
    if (SUPPORTED.has(primary)) return primary;
  }
  if (fallbackText) {
    const detected = detectScriptLanguage(fallbackText);
    if (detected && SUPPORTED.has(detected)) return detected;
  }
  return DEFAULT_TTS_LANGUAGE;
}

export function isSupportedTtsLanguage(value: string): boolean {
  return SUPPORTED.has(value);
}
