import { describe, expect, jest, test } from '@jest/globals';
import { createReefApiMarketPriceRepository } from '../src/app/customer_cpo/infra/reefApiMarketPriceRepository.js';

const asOf = Date.parse('2026-11-30T12:00:00Z');
const vehicle = { make: 'Toyota', model: 'Camry', variant: '2.5Q', year: 2021, mileage: 46000 };

function listing(overrides = {}) {
  return {
    ad_id: 12345, title: 'Toyota Camry 2.5Q chính chủ', description: 'Xe gia đình sử dụng',
    category_id: 2010, ad_type: 's', price: 850000000, price_valid: true, currency: 'VND',
    posted_at: '2026-11-29T10:00:00Z', ...overrides,
  };
}

function response(data, ok = true) {
  return { ok, json: async () => ({ ok: true, data }) };
}

function detail(overrides = {}) {
  return {
    listing: listing({
      attributes: [
        { id: 'car_year', label: 'Năm sản xuất', value: '2021' },
        { id: 'car_mileage', label: 'Số km đã đi', value: '46.000 km' },
        { id: 'car_variant', label: 'Phiên bản', value: '2.5Q' },
      ],
      ...overrides,
    }),
  };
}

describe('ReefAPI Chợ Tốt market-price adapter', () => {
  test('normalizes only a fresh, full-price car listing with enough vehicle attributes', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({ listings: [listing()] }))
      .mockResolvedValueOnce(response(detail()));
    const repository = createReefApiMarketPriceRepository({ apiKey: 'server-only-key', timeoutMs: 500,
      queryLimit: 10, detailLimit: 3, regionId: 13000, fetchImpl });

    await expect(repository.readComparables({ vehicle, asOf, maxAgeMs: 7 * 86400000 })).resolves.toEqual([{
      id: '12345', source: 'reefapi-chotot', kind: 'MARKET_ASKING', priceBasis: 'FULL_PRICE',
      priceVnd: 850000000, observedAt: Date.parse('2026-11-29T10:00:00Z'),
      make: 'Toyota', model: 'Camry', variant: '2.5Q', year: 2021, mileage: 46000,
    }]);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [searchUrl, searchRequest] = fetchImpl.mock.calls[0];
    expect(searchUrl).toBe('https://api.reefapi.com/chotot/v1/search');
    expect(searchRequest).toMatchObject({ method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'server-only-key' } });
    expect(JSON.parse(searchRequest.body)).toEqual({ q: 'Toyota Camry 2.5Q', category: 2010,
      ad_type: 'sell', sort: 'newest', limit: 10, region: 13000 });
    expect(fetchImpl.mock.calls[1][0]).toBe('https://api.reefapi.com/chotot/v1/detail');
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ ad_id: 12345 });
  });

  test('caps billable detail calls and rejects partial-price, stale, non-car and mismatched listings', async () => {
    const rows = [
      listing({ ad_id: 7, title: 'Toyota Camry 2.5Q, đặt cọc 30 triệu' }),
      listing({ ad_id: 1 }),
      listing({ ad_id: 2, title: 'Toyota Camry 2.5Q chỉ trả trước 200 triệu' }),
      listing({ ad_id: 3, posted_at: '2026-10-01T00:00:00Z' }),
      listing({ ad_id: 4, category_id: 2020 }),
      listing({ ad_id: 5, price_valid: false }),
      listing({ ad_id: 6, ad_type: 'rent' }),
    ];
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({ listings: rows }))
      .mockResolvedValueOnce(response(detail({ ad_id: 1 })));
    const repository = createReefApiMarketPriceRepository({ apiKey: 'key', queryLimit: 50,
      detailLimit: 1, fetchImpl });

    const samples = await repository.readComparables({ vehicle, asOf, maxAgeMs: 7 * 86400000 });
    expect(samples).toHaveLength(1);
    expect(samples[0].id).toBe('1');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test('requires model, variant, year and mileage to match the requested vehicle', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({ listings: [listing()] }))
      .mockResolvedValueOnce(response(detail({ attributes: [
        { id: 'car_year', label: 'Năm sản xuất', value: '2021' },
        { id: 'car_mileage', label: 'Số km đã đi', value: '46.000 km' },
        { id: 'car_variant', label: 'Phiên bản', value: '2.0G' },
      ] })));
    const repository = createReefApiMarketPriceRepository({ apiKey: 'key', queryLimit: 10,
      detailLimit: 1, fetchImpl });
    await expect(repository.readComparables({ vehicle, asOf, maxAgeMs: 7 * 86400000 })).resolves.toEqual([]);
  });

  test('matches a redundant make prefix while preserving the canonical requested model', async () => {
    const ford = { make: 'Ford', model: 'Ford Ranger', variant: undefined, year: 2023, mileage: 60000 };
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({ listings: [listing({ title: 'Ford Ranger XLS 4x2' })] }))
      .mockResolvedValueOnce(response(detail({ title: 'Ford Ranger XLS 4x2', attributes: [
        { id: 'car_make', label: 'Hãng xe', value: 'Ford' },
        { id: 'car_model', label: 'Dòng xe', value: 'Ranger' },
        { id: 'car_year', label: 'Năm sản xuất', value: '2023' },
        { id: 'car_mileage', label: 'Số km đã đi', value: '60.000 km' },
      ] })));
    const repository = createReefApiMarketPriceRepository({ apiKey: 'key', detailLimit: 1, fetchImpl });

    await expect(repository.readComparables({ vehicle: ford, asOf, maxAgeMs: 7 * 86400000 })).resolves.toEqual([{
      id: '12345', source: 'reefapi-chotot', kind: 'MARKET_ASKING', priceBasis: 'FULL_PRICE',
      priceVnd: 850000000, observedAt: Date.parse('2026-11-29T10:00:00Z'),
      make: 'Ford', model: 'Ford Ranger', year: 2023, mileage: 60000,
    }]);
  });

  test('uses complete search samples independently of the detail budget and retains them when detail fails', async () => {
    const complete = [1, 2, 3].map(ad_id => detail({ ad_id }).listing);
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({ listings: [listing({ ad_id: 4 }), ...complete, complete[0]] }))
      .mockRejectedValueOnce(new Error('detail timed out'));
    const repository = createReefApiMarketPriceRepository({ apiKey: 'key', detailLimit: 1, fetchImpl });

    const results = await repository.readComparables({ vehicle, asOf, maxAgeMs: 7 * 86400000 });
    expect(results.map(sample => sample.id)).toEqual(['1', '2', '3']);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ ad_id: 4 });
  });

  test('removes a redundant brand prefix and variant suffix from the search terms', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(response({ listings: [] }));
    const repository = createReefApiMarketPriceRepository({ apiKey: 'key', fetchImpl });
    await repository.readComparables({ vehicle: { ...vehicle, model: 'Toyota Camry 2.5Q' }, asOf, maxAgeMs: 7 * 86400000 });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ q: 'Toyota Camry 2.5Q' });
  });

  test('does not call ReefAPI when no server key is configured', async () => {
    const fetchImpl = jest.fn();
    const repository = createReefApiMarketPriceRepository({ apiKey: undefined, queryLimit: 10,
      detailLimit: 1, fetchImpl });
    await expect(repository.readComparables({ vehicle, asOf, maxAgeMs: 7 * 86400000 })).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('rejects invalid provider limits before a network call', () => {
    expect(() => createReefApiMarketPriceRepository({ apiKey: 'key', queryLimit: 51, detailLimit: 1 }))
      .toThrow(TypeError);
    expect(() => createReefApiMarketPriceRepository({ apiKey: 'key', queryLimit: 1, detailLimit: 6 }))
      .toThrow(TypeError);
  });
});
