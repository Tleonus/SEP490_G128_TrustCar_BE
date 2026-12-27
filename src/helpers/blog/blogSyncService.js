/**
 * @file helpers/blog/blogSyncService.js
 * @description Fetches used-car & automotive articles from configured external
 * RSS feeds and JSON APIs, deduplicates by sourceUrl, and saves them to BlogPost.
 */

import BlogPost, { BlogCategory, BlogOrigin, BlogStatus } from '../../app/blog/model.js';
import BlogSource, { BlogSourceType, BlogSyncStatus } from '../../models/BlogSource.js';
import BlogSyncLog from '../../models/BlogSyncLog.js';
import { AppError } from '../../utils/apiResponse.js';

const DEFAULT_SOURCES = [
  {
    name: 'VnExpress Xe — Ô tô & Thị trường',
    code: 'vnexpress-xe',
    type: BlogSourceType.RSS,
    endpointUrl: 'https://vnexpress.net/rss/oto-xe-may.rss',
    defaultCategory: BlogCategory.USED_CAR_MARKET,
    keywords: ['ô tô', 'xe cũ', 'xe lướt', 'sedan', 'suv', 'mpv', 'toyota', 'mazda', 'honda', 'hyundai', 'kia', 'ford', 'vinfast', 'mercedes', 'bảo dưỡng', 'đăng kiểm'],
    requireApproval: true,
    isActive: true,
    syncIntervalHours: 2,
    maxItemsPerSync: 10,
  },
  {
    name: 'Dân Trí Xe++ — Kinh nghiệm & Tư vấn',
    code: 'dantri-xe',
    type: BlogSourceType.RSS,
    endpointUrl: 'https://dantri.com.vn/rss/o-to-xe-may.rss',
    defaultCategory: BlogCategory.BUYING_GUIDE,
    keywords: ['ô tô', 'xe cũ', 'xe hơi', 'suv', 'sedan', 'giá xe', 'mua xe', 'kinh nghiệm', 'đánh giá'],
    requireApproval: true,
    isActive: true,
    syncIntervalHours: 4,
    maxItemsPerSync: 10,
  },
  {
    name: 'VietNamNet — Ô tô & Đánh giá xe',
    code: 'vietnamnet-xe',
    type: BlogSourceType.RSS,
    endpointUrl: 'https://vietnamnet.vn/rss/oto-xe-may.rss',
    defaultCategory: BlogCategory.CAR_REVIEW,
    keywords: ['ô tô', 'xe cũ', 'đánh giá', 'so sánh', 'suv', 'sedan', 'bán tải', 'xe điện', 'hybrid'],
    requireApproval: true,
    isActive: true,
    syncIntervalHours: 6,
    maxItemsPerSync: 8,
  },
  {
    name: 'AutoPro — Tin thị trường xe',
    code: 'autopro-xe',
    type: BlogSourceType.RSS,
    endpointUrl: 'https://autopro.com.vn/rss/tin-tuc.rss',
    defaultCategory: BlogCategory.USED_CAR_MARKET,
    keywords: ['ô tô', 'xe cũ', 'suv', 'sedan', 'giá xe'],
    requireApproval: true,
    isActive: false,
    syncIntervalHours: 6,
    maxItemsPerSync: 8,
  },
];

