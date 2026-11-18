import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as cheerio from 'cheerio';
import { analyzeReview } from '../src/lib/nlpEngine.ts';
import {
  deduplicateReviews,
  detectDomainInfo,
  extractFromDom,
  extractFromJsonLd,
  isPrivateOrBlockedUrl,
  preprocessReviewTextForModel,
  resolveDedicatedReviewUrl,
  scrapeAndAnalyzeProductUrl,
  selectWebsiteExtractor,
} from '../src/lib/serverReviewExtractor.ts';

describe('1. URL Validation & SSRF Security Protection', () => {
  test('allows valid public HTTPS and HTTP product URLs', () => {
    const amazonCheck = isPrivateOrBlockedUrl('https://www.amazon.com/dp/B09XS7JWHH');
    assert.equal(amazonCheck.blocked, false);

    const dummyCheck = isPrivateOrBlockedUrl('https://dummyjson.com/products/1');
    assert.equal(dummyCheck.blocked, false);
  });

  test('blocks localhost, loopback, private IPv4/IPv6 ranges, and cloud metadata endpoints', () => {
    assert.equal(isPrivateOrBlockedUrl('http://localhost:3000/api').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('http://127.0.0.1:8080/reviews').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('http://10.0.0.12/product/1').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('http://192.168.1.50/item').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('http://172.16.5.4/review').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('http://169.254.169.254/latest/meta-data/').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('http://[::1]:3000/test').blocked, true);
  });

  test('blocks non-HTTP protocols and URLs with embedded credentials', () => {
    assert.equal(isPrivateOrBlockedUrl('file:///etc/passwd').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('ftp://ftp.example.com/reviews.csv').blocked, true);
    assert.equal(isPrivateOrBlockedUrl('https://admin:secret@example.com/product/1').blocked, true);
  });
});

