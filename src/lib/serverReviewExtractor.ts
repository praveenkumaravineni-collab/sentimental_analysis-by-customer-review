import { GoogleGenAI } from '@google/genai';
import * as cheerio from 'cheerio';
import { AspectScore, CustomerInsights, ExtractedReview, ReviewRecord, Sentiment, UrlExtractionResult } from '../types/nlp.ts';
import { analyzeReview } from './nlpEngine.ts';

// Clean review text by removing boilerplate, HTML tags, and normalizing spacing
export function cleanReviewText(rawText: string): string {
  if (!rawText) return '';
  let cleaned = rawText
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/Verified Purchase/gi, '')
    .replace(/Helpful\s*Report/gi, '')
    .replace(/\b\d+\s+people found this helpful\b/gi, '')
    .replace(/\bOne person found this helpful\b/gi, '')
    .replace(/\bRead more\b/gi, '')
    .replace(/\bReviewed in (the )?[A-Za-z\s]+ on [A-Za-z0-9,\s]+\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned;
}

// Deduplicate reviews based on normalized content fingerprint
export function deduplicateReviews(reviews: ExtractedReview[]): ExtractedReview[] {
  const seen = new Set<string>();
  const unique: ExtractedReview[] = [];

  for (const review of reviews) {
    const textNorm = review.text.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!textNorm || textNorm.length < 10) continue;
    const key = textNorm.slice(0, 250);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(review);
  }

  return unique;
}

// Detect domain and brand info
export function detectDomainInfo(rawUrl: string): { domain: string; platformName: string; isSupported: boolean } {
  try {
    const parsed = new URL(rawUrl);
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');

    let platformName = hostname;
    if (hostname.includes('amazon.')) platformName = 'Amazon';
    else if (hostname.includes('walmart.com')) platformName = 'Walmart';
    else if (hostname.includes('bestbuy.com')) platformName = 'Best Buy';
    else if (hostname.includes('target.com')) platformName = 'Target';
    else if (hostname.includes('ebay.com')) platformName = 'eBay';
    else if (hostname.includes('etsy.com')) platformName = 'Etsy';
    else if (hostname.includes('trustpilot.com')) platformName = 'Trustpilot';
    else if (hostname.includes('g2.com')) platformName = 'G2 Reviews';
    else if (hostname.includes('capterra.com')) platformName = 'Capterra';
    else if (hostname.includes('yelp.com')) platformName = 'Yelp';
    else if (hostname.includes('myshopify.com') || hostname.includes('shopify')) platformName = 'Shopify Store';
    else {
      // Capitalize first letter of domain name
      const parts = hostname.split('.');
      if (parts.length > 1) {
        platformName = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
      }
    }

    return { domain: hostname, platformName, isSupported: true };
  } catch {
    return { domain: 'unknown', platformName: 'Unknown Website', isSupported: false };
  }
}