const DEFAULT_SHOWROOM_POSTS = [
  {
    title: 'Lễ hội Xe Lướt CPO Tháng 12: Giảm trực tiếp tới 35 triệu & Hỗ trợ lãi suất 6.9%/năm',
    slug: 'le-hoi-xe-luot-cpo-thang-12-giam-35-trieu',
    excerpt: 'Hơn 45 mẫu sedan, SUV và MPV đã qua kiểm định 176 hạng mục chuẩn CPO sẵn sàng giao ngay. Đặt cọc trực tuyến nhận ngay gói bảo hành mở rộng 24 tháng.',
    content: [
      '1. Chi tiết chương trình ưu đãi cuối năm tại TrustCar Showroom',
      '',
      'Nhằm tri ân khách hàng trong mùa mua sắm cuối năm, TrustCar triển khai chương trình ưu đãi lớn nhất năm áp dụng cho toàn bộ các dòng xe đã qua sử dụng đạt chứng nhận CPO 176 hạng mục:',
      '• Hỗ trợ 100% lệ phí trước bạ (tối đa 25 triệu đồng) hoặc giảm trực tiếp vào giá bán.',
      '• Tặng gói bảo hành mở rộng động cơ & hộp số 24 tháng hoặc 40.000 km.',
      '• Hỗ trợ vay trả góp lên tới 75% giá trị xe, lãi suất ưu đãi chỉ từ 6.9%/năm cùng các ngân hàng đối tác.',
      '• Miễn phí thủ tục rút hồ sơ gốc và hỗ trợ sang tên định danh trọn gói.',
      '',
      '2. Cách thức nhận ưu đãi',
      '',
      'Khách hàng chỉ cần đặt lịch lái thử hoặc đặt cọc giữ xe trực tuyến trên website TrustCar, chuyên viên tư vấn sẽ giữ xe và áp dụng ưu đãi trực tiếp trong hợp đồng mua bán.',
    ].join('\n'),
    coverImage: 'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?w=1200&h=675&fit=crop',
    origin: BlogOrigin.SHOWROOM,
    category: BlogCategory.PROMOTION,
    status: BlogStatus.PUBLISHED,
    isPinned: true,
    showInPromoStrip: true,
    promoStartDate: new Date('2026-11-25T00:00:00Z'),
    promoEndDate: new Date('2026-12-31T23:59:59Z'),
    tags: ['Ưu đãi CPO', 'Giảm giá cuối năm', 'Lệ phí trước bạ'],
    authorName: 'Ban Truyền Thông TrustCar',
    sourceName: 'TrustCar Showroom',
    views: 1840,
    readingMinutes: 4,
    publishedAt: new Date(Date.now() - 2 * 3600 * 1000),
  },
  {
    title: 'Thông báo mở rộng khung giờ lái thử cuối tuần & Nâng cấp khu kiểm định CPO 176 hạng mục',
    slug: 'thong-bao-mo-rong-khung-gio-lai-thu-cuoi-tuan-va-khu-kiem-dinh-cpo',
    excerpt: 'Từ tuần này, Showroom TrustCar phục vụ lái thử đến 20:00 thứ Bảy & Chủ Nhật, đồng thời công khai toàn bộ báo cáo quét lỗi OBD-II và ảnh gầm xe trên từng hồ sơ xe.',
    content: [
      'Kính gửi Quý khách hàng,',
      '',
      'Để tạo điều kiện thuận lợi nhất cho khách hàng bận rộn trong tuần có thể trực tiếp trải nghiệm và kiểm tra xe cùng gia đình, TrustCar chính thức điều chỉnh khung giờ hoạt động:',
      '• Thứ Hai – Thứ Sáu: 08:00 – 19:00',
      '• Thứ Bảy & Chủ Nhật: 08:00 – 20:00 (hỗ trợ lái thử cả buổi tối tại khu vực đường thử an toàn)',
      '',
      'Song song đó, xưởng kiểm định CPO của TrustCar đã hoàn tất nâng cấp quy trình 176 hạng mục điện tử. Khách hàng có thể quét mã QR trên trang chi tiết xe để xem chứng nhận nguồn gốc, độ dày sơn từng mảng và lịch sử bảo dưỡng minh bạch.',
    ].join('\n'),
    coverImage: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=1200&h=675&fit=crop',
    origin: BlogOrigin.SHOWROOM,
    category: BlogCategory.ANNOUNCEMENT,
    status: BlogStatus.PUBLISHED,
    isPinned: true,
    showInPromoStrip: false,
    tags: ['Thông báo', 'Lái thử', 'Kiểm định CPO'],
    authorName: 'Ban Điều Hành TrustCar',
    sourceName: 'TrustCar Showroom',
    views: 962,
    readingMinutes: 3,
    publishedAt: new Date(Date.now() - 24 * 3600 * 1000),
  },
  {
    title: 'Thu cũ đổi mới lên đời xe CPO: Trợ giá thêm 15 triệu & Định giá minh bạch trong 30 phút',
    slug: 'thu-cu-doi-moi-len-doi-xe-cpo-tro-gia-15-trieu',
    excerpt: 'Đổi xe đang đi lấy xe lướt đạt chuẩn CPO ngay tại TrustCar: kiểm tra định giá công khai, thanh toán giải ngân trong ngày và cộng thêm 15 triệu đồng trợ giá.',
    content: [
      'Bạn đang muốn nâng cấp từ sedan lên SUV hoặc đổi sang mẫu xe đời cao hơn nhưng ngại mất thời gian đăng bán xe cũ?',
      '',
      'Chương trình Thu cũ đổi mới tại TrustCar giúp bạn hoàn tất toàn bộ giao dịch trong 1 buổi:',
      '1. Mang xe đến showroom hoặc đặt lịch thẩm định tận nơi miễn phí.',
      '2. Kỹ thuật viên CPO kiểm tra và báo giá thu mua sát giá thị trường chỉ trong 30 phút.',
      '3. Cộng thêm ngay 15.000.000đ trợ giá khi đổi sang bất kỳ mẫu xe CPO nào trong kho TrustCar.',
      '',
      'Liên hệ hotline hoặc đặt lịch hẹn trực tiếp trên website để được ưu tiên thẩm định.',
    ].join('\n'),
    coverImage: 'https://images.unsplash.com/photo-1583121274602-3e2820c69888?w=1200&h=675&fit=crop',
    origin: BlogOrigin.SHOWROOM,
    category: BlogCategory.PROMOTION,
    status: BlogStatus.PUBLISHED,
    isPinned: false,
    showInPromoStrip: false,
    promoStartDate: new Date('2026-11-20T00:00:00Z'),
    promoEndDate: new Date('2026-12-31T23:59:59Z'),
    tags: ['Thu cũ đổi mới', 'Ưu đãi Showroom', 'Trợ giá'],
    authorName: 'Phòng Kinh Doanh TrustCar',
    sourceName: 'TrustCar Showroom',
    views: 745,
    readingMinutes: 3,
    publishedAt: new Date(Date.now() - 48 * 3600 * 1000),
  },
];