describe('2. Automatic Website Detection, Dedicated Review URL Resolution & Modular Adapter Selection', () => {
  test('detects Amazon product and review pages and extracts ASIN', () => {
    const prod = detectDomainInfo('https://www.amazon.com/Sony-WH-1000XM5/dp/B09XS7JWHH');
    assert.equal(prod.platformName, 'Amazon');
    assert.equal(prod.adapterName, 'AmazonReviewExtractor');
    assert.equal(prod.pageType, 'product_page');
    assert.equal(prod.productId, 'B09XS7JWHH');

    const rev = detectDomainInfo('https://www.amazon.in/product-reviews/B09XS7JWHH');
    assert.equal(rev.adapterName, 'AmazonReviewExtractor');
    assert.equal(rev.pageType, 'review_page');
    assert.equal(rev.productId, 'B09XS7JWHH');
  });

  test('resolves product URLs into dedicated review endpoints without assuming product URLs are review URLs', () => {
    const fkUrl = 'https://www.flipkart.com/apple-iphone-15/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W';
    const fkResolved = resolveDedicatedReviewUrl(new URL(fkUrl), detectDomainInfo(fkUrl));
    assert.ok(fkResolved.includes('/product-reviews/itm6ac6485515ae4'));

    const steamUrl = 'https://store.steampowered.com/app/1091500/Cyberpunk_2077/';
    const steamResolved = resolveDedicatedReviewUrl(new URL(steamUrl), detectDomainInfo(steamUrl));
    assert.ok(steamResolved.includes('store.steampowered.com/appreviews/1091500?json=1'));

    const appStoreUrl = 'https://apps.apple.com/us/app/spotify-music-and-podcasts/id324684580';
    const appStoreResolved = resolveDedicatedReviewUrl(new URL(appStoreUrl), detectDomainInfo(appStoreUrl));
    assert.ok(appStoreResolved.includes('itunes.apple.com/us/rss/customerreviews/page=1/id=324684580/sortby=mostrecent/json'));
  });

  test('detects Flipkart, eBay, Walmart, AliExpress, Best Buy, and Etsy adapters', () => {
    const flipkart = selectWebsiteExtractor(
      'https://www.flipkart.com/apple-iphone-15/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W'
    );
    assert.equal(flipkart.name, 'FlipkartReviewExtractor');
    assert.equal(
      flipkart.extractProductId(
        new URL('https://www.flipkart.com/apple-iphone-15/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W')
      ),
      'MOBGTAGPTB3VS24W'
    );

    const ebay = selectWebsiteExtractor('https://www.ebay.com/itm/285123456789');
    assert.equal(ebay.name, 'EbayReviewExtractor');
    assert.equal(ebay.extractProductId(new URL('https://www.ebay.com/itm/285123456789')), '285123456789');

    const walmart = selectWebsiteExtractor('https://www.walmart.com/ip/Apple-AirPods-Pro/123456789');
    assert.equal(walmart.name, 'WalmartReviewExtractor');
    assert.equal(
      walmart.extractProductId(new URL('https://www.walmart.com/ip/Apple-AirPods-Pro/123456789')),
      '123456789'
    );

    const aliexpress = selectWebsiteExtractor('https://www.aliexpress.com/item/1005006123456789.html');
    assert.equal(aliexpress.name, 'AliExpressReviewExtractor');
    assert.equal(
      aliexpress.extractProductId(new URL('https://www.aliexpress.com/item/1005006123456789.html')),
      '1005006123456789'
    );

    const bestbuy = selectWebsiteExtractor(
      'https://www.bestbuy.com/site/sony-headphones/6505727.p?skuId=6505727'
    );
    assert.equal(bestbuy.name, 'BestBuyReviewExtractor');
    assert.equal(
      bestbuy.extractProductId(
        new URL('https://www.bestbuy.com/site/sony-headphones/6505727.p?skuId=6505727')
      ),
      '6505727'
    );

    const etsy = selectWebsiteExtractor('https://www.etsy.com/listing/1456789012/handmade-leather-journal');
    assert.equal(etsy.name, 'EtsyReviewExtractor');
    assert.equal(
      etsy.extractProductId(new URL('https://www.etsy.com/listing/1456789012/handmade-leather-journal')),
      '1456789012'
    );
  });

  test('detects unsupported non-product pages (e.g. cart, login, search)', () => {
    const loginUrl = detectDomainInfo('https://www.amazon.com/ap/signin');
    assert.equal(loginUrl.pageType, 'unsupported_page');

    const searchUrl = detectDomainInfo('https://www.amazon.com/s?k=wireless+headphones');
    assert.equal(searchUrl.pageType, 'unsupported_page');
  });
});

