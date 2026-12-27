import { publicRouter, manageRouter } from '../src/app/blog/router.js';
import {
  assertSafeExternalUrl,
  parseJsonFeed,
  parseRssFeed,
  slugifyVietnamese,
} from '../src/helpers/blog/blogSyncService.js';

describe('Blog Sync Service & Router', () => {
  test('defines public and admin blog routers without errors', () => {
    expect(publicRouter).toBeDefined();
    expect(manageRouter).toBeDefined();
    expect(publicRouter.stack.length).toBeGreaterThanOrEqual(2);
    expect(manageRouter.stack.length).toBeGreaterThanOrEqual(10);
  });

  test('slugifyVietnamese normalizes Vietnamese diacritics and đ/Đ', () => {
    expect(slugifyVietnamese('Ưu đãi tháng 12 — Đổi xe cũ lên đời CPO')).toBe(
      'uu-dai-thang-12-doi-xe-cu-len-doi-cpo',
    );
  });

  test('assertSafeExternalUrl allows public https and blocks private/local hosts', () => {
    expect(assertSafeExternalUrl('https://vnexpress.net/rss/oto-xe-may.rss')).toContain('vnexpress.net');
    expect(() => assertSafeExternalUrl('http://localhost:5000/secret')).toThrow();
    expect(() => assertSafeExternalUrl('http://127.0.0.1/admin')).toThrow();
    expect(() => assertSafeExternalUrl('http://192.168.1.1/feed')).toThrow();
    expect(() => assertSafeExternalUrl('ftp://example.com/rss')).toThrow();
  });

  test('parseRssFeed extracts title, link, excerpt and cover image from CDATA description', () => {
    const xml = `
      <rss><channel>
        <item>
          <title><![CDATA[Xe cũ Toyota Camry 2022 giữ giá tốt]]></title>
          <link>https://vnexpress.net/xe-cu-camry-2022.html</link>
          <description><![CDATA[<a href="https://vnexpress.net"><img src="https://i1-vnexpress.vnecdn.net/camry.jpg" /></a>Phân tích chi tiết mẫu sedan hạng D.]]></description>
          <pubDate>Sun, 29 Nov 2026 09:00:00 +0700</pubDate>
        </item>
      </channel></rss>
    `;
    const items = parseRssFeed(xml);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Xe cũ Toyota Camry 2022 giữ giá tốt');
    expect(items[0].sourceUrl).toBe('https://vnexpress.net/xe-cu-camry-2022.html');
    expect(items[0].coverImage).toBe('https://i1-vnexpress.vnecdn.net/camry.jpg');
    expect(items[0].excerpt).toContain('Phân tích chi tiết');
  });

  test('parseJsonFeed handles articles/items JSON payloads', () => {
    const payload = {
      articles: [
        {
          title: 'So sánh Mazda CX-5 cũ và CR-V cũ',
          url: 'https://oto.com.vn/so-sanh-cx5-crv',
          description: 'Đánh giá chi phí vận hành sau 3 năm.',
          image: 'https://img.oto.com.vn/cx5.jpg',
        },
      ],
    };
    const items = parseJsonFeed(payload);
    expect(items).toHaveLength(1);
    expect(items[0].sourceUrl).toBe('https://oto.com.vn/so-sanh-cx5-crv');
    expect(items[0].coverImage).toBe('https://img.oto.com.vn/cx5.jpg');
  });
});