const FALLBACK_CAR_COVER = 'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=900&h=520&fit=crop';

/** Basic SSRF protection: only allow public http(s) hostnames. */
export function assertSafeExternalUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError('URL nguồn API/RSS không hợp lệ.', 400, 'INVALID_SOURCE_URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AppError('Chỉ hỗ trợ giao thức HTTP hoặc HTTPS.', 400, 'INVALID_SOURCE_URL');
  }
  const host = parsed.hostname.toLowerCase();
  const isPrivate =
    host === 'localhost' ||
    host === '::1' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal');
  if (isPrivate) {
    throw new AppError('Không được phép truy cập địa chỉ nội bộ.', 400, 'UNSAFE_SOURCE_URL');
  }
  return parsed.toString();
}

export function slugifyVietnamese(text) {
  const base = String(text || 'tin-tuc')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
  return base || `bai-viet-${Date.now()}`;
}

export async function generateUniqueSlug(title, excludeId = null) {
  const base = slugifyVietnamese(title);
  let candidate = base;
  let counter = 1;
  while (true) {
    const query = excludeId ? { slug: candidate, _id: { $ne: excludeId } } : { slug: candidate };
    const exists = await BlogPost.exists(query);
    if (!exists) return candidate;
    counter += 1;
    candidate = `${base}-${counter}`;
  }
}

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripHtml(html = '') {
  return decodeHtmlEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? m[1].trim() : '';
}

function extractImageFromBlock(block, rawDescription) {
  const enclosureMatch = block.match(/<enclosure[^>]+url=["']([^"']+)["']/i);
  if (enclosureMatch?.[1]) return decodeHtmlEntities(enclosureMatch[1]);

  const mediaMatch = block.match(/<media:(?:content|thumbnail)[^>]+url=["']([^"']+)["']/i);
  if (mediaMatch?.[1]) return decodeHtmlEntities(mediaMatch[1]);

  const descDecoded = decodeHtmlEntities(rawDescription || '');
  const imgMatch = descDecoded.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch?.[1]) return imgMatch[1];

  return null;
}

