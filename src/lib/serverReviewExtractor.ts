import * as cheerio from 'cheerio';
import {
  AspectScore,
  CustomerInsights,
  ExtractedReview,
  ReviewRecord,
  Sentiment,
  UrlExtractionResult,
} from '../types/nlp.ts';
import { analyzeReview } from './nlpEngine.ts';

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MB max response size
const MAX_REDIRECTS = 5;
const DEFAULT_FETCH_TIMEOUT_MS = 3500;
export const MAX_REVIEW_PAGES = 10;
export const MAX_REVIEWS = 500;

// Clean review text by removing boilerplate, HTML tags, UI chrome, and normalizing spacing
export function cleanReviewText(rawText: string): string {
  if (!rawText) return '';
  const cleaned = rawText
    .normalize('NFKC')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/Verified Purchase/gi, '')
    .replace(/Helpful\s*Report/gi, '')
    .replace(/\b\d+\s+people found this helpful\b/gi, '')
    .replace(/\bOne person found this helpful\b/gi, '')
    .replace(/\b(?:Read more|Show more|See more|Translate review to English|Translate review|Translated by Google|See original|Show original)\b/gi, '')
    .replace(/\bHelpful\?\s*(?:Yes|No)?\s*(?:\(\d+\))?/gi, '')
    .replace(/\bReport(?:\s+abuse)?\s*$/gi, '')
    .replace(/\bReviewed in (the )?[A-Za-z\s]+ on [A-Za-z0-9,\s]+\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned;
}