describe('3. Review Extraction Adapters (JSON-LD & Platform DOM Fixtures)', () => {
  test('extracts Schema.org JSON-LD Product reviews and ratings', () => {
    const mockHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Pro Wireless Headphones</title>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Product",
              "name": "Pro Wireless Headphones",
              "review": [
                {
                  "@type": "Review",
                  "author": { "@type": "Person", "name": "Alice Carter" },
                  "datePublished": "2025-02-10",
                  "reviewBody": "The sound quality is crystal clear and battery life lasts over 30 hours!",
                  "reviewRating": { "@type": "Rating", "ratingValue": "5" }
                },
                {
                  "@type": "Review",
                  "author": "Bob Smith",
                  "datePublished": "2025-02-11",
                  "reviewBody": "The ear cups are uncomfortable after an hour and bluetooth disconnects.",
                  "reviewRating": { "@type": "Rating", "ratingValue": "2" }
                }
              ]
            }
          </script>
        </head>
        <body></body>
      </html>
    `;

    const $ = cheerio.load(mockHtml);
    const extracted = extractFromJsonLd($);
    assert.equal(extracted.productTitle, 'Pro Wireless Headphones');
    assert.equal(extracted.reviews.length, 2);
    assert.equal(extracted.reviews[0].authorName, 'Alice Carter');
    assert.equal(extracted.reviews[0].rating, 5);
    assert.ok(extracted.reviews[0].text.includes('sound quality is crystal clear'));
    assert.equal(extracted.reviews[1].rating, 2);
  });

  test('extracts Amazon DOM review cards and product-page customer review quotes', () => {
    const mockAmazonHtml = `
      <html>
        <body>
          <span id="productTitle">Sony WH-1000XM5 Wireless Noise Canceling Headphones</span>
          <div data-hook="review" id="R111AAA">
            <span class="a-profile-name">Verified Buyer 1</span>
            <i data-hook="review-star-rating"><span class="a-icon-alt">5.0 out of 5 stars</span></i>
            <a data-hook="review-title"><span>Best noise cancellation ever</span></a>
            <span data-hook="review-date">Reviewed in the United States on January 15, 2025</span>
            <span data-hook="avp-badge">Verified Purchase</span>
            <span data-hook="review-body"><span>The active noise cancellation blocks out airplane engine noise completely.</span></span>
          </div>
          <div class="review-quote-item">
            <a href="/gp/customer-reviews/R222BBB333444/ref=dp_cr_dp_d_rvw_ttl">"Battery charges super fast and soundstage is very balanced for daily commuting."</a>
          </div>
        </body>
      </html>
    `;

    const $ = cheerio.load(mockAmazonHtml);
    const extracted = extractFromDom($, 'www.amazon.com');
    const deduped = deduplicateReviews(extracted.reviews);
    assert.equal(extracted.productTitle, 'Sony WH-1000XM5 Wireless Noise Canceling Headphones');
    assert.equal(deduped.length, 2);
    assert.equal(deduped[0].id, 'amz_R111AAA');
    assert.equal(deduped[0].rating, 5);
    assert.equal(deduped[0].verified, true);
    assert.equal(deduped[1].id, 'amz_R222BBB333444');
    assert.ok(deduped[1].text.includes('Battery charges super fast'));
  });
});

describe('4. Text Cleaning, Contraction Expansion & Negation Preservation', () => {
  test('cleans HTML tags, normalizes Unicode, and preserves negation words for the NLP model', () => {
    const raw = '  <b>The product isn&#39;t good</b> &amp; never works as advertised!!   ';
    const { displayText, cleanedText } = preprocessReviewTextForModel(raw);

    assert.equal(displayText, "The product isn't good & never works as advertised!!");
    assert.ok(cleanedText.includes('is not good'), `Expected expanded negation in "${cleanedText}"`);
    assert.ok(cleanedText.includes('never works'), `Expected "never works" preserved in "${cleanedText}"`);
  });

  test('deduplicates identical reviews while keeping distinct customer feedback', () => {
    const list = [
      { id: '1', authorName: 'A', text: 'Great camera quality and fast delivery experience!', rating: 5, verified: true },
      { id: '2', authorName: 'A', text: 'Great camera quality and fast delivery experience!', rating: 5, verified: true },
      { id: '3', authorName: 'B', text: 'Terrible battery life, drains in two hours flat.', rating: 1, verified: true },
    ];
    const deduped = deduplicateReviews(list);
    assert.equal(deduped.length, 2);
  });
});

describe('5. Sentiment Analysis Model & Negation / Contrastive Inference', () => {
  test('accurately classifies Positive, Negative, and Neutral customer reviews from text', () => {
    const pos = analyzeReview('The product quality is excellent and I love it.');
    assert.equal(pos.overallSentiment, 'positive');
    assert.ok(pos.sentiment_score > 0.25);

    const neg = analyzeReview('The battery is terrible and the product stopped working.');
    assert.equal(neg.overallSentiment, 'negative');
    assert.ok(neg.sentiment_score < -0.2);

    const neu = analyzeReview('The product is okay, but nothing special.');
    assert.equal(neu.overallSentiment, 'neutral');
  });

  test('handles negation phrases ("not good", "never works") accurately as Negative', () => {
    const negated = analyzeReview(
      preprocessReviewTextForModel("This charger isn't good and never works reliably.").cleanedText
    );
    assert.equal(negated.overallSentiment, 'negative');
    assert.ok(negated.sentiment_score < 0);
  });
});

describe('6. End-to-End Error Handling & Normalized Schema Verification', () => {
  test('rejects invalid URL syntax, SSRF-blocked private network URLs, and unsupported pages without fallback data', async () => {
    const invalidRes = await scrapeAndAnalyzeProductUrl('not-a-valid-url');
    assert.equal(invalidRes.success, false);
    assert.equal(invalidRes.failureCategory, 'invalid_url');
    assert.equal(invalidRes.reviewsCount, 0);
    assert.equal(invalidRes.analyzedReviews.length, 0);

    const ssrfRes = await scrapeAndAnalyzeProductUrl('http://127.0.0.1:3000/internal');
    assert.equal(ssrfRes.success, false);
    assert.equal(ssrfRes.failureCategory, 'security_blocked');
    assert.equal(ssrfRes.analyzedReviews.length, 0);

    const unsupportedRes = await scrapeAndAnalyzeProductUrl('https://www.amazon.com/ap/signin');
    assert.equal(unsupportedRes.success, false);
    assert.equal(unsupportedRes.pageType, 'unsupported_page');
    assert.equal(unsupportedRes.failureCategory, 'unsupported_domain');
    assert.equal(unsupportedRes.analyzedReviews.length, 0);
  });
});

describe('7. Permanent Multi-Product Extraction History & Non-Overwriting Storage', () => {
  test('extracts Product A and Product B separately, preserves both in history, loads historical records without re-extraction, and deletes Product A without affecting Product B', async () => {
    const { buildHistoryRecordFromExtraction } = await import('../src/lib/firebase.ts');

    // 1. Extract Product A
    const resA = await scrapeAndAnalyzeProductUrl('https://dummyjson.com/products/1');
    assert.equal(resA.success, true);
    assert.ok(resA.analyzedReviews.length > 0);
    const recordA = buildHistoryRecordFromExtraction(resA, 'test_user_1');
    assert.ok(recordA.extractionId.startsWith('ext_'));
    assert.equal(recordA.productUrl, 'https://dummyjson.com/products/1');
    assert.equal(recordA.reviewCount, resA.analyzedReviews.length);
    assert.ok(recordA.averageRating !== null && recordA.averageRating >= 1 && recordA.averageRating <= 5);

    // Simulate History Database after Product A
    let historyStore = [recordA];
    assert.equal(historyStore.length, 1);
    assert.equal(historyStore[0].extractionId, recordA.extractionId);

    // 2. Extract Product B
    const resB = await scrapeAndAnalyzeProductUrl('https://dummyjson.com/products/2');
    assert.equal(resB.success, true);
    assert.ok(resB.analyzedReviews.length > 0);
    const recordB = buildHistoryRecordFromExtraction(resB, 'test_user_1');
    assert.notEqual(recordB.extractionId, recordA.extractionId);
    assert.equal(recordB.productUrl, 'https://dummyjson.com/products/2');

    // Prepend Product B to History WITHOUT overwriting Product A
    historyStore = [recordB, ...historyStore.filter((item) => item.extractionId !== recordB.extractionId)];

    // 3. Confirm BOTH Product A and Product B appear in History
    assert.equal(historyStore.length, 2);
    assert.equal(historyStore[0].productName, recordB.productName);
    assert.equal(historyStore[1].productName, recordA.productName);

    // 4. Open Product A from History and confirm its original reviews are intact without re-extracting
    const loadedA = historyStore.find((item) => item.extractionId === recordA.extractionId);
    assert.ok(loadedA);
    assert.equal(loadedA.productName, recordA.productName);
    assert.equal(loadedA.analyzedReviews.length, recordA.reviewCount);
    assert.equal(loadedA.analyzedReviews[0].text, resA.analyzedReviews[0].text);

    // 5. Open Product B from History and confirm its reviews are intact
    const loadedB = historyStore.find((item) => item.extractionId === recordB.extractionId);
    assert.ok(loadedB);
    assert.equal(loadedB.productName, recordB.productName);
    assert.equal(loadedB.analyzedReviews.length, recordB.reviewCount);
    assert.equal(loadedB.analyzedReviews[0].text, resB.analyzedReviews[0].text);

    // 6. Delete Product A and confirm Product B remains unaffected
    historyStore = historyStore.filter((item) => item.extractionId !== recordA.extractionId);
    assert.equal(historyStore.length, 1);
    assert.equal(historyStore[0].extractionId, recordB.extractionId);
    assert.equal(historyStore[0].productName, recordB.productName);
    assert.equal(historyStore[0].analyzedReviews.length, resB.analyzedReviews.length);
  });
});