/** Parse RSS 2.0 or Atom XML text into normalized article entries. */
export function parseRssFeed(xmlText) {
  const items = [];
  const itemMatches = xmlText.match(/<item\b[\s\S]*?<\/item>/gi) || xmlText.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];

  for (const block of itemMatches) {
    const rawTitle = extractTag(block, 'title');
    let rawLink = extractTag(block, 'link');
    if (!rawLink) {
      const hrefMatch = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (hrefMatch?.[1]) rawLink = hrefMatch[1];
    }
    const rawDesc = extractTag(block, 'description') || extractTag(block, 'summary') || extractTag(block, 'content:encoded');
    const rawDate = extractTag(block, 'pubDate') || extractTag(block, 'published') || extractTag(block, 'updated');
    const rawGuid = extractTag(block, 'guid') || extractTag(block, 'id');

    const title = stripHtml(rawTitle);
    const link = decodeHtmlEntities(rawLink).replace(/<[^>]+>/g, '').trim();
    const excerpt = stripHtml(rawDesc).slice(0, 420);
    const coverImage = extractImageFromBlock(block, rawDesc);
    const parsedDate = rawDate ? new Date(stripHtml(rawDate)) : new Date();

    if (title && link && /^https?:\/\//i.test(link)) {
      items.push({
        title,
        sourceUrl: link,
        excerpt,
        content: excerpt,
        coverImage: coverImage && /^https?:\/\//i.test(coverImage) ? coverImage : FALLBACK_CAR_COVER,
        externalGuid: stripHtml(rawGuid) || link,
        publishedAt: Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate,
      });
    }
  }
  return items;
}

/** Parse JSON API responses (array or { items / articles / data / results }). */
export function parseJsonFeed(payload) {
  const list = Array.isArray(payload)
    ? payload
    : (Array.isArray(payload?.items) ? payload.items
      : (Array.isArray(payload?.articles) ? payload.articles
        : (Array.isArray(payload?.data) ? payload.data
          : (Array.isArray(payload?.results) ? payload.results : []))));

  const items = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const title = stripHtml(raw.title || raw.headline || raw.name || '');
    const sourceUrl = String(raw.url || raw.link || raw.sourceUrl || raw.permalink || '').trim();
    if (!title || !/^https?:\/\//i.test(sourceUrl)) continue;
    const excerpt = stripHtml(raw.excerpt || raw.description || raw.summary || raw.sapo || '').slice(0, 420);
    const content = stripHtml(raw.content || raw.body || excerpt);
    const coverImage = raw.coverImage || raw.image || raw.urlToImage || raw.thumbnail || FALLBACK_CAR_COVER;
    const dt = raw.publishedAt || raw.pubDate || raw.date || raw.createdAt;
    const parsedDate = dt ? new Date(dt) : new Date();

    items.push({
      title,
      sourceUrl,
      excerpt: excerpt || title,
      content: content || excerpt || title,
      coverImage: typeof coverImage === 'string' && /^https?:\/\//i.test(coverImage) ? coverImage : FALLBACK_CAR_COVER,
      externalGuid: String(raw.id || raw.guid || sourceUrl),
      publishedAt: Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate,
    });
  }
  return items;
}

function matchesKeywords(item, keywords) {
  if (!Array.isArray(keywords) || keywords.length === 0) return true;
  const haystack = `${item.title} ${item.excerpt}`.toLowerCase();
  return keywords.some((kw) => kw && haystack.includes(kw.trim().toLowerCase()));
}

/** Seeds default sources & showroom posts once when collections are completely empty. */
let seedPromise = null;
export async function ensureBlogSeeded() {
  if (!seedPromise) {
    seedPromise = (async () => {
      const [sourceCount, postCount] = await Promise.all([
        BlogSource.countDocuments(),
        BlogPost.countDocuments(),
      ]);
      if (sourceCount === 0) {
        await BlogSource.insertMany(DEFAULT_SOURCES).catch(() => {});
      }
      if (postCount === 0) {
        await BlogPost.insertMany(DEFAULT_SHOWROOM_POSTS).catch(() => {});
      }
    })().finally(() => {
      seedPromise = null;
    });
  }
  return seedPromise;
}