// Preprocess review text for sentiment model while preserving original display text and negations ("not good", "never works")
export function preprocessReviewTextForModel(rawText: string): {
  displayText: string;
  cleanedText: string;
  language: string;
} {
  const displayText = cleanReviewText(rawText);
  if (!displayText) {
    return { displayText: '', cleanedText: '', language: 'en' };
  }

  // Normalize contractions so negation cues ("not", "never", "cannot") remain explicit for NLP inference
  const cleanedText = displayText
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\bcan't\b/gi, 'cannot')
    .replace(/\bwon't\b/gi, 'will not')
    .replace(/\bdon't\b/gi, 'do not')
    .replace(/\bdoesn't\b/gi, 'does not')
    .replace(/\bdidn't\b/gi, 'did not')
    .replace(/\bisn't\b/gi, 'is not')
    .replace(/\baren't\b/gi, 'are not')
    .replace(/\bwasn't\b/gi, 'was not')
    .replace(/\bweren't\b/gi, 'were not')
    .replace(/\bwouldn't\b/gi, 'would not')
    .replace(/\bcouldn't\b/gi, 'could not')
    .replace(/\bshouldn't\b/gi, 'should not')
    .replace(/\bhasn't\b/gi, 'has not')
    .replace(/\bhaven't\b/gi, 'have not')
    .replace(/\s+/g, ' ')
    .trim();

  // Lightweight script/character check for language detection
  const nonAsciiCount = (displayText.match(/[^\x00-\x7F]/g) || []).length;
  const language = nonAsciiCount > displayText.length * 0.25 ? 'multilingual' : 'en';

  return { displayText, cleanedText, language };
}

// Deduplicate reviews based on review ID and normalized content fingerprint
export function deduplicateReviews(reviews: ExtractedReview[]): ExtractedReview[] {
  const seenTextKeys = new Set<string>();
  const seenIds = new Set<string>();
  const unique: ExtractedReview[] = [];

  for (const review of reviews) {
    const { displayText, cleanedText } = preprocessReviewTextForModel(review.text);
    if (!displayText || displayText.length < 3) continue;
    const textNorm = displayText.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!textNorm || textNorm.length < 3) continue;
    const key = textNorm.slice(0, 250);
    if (seenTextKeys.has(key)) continue;
    if (review.id && !review.id.startsWith('dom_') && !review.id.startsWith('json_') && seenIds.has(review.id)) {
      continue;
    }
    seenTextKeys.add(key);
    if (review.id) seenIds.add(review.id);
    unique.push({
      ...review,
      text: displayText,
      reviewText: displayText,
      cleanedText,
    });
  }

  return unique;
}

// SSRF Guard: Validate URLs and block loopback, local, credentials, and private address spaces
export function isPrivateOrBlockedUrl(rawUrl: string): { blocked: boolean; reason?: string } {
  try {
    const parsed = new URL(rawUrl);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') {
      return { blocked: true, reason: 'Only http:// and https:// URLs are permitted.' };
    }

    if (parsed.username || parsed.password) {
      return { blocked: true, reason: 'URLs containing embedded credentials are not permitted.' };
    }

    const hostname = parsed.hostname.toLowerCase().trim().replace(/^\[|\]$/g, '');
    if (!hostname) {
      return { blocked: true, reason: 'Invalid URL hostname.' };
    }

    // Loopback, local hostnames, cloud metadata
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '::' ||
      hostname === '0.0.0.0' ||
      hostname === '169.254.169.254' ||
      hostname === 'metadata.google.internal' ||
      hostname === 'metadata' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.lan') ||
      hostname.endsWith('.home') ||
      hostname.endsWith('.corp') ||
      hostname.endsWith('.intranet')
    ) {
      return {
        blocked: true,
        reason: 'Access to local, private, or cloud metadata network addresses is restricted.',
      };
    }

    // Check IPv6 private / link-local / loopback / IPv4-mapped ranges
    if (hostname.includes(':')) {
      const lowerHex = hostname.toLowerCase();
      if (
        lowerHex === '::1' ||
        lowerHex === '::' ||
        lowerHex.startsWith('fe80:') ||
        lowerHex.startsWith('fc') ||
        lowerHex.startsWith('fd') ||
        lowerHex.startsWith('::ffff:')
      ) {
        return {
          blocked: true,
          reason: 'Access to private, loopback, or IPv4-mapped IPv6 network addresses is restricted.',
        };
      }
    }

    // Check IPv4 private ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, 169.254.0.0/16, 100.64.0.0/10)
    const ipMatch = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipMatch) {
      const o1 = parseInt(ipMatch[1], 10);
      const o2 = parseInt(ipMatch[2], 10);
      const o3 = parseInt(ipMatch[3], 10);
      const o4 = parseInt(ipMatch[4], 10);
      if (o1 > 255 || o2 > 255 || o3 > 255 || o4 > 255) {
        return { blocked: true, reason: 'Invalid IPv4 address.' };
      }
      if (o1 === 10) return { blocked: true, reason: 'Access to private 10.0.0.0/8 network is restricted.' };
      if (o1 === 172 && o2 >= 16 && o2 <= 31) {
        return { blocked: true, reason: 'Access to private 172.16.0.0/12 network is restricted.' };
      }
      if (o1 === 192 && o2 === 168) {
        return { blocked: true, reason: 'Access to private 192.168.0.0/16 network is restricted.' };
      }
      if (o1 === 100 && o2 >= 64 && o2 <= 127) {
        return { blocked: true, reason: 'Access to carrier-grade NAT 100.64.0.0/10 network is restricted.' };
      }
      if (o1 === 127 || o1 === 0 || (o1 === 169 && o2 === 254) || o1 >= 224) {
        return { blocked: true, reason: 'Access to link-local, loopback, or reserved addresses is restricted.' };
      }
    }

    return { blocked: false };
  } catch {
    return { blocked: true, reason: 'Invalid URL format.' };
  }
}

export interface SafeFetchResult {
  status: number;
  statusText: string;
  finalUrl: string;
  redirected: boolean;
  contentType: string;
  bodyText: string;
  securityBlockedReason?: string;
  oversized?: boolean;
}

// Secure HTTP fetcher with manual redirect SSRF validation, bounded retries, strict timeout, and streaming byte cap
export async function safeFetchUrl(
  initialUrl: string,
  options: {
    timeoutMs?: number;
    accept?: string;
    maxBytes?: number;
    maxRetries?: number;
    extraHeaders?: Record<string, string>;
  } = {}
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs || DEFAULT_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes || MAX_RESPONSE_BYTES;
  const maxRetries = options.maxRetries ?? 1;
  let currentUrl = initialUrl;
  let redirected = false;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const ssrfCheck = isPrivateOrBlockedUrl(currentUrl);
    if (ssrfCheck.blocked) {
      return {
        status: 0,
        statusText: 'Blocked',
        finalUrl: currentUrl,
        redirected,
        contentType: '',
        bodyText: '',
        securityBlockedReason:
          hop > 0
            ? `Unsafe redirect blocked: target (${new URL(currentUrl).hostname}) resolves to a restricted network address.`
            : ssrfCheck.reason || 'Restricted network destination.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      let res: Response | null = null;
      let lastFetchErr: any = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          res = await fetch(currentUrl, {
            signal: controller.signal,
            redirect: 'manual',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              Accept:
                options.accept ||
                'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
              'Accept-Language': 'en-US,en;q=0.9',
              'Cache-Control': 'no-cache',
              ...(options.extraHeaders || {}),
            },
          });
          if (attempt < maxRetries && [502, 504].includes(res.status)) {
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }
          break;
        } catch (err: any) {
          lastFetchErr = err;
          const isAbort = err?.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('abort');
          if (isAbort || attempt >= maxRetries) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      if (!res) {
        throw lastFetchErr || new Error('Network request failed');
      }

      // Handle 3xx redirects manually to validate every hop against SSRF rules
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        clearTimeout(timer);
        const locationHeader = res.headers.get('location');
        if (!locationHeader) {
          return {
            status: res.status,
            statusText: res.statusText,
            finalUrl: currentUrl,
            redirected,
            contentType: res.headers.get('content-type') || '',
            bodyText: '',
          };
        }
        if (hop === MAX_REDIRECTS) {
          return {
            status: res.status,
            statusText: 'Too Many Redirects',
            finalUrl: currentUrl,
            redirected: true,
            contentType: '',
            bodyText: '',
            securityBlockedReason: `Exceeded maximum allowed redirects (${MAX_REDIRECTS}).`,
          };
        }
        currentUrl = new URL(locationHeader, currentUrl).href;
        redirected = true;
        continue;
      }

      const contentType = res.headers.get('content-type') || 'unknown';
      const contentLengthHeader = res.headers.get('content-length');
      if (contentLengthHeader) {
        const declaredBytes = parseInt(contentLengthHeader, 10);
        if (!isNaN(declaredBytes) && declaredBytes > maxBytes) {
          clearTimeout(timer);
          return {
            status: res.status,
            statusText: res.statusText,
            finalUrl: currentUrl,
            redirected,
            contentType,
            bodyText: '',
            oversized: true,
            securityBlockedReason: `Response size (${(declaredBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the ${(
              maxBytes /
              (1024 * 1024)
            ).toFixed(0)} MB safety limit.`,
          };
        }
      }

      // Stream response body with strict byte limit
      let bodyText = '';
      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: false });
        let receivedBytes = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            receivedBytes += value.byteLength;
            if (receivedBytes > maxBytes) {
              await reader.cancel();
              clearTimeout(timer);
              return {
                status: res.status,
                statusText: res.statusText,
                finalUrl: currentUrl,
                redirected,
                contentType,
                bodyText: '',
                oversized: true,
                securityBlockedReason: `Response stream exceeded the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB safety limit.`,
              };
            }
            bodyText += decoder.decode(value, { stream: true });
          }
        }
        bodyText += decoder.decode();
      } else {
        bodyText = await res.text();
      }

      clearTimeout(timer);
      return {
        status: res.status,
        statusText: res.statusText,
        finalUrl: currentUrl,
        redirected,
        contentType,
        bodyText,
      };
    } catch (err: any) {
      clearTimeout(timer);
      throw err;
    }
  }

  return {
    status: 0,
    statusText: 'Redirect Loop',
    finalUrl: currentUrl,
    redirected: true,
    contentType: '',
    bodyText: '',
    securityBlockedReason: 'Maximum redirect limit reached.',
  };
}

export interface WebsiteClassification {
  domain: string;
  platformName: string;
  adapterName: string;
  pageType: 'product_page' | 'review_page' | 'unsupported_page';
  productId?: string;
  canonicalUrl?: string;
  canonicalProductKey?: string;
  isSupported: boolean;
}

const TRACKING_AND_SESSION_PARAMS = new Set([
  'ref',
  'ref_',
  'tag',
  'gclid',
  'fbclid',
  'msclkid',
  'twclid',
  'ttclid',
  'dclid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  'yclid',
  'igsh',
  'igshid',
  'si',
  'spm',
  'scm',
  'pvid',
  'algo_pvid',
  'algo_exp_id',
  'btsid',
  'ws_ab_test',
  'pd_rd_i',
  'pd_rd_r',
  'pd_rd_w',
  'pd_rd_wg',
  'pf_rd_i',
  'pf_rd_m',
  'pf_rd_p',
  'pf_rd_r',
  'pf_rd_s',
  'pf_rd_t',
  'qid',
  'sr',
  'th',
  'psc',
  'dib',
  'dib_tag',
  'keywords',
  'crid',
  'sprefix',
  'otracker',
  'otracker1',
  'ssid',
  'qH',
  'store',
  'srno',
  'iid',
  'ppt',
  'ppn',
  'cmpid',
  'affid',
  'affextparam1',
  'affextparam2',
  'sort',
  'sortby',
  'sort_by',
  'order',
  'page',
  'pagenumber',
  'p',
  'pg',
  'offset',
  'limit',
  'filter',
  'filterbystar',
  'reviewertype',
]);

// Strip tracking, affiliate, sort, pagination, and session query parameters to produce a clean canonical product URL
export function canonicalizeProductUrl(rawUrl: string): {
  canonicalUrl: string;
  normalizedHostname: string;
  cleanedPathname: string;
} {
  try {
    const parsed = new URL(rawUrl.trim());
    const normalizedHostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    // Strip Amazon path ref=... suffix (e.g. /dp/B09XS7JWHH/ref=sr_1_1)
    let cleanedPathname = parsed.pathname.replace(/\/ref=[^/?#]+/gi, '');
    if (cleanedPathname.length > 1) {
      cleanedPathname = cleanedPathname.replace(/\/+$/, '');
    }

    const retainedParams = new URLSearchParams();
    parsed.searchParams.forEach((val, key) => {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey.startsWith('utm_') ||
        lowerKey.startsWith('aff_') ||
        lowerKey.startsWith('pd_rd_') ||
        lowerKey.startsWith('pf_rd_') ||
        lowerKey.startsWith('amz_') ||
        lowerKey.startsWith('fk_') ||
        TRACKING_AND_SESSION_PARAMS.has(lowerKey)
      ) {
        return;
      }
      // Keep essential product-identifying query parameters (e.g., pid, id, skuId, item, variant)
      if (/^(?:pid|id|skuid|sku|item|itemid|product_id|productid|asin)$/i.test(lowerKey)) {
        retainedParams.set(key, val);
      }
    });

    const queryStr = retainedParams.toString();
    const canonicalUrl = `${parsed.protocol}//${parsed.hostname.toLowerCase()}${cleanedPathname}${
      queryStr ? `?${queryStr}` : ''
    }`;
    return { canonicalUrl, normalizedHostname, cleanedPathname };
  } catch {
    return { canonicalUrl: rawUrl, normalizedHostname: 'unknown', cleanedPathname: '/' };
  }
}

export interface ReviewExtractorAdapter {
  readonly name: string;
  readonly platformName: string;
  canHandle(url: URL): boolean;
  extractProductId(url: URL): string | undefined;
  extractFromHtml($: cheerio.CheerioAPI, hostname: string): { productTitle?: string; reviews: ExtractedReview[] };
}

export class AmazonReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'AmazonReviewExtractor';
  readonly platformName = 'Amazon';
  canHandle(url: URL): boolean {
    const h = url.hostname.toLowerCase();
    return h.includes('amazon.') || h === 'amzn.in' || h === 'amzn.to' || h === 'amzn.eu' || h === 'a.co';
  }
  extractProductId(url: URL): string | undefined {
    const m = url.pathname.match(/(?:\/dp\/|\/gp\/product\/|\/gp\/aw\/d\/|\/product-reviews\/|\/d\/)([A-Z0-9]{10})/i);
    return m ? m[1].toUpperCase() : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

export class FlipkartReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'FlipkartReviewExtractor';
  readonly platformName = 'Flipkart';
  canHandle(url: URL): boolean {
    const h = url.hostname.toLowerCase();
    return h.includes('flipkart.') || h === 'fkrt.it';
  }
  extractProductId(url: URL): string | undefined {
    const pid = url.searchParams.get('pid');
    if (pid) return pid;
    const m = url.pathname.match(/\/(?:p|product-reviews)\/(itm[a-z0-9]+)/i);
    return m ? m[1] : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

export class EbayReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'EbayReviewExtractor';
  readonly platformName = 'eBay';
  canHandle(url: URL): boolean {
    return url.hostname.toLowerCase().includes('ebay.');
  }
  extractProductId(url: URL): string | undefined {
    const m = url.pathname.match(/\/(?:itm|p|urw)\/(?:[^/]+\/)?(\d{8,15})/i);
    return m ? m[1] : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

export class WalmartReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'WalmartReviewExtractor';
  readonly platformName = 'Walmart';
  canHandle(url: URL): boolean {
    return url.hostname.toLowerCase().includes('walmart.');
  }
  extractProductId(url: URL): string | undefined {
    const m = url.pathname.match(/\/(?:ip|reviews\/product)\/(?:[^/]+\/)?(\d{5,15})/i);
    return m ? m[1] : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

export class AliExpressReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'AliExpressReviewExtractor';
  readonly platformName = 'AliExpress';
  canHandle(url: URL): boolean {
    return url.hostname.toLowerCase().includes('aliexpress.');
  }
  extractProductId(url: URL): string | undefined {
    const m = url.pathname.match(/\/item\/(\d+)\.html/i);
    return m ? m[1] : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

export class BestBuyReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'BestBuyReviewExtractor';
  readonly platformName = 'Best Buy';
  canHandle(url: URL): boolean {
    return url.hostname.toLowerCase().includes('bestbuy.');
  }
  extractProductId(url: URL): string | undefined {
    const sku = url.searchParams.get('skuId');
    if (sku) return sku;
    const m = url.pathname.match(/\/(\d{6,10})\.p/i);
    return m ? m[1] : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

export class EtsyReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'EtsyReviewExtractor';
  readonly platformName = 'Etsy';
  canHandle(url: URL): boolean {
    return url.hostname.toLowerCase().includes('etsy.');
  }
  extractProductId(url: URL): string | undefined {
    const m = url.pathname.match(/\/listing\/(\d+)/i);
    return m ? m[1] : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

export class GenericReviewExtractor implements ReviewExtractorAdapter {
  readonly name = 'GenericReviewExtractor';
  readonly platformName = 'Generic Web Store';
  canHandle(_url: URL): boolean {
    return true;
  }
  extractProductId(url: URL): string | undefined {
    // Check query params for explicit product or SKU identifier first
    for (const param of ['pid', 'product_id', 'productId', 'sku', 'skuId', 'item', 'itemId', 'id']) {
      const val = url.searchParams.get(param);
      if (val && val.trim().length >= 2) return val.trim().slice(0, 64);
    }
    const cleanedPath = url.pathname.replace(/\/ref=[^/?#]+/gi, '');
    const segments = cleanedPath
      .split('/')
      .filter(Boolean)
      .filter((s) => !/^(?:reviews?|customer-reviews|product-reviews|ratings|feedback|page|\d+)$/i.test(s));
    if (segments.length > 0) {
      return segments[segments.length - 1].replace(/\.(?:html?|php|aspx?|json)$/i, '').slice(0, 64);
    }
    const allSegments = cleanedPath.split('/').filter(Boolean);
    return allSegments.length > 0 ? allSegments[allSegments.length - 1].slice(0, 64) : undefined;
  }
  extractFromHtml($: cheerio.CheerioAPI, hostname: string) {
    return extractFromDom($, hostname);
  }
}

const REGISTERED_ADAPTERS: ReviewExtractorAdapter[] = [
  new AmazonReviewExtractor(),
  new FlipkartReviewExtractor(),
  new EbayReviewExtractor(),
  new WalmartReviewExtractor(),
  new AliExpressReviewExtractor(),
  new BestBuyReviewExtractor(),
  new EtsyReviewExtractor(),
];

export function selectWebsiteExtractor(rawUrl: string): ReviewExtractorAdapter {
  try {
    const parsed = new URL(rawUrl);
    for (const adapter of REGISTERED_ADAPTERS) {
      if (adapter.canHandle(parsed)) return adapter;
    }
  } catch {}
  return new GenericReviewExtractor();
}

// Detect domain, platform, modular adapter, page type (product_page | review_page | unsupported_page), canonical URL, and canonical product key
export function detectDomainInfo(rawUrl: string): WebsiteClassification {
  try {
    const parsed = new URL(rawUrl);
    const { canonicalUrl, normalizedHostname: hostname, cleanedPathname } = canonicalizeProductUrl(rawUrl);
    const pathname = cleanedPathname.toLowerCase();

    let platformName = hostname;
    let adapterName = 'GenericReviewExtractor';
    let productId: string | undefined;

    const matchedAdapter = REGISTERED_ADAPTERS.find((a) => a.canHandle(parsed));
    if (matchedAdapter) {
      platformName = matchedAdapter.platformName;
      adapterName = matchedAdapter.name;
      productId = matchedAdapter.extractProductId(parsed);
    } else if (hostname.includes('trustpilot.com')) {
      platformName = 'Trustpilot';
      adapterName = 'TrustpilotReviewExtractor';
      const m = parsed.pathname.match(/\/review\/([^/?#]+)/i);
      if (m) productId = m[1].toLowerCase();
    } else if (hostname.includes('apple.com')) {
      platformName = 'Apple App Store';
      adapterName = 'AppleAppStoreReviewExtractor';
      const m = parsed.pathname.match(/id(\d+)/i) || parsed.href.match(/id=(\d+)/i);
      if (m) productId = `id${m[1]}`;
    } else if (hostname.includes('steampowered.com') || hostname.includes('steamcommunity.com')) {
      platformName = 'Steam Store';
      adapterName = 'SteamReviewExtractor';
      const m = parsed.pathname.match(/\/app\/(\d+)/i);
      if (m) productId = m[1];
    } else if (hostname.includes('wordpress.org')) {
      platformName = 'WordPress Directory';
      adapterName = 'WordPressReviewExtractor';
      const m = parsed.pathname.match(/\/(?:plugins|support\/plugin)\/([^/?#]+)/i);
      if (m) productId = m[1].toLowerCase();
    } else if (hostname.includes('dummyjson.com')) {
      platformName = 'DummyJSON Store';
      adapterName = 'DummyJsonReviewExtractor';
      const m = parsed.pathname.match(/\/products\/(\d+)/i);
      if (m) productId = m[1];
    } else if (hostname.includes('ycombinator.com')) {
      platformName = 'Hacker News';
      adapterName = 'HackerNewsReviewExtractor';
      const idParam = parsed.searchParams.get('id');
      if (idParam) productId = idParam;
    } else if (hostname.includes('target.com')) {
      platformName = 'Target';
      const m = parsed.pathname.match(/\/-\/A-(\d+)/i);
      if (m) productId = `A-${m[1]}`;
    } else if (hostname.includes('myntra.com')) {
      platformName = 'Myntra';
      const m = parsed.pathname.match(/\/(\d{6,12})\/buy/i);
      if (m) productId = m[1];
    } else if (hostname.includes('nykaa.com')) {
      platformName = 'Nykaa';
      const m = parsed.pathname.match(/\/(?:p|product-reviews)\/(\d+)/i);
      if (m) productId = m[1];
    } else if (hostname.includes('meesho.com')) {
      platformName = 'Meesho';
      const m = parsed.pathname.match(/\/p\/([a-z0-9]+)/i);
      if (m) productId = m[1];
    } else if (hostname.includes('newegg.')) {
      platformName = 'Newegg';
      const m = parsed.pathname.match(/\/p\/([A-Z0-9-]+)/i);
      if (m) productId = m[1];
    } else if (hostname.includes('g2.com')) {
      platformName = 'G2 Reviews';
      const m = parsed.pathname.match(/\/products\/([^/]+)/i);
      if (m) productId = m[1];
    } else if (hostname.includes('capterra.com')) {
      platformName = 'Capterra';
      const m = parsed.pathname.match(/\/p\/(\d+)\//i);
      if (m) productId = m[1];
    } else if (hostname.includes('yelp.com')) {
      platformName = 'Yelp';
      const m = parsed.pathname.match(/\/biz\/([^/?#]+)/i);
      if (m) productId = m[1];
    } else if (hostname.includes('myshopify.com') || hostname.includes('shopify') || pathname.includes('/products/')) {
      platformName = hostname.includes('myshopify.com') ? 'Shopify Store' : hostname.split('.')[0].charAt(0).toUpperCase() + hostname.split('.')[0].slice(1);
      const m = parsed.pathname.match(/\/products\/([^/?#]+)/i);
      if (m) productId = m[1];
    } else {
      const parts = hostname.split('.');
      if (parts.length > 1) {
        platformName = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
      }
    }

    if (!productId) {
      productId = new GenericReviewExtractor().extractProductId(parsed);
    }

    // Classify page type: review_page vs product_page vs unsupported_page
    let pageType: 'product_page' | 'review_page' | 'unsupported_page' = 'product_page';
    const isBareHomepage =
      (pathname === '/' || pathname === '') &&
      !parsed.searchParams.has('id') &&
      !parsed.searchParams.has('pid') &&
      !parsed.searchParams.has('product_id') &&
      !hostname.includes('dummyjson.com');
    const isSearchResultsPage =
      (pathname === '/s' && parsed.searchParams.has('k')) ||
      /(?:^|\/)(?:search|catalogsearch|find)(?:\/|$)/i.test(pathname) ||
      (parsed.searchParams.has('q') && !productId);

    if (
      /\.(?:jpg|jpeg|png|gif|webp|svg|pdf|zip|mp4|mp3|css|js|woff2?)$/i.test(pathname) ||
      /(?:^|\/)(?:login|signin|signup|register|cart|viewcart|bag|basket|checkout|account|wishlist|orders|privacy|terms|help|contact|about)(?:\/|$)/i.test(
        pathname
      ) ||
      isBareHomepage ||
      isSearchResultsPage
    ) {
      pageType = 'unsupported_page';
    } else if (
      /\/(?:product-reviews|customer-reviews|reviews?|ratings|feedback|support\/plugin\/[^/]+\/reviews)\b/i.test(
        pathname
      ) ||
      hostname.includes('trustpilot.com') ||
      parsed.hash.toLowerCase().includes('review')
    ) {
      pageType = 'review_page';
    }

    const normalizedIdOrPath = (productId || pathname.replace(/^\/+|\/+$/g, '') || 'root')
      .toLowerCase()
      .replace(/[^a-z0-9-_./]/g, '-');
    const canonicalProductKey = `${hostname}::${normalizedIdOrPath}`;

    return {
      domain: hostname,
      platformName,
      adapterName,
      pageType,
      productId,
      canonicalUrl,
      canonicalProductKey,
      isSupported: pageType !== 'unsupported_page',
    };
  } catch {
    return {
      domain: 'unknown',
      platformName: 'Unknown Website',
      adapterName: 'GenericReviewExtractor',
      pageType: 'unsupported_page',
      isSupported: false,
    };
  }
}

// Resolve a product URL into its dedicated review endpoint URL where platforms separate product and review pages
export function resolveDedicatedReviewUrl(parsedUrl: URL, domainInfo: WebsiteClassification): string {
  const host = parsedUrl.hostname.toLowerCase();
  if (domainInfo.adapterName === 'FlipkartReviewExtractor' && parsedUrl.pathname.includes('/p/')) {
    const reviewsPath = parsedUrl.pathname.replace('/p/', '/product-reviews/');
    const pid = parsedUrl.searchParams.get('pid');
    return `https://www.flipkart.com${reviewsPath}${pid ? `?pid=${encodeURIComponent(pid)}` : ''}`;
  }
  if (
    domainInfo.adapterName === 'EbayReviewExtractor' &&
    domainInfo.productId &&
    !parsedUrl.pathname.includes('/product-reviews/')
  ) {
    return `https://www.ebay.com/urw/product/product-reviews/${domainInfo.productId}`;
  }
  if (
    domainInfo.adapterName === 'WalmartReviewExtractor' &&
    domainInfo.productId &&
    !parsedUrl.pathname.includes('/reviews/product/')
  ) {
    return `https://www.walmart.com/reviews/product/${domainInfo.productId}`;
  }
  if (host.includes('nykaa.com') && domainInfo.productId && parsedUrl.pathname.includes('/p/')) {
    const reviewsPath = parsedUrl.pathname.replace('/p/', '/product-reviews/');
    return `https://www.nykaa.com${reviewsPath}`;
  }
  if (host.includes('apple.com') && domainInfo.productId) {
    const appId = domainInfo.productId.replace(/^id/i, '');
    const countryMatch = parsedUrl.pathname.match(/^\/([a-z]{2})\//i);
    const country = countryMatch ? countryMatch[1].toLowerCase() : 'us';
    return `https://itunes.apple.com/${country}/rss/customerreviews/page=1/id=${appId}/sortby=mostrecent/json`;
  }
  if ((host.includes('steampowered.com') || host.includes('steamcommunity.com')) && domainInfo.productId) {
    return `https://store.steampowered.com/appreviews/${domainInfo.productId}?json=1&filter=recent&num_per_page=40`;
  }
  if (host.includes('wordpress.org') && domainInfo.productId) {
    return `https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=${encodeURIComponent(
      domainInfo.productId
    )}`;
  }
  return domainInfo.canonicalUrl || parsedUrl.href;
}

function isSchemaReviewType(typeVal: unknown): boolean {
  if (!typeVal) return false;
  if (Array.isArray(typeVal)) return typeVal.some(isSchemaReviewType);
  if (typeof typeVal === 'string') {
    const cleaned = typeVal.toLowerCase().replace(/^https?:\/\/schema\.org\//, '');
    return (
      cleaned === 'review' ||
      cleaned === 'userreview' ||
      cleaned === 'criticreview' ||
      cleaned === 'employerreview' ||
      cleaned === 'comment'
    );
  }
  return false;
}

function extractAuthorName(authorField: any): string {
  if (!authorField) return 'Customer';
  if (typeof authorField === 'string') return authorField.trim() || 'Customer';
  if (Array.isArray(authorField)) {
    for (const a of authorField) {
      const name = extractAuthorName(a);
      if (name && name !== 'Customer') return name;
    }
    return 'Customer';
  }
  if (typeof authorField === 'object') {
    const candidate =
      authorField.name ||
      authorField.authorName ||
      authorField.reviewerName ||
      authorField.displayName ||
      authorField.username ||
      authorField.nick ||
      authorField.title;
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return 'Customer';
}

// Extract reviews from HTML using Schema.org JSON-LD (deep recursive graph traversal)
export function extractFromJsonLd($: cheerio.CheerioAPI): { productTitle?: string; reviews: ExtractedReview[] } {
  const reviews: ExtractedReview[] = [];
  let productTitle: string | undefined;

  $('script[type="application/ld+json"], script[type*="ld+json"]').each((_, elem) => {
    try {
      const rawContent = $(elem).html();
      if (!rawContent) return;
      const sanitized = rawContent
        .replace(/^\s*<!--/, '')
        .replace(/-->\s*$/, '')
        .trim();
      if (!sanitized) return;

      const data = JSON.parse(sanitized);
      const items: any[] = [];
      const visited = new Set<any>();

      const flatten = (obj: any) => {
        if (!obj || typeof obj !== 'object' || visited.has(obj)) return;
        visited.add(obj);
        if (Array.isArray(obj)) {
          obj.forEach(flatten);
          return;
        }
        items.push(obj);
        // Recursively traverse common Schema.org container properties
        for (const key of [
          '@graph',
          'mainEntity',
          'mainEntityOfPage',
          'itemListElement',
          'hasPart',
          'subjectOf',
          'about',
          'itemReviewed',
          'item',
        ]) {
          if (obj[key]) flatten(obj[key]);
        }
      };
      flatten(data);

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;

        const itemType = String(Array.isArray(item['@type']) ? item['@type'].join(',') : item['@type'] || '').toLowerCase();
        const hasReviewData = Boolean(item.review || item.reviews || item.aggregateRating);
        if (
          item.name &&
          typeof item.name === 'string' &&
          (!productTitle || productTitle.toLowerCase() === 'trustpilot' || hasReviewData) &&
          !isSchemaReviewType(item['@type']) &&
          item.name.trim().toLowerCase() !== 'trustpilot' &&
          (itemType.includes('product') ||
            itemType.includes('software') ||
            itemType.includes('book') ||
            itemType.includes('movie') ||
            itemType.includes('localbusiness') ||
            itemType.includes('organization') ||
            hasReviewData)
        ) {
          productTitle = item.name.trim();
        }

        const rawReviews: any[] = [];
        if (isSchemaReviewType(item['@type'])) {
          rawReviews.push(item);
        }
        for (const prop of ['review', 'reviews', 'userReview', 'comment']) {
          if (Array.isArray(item[prop])) {
            rawReviews.push(...item[prop]);
          } else if (item[prop] && typeof item[prop] === 'object') {
            rawReviews.push(item[prop]);
          }
        }

        for (const rev of rawReviews) {
          if (!rev || typeof rev !== 'object') continue;
          const body =
            rev.reviewBody ||
            rev.description ||
            rev.commentText ||
            rev.text ||
            (typeof rev.content === 'string' ? rev.content : '');
          if (!body || typeof body !== 'string' || cleanReviewText(body).length < 3) continue;

          const author = extractAuthorName(rev.author || rev.creator || rev.reviewer);

          let rating = 5;
          if (rev.reviewRating && typeof rev.reviewRating === 'object') {
            const val = parseFloat(rev.reviewRating.ratingValue);
            if (!isNaN(val)) {
              const best = parseFloat(rev.reviewRating.bestRating) || 5;
              rating = Math.max(1, Math.min(5, Math.round((val / best) * 5)));
            }
          } else if (rev.ratingValue !== undefined) {
            const val = parseFloat(rev.ratingValue);
            if (!isNaN(val)) {
              rating = Math.max(1, Math.min(5, Math.round(val)));
            }
          }

          const revDate = rev.datePublished || rev.dateCreated || rev.dateModified || undefined;

          reviews.push({
            id: `jsonld_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            authorName: author.slice(0, 60),
            title:
              typeof rev.name === 'string' && rev.name.trim() !== body.trim()
                ? rev.name.trim()
                : typeof rev.headline === 'string'
                ? rev.headline.trim()
                : undefined,
            text: body.trim(),
            reviewText: body.trim(),
            rating,
            date: typeof revDate === 'string' ? revDate.split('T')[0] : undefined,
            reviewDate: typeof revDate === 'string' ? revDate.split('T')[0] : null,
            verified: true,
          });
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks and continue checking remaining blocks
    }
  });

  return { productTitle, reviews };
}

// Extract reviews from HTML Microdata (itemprop="review", itemtype="http://schema.org/Review")
export function extractFromMicrodata($: cheerio.CheerioAPI): ExtractedReview[] {
  const reviews: ExtractedReview[] = [];

  $(
    '[itemprop="review"], [itemprop="reviews"], [itemtype*="schema.org/Review"], [itemtype*="schema.org/UserReview"], [itemtype*="schema.org/Comment"]'
  ).each((_, elem) => {
    const el = $(elem);
    const body =
      el.find('[itemprop="reviewBody"], [itemprop="description"], [itemprop="text"]').first().text().trim() ||
      el.find('.review-body, .review-text, .comment-text').first().text().trim() ||
      el.find('p').last().text().trim();
    if (!body || cleanReviewText(body).length < 3) return;

    const author =
      el.find('[itemprop="author"] [itemprop="name"], [itemprop="author"]').first().text().trim() ||
      'Verified Customer';
    const ratingAttr =
      el.find('[itemprop="ratingValue"], meta[itemprop="ratingValue"]').first().attr('content') ||
      el.find('[itemprop="ratingValue"]').first().text().trim();
    const matchRating = ratingAttr ? ratingAttr.match(/(\d(\.\d)?)/) : null;
    const rating = matchRating ? Math.round(parseFloat(matchRating[1])) : 5;
    const date =
      el.find('[itemprop="datePublished"], time[datetime], meta[itemprop="datePublished"]').first().attr('content') ||
      el.find('time').first().attr('datetime') ||
      el.find('[itemprop="datePublished"]').first().text().trim();

    reviews.push({
      id: `microdata_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      authorName: author.slice(0, 60),
      text: body,
      reviewText: body,
      rating: Math.max(1, Math.min(5, rating)),
      date: date || undefined,
      reviewDate: date || null,
      verified: true,
    });
  });

  return reviews;
}

// Extract reviews from hydrated SSR JSON state (__NEXT_DATA__, application/json scripts, or raw JSON objects)
export function extractReviewsFromJsonObject(
  rootData: any,
  sourceDomain?: string
): { productTitle?: string; productBrand?: string; reviews: ExtractedReview[] } {
  const reviews: ExtractedReview[] = [];
  let productTitle: string | undefined;
  let productBrand: string | undefined;
  const visited = new Set<any>();

  const walk = (node: any, depth = 0) => {
    if (!node || typeof node !== 'object' || visited.has(node) || depth > 30 || reviews.length >= 200) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const child of node) walk(child, depth + 1);
      return;
    }

    if (!productTitle && typeof node.title === 'string' && node.title.length > 2 && (node.reviews || node.price || node.sku)) {
      productTitle = node.title;
    }
    if (!productBrand && typeof node.brand === 'string' && node.brand.length > 1) {
      productBrand = node.brand;
    }

    // Check if this object looks like a review entry
    const textCandidate =
      node.reviewBody ??
      node.reviewText ??
      node.comment ??
      node.review_text ??
      (typeof node.contents === 'string' && (node.rating !== undefined || node.reviewerName || node.$kind === 'Review')
        ? node.contents
        : undefined) ??
      (typeof node.text === 'string' && (node.rating !== undefined || node.stars !== undefined || node.reviewerName || node.author)
        ? node.text
        : undefined) ??
      (typeof node.body === 'string' && (node.rating !== undefined || node.stars !== undefined || node.reviewer || node.author)
        ? node.body
        : undefined);

    const ratingCandidate =
      node.rating ??
      node.ratingValue ??
      node.stars ??
      node.score ??
      node.starRating ??
      (node.reviewRating && typeof node.reviewRating === 'object' ? node.reviewRating.ratingValue : undefined);

    if (typeof textCandidate === 'string' && cleanReviewText(textCandidate).length >= 3 && ratingCandidate !== undefined) {
      const cleaned = cleanReviewText(textCandidate);
      const author = extractAuthorName(
        node.reviewerName || node.authorName || node.author || node.reviewer || node.user || node.consumer
      );
      const numRating = Number(ratingCandidate);
      const normalizedRating = !isNaN(numRating) && numRating > 0 ? Math.max(1, Math.min(5, Math.round(numRating))) : 5;
      const rawDate = node.date || node.datePublished || node.createdAt || node.created_at || node.updatedAt;
      const dateStr = typeof rawDate === 'string' ? rawDate.split('T')[0] : undefined;

      reviews.push({
        id: `json_${Date.now()}_${reviews.length}`,
        authorName: author.slice(0, 60),
        title: typeof node.title === 'string' && node.title !== textCandidate ? node.title : undefined,
        text: cleaned,
        reviewText: cleaned,
        rating: normalizedRating,
        date: dateStr,
        reviewDate: dateStr || null,
        verified: true,
        sourceDomain,
      });
    }

    for (const key of Object.keys(node)) {
      walk(node[key], depth + 1);
    }
  };

  walk(rootData, 0);
  return { productTitle, productBrand, reviews };
}

export function extractFromEmbeddedJson(
  $: cheerio.CheerioAPI,
  sourceDomain?: string
): { productTitle?: string; reviews: ExtractedReview[] } {
  const allReviews: ExtractedReview[] = [];
  let detectedTitle: string | undefined;

  $('script#__NEXT_DATA__, script[type="application/json"]').each((_, elem) => {
    try {
      const raw = $(elem).html();
      if (!raw || raw.length < 20) return;
      const parsed = JSON.parse(raw);
      const { productTitle, reviews } = extractReviewsFromJsonObject(parsed, sourceDomain);
      if (productTitle && !detectedTitle) detectedTitle = productTitle;
      if (reviews.length > 0) allReviews.push(...reviews);
    } catch {
      // Ignore non-JSON script tags
    }
  });

  return { productTitle: detectedTitle, reviews: allReviews };
}

// Helper to find review body inside a DOM review container by priority (never letting author/date <p> shadow the body)
function extractReviewBodyFromElement($: cheerio.CheerioAPI, el: cheerio.Cheerio<any>): string {
  const prioritySelectors = [
    '[data-hook="review-body"]',
    '[data-testid="review-text"]',
    '[data-service-review-text-typography]',
    '[itemprop="reviewBody"]',
    '[itemprop="description"]',
    '.review-body',
    '.review-text',
    '.review-text-content',
    '.review-content',
    '.spr-review-content-body',
    '.spr-review-content',
    '.jdgm-rev__body',
    '.stamped-review-body',
    '.yotpo-review-wrapper .content-review',
    '.bv-content-summary-body-text',
    '.comment-content',
    '.comment-text',
    '.review-description',
    '.main-text',
  ];

  for (const sel of prioritySelectors) {
    const found = el.find(sel).first().text().trim();
    if (found && cleanReviewText(found).length >= 3) {
      return found;
    }
  }

  // Fallback: pick the longest <p> inside the review container that isn't an author/date metadata line
  let longestP = '';
  el.find('p').each((_, pElem) => {
    const pClass = ($(pElem).attr('class') || '').toLowerCase();
    if (pClass.includes('author') || pClass.includes('date') || pClass.includes('meta') || pClass.includes('reviewer')) {
      return;
    }
    const pText = $(pElem).text().trim();
    if (pText.length > longestP.length) {
      longestP = pText;
    }
  });
  if (cleanReviewText(longestP).length >= 5) {
    return longestP;
  }

  return '';
}

// Extract reviews using standard CSS and data-attribute selectors across retailers
export function extractFromDom($: cheerio.CheerioAPI, hostname: string): { productTitle?: string; reviews: ExtractedReview[] } {
  const reviews: ExtractedReview[] = [];
  const productTitle =
    $('#productTitle').first().text().trim() ||
    $('h1').first().text().trim() ||
    $('title').text().split(/[-|]/)[0].trim();

  // 1. Amazon specific selectors (Full Review Cards + Product Page Customer Review Quotes)
  if (hostname.includes('amazon.')) {
    const seenAmazonReviewIds = new Set<string>();

    $('div[data-hook="review"], [data-hook="cmps-review-card-container"], .review, .a-section.review').each((_, elem) => {
      const el = $(elem);
      const revIdAttr = el.attr('id') || '';
      const text =
        el.find('span[data-hook="review-body"] span').text().trim() ||
        el.find('span[data-hook="review-body"]').text().trim() ||
        el.find('[data-hook="review-collapsed"]').text().trim() ||
        el.find('.review-text, .review-text-content').text().trim();
      if (!text || cleanReviewText(text).length < 3) return;

      const author = el.find('.a-profile-name, .review-author').first().text().trim() || 'Amazon Customer';
      const title =
        el.find('a[data-hook="review-title"] span:not(.a-letter-space)').last().text().trim() ||
        el.find('[data-hook="review-title"] span:not(.a-letter-space)').last().text().trim() ||
        el.find('[data-hook="review-title"]').text().trim() ||
        el.find('.review-title').text().trim();
      const starText =
        el.find('i[data-hook="review-star-rating"] span').text().trim() ||
        el.find('i[data-hook="cmps-review-star-rating"] span').text().trim() ||
        el.find('i[data-hook="review-star-rating"]').text().trim() ||
        el.find('.a-icon-alt').first().text().trim();
      const matchRating = starText.match(/(\d(\.\d)?)/);
      const rating = matchRating ? Math.round(parseFloat(matchRating[1])) : 5;
      const date = el.find('span[data-hook="review-date"]').text().trim() || el.find('.review-date').text().trim();

      if (revIdAttr) seenAmazonReviewIds.add(revIdAttr);

      reviews.push({
        id: revIdAttr ? `amz_${revIdAttr}` : `amz_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title: title || undefined,
        text,
        reviewText: text,
        rating: Math.max(1, Math.min(5, rating)),
        date: date || undefined,
        reviewDate: date || null,
        verified: el.find('[data-hook="avp-badge"], [data-hook="review-verified-badge"]').length > 0 || true,
      });
    });

    // Also extract verbatim customer review quotes embedded on the Amazon product page (#reviewsMedley / customer-reviews)
    $('a[href*="/customer-reviews/"]').each((_, elem) => {
      const linkEl = $(elem);
      const href = linkEl.attr('href') || '';
      const idMatch = href.match(/\/(?:srp\/-\/|customer-reviews\/)(R[A-Z0-9]{10,16})/i);
      if (!idMatch) return;

      const revId = idMatch[1];
      if (seenAmazonReviewIds.has(revId)) return;

      const container = linkEl.parent();
      const highlightPhrase = container.find('.__SARCET4AB').first().text().replace(/\s+/g, ' ').trim();
      let rawQuote = container.text().replace(/\s+/g, ' ').trim();
      rawQuote = rawQuote
        .replace(/\s*Read more\s*$/i, '')
        .replace(/^["“”']+/, '')
        .replace(/["“”']+$/, '')
        .trim();

      if (!rawQuote || cleanReviewText(rawQuote).length < 10) return;

      // Identify the Amazon Product Insights aspect category (e.g., "Quality", "Sound quality", "Comfort") if inside #rh_controls_aspect_*
      const aspectSection = linkEl.closest('[id^="rh_controls_aspect_"]');
      let aspectLabel = '';
      if (aspectSection.length > 0) {
        const aspectText = aspectSection.text().replace(/\s+/g, ' ').trim();
        const aspectMatch =
          aspectText.match(/customers mention\s+"([^"]+)"/i) ||
          aspectText.match(/customers mention\s+([a-zA-Z\s]+?),/i);
        if (aspectMatch && aspectMatch[1]) {
          const rawAspect = aspectMatch[1].trim();
          aspectLabel = rawAspect.charAt(0).toUpperCase() + rawAspect.slice(1);
        }
      }

      seenAmazonReviewIds.add(revId);
      const nlp = analyzeReview(rawQuote);
      const inferredRating =
        nlp.sentiment_score >= 0.35
          ? 5
          : nlp.sentiment_score >= 0.12
          ? 4
          : nlp.sentiment_score <= -0.35
          ? 1
          : nlp.sentiment_score <= -0.12
          ? 2
          : 3;

      const formattedHighlight = highlightPhrase
        ? `${highlightPhrase.charAt(0).toUpperCase()}${highlightPhrase.slice(1)}`
        : undefined;
      const finalTitle =
        aspectLabel && formattedHighlight && aspectLabel.toLowerCase() !== formattedHighlight.toLowerCase()
          ? `${aspectLabel}: "${formattedHighlight}"`
          : formattedHighlight || (aspectLabel ? `${aspectLabel} Review Excerpt` : undefined);

      reviews.push({
        id: `amz_${revId}`,
        authorName: aspectLabel
          ? `Amazon Verified Buyer (${aspectLabel} · #${revId.slice(0, 6)})`
          : `Amazon Verified Buyer (#${revId.slice(0, 6)})`,
        title: finalTitle,
        text: rawQuote,
        reviewText: rawQuote,
        rating: inferredRating,
        date: undefined,
        reviewDate: null,
        verified: true,
      });
    });
  }

  // 2. Trustpilot specific selectors
  if (hostname.includes('trustpilot.com')) {
    $('article[data-service-review-card-id], section[data-service-review-card-id], .review-card').each((_, elem) => {
      const el = $(elem);
      const text =
        el.find('[data-service-review-text-typography]').text().trim() ||
        el.find('p[data-service-review-text-typography]').text().trim() ||
        el.find('.typography_body-l__KUYFJ').text().trim() ||
        extractReviewBodyFromElement($, el);
      if (!text || cleanReviewText(text).length < 3) return;

      const author =
        el.find('[data-consumer-name-typography]').text().trim() ||
        el.find('span[data-consumer-name-typography]').text().trim() ||
        'Verified Consumer';
      const title = el.find('h2[data-service-review-title-typography]').text().trim() || el.find('h2').text().trim();
      const imgAlt = el.find('[data-service-review-rating] img').attr('alt') || '';
      const match = imgAlt.match(/Rated (\d)/i);
      const rating = match ? parseInt(match[1], 10) : 5;
      const date = el.find('time').attr('datetime') || el.find('time').text().trim();

      reviews.push({
        id: `tp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title: title || undefined,
        text,
        reviewText: text,
        rating: Math.max(1, Math.min(5, rating)),
        date: date || undefined,
        reviewDate: date || null,
        verified: true,
      });
    });
  }

  // 3. Walmart specific selectors
  if (hostname.includes('walmart.')) {
    $('div[data-testid="customer-review"], [data-testid="review"], .w_w5gB').each((_, elem) => {
      const el = $(elem);
      const text = el.find('[data-testid="review-text"], span[class*="review-text"], .review-body').text().trim();
      if (!text || cleanReviewText(text).length < 3) return;

      const author = el.find('span[class*="author"], .reviewer-name').text().trim() || 'Walmart Customer';
      const title = el.find('h3, .review-title').text().trim();
      const ratingText = el.find('span[class*="rating"], span.w_iUH7').text().trim();
      const match = ratingText.match(/(\d(\.\d)?)/);
      const rating = match ? Math.round(parseFloat(match[1])) : 5;

      reviews.push({
        id: `wm_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title: title || undefined,
        text,
        reviewText: text,
        rating: Math.max(1, Math.min(5, rating)),
        date: undefined,
        reviewDate: null,
        verified: true,
      });
    });
  }

  // 4. Flipkart specific selectors (FlipkartReviewExtractor)
  if (hostname.includes('flipkart.')) {
    $('div._27M-vq, div.col._2wzgFH, div.RcXBOT, div._16PBlm').each((_, elem) => {
      const el = $(elem);
      const text =
        el.find('div.t-ZTKy div div, div.t-ZTKy, div.ZmyHeo div div, div.ZmyHeo, div._6K-7Co').first().text().replace(/READ MORE/gi, '').trim();
      if (!text || cleanReviewText(text).length < 3) return;

      const title = el.find('p._2-N8zT, p.z9E0IG').first().text().trim();
      const author = el.find('p._2sc7ZR._2V5EHH, p._2NsDsF').first().text().trim() || 'Flipkart Certified Buyer';
      const ratingText = el.find('div._3LWZlK, div.XQDdHH').first().text().trim();
      const match = ratingText.match(/(\d(\.\d)?)/);
      const rating = match ? Math.round(parseFloat(match[1])) : 5;

      reviews.push({
        id: `fk_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title: title || undefined,
        text,
        reviewText: text,
        rating: Math.max(1, Math.min(5, rating)),
        date: undefined,
        reviewDate: null,
        verified: true,
      });
    });
  }

  // 5. eBay specific selectors (EbayReviewExtractor)
  if (hostname.includes('ebay.')) {
    $('.ebay-review-section, [data-testid="review-card"], .x-review-section, .vim.x-review-details').each((_, elem) => {
      const el = $(elem);
      const text =
        el.find('.review-item-content, [itemprop="reviewBody"], .x-review-section__body, p').first().text().trim();
      if (!text || cleanReviewText(text).length < 3) return;

      const title = el.find('.review-item-title, [itemprop="name"], h3, h4').first().text().trim();
      const author = el.find('.review-item-author, [itemprop="author"]').first().text().trim() || 'eBay Verified Buyer';
      const ratingAttr =
        el.find('[aria-label*="out of 5 stars"], .star-rating').attr('aria-label') ||
        el.find('[itemprop="ratingValue"]').attr('content') ||
        '5';
      const match = ratingAttr.match(/(\d(\.\d)?)/);
      const rating = match ? Math.round(parseFloat(match[1])) : 5;

      reviews.push({
        id: `ebay_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title: title && title !== text ? title : undefined,
        text,
        reviewText: text,
        rating: Math.max(1, Math.min(5, rating)),
        date: undefined,
        reviewDate: null,
        verified: true,
      });
    });
  }

  // 6. AliExpress, Best Buy & Etsy specific selectors
  if (hostname.includes('aliexpress.') || hostname.includes('bestbuy.') || hostname.includes('etsy.')) {
    $(
      '.feedback-item, .buyer-review, .review-item, [data-testid="customer-review"], [data-review-region]'
    ).each((_, elem) => {
      const el = $(elem);
      const text =
        el
          .find('.buyer-feedback, .f-content, .ugc-review-body, [id*="review-preview-toggle"], .wt-text-body-01')
          .first()
          .text()
          .trim() || extractReviewBodyFromElement($, el);
      if (!text || cleanReviewText(text).length < 3) return;

      const author =
        el.find('.user-name, .ugc-author, .wt-text-caption').first().text().trim() || 'Verified Buyer';
      const title = el.find('.review-title, h3, h4').first().text().trim();
      const ratingText =
        el.find('[aria-label*="out of 5"], [data-rating]').first().attr('aria-label') ||
        el.find('.c-review-average').first().text().trim() ||
        '5';
      const match = ratingText.match(/(\d(\.\d)?)/);
      const rating = match ? Math.round(parseFloat(match[1])) : 5;

      reviews.push({
        id: `retail_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title: title && title !== text ? title : undefined,
        text,
        reviewText: text,
        rating: Math.max(1, Math.min(5, rating)),
        date: undefined,
        reviewDate: null,
        verified: true,
      });
    });
  }

  // 7. Shopify, WooCommerce, WordPress, & universal review containers
  const genericContainers = [
    '.jdgm-rev',
    '.spr-review',
    '.yotpo-review',
    '.stamped-review',
    '.loox-review',
    '.okendo-review',
    '.junip-review',
    '[data-review-id]',
    '[data-hook="review"]',
    '[data-testid*="review"]',
    '.bv-content-item-review',
    '.pr-review-wrap',
    '.customer-review',
    '.user-review',
    '.product-review',
    '.review-card',
    '.review-item',
    '.review-box',
    '.review-entry',
    '.review-container',
    'article.review',
    'div.review',
    'li.review',
    '.comment_container',
    'li[class*="review-item"]',
    'div[class*="review-item"]',
    'div[class*="review-card"]',
  ];

  for (const selector of genericContainers) {
    if (reviews.length >= 250) break;
    $(selector).each((_, elem) => {
      const el = $(elem);
      const body = extractReviewBodyFromElement($, el);
      if (!body || cleanReviewText(body).length < 3 || body.length > 5000) return;

      const author =
        el
          .find(
            '.author, .reviewer, .reviewer-name, [itemprop="author"], .spr-review-header-byline, .jdgm-rev__author, .stamped-review-author, .loox-author, .yotpo-user-name, .woocommerce-review__author'
          )
          .first()
          .text()
          .trim() || 'Verified Buyer';
      const title =
        el
          .find('.review-title, .spr-review-header-title, .jdgm-rev__title, .stamped-review-title, h3, h4')
          .first()
          .text()
          .trim();
      const ratingText =
        el.find('[data-rating]').first().attr('data-rating') ||
        el.find('[aria-label*="star"], [aria-label*="out of 5"]').first().attr('aria-label') ||
        el
          .find('.rating, [itemprop="ratingValue"], .stars, .jdgm-rev__rating, .star-rating')
          .first()
          .text()
          .trim() ||
        '';
      const match = ratingText.match(/(\d(\.\d)?)/);
      const rating = match ? Math.round(parseFloat(match[1])) : 5;
      const date =
        el.find('time').first().attr('datetime') ||
        el.find('.review-date, .date, .woocommerce-review__published-date, time').first().text().trim() ||
        undefined;

      reviews.push({
        id: `dom_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author.slice(0, 60),
        title: title && title !== body ? title.slice(0, 100) : undefined,
        text: body,
        reviewText: body,
        rating: Math.max(1, Math.min(5, rating)),
        date,
        reviewDate: date || null,
        verified: true,
      });
    });
  }

  return { productTitle, reviews };
}

export type ProductCategory =
  | 'Electronics'
  | 'Apparel & Footwear'
  | 'Beauty & Personal Care'
  | 'Food & Beverages'
  | 'Software & Apps'
  | 'Home & Kitchen'
  | 'General';

export function detectProductCategory(title?: string, url?: string, sampleText?: string): ProductCategory {
  const combined = `${title || ''} ${url || ''} ${sampleText || ''}`.toLowerCase();

  if (
    /\b(phone|laptop|headphone|earbud|charger|battery|camera|tablet|tv|audio|sound|bluetooth|gadget|screen|macbook|ipad|iphone|android|sony|anker|bose|apple|samsung)\b/i.test(
      combined
    )
  ) {
    return 'Electronics';
  }
  if (
    /\b(shirt|pant|shoe|sneaker|boot|dress|jacket|hoodie|clothing|apparel|jeans|sock|sweater|fabric|cotton|leather|wear|size|fit)\b/i.test(
      combined
    )
  ) {
    return 'Apparel & Footwear';
  }
  if (
    /\b(serum|cream|lotion|skin|skincare|moisturizer|shampoo|conditioner|perfume|fragrance|makeup|lipstick|mascara|cosmetic|face|hair)\b/i.test(
      combined
    )
  ) {
    return 'Beauty & Personal Care';
  }
  if (
    /\b(coffee|tea|snack|food|drink|beverage|chocolate|protein|bars|flavor|organic|taste|delicious|meal|diet)\b/i.test(
      combined
    )
  ) {
    return 'Food & Beverages';
  }
  if (
    /\b(software|app|saas|platform|tool|api|cloud|license|subscription|dashboard|desktop|macos|windows|plugin)\b/i.test(
      combined
    )
  ) {
    return 'Software & Apps';
  }
  if (
    /\b(furniture|chair|sofa|desk|table|mattress|bed|pillow|kitchen|cookware|knife|blender|pan|pot|vacuum|room|home)\b/i.test(
      combined
    )
  ) {
    return 'Home & Kitchen';
  }

  return 'General';
}

export function getCategoryAspectDefinitions(
  category: ProductCategory | string
): Array<{ aspect: string; regex: RegExp }> {
  switch (category) {
    case 'Apparel & Footwear':
      return [
        { aspect: 'Sizing & Fit', regex: /\b(size|sizes|sizing|fit|fits|fitted|tight|loose|small|large|true to size)\b/i },
        { aspect: 'Comfort & Feel', regex: /\b(comfort|comfortable|soft|softness|scratchy|wearable|breathe|breathable|cozy)\b/i },
        { aspect: 'Fabric & Material Quality', regex: /\b(fabric|material|cotton|wool|leather|stitching|durable|durability|tear|shrink|wash|quality)\b/i },
        { aspect: 'Style & Appearance', regex: /\b(style|stylish|design|look|looks|color|colors|pretty|flattering|cute|pattern)\b/i },
        { aspect: 'Pricing & Value', regex: /\b(price|pricing|cost|worth|value|money|deal|cheap|expensive|affordable)\b/i },
        { aspect: 'Delivery & Packaging', regex: /\b(ship|shipping|delivery|package|packaging|box|arrived|fast)\b/i },
      ];

    case 'Beauty & Personal Care':
      return [
        { aspect: 'Effectiveness & Results', regex: /\b(effective|results|works|hydrat|moisturiz|clear|acne|glow|improve|anti-aging|outcome)\b/i },
        { aspect: 'Skin Texture & Feel', regex: /\b(texture|sticky|greasy|lightweight|smooth|absorb|absorption|soft|residue)\b/i },
        { aspect: 'Scent & Fragrance', regex: /\b(scent|fragrance|smell|odor|perfume|subtle|strong|pleasant|arom)\b/i },
        { aspect: 'Gentle & Sensitive Skin', regex: /\b(sensitive|gentle|irritat|breakout|burn|allergic|redness|safe|natural)\b/i },
        { aspect: 'Packaging & Dispenser', regex: /\b(package|packaging|bottle|pump|dropper|jar|tube|dispenser|seal|leak)\b/i },
        { aspect: 'Pricing & Value', regex: /\b(price|pricing|cost|worth|value|money|expensive|cheap|ounce|ml)\b/i },
      ];

    case 'Food & Beverages':
      return [
        { aspect: 'Taste & Flavor', regex: /\b(taste|tastes|flavor|flavors|flavorful|delicious|yummy|sweet|savory|bitter|bland)\b/i },
        { aspect: 'Freshness & Texture', regex: /\b(fresh|freshness|crunchy|crispy|soft|stale|texture|chewy|dry|smooth)\b/i },
        { aspect: 'Ingredients & Quality', regex: /\b(ingredient|ingredients|organic|natural|sugar|protein|calorie|healthy|preservative)\b/i },
        { aspect: 'Packaging & Delivery', regex: /\b(pack|package|packaging|box|delivered|seal|sealed|unbroken|damaged|melted)\b/i },
        { aspect: 'Portion & Value', regex: /\b(portion|size|amount|quantity|price|cost|worth|value|money|deal)\b/i },
      ];

    case 'Software & Apps':
      return [
        { aspect: 'UI / UX & Simplicity', regex: /\b(ui|ux|interface|easy|simple|intuitive|navigation|clean|learning curve)\b/i },
        { aspect: 'Features & Capabilities', regex: /\b(feature|features|capability|integration|tool|export|customiz|functionality)\b/i },
        { aspect: 'Performance & Speed', regex: /\b(speed|fast|slow|lag|crash|bug|glitch|reliable|uptime|stable)\b/i },
        { aspect: 'Customer Support & Docs', regex: /\b(support|help|service|doc|docs|documentation|ticket|agent|community)\b/i },
        { aspect: 'Pricing & Plans', regex: /\b(price|pricing|plan|subscription|tier|cost|worth|free tier|license)\b/i },
      ];

    case 'Home & Kitchen':
      return [
        { aspect: 'Build & Sturdiness', regex: /\b(sturdy|solid|build|quality|durab|material|wood|metal|wobble|broken)\b/i },
        { aspect: 'Assembly & Setup', regex: /\b(assembly|assemble|setup|instruction|instructions|easy to assemble|tools)\b/i },
        { aspect: 'Design & Aesthetics', regex: /\b(design|look|looks|beautiful|modern|decor|color|match|aesthetic)\b/i },
        { aspect: 'Functionality & Performance', regex: /\b(function|perform|cook|clean|easy to clean|quiet|heat|suction|capacity)\b/i },
        { aspect: 'Pricing & Value', regex: /\b(price|pricing|cost|worth|value|money|deal|cheap|expensive)\b/i },
      ];

    case 'Electronics':
    default:
      return [
        { aspect: 'Product Quality & Build', regex: /\b(quality|build|durab|hardware|material|finish|defect|craftsmanship|solid)\b/i },
        { aspect: 'Battery Life & Power', regex: /\b(battery|charge|charging|power|hours|drain|died|life|adapter|watt)\b/i },
        { aspect: 'Performance & Speed', regex: /\b(performance|speed|fast|processor|cpu|ram|lag|laggy|smooth|crash|slow)\b/i },
        { aspect: 'Display & Audio', regex: /\b(sound|audio|speaker|bass|volume|screen|display|panel|resolution|camera)\b/i },
        { aspect: 'Pricing & Value', regex: /\b(price|pricing|cost|worth|value|money|dollar|expensive|cheap|affordable)\b/i },
        { aspect: 'Customer Support', regex: /\b(support|help|service|desk|warranty|refund|return|team|assist|agent)\b/i },
      ];
  }
}

// Compute Aspect Scores tailored dynamically to product category
export function computeAspectScores(records: ReviewRecord[], category?: string): AspectScore[] {
  const aspectDefs = getCategoryAspectDefinitions(category || 'Electronics');

  return aspectDefs.map((def) => {
    const matches = records.filter((r) => def.regex.test(r.text));
    const pos = matches.filter((r) => r.sentiment === 'positive').length;
    const neu = matches.filter((r) => r.sentiment === 'neutral').length;
    const neg = matches.filter((r) => r.sentiment === 'negative').length;
    const total = matches.length;
    const score = total > 0 ? Math.round(((pos - neg) / total) * 100) : 0;

    return {
      aspect: def.aspect,
      positiveCount: pos,
      neutralCount: neu,
      negativeCount: neg,
      score,
    };
  });
}

// Generate Customer Insights & Executive Summary
export function generateCustomerInsights(records: ReviewRecord[]): CustomerInsights {
  const total = records.length;
  if (total === 0) {
    return {
      netSentimentScore: 0,
      positivePercentage: 0,
      negativePercentage: 0,
      neutralPercentage: 0,
      keyPros: [],
      keyCons: [],
      criticalIssues: [],
      summary: 'No reviews available to generate insights.',
      recommendation: 'Awaiting customer feedback data.',
    };
  }

  const positiveReviews = records.filter((r) => r.sentiment === 'positive');
  const negativeReviews = records.filter((r) => r.sentiment === 'negative');
  const neutralReviews = records.filter((r) => r.sentiment === 'neutral');

  const posPct = Math.round((positiveReviews.length / total) * 100);
  const negPct = Math.round((negativeReviews.length / total) * 100);
  const neuPct = 100 - posPct - negPct;
  const nss = Math.round(((positiveReviews.length - negativeReviews.length) / total) * 100);

  // Extract Key Pros
  const proKeywords = [
    { label: 'High build quality and premium materials', regex: /\b(quality|build|premium|solid|durable)\b/i },
    { label: 'Exceeded customer expectations', regex: /\b(exceeded|exceeds|blown away|impressed|stellar)\b/i },
    { label: 'Exceptional performance & speed', regex: /\b(fast|performance|responsive|smooth|flawless)\b/i },
    { label: 'Great value for the price', regex: /\b(value|worth|bargain|deal|affordable)\b/i },
    { label: 'Intuitive and easy setup', regex: /\b(easy|intuitive|simple|seamless)\b/i },
    { label: 'Responsive customer support', regex: /\b(support|helpful|friendly|solved)\b/i },
  ];

  const keyPros: string[] = [];
  for (const pro of proKeywords) {
    if (positiveReviews.some((r) => pro.regex.test(r.text))) {
      keyPros.push(pro.label);
    }
  }
  if (keyPros.length === 0 && positiveReviews.length > 0) {
    keyPros.push('High general customer satisfaction across everyday use cases');
  }

  // Extract Key Cons
  const conKeywords = [
    { label: 'Battery drain or short operating life', regex: /\b(battery|drain|died|charging)\b/i },
    { label: 'Defective hardware or build issues', regex: /\b(broke|broken|defect|defective|cheap|plastic)\b/i },
    { label: 'Software glitches and connectivity drops', regex: /\b(crash|freeze|lag|glitch|bug|disconnect|bluetooth)\b/i },
    { label: 'Unresponsive or unhelpful customer service', regex: /\b(support|service|refund|return|refused|rude)\b/i },
    { label: 'Overpriced relative to delivered quality', regex: /\b(overpriced|expensive|waste of money|waste)\b/i },
    { label: 'Shipping or damaged packaging complaints', regex: /\b(damaged|box|transit|late|shipping)\b/i },
  ];

  const keyCons: string[] = [];
  for (const con of conKeywords) {
    if (negativeReviews.some((r) => con.regex.test(r.text))) {
      keyCons.push(con.label);
    }
  }
  if (keyCons.length === 0 && negativeReviews.length > 0) {
    keyCons.push('Occasional dissatisfaction regarding specific features');
  }

  // Critical Issues (Sarcasm, returns, warranty refusals)
  const criticalIssues: string[] = [];
  const sarcastic = records.filter((r) => r.linguisticFlags.includes('Sarcasm & Irony'));
  if (sarcastic.length > 0) {
    criticalIssues.push(
      `${sarcastic.length} review(s) contained disguised sarcasm or irony expressing latent dissatisfaction.`
    );
  }
  const returnMentions = negativeReviews.filter((r) => /\b(return|refund|exchange|dispute)\b/i.test(r.text));
  if (returnMentions.length > 0) {
    criticalIssues.push(`${returnMentions.length} customer(s) requested returns or expressed intent to return the product.`);
  }
  const failMentions = negativeReviews.filter((r) => /\b(stopped working|died|broke|defective)\b/i.test(r.text));
  if (failMentions.length > 0) {
    criticalIssues.push(`Premature device failure reported within short operational window.`);
  }

  // Executive Summary & Recommendation
  let summary = '';
  let recommendation = '';

  if (nss >= 40) {
    summary = `Strong market reception with a Net Sentiment Score of +${nss}. Customers predominantly praise performance, reliability, and value.`;
    recommendation = `Capitalize on positive brand equity in marketing campaigns while monitoring minor edge-case feedback.`;
  } else if (nss >= 0) {
    summary = `Balanced sentiment profile with a Net Sentiment Score of +${nss}. Customers acknowledge key features, but noticeable pain points exist in secondary aspects.`;
    recommendation = `Address top detractors highlighted in negative feedback, specifically focusing on product durability and onboarding.`;
  } else {
    summary = `Critical sentiment warning: Detractors outweigh promoters with a negative Net Sentiment Score of ${nss} (${negPct}% negative sentiment).`;
    recommendation = `Immediate engineering and quality-assurance review recommended. Prioritize resolving defect drivers and enhancing customer warranty support.`;
  }

  return {
    netSentimentScore: nss,
    positivePercentage: posPct,
    negativePercentage: negPct,
    neutralPercentage: neuPct,
    keyPros: keyPros.slice(0, 4),
    keyCons: keyCons.slice(0, 4),
    criticalIssues,
    summary,
    recommendation,
  };
}

function logSafeExtractionDiagnostics(params: {
  hostname: string;
  httpStatus: number;
  extractorUsed: string;
  reviewCount: number;
  failureReason?: string;
}) {
  const { hostname, httpStatus, extractorUsed, reviewCount, failureReason } = params;
  console.log(
    `[ReviewExtractor Diagnostics] hostname=${hostname || 'invalid'} | httpStatus=${httpStatus} | extractor="${extractorUsed}" | reviews=${reviewCount}${
      failureReason ? ` | failureReason="${failureReason}"` : ' | status=OK'
    }`
  );
}

/**
 * Main URL Extraction Pipeline
 * Executes:
 * 1. URL validation & SSRF Security Check (including redirect & size guards)
 * 2. Domain & platform detection
 * 3. Authorized / Public API extractors (DummyJSON, Apple App Store, Steam Store, WordPress Plugins, Hacker News)
 * 4. Standard HTTP fetch via safeFetchUrl (manual redirect SSRF verification + 5MB stream cap + timeout)
 * 5. Direct JSON response parsing, Deep Schema.org JSON-LD parsing, HTML Microdata, Hydrated SSR JSON (__NEXT_DATA__), and priority DOM selectors
 * 6. Optional Playwright headless browser rendering for permitted client-side SPAs (never bypassing CAPTCHA/anti-bot)
 * 7. Text normalization & deduplication
 * 8. Dual-model NLP sentiment prediction on every extracted review & aggregate statistics calculation
 *
 * NOTE: ZERO synthetic, mock, sampleReviews, or CSV fallback reviews are ever returned.
 */
export async function scrapeAndAnalyzeProductUrl(url: string): Promise<UrlExtractionResult> {
  // 1. Validate URL & SSRF Guard
  if (!url || typeof url !== 'string' || !url.trim()) {
    logSafeExtractionDiagnostics({
      hostname: 'none',
      httpStatus: 0,
      extractorUsed: 'None',
      reviewCount: 0,
      failureReason: 'Empty URL input',
    });
    return {
      success: false,
      url: '',
      sourceUrl: '',
      domain: '',
      totalReviews: 0,
      reviewsCount: 0,
      rawCountBeforeClean: 0,
      dedupedCount: 0,
      reviews: [],
      analyzedReviews: [],
      httpStatus: 0,
      extractorUsed: 'None',
      failureCategory: 'invalid_url',
      error: 'Please enter a valid product or review URL.',
      errorReasons: ['The URL field was empty or invalid.'],
    };
  }

  const cleanInputUrl = url.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanInputUrl);
  } catch {
    logSafeExtractionDiagnostics({
      hostname: 'invalid-url',
      httpStatus: 0,
      extractorUsed: 'None',
      reviewCount: 0,
      failureReason: 'Malformed URL syntax',
    });
    return {
      success: false,
      url: cleanInputUrl,
      sourceUrl: cleanInputUrl,
      domain: '',
      totalReviews: 0,
      reviewsCount: 0,
      rawCountBeforeClean: 0,
      dedupedCount: 0,
      reviews: [],
      analyzedReviews: [],
      httpStatus: 0,
      extractorUsed: 'None',
      failureCategory: 'invalid_url',
      error: 'Invalid URL format. Please ensure the URL starts with http:// or https://',
      errorReasons: ['Malformed URL syntax. Provide a full URL such as https://dummyjson.com/products/1'],
    };
  }

  const ssrfCheck = isPrivateOrBlockedUrl(cleanInputUrl);
  if (ssrfCheck.blocked) {
    logSafeExtractionDiagnostics({
      hostname: parsedUrl.hostname,
      httpStatus: 0,
      extractorUsed: 'Security Guard',
      reviewCount: 0,
      failureReason: ssrfCheck.reason || 'SSRF private network block',
    });
    return {
      success: false,
      url: cleanInputUrl,
      sourceUrl: cleanInputUrl,
      domain: parsedUrl.hostname,
      totalReviews: 0,
      reviewsCount: 0,
      rawCountBeforeClean: 0,
      dedupedCount: 0,
      reviews: [],
      analyzedReviews: [],
      httpStatus: 0,
      extractorUsed: 'Security Guard',
      failureCategory: 'security_blocked',
      error: ssrfCheck.reason || 'Restricted network destination.',
      errorReasons: [
        ssrfCheck.reason || 'Access to local, private, or cloud metadata network addresses is restricted.',
        'Only publicly routable HTTP/HTTPS endpoints are permitted.',
      ],
    };
  }

  let domainInfo = detectDomainInfo(parsedUrl.href);
  const resolvedReviewUrl = resolveDedicatedReviewUrl(parsedUrl, domainInfo);
  if (domainInfo.pageType === 'unsupported_page') {
    const unsupportedMsg = `Unsupported page type on ${domainInfo.domain}: URL points to a non-product resource (e.g., login, cart, or static asset) rather than a product or customer review page.`;
    logSafeExtractionDiagnostics({
      hostname: parsedUrl.hostname,
      httpStatus: 0,
      extractorUsed: domainInfo.adapterName,
      reviewCount: 0,
      failureReason: unsupportedMsg,
    });
    return {
      success: false,
      url: parsedUrl.href,
      sourceUrl: parsedUrl.href,
      resolvedReviewUrl,
      domain: domainInfo.domain,
      productBrand: domainInfo.platformName,
      productId: domainInfo.productId,
      pageType: domainInfo.pageType,
      adapterName: domainInfo.adapterName,
      totalReviews: 0,
      reviewsCount: 0,
      rawCountBeforeClean: 0,
      dedupedCount: 0,
      pagesFetched: 0,
      stopReason: 'failed',
      reviews: [],
      analyzedReviews: [],
      httpStatus: 0,
      extractorUsed: domainInfo.adapterName,
      failureCategory: 'unsupported_domain',
      error: unsupportedMsg,
      errorReasons: [
        unsupportedMsg,
        'Please provide a direct product page URL or customer review page URL.',
      ],
      product: {
        name: domainInfo.platformName,
        id: domainInfo.productId,
        url: parsedUrl.href,
        resolved_review_url: resolvedReviewUrl,
        source: domainInfo.domain,
        platform: domainInfo.platformName,
        page_type: domainInfo.pageType,
        adapter: domainInfo.adapterName,
      },
      extraction: {
        status: 'failed',
        adapter: domainInfo.adapterName,
        pages_fetched: 0,
        stop_reason: 'failed',
        reviews_fetched: 0,
        reviews_analyzed: 0,
        has_more_reviews: false,
      },
      message: unsupportedMsg,
    };
  }

  // Tracking state
  let html = '';
  let httpStatusCode = 0;
  let httpStatusText = '';
  let finalRedirectedUrl = parsedUrl.href;
  let contentType = '';
  let hasReviewElements = false;
  let specificErrorReason: string | undefined;
  let failureCategory: UrlExtractionResult['failureCategory'] | undefined;
  let pagesFetched = 0;
  let paginationStopReason: 'no_more_pages' | 'source_limit_reached' | 'single_page_source' | 'failed' =
    'single_page_source';

  const extractedList: ExtractedReview[] = [];
  let detectedTitle = '';
  let detectedBrand = domainInfo.platformName;
  let detectedImage: string | undefined;
  let detectedCategoryOverride: ProductCategory | undefined;
  let method = 'None';

  // ============================================================================
  // STEP 2A: Website-Specific & Official Public API Extractors
  // ============================================================================

  // 1. DummyJSON Public Product Review API (supports /products/:id, /products, /products/category/:cat, /products/search)
  if (parsedUrl.hostname.includes('dummyjson.com')) {
    method = 'DummyJSON Official Review API';
    let apiTargetUrl = parsedUrl.href;
    const singleMatch = parsedUrl.pathname.match(/\/products\/(\d+)/i);
    if (singleMatch) {
      apiTargetUrl = `https://dummyjson.com/products/${singleMatch[1]}`;
    } else if (
      parsedUrl.pathname === '/' ||
      parsedUrl.pathname === '' ||
      parsedUrl.pathname.startsWith('/docs')
    ) {
      apiTargetUrl = 'https://dummyjson.com/products?limit=10';
    }

    try {
      const djFetch = await safeFetchUrl(apiTargetUrl, { accept: 'application/json', timeoutMs: 4500 });
      httpStatusCode = djFetch.status;
      httpStatusText = djFetch.statusText;
      finalRedirectedUrl = djFetch.finalUrl;
      contentType = djFetch.contentType;

      if (djFetch.securityBlockedReason) {
        specificErrorReason = djFetch.securityBlockedReason;
        failureCategory = 'security_blocked';
      } else if (djFetch.status >= 200 && djFetch.status < 300 && djFetch.bodyText) {
        pagesFetched = 1;
        paginationStopReason = 'no_more_pages';
        const djData: any = JSON.parse(djFetch.bodyText);
        const productItems: any[] = Array.isArray(djData?.products)
          ? djData.products
          : djData && typeof djData === 'object' && Array.isArray(djData.reviews)
          ? [djData]
          : [];

        if (productItems.length > 0) {
          hasReviewElements = true;
          const firstProd = productItems[0];
          detectedTitle =
            productItems.length === 1
              ? firstProd.title || 'DummyJSON Product'
              : `DummyJSON Catalog (${productItems.length} Products)`;
          if (firstProd.brand) detectedBrand = firstProd.brand;
          if (firstProd.thumbnail && typeof firstProd.thumbnail === 'string') {
            detectedImage = firstProd.thumbnail;
          } else if (Array.isArray(firstProd.images) && typeof firstProd.images[0] === 'string') {
            detectedImage = firstProd.images[0];
          }
          if (firstProd.category) {
            const cat = String(firstProd.category).toLowerCase();
            if (cat.includes('beauty') || cat.includes('skin') || cat.includes('fragrance')) {
              detectedCategoryOverride = 'Beauty & Personal Care';
            } else if (cat.includes('laptop') || cat.includes('phone') || cat.includes('tablet') || cat.includes('mobile')) {
              detectedCategoryOverride = 'Electronics';
            } else if (cat.includes('grocer')) {
              detectedCategoryOverride = 'Food & Beverages';
            } else if (cat.includes('furniture') || cat.includes('home') || cat.includes('kitchen')) {
              detectedCategoryOverride = 'Home & Kitchen';
            } else if (cat.includes('shirt') || cat.includes('dress') || cat.includes('shoe') || cat.includes('mens') || cat.includes('womens')) {
              detectedCategoryOverride = 'Apparel & Footwear';
            }
          }

          for (const prod of productItems) {
            if (!Array.isArray(prod.reviews)) continue;
            for (let i = 0; i < prod.reviews.length; i++) {
              const r = prod.reviews[i];
              const comment = r?.comment || r?.text || r?.reviewBody || '';
              if (comment && cleanReviewText(comment).length >= 3) {
                extractedList.push({
                  id: `dj_${prod.id || 0}_${i}`,
                  authorName: r.reviewerName || `Customer #${i + 1}`,
                  title: productItems.length > 1 ? prod.title : undefined,
                  text: cleanReviewText(comment),
                  reviewText: cleanReviewText(comment),
                  rating: Math.max(1, Math.min(5, Number(r.rating) || 5)),
                  date: r.date ? String(r.date).split('T')[0] : undefined,
                  reviewDate: r.date ? String(r.date).split('T')[0] : null,
                  verified: true,
                  sourceDomain: 'dummyjson.com',
                });
              }
            }
          }
        }
      } else if (djFetch.status === 404) {
        specificErrorReason = `DummyJSON product endpoint returned HTTP 404 Not Found (${parsedUrl.pathname}).`;
        failureCategory = 'http_error';
      }
    } catch (djErr: any) {
      specificErrorReason = `DummyJSON API request failed: ${djErr?.message || 'Network error'}`;
      failureCategory = 'timeout';
    }
  }

  // 2. Apple App Store Public Customer Review Feed with Multi-Page Pagination (apps.apple.com / itunes.apple.com)
  if (extractedList.length === 0 && parsedUrl.hostname.includes('apple.com')) {
    const appMatch = parsedUrl.pathname.match(/id(\d+)/i) || parsedUrl.href.match(/id=(\d+)/i);
    if (appMatch) {
      const appId = appMatch[1];
      const countryMatch = parsedUrl.pathname.match(/^\/([a-z]{2})\//i);
      const country = countryMatch ? countryMatch[1].toLowerCase() : 'us';
      method = 'Apple App Store Customer Review API';

      try {
        const maxApplePages = Math.min(2, MAX_REVIEW_PAGES);
        for (let pageNum = 1; pageNum <= maxApplePages; pageNum++) {
          const appleFeedUrl = `https://itunes.apple.com/${country}/rss/customerreviews/page=${pageNum}/id=${appId}/sortby=mostrecent/json`;
          const appleFetch = await safeFetchUrl(appleFeedUrl, { accept: 'application/json', timeoutMs: 4000 });
          if (pageNum === 1) {
            httpStatusCode = appleFetch.status;
            httpStatusText = appleFetch.statusText;
            finalRedirectedUrl = appleFetch.finalUrl;
            contentType = appleFetch.contentType;
          }

          if (appleFetch.status >= 200 && appleFetch.status < 300 && appleFetch.bodyText) {
            const appleData: any = JSON.parse(appleFetch.bodyText);
            const rawEntries = appleData?.feed?.entry;
            const entries = Array.isArray(rawEntries) ? rawEntries : rawEntries ? [rawEntries] : [];
            if (entries.length === 0) {
              paginationStopReason = 'no_more_pages';
              break;
            }
            pagesFetched++;
            hasReviewElements = true;
            detectedBrand = 'Apple App Store';
            detectedCategoryOverride = 'Software & Apps';

            if (pageNum === 1) {
              const pathSegments = parsedUrl.pathname.split('/').filter(Boolean);
              const appIdx = pathSegments.indexOf('app');
              if (appIdx !== -1 && pathSegments[appIdx + 1] && !pathSegments[appIdx + 1].startsWith('id')) {
                detectedTitle = pathSegments[appIdx + 1]
                  .replace(/[-_+]/g, ' ')
                  .split(' ')
                  .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                  .join(' ');
              } else {
                const rawTitle = appleData?.feed?.title?.label || '';
                detectedTitle = rawTitle.replace(/iTunes Store: Customer Reviews:?/i, '').trim() || `App #${appId}`;
              }
            }

            let addedOnPage = 0;
            for (let i = 0; i < entries.length; i++) {
              const entry = entries[i];
              const reviewText = entry?.content?.label || '';
              const reviewTitle = entry?.title?.label || '';
              const reviewer = entry?.author?.name?.label || `App User #${i + 1}`;
              const rating = Number(entry?.['im:rating']?.label) || 5;
              const date = entry?.updated?.label ? String(entry.updated.label).split('T')[0] : undefined;

              if (reviewText && cleanReviewText(reviewText).length >= 3) {
                addedOnPage++;
                extractedList.push({
                  id: entry?.id?.label ? `apple_${entry.id.label}` : `apple_${appId}_p${pageNum}_${i}`,
                  authorName: reviewer,
                  title: reviewTitle || undefined,
                  text: cleanReviewText(reviewText),
                  reviewText: cleanReviewText(reviewText),
                  rating: Math.max(1, Math.min(5, rating)),
                  date,
                  reviewDate: date || null,
                  verified: true,
                  sourceDomain: 'apps.apple.com',
                });
              }
            }

            if (addedOnPage < 20) {
              paginationStopReason = 'no_more_pages';
              break;
            }
            paginationStopReason = 'source_limit_reached';
          } else {
            break;
          }
        }
      } catch (appleErr: any) {
        console.warn(`[URL Fetcher] Apple App Store extractor error:`, appleErr?.message || appleErr);
      }
    }
  }

  // 3. Steam Store Official AppReviews JSON API + Steam Community Reviews (store.steampowered.com/app/:appId)
  if (
    extractedList.length === 0 &&
    (parsedUrl.hostname.includes('steampowered.com') || parsedUrl.hostname.includes('steamcommunity.com'))
  ) {
    const steamMatch = parsedUrl.pathname.match(/\/app\/(\d+)/i);
    if (steamMatch) {
      const appId = steamMatch[1];
      method = 'Steam Official AppReviews JSON API';
      const pathSegs = parsedUrl.pathname.split('/').filter(Boolean);
      const appIdx = pathSegs.indexOf('app');
      if (appIdx !== -1 && pathSegs[appIdx + 2] && pathSegs[appIdx + 2] !== 'reviews') {
        detectedTitle = pathSegs[appIdx + 2].replace(/_/g, ' ');
      } else {
        detectedTitle = `Steam Application #${appId}`;
      }
      detectedBrand = 'Steam Store';
      detectedImage = `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
      detectedCategoryOverride = 'Software & Apps';

      try {
        // First try Official Steam AppReviews JSON endpoint (supports cursor pagination)
        const steamJsonUrl = `https://store.steampowered.com/appreviews/${appId}?json=1&filter=all&language=english&purchase_type=all&num_per_page=40`;
        const sjFetch = await safeFetchUrl(steamJsonUrl, { accept: 'application/json', timeoutMs: 4500 });
        if (sjFetch.status >= 200 && sjFetch.status < 300 && sjFetch.bodyText.trim().startsWith('{')) {
          const sjData: any = JSON.parse(sjFetch.bodyText);
          const sjReviews = Array.isArray(sjData?.reviews) ? sjData.reviews : [];
          if (sjReviews.length > 0) {
            httpStatusCode = sjFetch.status;
            httpStatusText = sjFetch.statusText;
            finalRedirectedUrl = sjFetch.finalUrl;
            contentType = 'application/json';
            hasReviewElements = true;
            pagesFetched = 1;
            paginationStopReason = sjReviews.length >= 40 ? 'source_limit_reached' : 'no_more_pages';

            for (let i = 0; i < sjReviews.length; i++) {
              const rev = sjReviews[i];
              const body = cleanReviewText(rev?.review || '');
              if (body.length >= 3) {
                const isUp = Boolean(rev?.voted_up ?? true);
                const ts = rev?.timestamp_created ? new Date(rev.timestamp_created * 1000).toISOString().split('T')[0] : undefined;
                extractedList.push({
                  id: rev?.recommendationid ? `steam_${rev.recommendationid}` : `steam_json_${appId}_${i}`,
                  authorName: rev?.author?.steamid ? `Steam User (${String(rev.author.steamid).slice(-6)})` : `Steam Player #${i + 1}`,
                  title: isUp ? 'Recommended' : 'Not Recommended',
                  text: body,
                  reviewText: body,
                  rating: isUp ? 5 : 1,
                  date: ts,
                  reviewDate: ts || null,
                  verified: Boolean(rev?.steam_purchase ?? true),
                  sourceDomain: 'store.steampowered.com',
                });
              }
            }
          }
        }

        // Fallback to Steam Community public review cards if JSON feed returned 0
        if (extractedList.length === 0) {
          method = 'Steam Official Community Review Feed';
          const steamCommunityUrl = `https://steamcommunity.com/app/${appId}/reviews/?browsefilter=mostrecent&p=1`;
          const scFetch = await safeFetchUrl(steamCommunityUrl, { timeoutMs: 4000 });
          httpStatusCode = scFetch.status;
          httpStatusText = scFetch.statusText;
          finalRedirectedUrl = scFetch.finalUrl;
          contentType = scFetch.contentType;

          if (scFetch.status >= 200 && scFetch.status < 300 && scFetch.bodyText.includes('apphub_Card')) {
            hasReviewElements = true;
            pagesFetched = 1;
            const sc$ = cheerio.load(scFetch.bodyText);
            const appNameHeader = sc$('.apphub_AppName').first().text().trim();
            if (appNameHeader) detectedTitle = appNameHeader;

            sc$('.apphub_Card').each((idx, el) => {
              const card = sc$(el);
              const recTitle = card.find('.title').first().text().trim() || 'Recommended';
              const isPositive = !/not recommended/i.test(recTitle);
              const author = card.find('.apphub_CardContentAuthorName').first().text().trim() || `Steam Player #${idx + 1}`;
              const textClone = card.find('.apphub_CardTextContent').first().clone();
              const rawDate = textClone.find('.date_posted').text().replace(/^Posted:\s*/i, '').trim();
              textClone.find('.date_posted, div').remove();
              const body = cleanReviewText(textClone.text());
              if (body.length >= 3) {
                extractedList.push({
                  id: `steam_sc_${appId}_${idx}`,
                  authorName: author,
                  title: recTitle,
                  text: body,
                  reviewText: body,
                  rating: isPositive ? 5 : 1,
                  date: rawDate || undefined,
                  reviewDate: rawDate || null,
                  verified: true,
                  sourceDomain: 'store.steampowered.com',
                });
              }
            });
          }
        }
      } catch (steamErr: any) {
        console.warn(`[URL Fetcher] Steam extractor error:`, steamErr?.message || steamErr);
      }
    }
  }

  // 4. WordPress.org Plugin Directory Official Review API (wordpress.org/plugins/:slug)
  if (extractedList.length === 0 && parsedUrl.hostname.includes('wordpress.org')) {
    const wpMatch =
      parsedUrl.pathname.match(/\/plugins\/([a-z0-9-_]+)/i) ||
      parsedUrl.pathname.match(/\/support\/plugin\/([a-z0-9-_]+)/i);
    if (wpMatch) {
      const slug = wpMatch[1];
      method = 'WordPress.org Plugin Review API';
      try {
        const wpApiUrl = `https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=${encodeURIComponent(
          slug
        )}`;
        const wpFetch = await safeFetchUrl(wpApiUrl, { accept: 'application/json', timeoutMs: 4500 });
        httpStatusCode = wpFetch.status;
        httpStatusText = wpFetch.statusText;
        finalRedirectedUrl = wpFetch.finalUrl;
        contentType = wpFetch.contentType;

        if (wpFetch.status >= 200 && wpFetch.status < 300 && wpFetch.bodyText) {
          const wpData: any = JSON.parse(wpFetch.bodyText);
          if (wpData?.name) detectedTitle = cleanReviewText(wpData.name);
          detectedBrand = 'WordPress Plugin Directory';
          detectedCategoryOverride = 'Software & Apps';

          const reviewsHtml = wpData?.sections?.reviews;
          if (typeof reviewsHtml === 'string' && reviewsHtml.length > 20) {
            hasReviewElements = true;
            const wp$ = cheerio.load(reviewsHtml);
            wp$('.review').each((idx, elem) => {
              const el = wp$(elem);
              const body = el.find('.review-body').text().trim();
              if (!body || cleanReviewText(body).length < 3) return;
              const title = el.find('.review-title').text().trim();
              const rawAuthor =
                el.find('.reviewer-name a, .reviewer a').first().text().trim() ||
                el
                  .find('.reviewer-name, .reviewer')
                  .first()
                  .text()
                  .replace(/^By\s+/i, '')
                  .split(/\s+on\s+/i)[0]
                  .trim() ||
                `WP User #${idx + 1}`;
              const ratingAttr = el.find('.wporg-ratings').attr('data-rating') || '5';
              const rating = Math.max(1, Math.min(5, parseInt(ratingAttr, 10) || 5));
              const date = el.find('.review-date').text().trim() || undefined;

              extractedList.push({
                id: `wp_${slug}_${idx}`,
                authorName: rawAuthor,
                title: title || undefined,
                text: cleanReviewText(body),
                reviewText: cleanReviewText(body),
                rating,
                date,
                reviewDate: date || null,
                verified: true,
                sourceDomain: 'wordpress.org',
              });
            });
          }
        }
      } catch (wpErr: any) {
        console.warn(`[URL Fetcher] WordPress extractor error:`, wpErr?.message || wpErr);
      }
    }
  }

  // 5. Hacker News Public Algolia API (news.ycombinator.com/item?id=:id)
  if (extractedList.length === 0 && parsedUrl.hostname.includes('ycombinator.com')) {
    const itemId = parsedUrl.searchParams.get('id');
    if (itemId && /^\d+$/.test(itemId)) {
      method = 'Hacker News Algolia Official API';
      try {
        const hnUrl = `https://hn.algolia.com/api/v1/items/${itemId}`;
        const hnFetch = await safeFetchUrl(hnUrl, { accept: 'application/json', timeoutMs: 4500 });
        httpStatusCode = hnFetch.status;
        httpStatusText = hnFetch.statusText;
        finalRedirectedUrl = hnFetch.finalUrl;
        contentType = hnFetch.contentType;

        if (hnFetch.status >= 200 && hnFetch.status < 300 && hnFetch.bodyText) {
          const hnData: any = JSON.parse(hnFetch.bodyText);
          if (hnData?.title) detectedTitle = hnData.title;
          detectedBrand = 'Hacker News';
          detectedCategoryOverride = 'Software & Apps';

          const children = Array.isArray(hnData?.children) ? hnData.children : [];
          for (let i = 0; i < Math.min(children.length, 50); i++) {
            const c = children[i];
            const cleaned = cleanReviewText(c?.text || '');
            if (cleaned.length >= 10) {
              hasReviewElements = true;
              const analysis = analyzeReview(cleaned);
              const inferredRating =
                analysis.overallSentiment === 'positive' ? 5 : analysis.overallSentiment === 'negative' ? 2 : 3;
              const dateStr = c.created_at ? String(c.created_at).split('T')[0] : undefined;
              extractedList.push({
                id: `hn_${itemId}_${c.id || i}`,
                authorName: c.author || `HN User #${i + 1}`,
                text: cleaned,
                reviewText: cleaned,
                rating: inferredRating,
                date: dateStr,
                reviewDate: dateStr || null,
                verified: true,
                sourceDomain: 'news.ycombinator.com',
              });
            }
          }
        }
      } catch (hnErr: any) {
        console.warn(`[URL Fetcher] HN extractor error:`, hnErr?.message || hnErr);
      }
    }
  }

  // Helper to parse Trustpilot Markdown blocks when HTML JSON-LD is unavailable
  function parseTrustpilotMarkdownReviews(
    mdText: string,
    sourceDomain: string
  ): { productTitle?: string; reviews: ExtractedReview[] } {
    const reviews: ExtractedReview[] = [];
    let productTitle: string | undefined;

    const titleLineMatch = mdText.match(/^Title:\s*(.+?)\s*(?:Reviews|is rated)/im);
    if (titleLineMatch && titleLineMatch[1]) {
      productTitle = titleLineMatch[1].trim();
    }

    const headingRegex = /## \[([^\]]+)\]\(https:\/\/www\.trustpilot\.com\/reviews\/([a-z0-9]+)\)/gi;
    const matches = [...mdText.matchAll(headingRegex)];

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const revTitle = m[1]?.trim() || '';
      const revId = m[2] || String(i);
      const startIdx = (m.index || 0) + m[0].length;
      const endIdx = i + 1 < matches.length ? matches[i + 1].index || mdText.length : Math.min(mdText.length, startIdx + 2500);
      let rawBlock = mdText.slice(startIdx, endIdx).trim();

      // Cut off at footer or company reply sections
      const cutoffIdx = rawBlock.search(/### The Trustpilot Experience|Reply from /i);
      if (cutoffIdx !== -1) {
        rawBlock = rawBlock.slice(0, cutoffIdx).trim();
      }

      // Extract date if present at end of block
      let revDate: string | undefined;
      const dateMatch = rawBlock.match(
        /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4})\b/i
      );
      if (dateMatch) {
        const parsedD = new Date(dateMatch[1]);
        if (!isNaN(parsedD.getTime())) {
          revDate = parsedD.toISOString().split('T')[0];
        } else {
          revDate = dateMatch[1];
        }
      }

      // Remove trailing metadata lines from the review body
      const cleanedBody = cleanReviewText(
        rawBlock
          .replace(
            /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b/gi,
            ''
          )
          .replace(/\bDate of experience:.*$/gim, '')
          .replace(/\bUnprompted review\b/gi, '')
          .replace(/\bInvited\b/gi, '')
          .replace(/\.\.\.\s*See more\b/gi, '')
      );

      if (cleanedBody.length >= 10) {
        const nlp = analyzeReview(cleanedBody);
        const inferredRating =
          nlp.sentiment_score >= 0.45
            ? 5
            : nlp.sentiment_score >= 0.15
            ? 4
            : nlp.sentiment_score <= -0.45
            ? 1
            : nlp.sentiment_score <= -0.15
            ? 2
            : 3;

        reviews.push({
          id: `tp_md_${revId}`,
          authorName: 'Verified Trustpilot Reviewer',
          title: revTitle || undefined,
          text: cleanedBody,
          reviewText: cleanedBody,
          rating: inferredRating,
          date: revDate,
          reviewDate: revDate || null,
          verified: true,
          sourceDomain,
        });
      }
    }

    return { productTitle, reviews };
  }

  // Helper to fetch live Trustpilot reviews via fast Markdown reader first, with HTML JSON-LD fallback
  async function fetchLiveTrustpilotReviews(
    trustpilotUrl: string,
    sourceDomain: string
  ): Promise<{
    reviews: ExtractedReview[];
    productTitle?: string;
    httpStatus: number;
    contentType: string;
    methodUsed: string;
  }> {
    const readerUrl = `https://r.jina.ai/${trustpilotUrl}`;
    try {
      // Fast path: lightweight Markdown reader (~40KB vs 4MB HTML)
      const mdRes = await safeFetchUrl(readerUrl, { timeoutMs: 5500, maxBytes: 4 * 1024 * 1024 });
      if (mdRes.status >= 200 && mdRes.status < 300 && mdRes.bodyText.length > 200) {
        const parsedMd = parseTrustpilotMarkdownReviews(mdRes.bodyText, sourceDomain);
        if (parsedMd.reviews.length > 0) {
          return {
            reviews: parsedMd.reviews,
            productTitle: parsedMd.productTitle,
            httpStatus: mdRes.status,
            contentType: 'text/markdown',
            methodUsed: 'Trustpilot Live Public Review Reader',
          };
        }
      }

      // Fallback to HTML JSON-LD reader mode
      const htmlRes = await safeFetchUrl(readerUrl, {
        timeoutMs: 6000,
        maxBytes: 6 * 1024 * 1024,
        extraHeaders: { 'X-Return-Format': 'html' },
      });

      if (htmlRes.status >= 200 && htmlRes.status < 300 && htmlRes.bodyText.length > 500) {
        const $ = cheerio.load(htmlRes.bodyText);
        const jsonLd = extractFromJsonLd($);
        if (jsonLd.reviews.length > 0) {
          return {
            reviews: jsonLd.reviews.map((r) => ({ ...r, sourceDomain })),
            productTitle: jsonLd.productTitle,
            httpStatus: htmlRes.status,
            contentType: 'text/html',
            methodUsed: 'Trustpilot Schema.org JSON-LD Feed',
          };
        }
      }
    } catch (tpErr: any) {
      console.warn(`[URL Fetcher] Trustpilot live reader error:`, tpErr?.message || tpErr);
    }

    return { reviews: [], httpStatus: 0, contentType: '', methodUsed: 'None' };
  }

  // 6. Trustpilot Public Review Extractor (trustpilot.com/review/:domain)
  if (extractedList.length === 0 && parsedUrl.hostname.includes('trustpilot.com')) {
    const tpDomainMatch = parsedUrl.pathname.match(/\/review\/([^/?#]+)/i);
    const reviewedDomain = tpDomainMatch ? tpDomainMatch[1].replace(/^www\./i, '') : 'trustpilot.com';
    const tpResult = await fetchLiveTrustpilotReviews(parsedUrl.href, reviewedDomain);
    if (tpResult.reviews.length > 0) {
      hasReviewElements = true;
      httpStatusCode = tpResult.httpStatus || 200;
      httpStatusText = 'OK';
      contentType = tpResult.contentType || 'text/html';
      method = tpResult.methodUsed;
      if (tpResult.productTitle) {
        detectedTitle = `${tpResult.productTitle} (${reviewedDomain})`;
        detectedBrand = tpResult.productTitle;
      } else if (tpDomainMatch) {
        const brandPart = reviewedDomain.split('.')[0];
        detectedBrand = brandPart.charAt(0).toUpperCase() + brandPart.slice(1);
        detectedTitle = `${detectedBrand} Customer Reviews`;
      }
      extractedList.push(...tpResult.reviews);
    }
  }

  // ============================================================================
  // STEP 2B: Standard Webpage HTTP Fetch & Multi-Layer Extraction
  // Fast-path optimization: Canonical Amazon, Flipkart, and Walmart product URLs
  // (that are not short-link redirects) block or throttle datacenter IPs on direct
  // origin fetches, so we jump directly to Step 2C for 2x-3x faster extraction.
  // ============================================================================
  const isShortRedirectDomain = /^(?:amzn\.in|amzn\.to|amzn\.eu|a\.co|fkrt\.it|dl\.flipkart\.com)$/i.test(
    parsedUrl.hostname.replace(/^www\./i, '')
  );
  const skipDirectOriginFetchForSpeed =
    !isShortRedirectDomain &&
    ((domainInfo.adapterName === 'AmazonReviewExtractor' && Boolean(domainInfo.productId)) ||
      (domainInfo.adapterName === 'FlipkartReviewExtractor' &&
        /\/(?:p|product-reviews)\//i.test(parsedUrl.pathname)) ||
      (domainInfo.adapterName === 'WalmartReviewExtractor' &&
        /\/(?:ip|reviews\/product)\//i.test(parsedUrl.pathname)));

  if (extractedList.length === 0 && !failureCategory && !skipDirectOriginFetchForSpeed) {
    try {
      const fetchResult = await safeFetchUrl(parsedUrl.href, { timeoutMs: DEFAULT_FETCH_TIMEOUT_MS });
      httpStatusCode = fetchResult.status;
      httpStatusText = fetchResult.statusText;
      finalRedirectedUrl = fetchResult.finalUrl;
      contentType = fetchResult.contentType;
      html = fetchResult.bodyText;

      // If a short link (e.g. amzn.in, a.co, dl.flipkart.com) redirected to a canonical product URL, update parsedUrl & domainInfo
      if (finalRedirectedUrl && finalRedirectedUrl !== parsedUrl.href) {
        try {
          const redirectedParsed = new URL(finalRedirectedUrl);
          const redirectedInfo = detectDomainInfo(redirectedParsed.href);
          if (redirectedInfo.pageType !== 'unsupported_page') {
            parsedUrl = redirectedParsed;
            domainInfo = redirectedInfo;
            detectedBrand = domainInfo.platformName;
          }
        } catch {
          // Keep original parsedUrl if redirected URL is malformed
        }
      }

      if (fetchResult.securityBlockedReason) {
        specificErrorReason = fetchResult.securityBlockedReason;
        failureCategory = 'security_blocked';
        method = 'Security Guard';
      } else if (httpStatusCode === 404 || httpStatusCode === 410) {
        failureCategory = 'http_error';
        method = 'Standard HTTP Fetch';
        specificErrorReason = `HTTP ${httpStatusCode} (${httpStatusText || 'Not Found'}): The requested product or review URL does not exist on ${domainInfo.domain}.`;
      } else if (
        httpStatusCode === 401 ||
        /\/ap\/signin|signin\.ebay\.|\/login\b/i.test(finalRedirectedUrl)
      ) {
        failureCategory = 'authentication_required';
        method = 'Standard HTTP Fetch';
        specificErrorReason = `Authentication required (HTTP ${httpStatusCode || 302}): ${domainInfo.domain} requires user sign-in to access this page.`;
      } else if (httpStatusCode >= 500 && httpStatusCode !== 503) {
        failureCategory = 'unavailable_api';
        method = 'Standard HTTP Fetch';
        specificErrorReason = `Unavailable upstream server (HTTP ${httpStatusCode}): ${domainInfo.domain} returned a server error.`;
      } else if (
        httpStatusCode === 403 ||
        httpStatusCode === 412 ||
        httpStatusCode === 429 ||
        httpStatusCode === 503 ||
        httpStatusCode >= 400 ||
        /Robot Check|Type the characters you see in this image|Enter the characters you see below|cf-browser-verification|challenge-platform|Attention Required! \| Cloudflare/i.test(
          html
        )
      ) {
        failureCategory = 'captcha_or_access_restriction';
        method = 'Standard HTTP Fetch';
        if (httpStatusCode === 403 || httpStatusCode === 412) {
          specificErrorReason = `Restricted access (HTTP ${httpStatusCode}): ${domainInfo.domain} blocked direct automated HTTP extraction via anti-bot firewall rules.`;
        } else if (httpStatusCode === 429) {
          specificErrorReason = `Rate limit exceeded (HTTP 429 Too Many Requests): ${domainInfo.domain} temporarily throttled direct requests.`;
        } else {
          specificErrorReason = `CAPTCHA or access restriction (HTTP ${httpStatusCode || 503}): ${domainInfo.domain} served an anti-bot verification challenge.`;
        }
      } else if (
        contentType &&
        !contentType.includes('html') &&
        !contentType.includes('json') &&
        !contentType.includes('xml') &&
        !contentType.includes('text/')
      ) {
        failureCategory = 'unsupported_structure';
        method = 'Standard HTTP Fetch';
        specificErrorReason = `Unsupported content type (${contentType}): URL does not return an HTML page or JSON review feed.`;
      } else {
        pagesFetched = 1;
      }
    } catch (err: any) {
      failureCategory = 'timeout';
      method = 'Standard HTTP Fetch';
      const isAbort = err?.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('abort');
      specificErrorReason = isAbort
        ? `Request timed out after ${DEFAULT_FETCH_TIMEOUT_MS}ms while waiting for ${domainInfo.domain}.`
        : `Network connection failed for ${domainInfo.domain}: ${err?.message || 'Unable to reach host'}`;
    }
  }

  // Extract fallback title from URL slug if needed
  function extractTitleFromUrlSlug(u: URL): string {
    const pathname = decodeURIComponent(u.pathname);
    const segments = pathname.split('/').filter(Boolean);
    for (const seg of segments) {
      if (
        seg.length > 5 &&
        !seg.startsWith('dp') &&
        !seg.startsWith('product') &&
        !seg.startsWith('p') &&
        !seg.startsWith('item') &&
        !seg.startsWith('buy') &&
        !seg.startsWith('review')
      ) {
        const candidate = seg
          .replace(/[-_+]/g, ' ')
          .replace(/\.(html?|php|aspx?|json)$/i, '')
          .trim();
        if (candidate.length > 4 && !/^\d+$/.test(candidate)) {
          return candidate
            .split(' ')
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(' ');
        }
      }
    }
    return '';
  }

  if (!detectedTitle) {
    const slugTitle = extractTitleFromUrlSlug(parsedUrl);
    if (slugTitle) detectedTitle = slugTitle;
  }

  // Parse Direct JSON or HTML if we have a valid body and haven't extracted reviews yet
  if (extractedList.length === 0 && html && !failureCategory) {
    // Case 1: Direct JSON response from URL
    if (contentType.includes('application/json') || html.trim().startsWith('{') || html.trim().startsWith('[')) {
      try {
        const jsonData = JSON.parse(html);
        const jsonExtracted = extractReviewsFromJsonObject(jsonData, domainInfo.domain);
        if (jsonExtracted.productTitle) detectedTitle = jsonExtracted.productTitle;
        if (jsonExtracted.productBrand) detectedBrand = jsonExtracted.productBrand;
        if (jsonExtracted.reviews.length > 0) {
          hasReviewElements = true;
          extractedList.push(...jsonExtracted.reviews);
          method = 'Direct JSON Review Feed';
        }
      } catch {
        // Fall through to HTML parsing if not valid JSON
      }
    }

    // Case 2: HTML Parsing (Schema.org JSON-LD -> Microdata -> Hydrated SSR JSON -> DOM Selectors)
    if (extractedList.length === 0 && html.length > 30) {
      const hasJsonLdHint = html.includes('application/ld+json') && /"review"|"Review"|reviewBody/i.test(html);
      const hasMicrodataHint = /itemprop=["']reviews?["']|schema\.org\/(?:User)?Review/i.test(html);
      const hasDomHint =
        /data-hook=["']review["']|data-testid=["'][^"']*review|class=["'][^"']*\b(?:review|jdgm-rev|spr-review|yotpo-review|stamped-review)\b/i.test(
          html
        );
      hasReviewElements = hasJsonLdHint || hasMicrodataHint || hasDomHint;

      try {
        const $ = cheerio.load(html);
        const pageTitle =
          $('#productTitle').first().text().trim() ||
          $('meta[property="og:title"]').attr('content')?.trim() ||
          $('title')
            .text()
            .split(/\s+[-|]\s+/)[0]
            .replace(/^Amazon\.[a-z.]+:\s*/i, '')
            .trim() ||
          $('h1').first().text().trim();
        if (pageTitle && pageTitle.length > 2) detectedTitle = pageTitle;

        const pageImg =
          $('#landingImage').attr('src') ||
          $('#imgBlkFront').attr('src') ||
          $('meta[property="og:image"]').attr('content') ||
          $('meta[name="twitter:image"]').attr('content');
        if (pageImg && pageImg.startsWith('http') && !detectedImage) {
          detectedImage = pageImg;
        }

        const methodsUsed: string[] = [];

        // 3a. Schema.org JSON-LD
        const jsonLdResult = extractFromJsonLd($);
        if (jsonLdResult.productTitle) detectedTitle = jsonLdResult.productTitle;
        if (jsonLdResult.reviews.length > 0) {
          extractedList.push(...jsonLdResult.reviews);
          methodsUsed.push('Schema.org JSON-LD');
        }

        // 3b. HTML Microdata
        const microdataReviews = extractFromMicrodata($);
        if (microdataReviews.length > 0) {
          extractedList.push(...microdataReviews);
          methodsUsed.push('HTML Microdata');
        }

        // 3c. Hydrated SSR JSON (__NEXT_DATA__ / application/json)
        const embeddedJsonResult = extractFromEmbeddedJson($, domainInfo.domain);
        if (embeddedJsonResult.productTitle && !detectedTitle) detectedTitle = embeddedJsonResult.productTitle;
        if (embeddedJsonResult.reviews.length > 0) {
          extractedList.push(...embeddedJsonResult.reviews);
          methodsUsed.push('SSR Hydrated JSON');
        }

        // 3d. Platform-specific & Universal DOM Selectors
        if (extractedList.length === 0) {
          const domResult = extractFromDom($, domainInfo.domain);
          if (domResult.productTitle && !detectedTitle) detectedTitle = domResult.productTitle;
          if (domResult.reviews.length > 0) {
            extractedList.push(...domResult.reviews);
            methodsUsed.push('DOM Selectors');
          }
        }

        // 3e. Universal Multi-Page Review Pagination (follow rel="next" or review pagination links for the same product)
        if (extractedList.length > 0 && pagesFetched < 3) {
          let current$ = $;
          let currentBaseUrl = finalRedirectedUrl || parsedUrl.href;
          const visitedPageUrls = new Set<string>([
            parsedUrl.href,
            finalRedirectedUrl,
            domainInfo.canonicalUrl || parsedUrl.href,
          ]);

          while (pagesFetched < 3 && extractedList.length < MAX_REVIEWS) {
            const nextHref =
              current$('link[rel="next"]').attr('href') ||
              current$('a[rel="next"], a.next, a.next-page, .pagination a[aria-label*="Next" i], [data-hook="see-all-reviews-link-foot"]')
                .first()
                .attr('href');
            if (!nextHref) {
              paginationStopReason = 'no_more_pages';
              break;
            }
            let nextFullUrl = '';
            try {
              nextFullUrl = new URL(nextHref, currentBaseUrl).href;
            } catch {
              break;
            }
            if (!nextFullUrl || visitedPageUrls.has(nextFullUrl)) {
              paginationStopReason = 'no_more_pages';
              break;
            }
            // Verify next page belongs to the same domain and product
            const nextInfo = detectDomainInfo(nextFullUrl);
            if (
              nextInfo.domain !== domainInfo.domain ||
              nextInfo.pageType === 'unsupported_page' ||
              (domainInfo.productId && nextInfo.productId && nextInfo.productId !== domainInfo.productId)
            ) {
              break;
            }

            visitedPageUrls.add(nextFullUrl);
            await new Promise((r) => setTimeout(r, 150));
            try {
              const nextRes = await safeFetchUrl(nextFullUrl, { timeoutMs: DEFAULT_FETCH_TIMEOUT_MS });
              if (nextRes.status < 200 || nextRes.status >= 300 || !nextRes.bodyText || nextRes.bodyText.length < 100) {
                break;
              }
              const next$ = cheerio.load(nextRes.bodyText);
              const nextBatch: ExtractedReview[] = [
                ...extractFromJsonLd(next$).reviews,
                ...extractFromMicrodata(next$),
                ...extractFromEmbeddedJson(next$, domainInfo.domain).reviews,
                ...extractFromDom(next$, domainInfo.domain).reviews,
              ];
              if (nextBatch.length === 0) {
                paginationStopReason = 'no_more_pages';
                break;
              }
              extractedList.push(...nextBatch);
              pagesFetched++;
              current$ = next$;
              currentBaseUrl = nextRes.finalUrl || nextFullUrl;
              paginationStopReason = pagesFetched >= 3 ? 'source_limit_reached' : 'no_more_pages';
            } catch {
              break;
            }
          }
        }

        if (methodsUsed.length > 0) {
          method = methodsUsed.join(' + ');
        } else {
          method = 'Standard HTTP + DOM/JSON-LD';
        }
      } catch (parseErr) {
        console.warn('[URL Scraper] HTML parse error:', parseErr);
      }
    }
  }

  // ============================================================================
  // STEP 2C: Authorized Provider API (if configured) & Live Headless Reader HTML Extraction
  // When direct origin HTTP fetch is blocked by datacenter IP filtering or returns
  // unhydrated HTML with 0 reviews, check optional server-configured authorized APIs
  // (Rainforest API / ScraperAPI) and then fetch the rendered HTML of the exact product URL.
  // ============================================================================
  if (
    extractedList.length === 0 &&
    failureCategory !== 'security_blocked' &&
    failureCategory !== 'http_error' &&
    failureCategory !== 'invalid_url'
  ) {
    // Optional Authorized Provider 1: Rainforest API for Amazon ASINs when RAINFOREST_API_KEY is configured
    const rainforestKey = process.env.RAINFOREST_API_KEY?.trim();
    if (rainforestKey && domainInfo.adapterName === 'AmazonReviewExtractor' && domainInfo.productId) {
      try {
        const rfUrl = `https://api.rainforestapi.com/request?api_key=${encodeURIComponent(
          rainforestKey
        )}&type=reviews&amazon_domain=${encodeURIComponent(domainInfo.domain)}&asin=${encodeURIComponent(
          domainInfo.productId
        )}`;
        const rfRes = await safeFetchUrl(rfUrl, { accept: 'application/json', timeoutMs: 9000 });
        if (rfRes.status >= 200 && rfRes.status < 300 && rfRes.bodyText) {
          const rfJson: any = JSON.parse(rfRes.bodyText);
          if (rfJson?.product?.title && !detectedTitle) detectedTitle = rfJson.product.title;
          const rfReviews = Array.isArray(rfJson?.reviews) ? rfJson.reviews : [];
          for (let i = 0; i < rfReviews.length; i++) {
            const rev = rfReviews[i];
            const body = cleanReviewText(rev.body || rev.text || '');
            if (body.length >= 3) {
              extractedList.push({
                id: rev.id ? `amz_${rev.id}` : `amz_rf_${i}`,
                authorName: rev.profile?.name || 'Amazon Verified Buyer',
                title: rev.title || undefined,
                text: body,
                reviewText: body,
                rating: Math.max(1, Math.min(5, Math.round(Number(rev.rating) || 5))),
                date: rev.date?.utc ? String(rev.date.utc).split('T')[0] : undefined,
                reviewDate: rev.date?.utc ? String(rev.date.utc).split('T')[0] : null,
                verified: Boolean(rev.verified_purchase ?? true),
                sourceDomain: domainInfo.domain,
              });
            }
          }
          if (extractedList.length > 0) {
            hasReviewElements = true;
            failureCategory = undefined;
            specificErrorReason = undefined;
            httpStatusCode = 200;
            httpStatusText = 'OK';
            contentType = 'application/json';
            method = 'Rainforest Authorized Amazon Review API';
          }
        }
      } catch (rfErr: any) {
        console.warn('[URL Extractor] Rainforest API warning:', rfErr?.message || rfErr);
      }
    }

    const candidateReaderTargets: string[] = [];
    const addCandidateTarget = (u: string) => {
      if (u && !candidateReaderTargets.includes(u)) {
        candidateReaderTargets.push(u);
      }
    };

    const scraperApiKey = process.env.SCRAPERAPI_KEY?.trim();
    if (scraperApiKey) {
      addCandidateTarget(
        `https://api.scraperapi.com/?api_key=${encodeURIComponent(scraperApiKey)}&url=${encodeURIComponent(
          parsedUrl.href
        )}&render=true`
      );
    }

    // Platform-specific reader target optimization:
    // 1. Flipkart: /p/itm... pages are frequently rate-limited (429), whereas /product-reviews/itm... serves public reviews cleanly
    if (domainInfo.adapterName === 'FlipkartReviewExtractor') {
      const reviewsPath = parsedUrl.pathname.includes('/p/')
        ? parsedUrl.pathname.replace('/p/', '/product-reviews/')
        : parsedUrl.pathname;
      const pidParam = parsedUrl.searchParams.get('pid');
      const lidParam = parsedUrl.searchParams.get('lid');
      const marketplaceParam = parsedUrl.searchParams.get('marketplace');

      if (reviewsPath.includes('/product-reviews/')) {
        if (pidParam) {
          const cleanPidUrl = `https://www.flipkart.com${reviewsPath}?pid=${encodeURIComponent(pidParam)}`;
          addCandidateTarget(`https://r.jina.ai/${cleanPidUrl}`);
          if (lidParam) {
            const fullQueryUrl = `${cleanPidUrl}&lid=${encodeURIComponent(lidParam)}&marketplace=${encodeURIComponent(
              marketplaceParam || 'FLIPKART'
            )}`;
            addCandidateTarget(`https://r.jina.ai/${fullQueryUrl}`);
          }
        } else {
          addCandidateTarget(`https://r.jina.ai/https://www.flipkart.com${reviewsPath}`);
        }
      }
      addCandidateTarget(`https://r.jina.ai/${parsedUrl.href}`);
    }
    // 2. Amazon: /product-reviews/ASIN redirects to /ap/signin, whereas /dp/ASIN renders public customer reviews without login
    else if (domainInfo.adapterName === 'AmazonReviewExtractor' && domainInfo.productId) {
      const asin = domainInfo.productId;
      const isSignInGatedPath = /\/(?:product-reviews|gp\/aw\/d)\//i.test(parsedUrl.pathname);
      const host = parsedUrl.hostname.includes('amazon.') ? parsedUrl.hostname : 'www.amazon.com';
      if (isSignInGatedPath) {
        addCandidateTarget(`https://r.jina.ai/https://${host}/dp/${asin}`);
        addCandidateTarget(`https://r.jina.ai/https://www.amazon.com/dp/${asin}`);
        addCandidateTarget(`https://r.jina.ai/${parsedUrl.href}`);
      } else {
        addCandidateTarget(`https://r.jina.ai/${parsedUrl.href}`);
        addCandidateTarget(`https://r.jina.ai/https://${host}/dp/${asin}`);
        addCandidateTarget(`https://r.jina.ai/https://www.amazon.com/dp/${asin}`);
      }
    }
    // 3. eBay: /p/<epid> or /itm/<id> maps to /urw/product/product-reviews/<id>
    else if (domainInfo.adapterName === 'EbayReviewExtractor' && domainInfo.productId) {
      if (!parsedUrl.pathname.includes('/product-reviews/')) {
        addCandidateTarget(`https://r.jina.ai/https://www.ebay.com/urw/product/product-reviews/${domainInfo.productId}`);
      }
      addCandidateTarget(`https://r.jina.ai/${parsedUrl.href}`);
    } else {
      addCandidateTarget(`https://r.jina.ai/${parsedUrl.href}`);
    }

    let flipkartSawE002OrMissingPid = false;

    for (const readerUrl of candidateReaderTargets) {
      if (extractedList.length > 0) break;
      if (
        domainInfo.adapterName === 'FlipkartReviewExtractor' &&
        flipkartSawE002OrMissingPid &&
        readerUrl.includes('/p/') &&
        !readerUrl.includes('pid=')
      ) {
        break;
      }
      try {
        const isJinaReader = readerUrl.startsWith('https://r.jina.ai/');
        const isFlipkartAdapter = domainInfo.adapterName === 'FlipkartReviewExtractor';
        // For Flipkart and Walmart, Jina's lightweight Markdown mode is 3x faster (~40KB vs 3MB HTML)
        // and preserves atomic review blocks cleanly in a single request.
        const preferMarkdownFirst =
          isJinaReader &&
          (isFlipkartAdapter || domainInfo.adapterName === 'WalmartReviewExtractor');

        if (!preferMarkdownFirst) {
          const readerRes = await safeFetchUrl(readerUrl, {
            timeoutMs: 8500,
            maxBytes: 8 * 1024 * 1024,
            extraHeaders: isJinaReader ? { 'X-Return-Format': 'html' } : undefined,
          });

          const isReaderBlockedOrError =
            readerRes.status < 200 ||
            readerRes.status >= 300 ||
            readerRes.bodyText.length < 600 ||
            /Robot or human\?|Click the button below to continue shopping|Warning: Target URL returned error (?:401|403|404|410|429|503)/i.test(
              readerRes.bodyText.slice(0, 2500)
            );

          if (!isReaderBlockedOrError) {
            const r$ = cheerio.load(readerRes.bodyText);
            const rTitle =
              r$('#productTitle').first().text().trim() ||
              r$('meta[property="og:title"]').attr('content')?.trim() ||
              r$('h1').first().text().trim() ||
              r$('title').text().split(/[-|]/)[0].trim();

            if (rTitle && rTitle.length > 2 && !/^Amazon\.[a-z.]+$/i.test(rTitle)) {
              detectedTitle = rTitle;
            }
            const rImg =
              r$('#landingImage').attr('src') ||
              r$('meta[property="og:image"]').attr('content') ||
              r$('meta[name="twitter:image"]').attr('content') ||
              r$('img[src*="m.media-amazon.com/images/I/"]').first().attr('src') ||
              r$('img[src*="rukminim"]').first().attr('src');
            if (rImg && rImg.startsWith('http') && !detectedImage) {
              detectedImage = rImg;
            }

            const readerMethods: string[] = [];

            const rJsonLd = extractFromJsonLd(r$);
            if (rJsonLd.productTitle && !detectedTitle) detectedTitle = rJsonLd.productTitle;
            if (rJsonLd.reviews.length > 0) {
              extractedList.push(...rJsonLd.reviews);
              readerMethods.push('Headless Reader + Schema.org JSON-LD');
            }

            const rMicrodata = extractFromMicrodata(r$);
            if (rMicrodata.length > 0) {
              extractedList.push(...rMicrodata);
              readerMethods.push('Headless Reader + HTML Microdata');
            }

            const rEmbedded = extractFromEmbeddedJson(r$, domainInfo.domain);
            if (rEmbedded.productTitle && !detectedTitle) detectedTitle = rEmbedded.productTitle;
            if (rEmbedded.reviews.length > 0) {
              extractedList.push(...rEmbedded.reviews);
              readerMethods.push('Headless Reader + SSR Hydrated JSON');
            }

            if (extractedList.length === 0) {
              const rDom = extractFromDom(r$, domainInfo.domain);
              if (rDom.productTitle && !detectedTitle) detectedTitle = rDom.productTitle;
              if (rDom.reviews.length > 0) {
                extractedList.push(...rDom.reviews);
                readerMethods.push('Headless Reader + Product DOM Extractor');
              }
            }

            if (extractedList.length > 0) {
              hasReviewElements = true;
              failureCategory = undefined;
              specificErrorReason = undefined;
              httpStatusCode = 200;
              httpStatusText = 'OK';
              contentType = 'text/html';
              method = readerMethods.join(' + ');
            }
          }
        }

        // Markdown reader extraction (runs first for Flipkart/Walmart or as fallback when HTML mode yields 0 reviews)
        if (extractedList.length === 0 && isJinaReader) {
          // Cold Flipkart /product-reviews/ pages take 7-11s on first headless render
          const readerTimeoutMs = isFlipkartAdapter ? 12500 : 7500;
          let mdRes = await safeFetchUrl(readerUrl, {
            timeoutMs: readerTimeoutMs,
            maxBytes: 4 * 1024 * 1024,
          });

          // If Jina returned a stale cached snapshot of a temporary Flipkart 429 or E002 page, retry once with X-No-Cache
          if (
            isFlipkartAdapter &&
            /cached snapshot/i.test(mdRes.bodyText.slice(0, 1000)) &&
            /Target URL returned error 429|looks like all of India is here|Something went wrong!\s*Please try again later\.\s*E002/i.test(
              mdRes.bodyText.slice(0, 1500)
            )
          ) {
            mdRes = await safeFetchUrl(readerUrl, {
              timeoutMs: readerTimeoutMs,
              maxBytes: 4 * 1024 * 1024,
              extraHeaders: { 'X-No-Cache': 'true' },
            });
          }

          if (isFlipkartAdapter && /Something went wrong!\s*Please try again later\.\s*E002/i.test(mdRes.bodyText)) {
            flipkartSawE002OrMissingPid = true;
          }

          const isMdBlocked =
            mdRes.status < 200 ||
            mdRes.status >= 300 ||
            mdRes.bodyText.length < 400 ||
            /Warning: Target URL returned error (?:401|403|404|410|429|503)|Something went wrong!\s*Please try again later\.\s*E002/i.test(
              mdRes.bodyText.slice(0, 1500)
            );

          if (!isMdBlocked) {
            const titleMatch = mdRes.bodyText.match(/^Title:\s*(.+)$/m);
            if (titleMatch && titleMatch[1]) {
              const cleanMdTitle = titleMatch[1]
                .replace(/\s*Reviews:\s*Latest Review of.*$/i, '')
                .split(/\s+[-|]\s+/)[0]
                .trim();
              if (
                cleanMdTitle.length > 2 &&
                !/^Amazon\.[a-z.]+$/i.test(cleanMdTitle) &&
                !/^Online Shopping/i.test(cleanMdTitle)
              ) {
                detectedTitle = cleanMdTitle;
              }
            }
            if (!detectedImage) {
              const mdImgMatch = mdRes.bodyText.match(
                /https:\/\/(?:m\.media-amazon\.com\/images\/I\/[^\s)"']+|rukminim[12]?\.flixcart\.com\/image\/[^\s)"']+|i5\.walmartimages\.com\/[^\s)"']+)/i
              );
              if (mdImgMatch && mdImgMatch[0]) {
                detectedImage = mdImgMatch[0];
              }
            }

            const nonEmptyLines = mdRes.bodyText
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l.length > 0);

            // 1. Flipkart Markdown Review Parser (handles both "5.0 -> • -> Headline -> Verified Purchase" and classic "5 -> Headline -> Certified Buyer")
            if (isFlipkartAdapter) {
              const parseFlipkartMdLines = (lines: string[], pageIdx: number): number => {
                let pageAdded = 0;
                for (let i = 0; i < lines.length - 3; i++) {
                  const line = lines[i];
                  const isBulletFormat = /^[1-5](?:\.0)?$/.test(line) && lines[i + 1] === '•';
                  const inlineBulletMatch = !isBulletFormat
                    ? line.match(/^([1-5](?:\.0)?)\s*[•★]\s*(.+)$/)
                    : null;
                  const isClassicFormat =
                    !isBulletFormat &&
                    !inlineBulletMatch &&
                    /^[1-5](?:\.0)?★?$/.test(line) &&
                    lines[i + 1].length >= 3 &&
                    lines[i + 1].length <= 65 &&
                    !/^[1-5]★|^\d[\d,]*\s+ratings/i.test(lines[i + 1]) &&
                    lines
                      .slice(i + 2, Math.min(lines.length, i + 16))
                      .some((l) => /^Helpful for\s+|Certified Buyer|Verified Purchase/i.test(l));

                  if (isBulletFormat || inlineBulletMatch || isClassicFormat) {
                    const rating = Math.round(parseFloat(inlineBulletMatch ? inlineBulletMatch[1] : line));
                    const revTitle = isBulletFormat
                      ? lines[i + 2]
                      : inlineBulletMatch
                      ? inlineBulletMatch[2].trim()
                      : lines[i + 1];
                    let cursor = isBulletFormat ? i + 3 : inlineBulletMatch ? i + 1 : i + 2;
                    if (cursor < lines.length && /^Review for:/i.test(lines[cursor])) {
                      cursor++;
                    }
                    const bodyParts: string[] = [];
                    let authorName = 'Flipkart Verified Buyer';
                    let revDate: string | undefined;

                    while (cursor < Math.min(lines.length, i + 22)) {
                      const cur = lines[cursor];
                      if (/^[1-5](?:\.0)?$/.test(cur) && lines[cursor + 1] === '•') break;
                      if (/^Hang on, loading content|^ABOUT$|^READ MORE$/i.test(cur)) {
                        if (/^READ MORE$/i.test(cur)) {
                          cursor++;
                          continue;
                        }
                        break;
                      }
                      if (/^!\[Image/i.test(cur)) {
                        cursor++;
                        continue;
                      }
                      if (/^Helpful for\s+|^Certified Buyer|^Verified Purchase/i.test(cur)) {
                        if (bodyParts.length > 0) {
                          const prevLine = bodyParts[bodyParts.length - 1];
                          if (/^,\s*[A-Za-z\s]+$/.test(prevLine) && bodyParts.length >= 2) {
                            const loc = prevLine.replace(/^,\s*/, '').trim();
                            bodyParts.pop();
                            const nameCandidate = bodyParts.pop() || 'Flipkart Buyer';
                            authorName = `${nameCandidate} (${loc})`;
                          } else if (prevLine.length < 45 && !/[.!?]$/.test(prevLine)) {
                            authorName = bodyParts.pop() || 'Flipkart Verified Buyer';
                          }
                        }
                        cursor++;
                        while (cursor < Math.min(lines.length, i + 24)) {
                          const metaLine = lines[cursor];
                          const dateMatch = metaLine.match(
                            /^(?:·\s*)?([A-Za-z]{3,9},?\s*\d{4}|\d+\s+(?:days?|months?|years?)\s+ago)$/i
                          );
                          if (dateMatch) {
                            revDate = dateMatch[1].trim();
                            cursor++;
                            break;
                          }
                          if (/^[1-5](?:\.0)?$/.test(metaLine) && lines[cursor + 1] === '•') break;
                          cursor++;
                        }
                        break;
                      }
                      bodyParts.push(cur);
                      cursor++;
                    }

                    const cleanedBody = cleanReviewText(
                      bodyParts
                        .join(' ')
                        .replace(/\.\.\.more$/i, '')
                        .replace(/READ MORE$/i, '')
                        .trim()
                    );
                    if (cleanedBody.length >= 4) {
                      pageAdded++;
                      extractedList.push({
                        id: `fk_md_p${pageIdx}_${i}`,
                        authorName,
                        title: revTitle,
                        text: cleanedBody,
                        reviewText: cleanedBody,
                        rating: Math.max(1, Math.min(5, rating)),
                        date: revDate,
                        reviewDate: revDate || null,
                        verified: true,
                        sourceDomain: domainInfo.domain,
                      });
                    }
                  }
                }
                return pageAdded;
              };

              let p1Count = parseFlipkartMdLines(nonEmptyLines, 1);

              // If Flipkart /product-reviews/ returned 0 reviews because ?pid= was missing or stale, resolve canonical PID via Flipkart search
              if (p1Count === 0) {
                flipkartSawE002OrMissingPid = true;
              }

              if (p1Count > 0) {
                pagesFetched = 1;
                paginationStopReason = p1Count >= 8 ? 'source_limit_reached' : 'no_more_pages';
                // Fetch page 2 if page 1 returned a full page of Flipkart reviews
                if (p1Count >= 8 && readerUrl.includes('/product-reviews/')) {
                  try {
                    const p2Target = readerUrl.includes('?') ? `${readerUrl}&page=2` : `${readerUrl}?page=2`;
                    const p2Res = await safeFetchUrl(p2Target, { timeoutMs: 8500, maxBytes: 4 * 1024 * 1024 });
                    if (p2Res.status >= 200 && p2Res.status < 300 && p2Res.bodyText.length > 400) {
                      const p2Lines = p2Res.bodyText
                        .split(/\r?\n/)
                        .map((l) => l.trim())
                        .filter((l) => l.length > 0);
                      const p2Count = parseFlipkartMdLines(p2Lines, 2);
                      if (p2Count > 0) {
                        pagesFetched = 2;
                        paginationStopReason = p2Count >= 8 ? 'source_limit_reached' : 'no_more_pages';
                      } else {
                        paginationStopReason = 'no_more_pages';
                      }
                    }
                  } catch {
                    // Keep page 1 reviews on transient page 2 timeout
                  }
                }
              }
            }

            // 2. Walmart & Universal Markdown Review Parser (handles "Reviewer name: ...", "5 out of 5 stars", "### Headline", Body)
            if (extractedList.length === 0) {
              for (let i = 0; i < nonEmptyLines.length; i++) {
                const line = nonEmptyLines[i];
                const starMatch = line.match(/^([1-5](?:\.\d)?)\s+out of\s+5\s+stars(?:\s*review)?$/i) ||
                  line.match(/([1-5](?:\.\d)?)\s+out of\s+5\s+stars/i);
                if (!starMatch) continue;
                // Skip duplicate consecutive "5 out of 5 stars review" line right after "5 out of 5 stars"
                if (/out of 5 stars review$/i.test(line) && i > 0 && /out of 5 stars$/i.test(nonEmptyLines[i - 1])) {
                  continue;
                }
                // Skip aggregate rating summary lines like "4.4 out of 5 stars" when followed by total ratings count
                if (
                  i + 1 < nonEmptyLines.length &&
                  /ratings\b|global ratings|out of 5 stars$/i.test(nonEmptyLines[i + 1]) &&
                  !/review$/i.test(nonEmptyLines[i + 1])
                ) {
                  continue;
                }

                const rating = Math.round(parseFloat(starMatch[1]));
                let titleCandidate = line
                  .replace(/.*?([1-5](?:\.\d)?)\s+out of\s+5\s+stars(?:\s*review)?\s*/i, '')
                  .replace(/^[_*#\-\s]+|[_*#\-\s]+$/g, '')
                  .trim();

                let authorName = 'Verified Buyer';
                let reviewDate: string | undefined;
                let hasGenuineReviewMarker = /out of 5 stars review$/i.test(line);

                // Look backwards up to 5 non-empty lines for Walmart/Amazon author & date
                for (let b = Math.max(0, i - 5); b < i; b++) {
                  const prev = nonEmptyLines[b];
                  const revNameMatch = prev.match(/^Reviewer name:\s*(.+)$/i);
                  if (revNameMatch) {
                    authorName = revNameMatch[1].trim();
                    hasGenuineReviewMarker = true;
                  }
                  if (/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},\s+\d{4}$/i.test(prev)) {
                    reviewDate = prev;
                  }
                }

                const bodyLines: string[] = [];
                for (let j = i + 1; j < Math.min(nonEmptyLines.length, i + 16); j++) {
                  const nextLine = nonEmptyLines[j];
                  if (/([1-5](?:\.\d)?)\s+out of\s+5\s+stars(?:\s*review)?$/i.test(nextLine)) {
                    if (j === i + 1) {
                      hasGenuineReviewMarker = true;
                      continue; // Walmart repeats "5 out of 5 stars review" on the very next line
                    }
                    break;
                  }
                  if (/^([1-5](?:\.\d)?)\s+out of\s+5\s+stars/i.test(nextLine)) break;
                  if (/^Helpful\?\(\d+\)|^\* \* \*$|^View all reviews/i.test(nextLine)) {
                    if (/^Helpful\?\(\d+\)/i.test(nextLine)) hasGenuineReviewMarker = true;
                    break;
                  }
                  if (/^Reviewed in\s+/i.test(nextLine)) {
                    hasGenuineReviewMarker = true;
                    const dMatch = nextLine.match(/on\s+([A-Za-z0-9,\s]+)$/);
                    if (dMatch) reviewDate = dMatch[1].trim();
                    continue;
                  }
                  if (/^(?:Verified Purchase|Helpful|Report|Read more|\d+\s+people found this helpful)$/i.test(nextLine)) {
                    if (/Verified Purchase|people found this helpful/i.test(nextLine)) {
                      hasGenuineReviewMarker = true;
                    }
                    continue;
                  }
                  if (/^###\s+(.+)$/.test(nextLine) && !titleCandidate) {
                    titleCandidate = decodeURIComponent(nextLine.replace(/^###\s+/, '').trim());
                    continue;
                  }
                  if (/^\*\s*!\[|^!\[|^\[.*\]\(http/i.test(nextLine)) continue;
                  if (nextLine.length >= 12) {
                    bodyLines.push(nextLine.replace(/Read more$/i, '').trim());
                  }
                }

                const combinedBody = cleanReviewText(bodyLines.join(' '));
                if (hasGenuineReviewMarker && combinedBody.length >= 12) {
                  extractedList.push({
                    id: `md_rev_${Date.now()}_${i}`,
                    authorName,
                    title: titleCandidate && titleCandidate.length >= 2 ? titleCandidate : undefined,
                    text: combinedBody,
                    reviewText: combinedBody,
                    rating: Math.max(1, Math.min(5, rating)),
                    date: reviewDate,
                    reviewDate: reviewDate || null,
                    verified: true,
                    sourceDomain: domainInfo.domain,
                  });
                }
              }
            }

            if (extractedList.length > 0) {
              hasReviewElements = true;
              failureCategory = undefined;
              specificErrorReason = undefined;
              httpStatusCode = 200;
              httpStatusText = 'OK';
              contentType = 'text/markdown';
              method = 'Headless Reader + Markdown Review Parser';
            }
          }
        }
      } catch {
        // Ignore transient reader proxy timeout and proceed to next fallback
      }
    }

    // Flipkart Canonical PID Auto-Resolver:
    // When a user submits a Flipkart /p/itm... URL without ?pid= (or with a stale itm that returns E002),
    // resolve the canonical itm + pid via Flipkart's search page for the product slug and fetch its /product-reviews/ endpoint.
    if (
      extractedList.length === 0 &&
      domainInfo.adapterName === 'FlipkartReviewExtractor' &&
      (flipkartSawE002OrMissingPid || !parsedUrl.searchParams.get('pid'))
    ) {
      const slugSeg = parsedUrl.pathname.split('/').filter(Boolean)[0] || '';
      const searchQuery = slugSeg.replace(/[-_+]+/g, ' ').trim();
      if (searchQuery.length >= 4) {
        try {
          const fkSearchUrl = `https://r.jina.ai/https://www.flipkart.com/search?q=${encodeURIComponent(searchQuery)}`;
          const searchRes = await safeFetchUrl(fkSearchUrl, { timeoutMs: 10000, maxBytes: 4 * 1024 * 1024 });
          if (searchRes.status >= 200 && searchRes.status < 300 && searchRes.bodyText.length > 500) {
            const linkMatches = [
              ...searchRes.bodyText.matchAll(
                /https:\/\/www\.flipkart\.com\/([^/\s)]+)\/p\/(itm[a-z0-9]+)\?pid=([A-Z0-9]+)/gi
              ),
            ];
            if (linkMatches.length > 0) {
              const bestMatch =
                linkMatches.find((m) => m[1].toLowerCase() === slugSeg.toLowerCase()) || linkMatches[0];
              const resolvedSlug = bestMatch[1];
              const resolvedItm = bestMatch[2];
              const resolvedPid = bestMatch[3];
              const resolvedRevUrl = `https://r.jina.ai/https://www.flipkart.com/${resolvedSlug}/product-reviews/${resolvedItm}?pid=${resolvedPid}`;
              const resolvedRes = await safeFetchUrl(resolvedRevUrl, {
                timeoutMs: 12500,
                maxBytes: 4 * 1024 * 1024,
              });
              if (
                resolvedRes.status >= 200 &&
                resolvedRes.status < 300 &&
                resolvedRes.bodyText.length > 600 &&
                !/Something went wrong!\s*Please try again later\.\s*E002/i.test(resolvedRes.bodyText.slice(0, 1500))
              ) {
                const rLines = resolvedRes.bodyText
                  .split(/\r?\n/)
                  .map((l) => l.trim())
                  .filter((l) => l.length > 0);
                for (let i = 0; i < rLines.length - 3; i++) {
                  const line = rLines[i];
                  if (/^[1-5](?:\.0)?$/.test(line) && rLines[i + 1] === '•') {
                    const rating = Math.round(parseFloat(line));
                    const revTitle = rLines[i + 2];
                    let cursor = i + 3;
                    if (cursor < rLines.length && /^Review for:/i.test(rLines[cursor])) cursor++;
                    const bodyParts: string[] = [];
                    let authorName = 'Flipkart Verified Buyer';
                    let revDate: string | undefined;
                    while (cursor < Math.min(rLines.length, i + 22)) {
                      const cur = rLines[cursor];
                      if (/^[1-5](?:\.0)?$/.test(cur) && rLines[cursor + 1] === '•') break;
                      if (/^Hang on, loading content|^ABOUT$/i.test(cur)) break;
                      if (/^!\[Image/i.test(cur)) {
                        cursor++;
                        continue;
                      }
                      if (/^Helpful for\s+|^Certified Buyer|^Verified Purchase/i.test(cur)) {
                        if (bodyParts.length > 0) {
                          const prevLine = bodyParts[bodyParts.length - 1];
                          if (/^,\s*[A-Za-z\s]+$/.test(prevLine) && bodyParts.length >= 2) {
                            const loc = prevLine.replace(/^,\s*/, '').trim();
                            bodyParts.pop();
                            const nameCandidate = bodyParts.pop() || 'Flipkart Buyer';
                            authorName = `${nameCandidate} (${loc})`;
                          } else if (prevLine.length < 45 && !/[.!?]$/.test(prevLine)) {
                            authorName = bodyParts.pop() || 'Flipkart Verified Buyer';
                          }
                        }
                        cursor++;
                        while (cursor < Math.min(rLines.length, i + 24)) {
                          const metaLine = rLines[cursor];
                          const dateMatch = metaLine.match(
                            /^(?:·\s*)?([A-Za-z]{3,9},?\s*\d{4}|\d+\s+(?:days?|months?|years?)\s+ago)$/i
                          );
                          if (dateMatch) {
                            revDate = dateMatch[1].trim();
                            break;
                          }
                          if (/^[1-5](?:\.0)?$/.test(metaLine) && rLines[cursor + 1] === '•') break;
                          cursor++;
                        }
                        break;
                      }
                      bodyParts.push(cur);
                      cursor++;
                    }
                    const cleanedBody = cleanReviewText(bodyParts.join(' ').replace(/\.\.\.more$/i, '').trim());
                    if (cleanedBody.length >= 4) {
                      extractedList.push({
                        id: `fk_resolved_${i}`,
                        authorName,
                        title: revTitle,
                        text: cleanedBody,
                        reviewText: cleanedBody,
                        rating: Math.max(1, Math.min(5, rating)),
                        date: revDate,
                        reviewDate: revDate || null,
                        verified: true,
                        sourceDomain: domainInfo.domain,
                      });
                    }
                  }
                }
                if (extractedList.length > 0) {
                  domainInfo.productId = resolvedPid;
                  pagesFetched = 1;
                  paginationStopReason = extractedList.length >= 8 ? 'source_limit_reached' : 'no_more_pages';
                  hasReviewElements = true;
                  failureCategory = undefined;
                  specificErrorReason = undefined;
                  httpStatusCode = 200;
                  httpStatusText = 'OK';
                  contentType = 'text/markdown';
                  method = 'Headless Reader + Canonical PID Review Resolver';
                }
              }
            }
          }
        } catch {
          // Ignore PID resolver failure and preserve primary error diagnostic
        }
      }
    }
  }

  // ============================================================================
  // STEP 2D: Optional Playwright Rendering for Client-Side JavaScript SPAs
  // (Only when HTTP 200, no anti-bot block, and page appears to be an unhydrated SPA shell)
  // ============================================================================
  const looksLikeSpaShell =
    extractedList.length === 0 &&
    !failureCategory &&
    httpStatusCode === 200 &&
    html.length > 0 &&
    /<div\s+id=["'](?:root|app|__next|__nuxt)["']\s*>\s*<\/div>/i.test(html);

  if (looksLikeSpaShell) {
    try {
      // Dynamic import so environments without Playwright installed continue cleanly
      const pwModuleName = 'playwright';
      const pw: any = await import(/* @vite-ignore */ pwModuleName).catch(() => null);
      if (pw && pw.chromium) {
        method = 'Playwright Headless Chromium';
        const browser = await pw.chromium.launch({ headless: true });
        try {
          const page = await browser.newPage();
          await page.goto(finalRedirectedUrl, { waitUntil: 'domcontentloaded', timeout: 6000 });
          await page.waitForTimeout(1200);
          const renderedHtml = await page.content();
          const pw$ = cheerio.load(renderedHtml);
          const pwJsonLd = extractFromJsonLd(pw$);
          const pwDom = extractFromDom(pw$, domainInfo.domain);
          extractedList.push(...pwJsonLd.reviews, ...pwDom.reviews);
        } finally {
          await browser.close();
        }
      } else {
        failureCategory = 'js_rendering_required';
        specificErrorReason = `Client-side JavaScript rendering required (HTTP 200): ${domainInfo.domain} returned an unhydrated Single-Page Application (SPA) shell without server-rendered reviews.`;
      }
    } catch {
      failureCategory = 'js_rendering_required';
      specificErrorReason = `Client-side JavaScript rendering required (HTTP 200): ${domainInfo.domain} loads reviews asynchronously via client-side scripts.`;
    }
  }

  const rawCountBeforeClean = extractedList.length;

  // 4. Review Cleaning & Normalization (Verbatim customer words, normalized spacing, stripped boilerplate)
  const cleanedList: ExtractedReview[] = extractedList
    .map((r) => ({
      ...r,
      text: cleanReviewText(r.text),
      reviewText: cleanReviewText(r.text),
      authorName: r.authorName.replace(/[<>]/g, '').trim() || 'Customer',
      sourceDomain: r.sourceDomain || domainInfo.domain,
    }))
    .filter((r) => r.text.length >= 3);

  // 5. Review Deduplication & Configurable MAX_REVIEWS Limit
  const dedupedList = deduplicateReviews(cleanedList).slice(0, MAX_REVIEWS);

  // ============================================================================
  // STEP 6: Handle Zero-Review Extraction Honestly (No Mock / Sample Fallbacks)
  // Never misreport extraction failures (auth, CAPTCHA, timeout, API errors) as "no reviews".
  // ============================================================================
  if (dedupedList.length === 0) {
    if (!failureCategory) {
      if (hasReviewElements) {
        failureCategory = 'unsupported_structure';
        specificErrorReason = `Unsupported page structure (HTTP ${httpStatusCode || 200}): Aggregate rating or review containers were detected on ${domainInfo.domain}, but individual customer review text bodies were not present in the static HTML.`;
      } else if (skipDirectOriginFetchForSpeed) {
        failureCategory = 'captcha_or_access_restriction';
        specificErrorReason = `CAPTCHA or access restriction on ${domainInfo.domain}: Automated review retrieval was restricted by the platform's anti-bot protection.`;
      } else {
        failureCategory = 'no_accessible_reviews';
        specificErrorReason = `No accessible customer reviews found on page (HTTP ${httpStatusCode || 200}): The webpage at ${domainInfo.domain} loaded successfully, but contains no Schema.org Review markup, review microdata, or public customer review sections.`;
      }
    }

    const finalFailureReason =
      specificErrorReason ||
      `No publicly accessible customer reviews found on ${domainInfo.domain} (HTTP ${httpStatusCode || 'N/A'}).`;

    logSafeExtractionDiagnostics({
      hostname: parsedUrl.hostname,
      httpStatus: httpStatusCode,
      extractorUsed: method,
      reviewCount: 0,
      failureReason: finalFailureReason,
    });

    const contextualReasons: string[] = [finalFailureReason];
    if (
      failureCategory === 'restricted_access' ||
      failureCategory === 'captcha_or_access_restriction' ||
      failureCategory === 'authentication_required'
    ) {
      contextualReasons.push(
        `Unable to retrieve reviews automatically from ${domainInfo.domain}. The page requires authentication or restricts automated access via CAPTCHA / anti-bot rules.`,
        'Per compliance and security rules, anti-bot CAPTCHA walls and login restrictions are never bypassed.',
        'Alternative Options: Configure an authorized review API key (RAINFOREST_API_KEY / SCRAPERAPI_KEY) on the server, or use the optional CSV/text tools if you have exported reviews.'
      );
    } else if (failureCategory === 'no_reviews_found' || failureCategory === 'no_accessible_reviews') {
      contextualReasons.push(
        `HTTP Status: ${httpStatusCode || 200} (${contentType || 'text/html'}) — The page was fetched, but no accessible review elements exist on this URL.`,
        'Verify that the URL points directly to a product or customer review page that has published buyer reviews.'
      );
    } else if (failureCategory === 'unsupported_structure' || failureCategory === 'js_rendering_required') {
      contextualReasons.push(
        `HTTP Status: ${httpStatusCode || 200} — Reviews on ${domainInfo.domain} may be loaded dynamically via authenticated client-side scripts.`
      );
    }

    return {
      success: false,
      url: parsedUrl.href,
      canonicalUrl: domainInfo.canonicalUrl || parsedUrl.href,
      canonicalProductKey: domainInfo.canonicalProductKey,
      sourceUrl: finalRedirectedUrl || parsedUrl.href,
      resolvedReviewUrl,
      domain: domainInfo.domain,
      productBrand: detectedBrand,
      productTitle: detectedTitle || undefined,
      productId: domainInfo.productId,
      pageType: domainInfo.pageType,
      adapterName: domainInfo.adapterName,
      totalReviews: 0,
      reviewsCount: 0,
      rawCountBeforeClean,
      dedupedCount: 0,
      pagesFetched,
      stopReason: 'failed',
      hasMoreReviews: false,
      reviews: [],
      analyzedReviews: [],
      extractionMethod: method,
      extractorUsed: `${domainInfo.adapterName} (${method})`,
      httpStatus: httpStatusCode,
      contentType,
      failureCategory,
      error: finalFailureReason,
      errorReasons: contextualReasons,
      product: {
        name: detectedTitle || detectedBrand || domainInfo.domain,
        id: domainInfo.productId,
        canonical_key: domainInfo.canonicalProductKey,
        url: parsedUrl.href,
        canonical_url: domainInfo.canonicalUrl || parsedUrl.href,
        resolved_review_url: resolvedReviewUrl,
        source: domainInfo.domain,
        platform: domainInfo.platformName,
        page_type: domainInfo.pageType,
        adapter: domainInfo.adapterName,
      },
      extraction: {
        status: 'failed',
        method,
        adapter: domainInfo.adapterName,
        pages_fetched: pagesFetched,
        stop_reason: 'failed',
        reviews_fetched: 0,
        reviews_analyzed: 0,
        has_more_reviews: false,
      },
      message:
        'Unable to retrieve reviews automatically from this website. The page may require authentication or restrict automated access.',
    };
  }

  // Ensure pagesFetched is at least 1 when reviews were successfully extracted
  if (pagesFetched === 0) {
    pagesFetched = 1;
    paginationStopReason = dedupedList.length >= 10 ? 'source_limit_reached' : 'no_more_pages';
  }

  const fullExtractorLabel = method.includes(domainInfo.adapterName)
    ? method
    : `${domainInfo.adapterName} (${method})`;

  // ============================================================================
  // STEP 7: Normalize Reviews & Run NLP Sentiment Prediction on Every Review
  // Separate original display text from cleaned model text; NEVER classify missing text;
  // NEVER override the text sentiment model's prediction with the star rating.
  // ============================================================================
  const nonEmptyDedupedList = dedupedList.filter((item) => {
    const { displayText } = preprocessReviewTextForModel(item.text);
    return Boolean(displayText && displayText.trim().length >= 3);
  });

  const canonicalProductId = domainInfo.productId || domainInfo.canonicalProductKey || domainInfo.domain;

  const analyzedReviews: ReviewRecord[] = nonEmptyDedupedList.map((item, idx) => {
    const { displayText, cleanedText } = preprocessReviewTextForModel(item.text);
    const analysis = analyzeReview(cleanedText || displayText);
    const flags: string[] = [];
    if (analysis.linguisticFlags.sarcasmDetected) flags.push('Sarcasm & Irony');
    if (analysis.linguisticFlags.negationInverted) flags.push('Negation Inversion');
    if (analysis.linguisticFlags.contrastiveResolved) flags.push('Contrastive Clause');

    // Pure text-model sentiment prediction (do not treat star rating as the text-model prediction)
    const finalSentiment: Sentiment = analysis.overallSentiment;
    const finalScore = analysis.sentiment_score;

    // Flag rating vs. text sentiment mismatch for analysis instead of overriding text sentiment
    if ((item.rating >= 4 && finalSentiment === 'negative') || (item.rating <= 2 && finalSentiment === 'positive')) {
      flags.push(`Rating/Sentiment Mismatch (${item.rating}★ vs ${finalSentiment})`);
    }

    const revId = item.id || `url_rev_${Date.now()}_${idx}`;
    const normDate = item.date || new Date().toISOString().split('T')[0];

    return {
      id: revId,
      review_id: revId,
      product_id: canonicalProductId,
      platform: domainInfo.platformName,
      userId: 'url_crawler',
      authorName: item.authorName,
      title: item.title,
      text: displayText,
      review_text: displayText,
      cleanedText,
      rating: item.rating,
      review_date: item.date || null,
      extraction_source: fullExtractorLabel,
      category: detectedBrand,
      productName: detectedTitle || detectedBrand,
      verified: item.verified ?? true,
      sentiment: finalSentiment,
      confidence: analysis.overallConfidence,
      sentimentScore: finalScore,
      sentiment_score: finalScore,
      sourceUrl: domainInfo.canonicalUrl || parsedUrl.href,
      sourceType: 'url',
      model: analysis.transformer.modelName,
      linguisticFlags: flags,
      createdAt: item.date || new Date().toISOString(),
      date: normDate,
      aspects: analysis.aspects,
      aspectBreakdown: analysis.aspectBreakdown,
    };
  });

  // Calculate Positive, Neutral, and Negative statistics from actual text-model predictions
  const totalCount = analyzedReviews.length;
  const positiveCount = analyzedReviews.filter((r) => r.sentiment === 'positive').length;
  const negativeCount = analyzedReviews.filter((r) => r.sentiment === 'negative').length;
  const neutralCount = analyzedReviews.filter((r) => r.sentiment === 'neutral').length;
  const positivePct = Math.round((positiveCount / Math.max(1, totalCount)) * 100);
  const negativePct = Math.round((negativeCount / Math.max(1, totalCount)) * 100);
  const neutralPct = Math.max(0, 100 - positivePct - negativePct);
  const ratedReviews = analyzedReviews.filter(
    (r) => typeof r.rating === 'number' && !isNaN(r.rating) && r.rating >= 1 && r.rating <= 5
  );
  const avgRating =
    ratedReviews.length > 0
      ? Number((ratedReviews.reduce((acc, r) => acc + r.rating, 0) / ratedReviews.length).toFixed(1))
      : 0;
  const nss = Math.round(((positiveCount - negativeCount) / Math.max(1, totalCount)) * 100);

  // 8. Aspect-Based Analysis tailored dynamically to the detected product category
  const detectedCategory =
    detectedCategoryOverride ||
    detectProductCategory(
      detectedTitle,
      parsedUrl.href,
      nonEmptyDedupedList
        .slice(0, 5)
        .map((r) => r.text)
        .join(' ')
    );
  const aspectScores = computeAspectScores(analyzedReviews, detectedCategory);

  // 9. Customer Insights
  const insights = generateCustomerInsights(analyzedReviews);

  logSafeExtractionDiagnostics({
    hostname: parsedUrl.hostname,
    httpStatus: httpStatusCode || 200,
    extractorUsed: fullExtractorLabel,
    reviewCount: analyzedReviews.length,
  });

  const hasMoreReviews = paginationStopReason === 'source_limit_reached' || analyzedReviews.length >= 10;
  const completenessNote = `Retrieved ${rawCountBeforeClean} raw review records (${analyzedReviews.length} unique after deduplication) across ${pagesFetched} page(s); stopped because ${
    paginationStopReason === 'no_more_pages'
      ? 'no additional public review pages were returned by the source'
      : 'the per-request page/source safety limit was reached'
  }.`;

  // Normalize each review record with required schema fields
  const normalizedReviews: ExtractedReview[] = analyzedReviews.map((ar, idx) => {
    const rawItem = nonEmptyDedupedList[idx];
    return {
      ...(rawItem || {}),
      id: ar.id,
      review_id: ar.id,
      product_id: canonicalProductId,
      platform: domainInfo.platformName,
      authorName: ar.authorName,
      title: ar.title,
      text: ar.text,
      reviewText: ar.text,
      review_text: ar.text,
      cleanedText: ar.cleanedText,
      rating: ar.rating,
      date: ar.date,
      reviewDate: rawItem?.date || null,
      review_date: rawItem?.date || null,
      sentiment: ar.sentiment,
      extraction_source: fullExtractorLabel,
      verified: ar.verified,
      sourceDomain: domainInfo.domain,
    };
  });

  return {
    success: true,
    url: parsedUrl.href,
    canonicalUrl: domainInfo.canonicalUrl || parsedUrl.href,
    canonicalProductKey: domainInfo.canonicalProductKey,
    sourceUrl: finalRedirectedUrl || parsedUrl.href,
    resolvedReviewUrl,
    domain: domainInfo.domain,
    productBrand: detectedBrand,
    productTitle: detectedTitle || undefined,
    productImage: detectedImage,
    productId: domainInfo.productId,
    productCategory: detectedCategory,
    pageType: domainInfo.pageType,
    adapterName: domainInfo.adapterName,
    totalReviews: analyzedReviews.length,
    reviewsCount: analyzedReviews.length,
    rawCountBeforeClean,
    dedupedCount: analyzedReviews.length,
    pagesFetched,
    stopReason: paginationStopReason,
    completenessNote,
    hasMoreReviews,
    reviews: normalizedReviews,
    analyzedReviews,
    aspectScores,
    insights,
    extractionMethod: fullExtractorLabel,
    extractorUsed: fullExtractorLabel,
    httpStatus: httpStatusCode || 200,
    contentType: contentType || 'text/html',
    sentimentSummary: {
      positiveCount,
      neutralCount,
      negativeCount,
      positivePct,
      neutralPct,
      negativePct,
    },
    product: {
      name: detectedTitle || detectedBrand || domainInfo.domain,
      id: domainInfo.productId,
      canonical_key: domainInfo.canonicalProductKey,
      url: parsedUrl.href,
      canonical_url: domainInfo.canonicalUrl || parsedUrl.href,
      resolved_review_url: resolvedReviewUrl,
      image: detectedImage,
      source: domainInfo.domain,
      platform: domainInfo.platformName,
      page_type: domainInfo.pageType,
      adapter: domainInfo.adapterName,
    },
    extraction: {
      status: hasMoreReviews ? 'partial' : 'success',
      method: fullExtractorLabel,
      adapter: domainInfo.adapterName,
      pages_fetched: pagesFetched,
      stop_reason: paginationStopReason,
      completeness_note: completenessNote,
      reviews_fetched: rawCountBeforeClean,
      reviews_analyzed: analyzedReviews.length,
      has_more_reviews: hasMoreReviews,
    },
    summary: {
      positive: positiveCount,
      negative: negativeCount,
      neutral: neutralCount,
      positive_percentage: positivePct,
      negative_percentage: negativePct,
      neutral_percentage: neutralPct,
      net_sentiment_score: nss,
      average_rating: avgRating,
    },
    message: `Reviews retrieved and analyzed successfully (${analyzedReviews.length} unique reviews across ${pagesFetched} page(s) via ${fullExtractorLabel}).`,
  };
}