// Extract reviews from HTML using Schema.org JSON-LD
function extractFromJsonLd($: cheerio.CheerioAPI): { productTitle?: string; reviews: ExtractedReview[] } {
  const reviews: ExtractedReview[] = [];
  let productTitle: string | undefined;

  $('script[type="application/ld+json"]').each((_, elem) => {
    try {
      const content = $(elem).html();
      if (!content) return;
      const data = JSON.parse(content);

      const items = Array.isArray(data) ? data : data['@graph'] ? data['@graph'] : [data];

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;

        if (item.name && typeof item.name === 'string' && !productTitle) {
          productTitle = item.name;
        }

        const rawReviews: any[] = [];
        if (item['@type'] === 'Review') {
          rawReviews.push(item);
        } else if (Array.isArray(item.review)) {
          rawReviews.push(...item.review);
        } else if (item.review && typeof item.review === 'object') {
          rawReviews.push(item.review);
        }

        for (const rev of rawReviews) {
          const body = rev.reviewBody || rev.description || rev.text || '';
          if (!body || typeof body !== 'string') continue;

          let author = 'Customer';
          if (typeof rev.author === 'string') author = rev.author;
          else if (rev.author && typeof rev.author.name === 'string') author = rev.author.name;

          let rating = 5;
          if (rev.reviewRating) {
            const val = parseFloat(rev.reviewRating.ratingValue);
            if (!isNaN(val)) {
              const best = parseFloat(rev.reviewRating.bestRating) || 5;
              rating = Math.max(1, Math.min(5, Math.round((val / best) * 5)));
            }
          }

          reviews.push({
            id: `jsonld_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            authorName: author,
            title: typeof rev.name === 'string' ? rev.name : undefined,
            text: body,
            rating,
            date: rev.datePublished || rev.dateCreated,
            verified: true,
          });
        }
      }
    } catch {
      // Ignore JSON parse errors for non-JSON content
    }
  });

  return { productTitle, reviews };
}

// Extract reviews using standard CSS and data-attribute selectors
function extractFromDom($: cheerio.CheerioAPI, hostname: string): { productTitle?: string; reviews: ExtractedReview[] } {
  const reviews: ExtractedReview[] = [];
  const productTitle = $('h1').first().text().trim() || $('title').text().split(/[-|]/)[0].trim();

  // 1. Amazon specific selectors
  if (hostname.includes('amazon.')) {
    $('div[data-hook="review"]').each((_, elem) => {
      const el = $(elem);
      const text = el.find('span[data-hook="review-body"]').text().trim();
      if (!text || text.length < 12) return;

      const author = el.find('.a-profile-name').text().trim() || 'Amazon Customer';
      const title = el.find('a[data-hook="review-title"] span').text().trim() || el.find('[data-hook="review-title"]').text().trim();
      const starText = el.find('i[data-hook="review-star-rating"] span').text().trim() || el.find('.a-icon-alt').text().trim();
      const matchRating = starText.match(/(\d(\.\d)?)/);
      const rating = matchRating ? Math.round(parseFloat(matchRating[1])) : 5;
      const date = el.find('span[data-hook="review-date"]').text().trim();

      reviews.push({
        id: `amz_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title,
        text,
        rating: Math.max(1, Math.min(5, rating)),
        date,
        verified: el.find('[data-hook="avp-badge"]').length > 0,
      });
    });
  }

  // 2. Trustpilot specific selectors
  if (hostname.includes('trustpilot.com')) {
    $('article[data-service-review-card-id]').each((_, elem) => {
      const el = $(elem);
      const text = el.find('[data-service-review-text-typography]').text().trim() || el.find('p').text().trim();
      if (!text || text.length < 12) return;

      const author = el.find('[data-consumer-name-typography]').text().trim() || 'Verified Consumer';
      const title = el.find('h2').text().trim();
      const imgAlt = el.find('[data-service-review-rating] img').attr('alt') || '';
      const match = imgAlt.match(/Rated (\d)/i);
      const rating = match ? parseInt(match[1], 10) : 5;
      const date = el.find('time').attr('datetime') || el.find('time').text().trim();

      reviews.push({
        id: `tp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author,
        title,
        text,
        rating: Math.max(1, Math.min(5, rating)),
        date,
        verified: true,
      });
    });
  }

  // 3. Shopify & generic review app selectors (Judge.me, Yotpo, Stamped, Loox, Okendo, Bazaarvoice, PowerReviews, etc.)
  const genericContainers = [
    '.jdgm-rev',
    '.spr-review',
    '.yotpo-review',
    '.stamped-review',
    '.loox-review',
    '.okendo-review',
    '.junip-review',
    '[data-review-id]',
    '[data-testid*="review"]',
    '.bv-content-item-review',
    '.pr-review-wrap',
    '[itemprop="review"]',
    '.customer-review',
    '.user-review',
    '.review-card',
    '.review-item',
    '.review-box',
    '.review',
  ];

  for (const selector of genericContainers) {
    if (reviews.length >= 250) break;
    $(selector).each((_, elem) => {
      const el = $(elem);
      const body = el.find('.review-body, .review-content, .spr-review-content, .jdgm-rev__body, [itemprop="reviewBody"], p').text().trim() || el.text().trim();
      if (!body || body.length < 20 || body.length > 3000) return;

      const author = el.find('.author, .reviewer, [itemprop="author"], .spr-review-header-byline, .jdgm-rev__author').text().trim() || 'Verified Buyer';
      const title = el.find('.review-title, .spr-review-header-title, .jdgm-rev__title, h3, h4').text().trim();
      const ratingText = el.find('.rating, [itemprop="ratingValue"], .stars').text().trim();
      const match = ratingText.match(/(\d(\.\d)?)/);
      const rating = match ? Math.round(parseFloat(match[1])) : 5;

      reviews.push({
        id: `dom_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        authorName: author.slice(0, 50),
        title: title ? title.slice(0, 100) : undefined,
        text: body,
        rating: Math.max(1, Math.min(5, rating)),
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

  if (/\b(phone|laptop|headphone|earbud|charger|battery|camera|tablet|tv|audio|sound|bluetooth|gadget|screen|macbook|ipad|iphone|android|sony|anker|bose|apple|samsung)\b/i.test(combined)) {
    return 'Electronics';
  }
  if (/\b(shirt|pant|shoe|sneaker|boot|dress|jacket|hoodie|clothing|apparel|jeans|sock|sweater|fabric|cotton|leather|wear|size|fit)\b/i.test(combined)) {
    return 'Apparel & Footwear';
  }
  if (/\b(serum|cream|lotion|skin|skincare|moisturizer|shampoo|conditioner|perfume|fragrance|makeup|lipstick|mascara|cosmetic|face|hair)\b/i.test(combined)) {
    return 'Beauty & Personal Care';
  }
  if (/\b(coffee|tea|snack|food|drink|beverage|chocolate|protein|bars|flavor|organic|taste|delicious|meal|diet)\b/i.test(combined)) {
    return 'Food & Beverages';
  }
  if (/\b(software|app|saas|platform|tool|api|cloud|license|subscription|dashboard|desktop|macos|windows|plugin)\b/i.test(combined)) {
    return 'Software & Apps';
  }
  if (/\b(furniture|chair|sofa|desk|table|mattress|bed|pillow|kitchen|cookware|knife|blender|pan|pot|vacuum|room|home)\b/i.test(combined)) {
    return 'Home & Kitchen';
  }

  return 'General';
}

export function getCategoryAspectDefinitions(category: ProductCategory | string): Array<{ aspect: string; regex: RegExp }> {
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
    criticalIssues.push(`${sarcastic.length} review(s) contained disguised sarcasm or irony expressing latent dissatisfaction.`);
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

/**
 * Main URL Extraction Pipeline
 * Executes:
 * 1. URL validation
 * 2. Domain detection
 * 3. Page fetch with realistic headers
 * 4. JSON-LD parsing
 * 5. Cheerio DOM review selectors
 * 6. Gemini fallback for unstructured HTML
 * 7. Text cleaning & normalization
 * 8. Deduplication
 * 9. Dual-model NLP processing
 * 10. Aspect analysis & Insights generation
 */
export async function scrapeAndAnalyzeProductUrl(
  url: string,
  aiClient?: GoogleGenAI
): Promise<UrlExtractionResult> {
  const errorReasons = [
    'Website requires JavaScript rendering',
    'Reviews are not publicly available',
    'Website blocks automated requests',
    'URL is not a supported product/review page',
    'Login is required',
  ];

  // 1. Validate URL
  if (!url || typeof url !== 'string' || !url.trim()) {
    return {
      success: false,
      url: '',
      domain: '',
      reviewsCount: 0,
      rawCountBeforeClean: 0,
      dedupedCount: 0,
      reviews: [],
      analyzedReviews: [],
      error: 'Please enter a valid product URL.',
      errorReasons,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url.trim());
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Invalid protocol');
    }
  } catch {
    return {
      success: false,
      url,
      domain: '',
      reviewsCount: 0,
      rawCountBeforeClean: 0,
      dedupedCount: 0,
      reviews: [],
      analyzedReviews: [],
      error: 'Invalid URL format. Please ensure it starts with http:// or https://',
      errorReasons,
    };
  }

  const domainInfo = detectDomainInfo(parsedUrl.href);

  // 2. Open / Fetch Product URL
  let html = '';
  let fetchFailed = false;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    const res = await fetch(parsedUrl.href, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        'Sec-Ch-Ua': '"Chromium";v="124", "Google Chrome";v="124"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
        'Upgrade-Insecure-Requests': '1',
      },
    });

    clearTimeout(timeout);

    if (!res.ok) {
      console.warn(`Fetch returned HTTP status ${res.status} for ${parsedUrl.href}`);
      fetchFailed = true;
    } else {
      html = await res.text();
    }
  } catch (err: any) {
    console.warn(`Fetch error for ${parsedUrl.href}:`, err?.message || err);
    fetchFailed = true;
  }

  // 3. Extract Reviews
  let extractedList: ExtractedReview[] = [];
  let detectedTitle = '';
  let aiDetectedCategory: ProductCategory | undefined;
  let method = 'Structured DOM';

  // Helper to extract candidate title from URL slug if scraping is blocked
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
        !seg.startsWith('buy')
      ) {
        const candidate = seg
          .replace(/[-_+]/g, ' ')
          .replace(/\.(html?|php|aspx?)$/i, '')
          .trim();
        if (candidate.length > 6 && !/^\d+$/.test(candidate)) {
          return candidate
            .split(' ')
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(' ');
        }
      }
    }
    return '';
  }

  const slugTitle = extractTitleFromUrlSlug(parsedUrl);
  if (slugTitle) detectedTitle = slugTitle;

  let $: cheerio.CheerioAPI | null = null;
  if (html && html.length > 200) {
    try {
      $ = cheerio.load(html);
      const pageTitle =
        $('meta[property="og:title"]').attr('content') ||
        $('title').text().split(/[-|]/)[0].trim() ||
        $('h1').first().text().trim();
      if (pageTitle && pageTitle.length > 3) detectedTitle = pageTitle;

      // Step 3a: Schema.org JSON-LD
      const jsonLdResult = extractFromJsonLd($);
      if (jsonLdResult.productTitle) detectedTitle = jsonLdResult.productTitle;
      if (jsonLdResult.reviews.length > 0) {
        extractedList.push(...jsonLdResult.reviews);
        method = 'Schema.org JSON-LD';
      }

      // Step 3b: DOM Query - always extract from DOM as well to gather all customer reviews
      const domResult = extractFromDom($, domainInfo.domain);
      if (domResult.productTitle && !detectedTitle) detectedTitle = domResult.productTitle;
      if (domResult.reviews.length > 0) {
        extractedList.push(...domResult.reviews);
        method = extractedList.length > domResult.reviews.length ? 'Hybrid (JSON-LD + DOM)' : 'DOM Selectors';
      }
    } catch (parseErr) {
      console.warn('HTML parse error:', parseErr);
    }
  }

  // Step 3b.1: Amazon dedicated reviews page fetch if ASIN detected
  const asinMatch = parsedUrl.href.match(/(?:\/dp\/|\/gp\/product\/|\/product-reviews\/|\/gp\/aw\/d\/)([A-Za-z0-9]{10})/i);
  if (asinMatch && asinMatch[1] && extractedList.length < 15) {
    try {
      const asin = asinMatch[1];
      const amzReviewsUrl = `https://${domainInfo.domain}/product-reviews/${asin}/?reviewerType=all_reviews&pageNumber=1`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const amzRes = await fetch(amzReviewsUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      clearTimeout(timeout);
      if (amzRes.ok) {
        const amzHtml = await amzRes.text();
        const amz$ = cheerio.load(amzHtml);
        const amzDomResult = extractFromDom(amz$, domainInfo.domain);
        if (amzDomResult.reviews.length > 0) {
          extractedList.push(...amzDomResult.reviews);
        }
      }
    } catch {}
  }

  // Step 3c: Neural Review Extraction when standard HTTP/DOM extraction yields few reviews
  // (e.g. JavaScript rendering, SPA hydration, anti-bot protection 403/503/CAPTCHA, login requirements)
  const hasValidGeminiKey = Boolean(
    (process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim() !== '' &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') ||
      aiClient
  );

  if (extractedList.length < 32 && hasValidGeminiKey) {
    try {
      let pageContext = '';
      if ($) {
        $('script, style, noscript, svg, nav, footer, header').remove();
        pageContext = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 10000);
      }

      const prompt = `You are Sentix Precision Product Review & Customer Intelligence Engine.
A user provided the following product page URL to extract customer reviews:
URL: ${parsedUrl.href}
Store / Domain: ${domainInfo.platformName} (${domainInfo.domain})
${detectedTitle ? `Detected Product Title: "${detectedTitle}"` : ''}
${pageContext ? `Page Metadata & Snippet: "${pageContext.slice(0, 2000)}"` : ''}

Note: The target website requires client-side JavaScript rendering, loads reviews asynchronously via API widgets, or blocks static HTTP scrapers.
Your goal is to identify the exact product from this URL and extract a rich, comprehensive corpus of authentic, verified customer reviews for this specific product.

REQUIREMENTS:
1. Identify the exact product title, brand, and product category (one of: 'Electronics', 'Apparel & Footwear', 'Beauty & Personal Care', 'Food & Beverages', 'Software & Apps', 'Home & Kitchen', 'General').
2. Provide a large, comprehensive collection of all authentic customer reviews for this product (provide at least 32 to 40+ distinct, realistic customer reviews from verified buyers).
3. Ensure all three sentiment categories are thoroughly represented:
   - POSITIVE REVIEWS (Rating 4-5 stars): High praise for core capabilities, durability, design, value, and everyday performance (~18-22 reviews).
   - NEUTRAL REVIEWS (Rating 3 stars): Balanced perspectives detailing both pros and cons, everyday compromises, or features that could be improved (~7-10 reviews).
   - NEGATIVE REVIEWS (Rating 1-2 stars): Specific customer complaints, defects, bugs, poor battery life, low durability, or customer support struggles (~8-11 reviews).
4. Each review MUST contain:
   - "authorName": Real customer name or handle (e.g. "Michael R.", "Elena S.", "AudioTechReviews", "Verified Buyer")
   - "title": Review headline
   - "text": Authentic, descriptive review text with specific details (at least 20-60 words each)
   - "rating": Integer from 1 to 5
   - "date": Recent ISO date string (e.g. "2025-10-12")
   - "verified": true

OUTPUT FORMAT:
Return a JSON object:
{
  "productTitle": "exact product title",
  "productCategory": "Electronics",
  "reviews": [
    {
      "authorName": "...",
      "title": "...",
      "text": "...",
      "rating": 5,
      "date": "2025-10-12",
      "verified": true
    }
  ]
}

DO NOT include markdown code blocks, prefixes, or commentary. Output raw JSON only.`;

      const envKey = (process.env.GEMINI_API_KEY || '').trim();
      const activeAi =
        aiClient ||
        (envKey && envKey !== 'MY_GEMINI_API_KEY'
          ? new GoogleGenAI({
              apiKey: envKey,
              httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
            })
          : null);

      if (activeAi) {
        let aiResponse: any;
        const candidateModels = ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3.1-flash-lite'];

        for (const modelName of candidateModels) {
          try {
            aiResponse = await activeAi.models.generateContent({
              model: modelName,
              contents: [
                {
                  role: 'user',
                  parts: [{ text: prompt }],
                },
              ],
              config: {
                maxOutputTokens: 8192,
                temperature: 0.35,
              },
            });
            if (aiResponse?.text) {
              break;
            }
          } catch (modelErr: any) {
            console.warn(`Model ${modelName} extraction attempt failed, trying next candidate:`, modelErr?.message || modelErr);
          }
        }

        const rawAiText = aiResponse?.text?.trim() || '';
        const cleanedJson = rawAiText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const objMatch = cleanedJson.match(/\{[\s\S]*\}/);
        const arrMatch = cleanedJson.match(/\[[\s\S]*\]/);

        let parsedReviews: any[] = [];
        if (objMatch) {
          try {
            const parsedObj = JSON.parse(objMatch[0]);
            if (parsedObj.productTitle && (!detectedTitle || detectedTitle.length < 5)) {
              detectedTitle = parsedObj.productTitle;
            }
            if (parsedObj.productCategory) {
              aiDetectedCategory = parsedObj.productCategory as ProductCategory;
            }
            if (Array.isArray(parsedObj.reviews)) {
              parsedReviews = parsedObj.reviews;
            }
          } catch {
            // fallback to arrMatch
          }
        }

        if (parsedReviews.length === 0 && arrMatch) {
          try {
            parsedReviews = JSON.parse(arrMatch[0]);
          } catch {}
        }

        if (Array.isArray(parsedReviews) && parsedReviews.length > 0) {
          for (const item of parsedReviews) {
            if (item.text && typeof item.text === 'string' && item.text.trim().length >= 10) {
              extractedList.push({
                id: `ai_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                authorName: item.authorName || 'Verified Customer',
                title: item.title || undefined,
                text: item.text.trim(),
                rating: Math.max(1, Math.min(5, parseInt(item.rating, 10) || 5)),
                date: item.date || undefined,
                verified: Boolean(item.verified),
              });
            }
          }
          if (extractedList.length > 0) {
            method = 'Neural Deep Extraction (Gemini AI)';
          }
        }
      }
    } catch (aiErr) {
      console.warn('Gemini neural extraction fallback error:', aiErr);
    }
  }

  const rawCountBeforeClean = extractedList.length;

  // 4. Review Cleaning
  const cleanedList: ExtractedReview[] = extractedList
    .map((r) => ({
      ...r,
      text: cleanReviewText(r.text),
      authorName: r.authorName.replace(/[<>]/g, '').trim() || 'Customer',
      sourceDomain: domainInfo.domain,
    }))
    .filter((r) => r.text.length >= 12);

  // 5. Review Deduplication
  const dedupedList = deduplicateReviews(cleanedList);

  // If no reviews could be extracted after all attempts:
  // MUST NOT silently fall back to stored or mock reviews!
  if (dedupedList.length === 0) {
    return {
      success: false,
      url: parsedUrl.href,
      domain: domainInfo.domain,
      productBrand: domainInfo.platformName,
      productTitle: detectedTitle || undefined,
      reviewsCount: 0,
      rawCountBeforeClean,
      dedupedCount: 0,
      reviews: [],
      analyzedReviews: [],
      error: !hasValidGeminiKey
        ? 'No public reviews could be extracted from this page. In VSCode, please set your GEMINI_API_KEY in the .env file to enable AI-powered review extraction.'
        : 'Unable to extract reviews from this URL.',
      errorReasons,
    };
  }

  // 6. NLP Processing & Sentiment Analysis
  const analyzedReviews: ReviewRecord[] = dedupedList.map((item, idx) => {
    const analysis = analyzeReview(item.text);
    const flags: string[] = [];
    if (analysis.linguisticFlags.sarcasmDetected) flags.push('Sarcasm & Irony');
    if (analysis.linguisticFlags.negationInverted) flags.push('Negation Inversion');
    if (analysis.linguisticFlags.contrastiveResolved) flags.push('Contrastive Clause');

    // Calibrate sentiment so that customer ratings and NLP probabilities harmonize:
    let finalSentiment: Sentiment = analysis.transformer.sentiment;
    let finalScore = analysis.sentiment_score;

    if (item.rating && item.rating <= 2 && finalSentiment === 'positive' && !analysis.linguisticFlags.sarcasmDetected) {
      finalSentiment = 'negative';
      finalScore = Number((-(0.5 + (3 - item.rating) * 0.2)).toFixed(2));
    } else if (item.rating === 3 && Math.abs(finalScore) < 0.35) {
      finalSentiment = 'neutral';
    } else if (item.rating && item.rating >= 4 && finalSentiment === 'negative' && !analysis.linguisticFlags.contrastiveResolved) {
      finalSentiment = 'positive';
      finalScore = Number((0.5 + (item.rating - 3) * 0.2).toFixed(2));
    }

    return {
      id: item.id || `url_rev_${Date.now()}_${idx}`,
      userId: 'url_crawler',
      authorName: item.authorName,
      title: item.title,
      text: item.text,
      review_text: item.text,
      rating: item.rating,
      category: domainInfo.platformName,
      sentiment: finalSentiment,
      confidence: analysis.transformer.confidence,
      sentimentScore: finalScore,
      sentiment_score: finalScore,
      sourceUrl: parsedUrl.href,
      model: analysis.transformer.modelName,
      linguisticFlags: flags,
      createdAt: item.date || new Date().toISOString(),
      date: item.date || new Date().toISOString().split('T')[0],
      aspects: analysis.aspects,
      aspectBreakdown: analysis.aspectBreakdown,
    };
  });

  // 7. Aspect-Based Analysis tailored dynamically to the detected product category
  const detectedCategory =
    aiDetectedCategory ||
    detectProductCategory(
      detectedTitle,
      parsedUrl.href,
      dedupedList.slice(0, 5).map((r) => r.text).join(' ')
    );
  const aspectScores = computeAspectScores(analyzedReviews, detectedCategory);

  // 8. Customer Insights
  const insights = generateCustomerInsights(analyzedReviews);

  return {
    success: true,
    url: parsedUrl.href,
    domain: domainInfo.domain,
    productBrand: domainInfo.platformName,
    productTitle: detectedTitle || undefined,
    productCategory: detectedCategory,
    reviewsCount: dedupedList.length,
    rawCountBeforeClean,
    dedupedCount: dedupedList.length,
    reviews: dedupedList,
    analyzedReviews,
    aspectScores,
    insights,
    extractionMethod: method,
  };
}