/** Sync a single configured external API/RSS source into BlogPost. */
export async function syncSingleSource(source, { trigger = 'MANUAL', userId = null } = {}) {
  const safeUrl = assertSafeExternalUrl(source.endpointUrl);
  let addedCount = 0;
  let skippedCount = 0;

  try {
    const response = await fetch(safeUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'TrustCarBlogAggregator/1.0 (+https://trustcar.vn)',
        Accept: source.type === BlogSourceType.JSON_API
          ? 'application/json, text/plain;q=0.9'
          : 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    let rawItems = [];
    if (source.type === BlogSourceType.JSON_API) {
      const json = await response.json();
      rawItems = parseJsonFeed(json);
    } else {
      const text = await response.text();
      rawItems = parseRssFeed(text);
    }

    const filtered = rawItems.filter((it) => matchesKeywords(it, source.keywords));
    const candidates = (filtered.length > 0 ? filtered : rawItems).slice(0, source.maxItemsPerSync || 10);

    for (const item of candidates) {
      const exists = await BlogPost.exists({ sourceUrl: item.sourceUrl });
      if (exists) {
        skippedCount += 1;
        continue;
      }

      const slug = await generateUniqueSlug(item.title);
      const wordCount = (item.content || item.excerpt || '').split(/\s+/).filter(Boolean).length;
      const readingMinutes = Math.max(2, Math.ceil(wordCount / 180));

      await BlogPost.create({
        title: item.title.slice(0, 240),
        slug,
        excerpt: item.excerpt || item.title,
        content: item.content || item.excerpt || item.title,
        coverImage: item.coverImage || FALLBACK_CAR_COVER,
        origin: BlogOrigin.API,
        category: source.defaultCategory || BlogCategory.USED_CAR_MARKET,
        status: source.requireApproval ? BlogStatus.PENDING : BlogStatus.PUBLISHED,
        isPinned: false,
        showInPromoStrip: false,
        tags: [source.name.split('—')[0].trim(), 'Tin tổng hợp'],
        authorName: source.name.split('—')[0].trim(),
        sourceId: source._id,
        sourceName: source.name.split('—')[0].trim(),
        sourceUrl: item.sourceUrl,
        externalGuid: item.externalGuid,
        readingMinutes,
        publishedAt: item.publishedAt,
      });
      addedCount += 1;
    }

    const msg = addedCount > 0
      ? `Kéo thành công ${addedCount} bài mới (${skippedCount} bài trùng).`
      : `Không có bài mới (${skippedCount} bài đã tồn tại).`;

    source.lastSyncedAt = new Date();
    source.lastStatus = BlogSyncStatus.SUCCESS;
    source.lastMessage = msg;
    source.lastFetchedCount = addedCount;
    source.totalFetched = (source.totalFetched || 0) + addedCount;
    await source.save();

    await BlogSyncLog.create({
      sourceId: source._id,
      sourceName: source.name,
      trigger,
      addedCount,
      skippedCount,
      status: BlogSyncStatus.SUCCESS,
      message: msg,
      triggeredBy: userId,
    });

    return {
      sourceId: source._id,
      sourceName: source.name,
      status: BlogSyncStatus.SUCCESS,
      addedCount,
      skippedCount,
      message: msg,
    };
  } catch (err) {
    const errMsg = err?.message || 'Không thể kết nối nguồn API/RSS.';
    source.lastSyncedAt = new Date();
    source.lastStatus = BlogSyncStatus.FAILED;
    source.lastMessage = errMsg;
    source.lastFetchedCount = 0;
    await source.save();

    await BlogSyncLog.create({
      sourceId: source._id,
      sourceName: source.name,
      trigger,
      addedCount: 0,
      skippedCount: 0,
      status: BlogSyncStatus.FAILED,
      message: errMsg,
      triggeredBy: userId,
    });

    return {
      sourceId: source._id,
      sourceName: source.name,
      status: BlogSyncStatus.FAILED,
      addedCount: 0,
      skippedCount: 0,
      message: errMsg,
    };
  }
}

export async function syncAllActiveSources({ trigger = 'MANUAL', userId = null } = {}) {
  await ensureBlogSeeded();
  const activeSources = await BlogSource.find({ isActive: true }).sort({ createdAt: 1 });
  const results = [];
  for (const src of activeSources) {
    const r = await syncSingleSource(src, { trigger, userId });
    results.push(r);
  }
  const totalAdded = results.reduce((sum, r) => sum + r.addedCount, 0);
  const totalSkipped = results.reduce((sum, r) => sum + r.skippedCount, 0);
  return { totalSources: activeSources.length, totalAdded, totalSkipped, results };
}
