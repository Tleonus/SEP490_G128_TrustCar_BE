import { ValuationPriceKind } from '../domain/valuationPricing.js';
import { BPS_PER_UNIT, CONDITION_FACTOR } from '../domain/conditionPricing.js';
import { AssessmentVerification } from '../domain/assessmentScore.js';
import { CustomerPriceType } from '../domain/purchaseQuote.js';

export const SOURCE_BASED_ANALYSIS = 'SOURCE_BASED';

const evidenceDescriptions = Object.freeze({
  [ValuationPriceKind.SHOWROOM_LISTING]: 'So sánh với giá niêm yết của xe tương đương tại showroom.',
  [ValuationPriceKind.COMPLETED_SALE]: 'Tham chiếu giá giao dịch đã chốt của xe tương đương.',
  [ValuationPriceKind.MARKET_ASKING]: 'Tham chiếu giá rao của xe tương đương trên thị trường.',
  [ValuationPriceKind.NEW_CAR_REFERENCE]: 'Dùng giá xe mới có nguồn và áp dụng tỷ lệ khấu hao lũy kế.',
});

/** @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-023 */
export function publicEstimate({ pricing, factors, analysisMode }, priceType) {
  const { range, method, asOf, policyVersion, sources } = pricing;
  const isPurchase = priceType === CustomerPriceType.PURCHASE_REFERENCE;
  return {
    status: 'ESTIMATED',
    label: isPurchase ? 'Giá thu mua tham khảo từ TrustCar' : 'Giá bán tham khảo',
    ...(isPurchase ? { priceType } : {}),
    ...(analysisMode === SOURCE_BASED_ANALYSIS ? { analysisMode } : {}),
    notice: 'Showroom sẽ xác nhận giá chào mua sau khi xem xe.',
    range: { minVnd: range.minVnd, maxVnd: range.maxVnd },
    method,
    asOf,
    policyVersion,
    sources: sources.map(({ source, kind, observedAt }) => ({ source, kind, observedAt })),
    explanation: factors.map(factor => factor === CONDITION_FACTOR
      ? describeCondition(pricing.condition)
      : evidenceDescriptions[factor]),
  };
}

/**
 * What the customer learns about an estimate: that it exists and when it was made. The price is
 * a suggestion for staff until they send a quote.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-007
 */
export function withoutPrice(result) {
  return result?.status === 'ESTIMATED' ? { status: result.status, asOf: result.asOf } : result;
}

function describeCondition({ criteria, discountBps }) {
  const parts = [];
  if (discountBps > 0) {
    const discounted = criteria.filter(item => item.discountBps > 0).map(item => (
      item.verification === AssessmentVerification.DECLARATION ? `${item.label} (tự khai)` : item.label
    ));
    parts.push(`Điều chỉnh giảm ${discountBps * 100 / BPS_PER_UNIT}% do các mục chưa đạt: ${discounted.join(', ')}.`);
  } else {
    parts.push('Các tiêu chí đã đánh giá không tạo khoản giảm theo chính sách showroom.');
  }
  const unverified = criteria.filter(item => item.outcome === 'UNVERIFIED').map(item => item.label);
  if (unverified.length > 0) parts.push(`Chưa có đủ căn cứ cho: ${unverified.join(', ')}.`);
  return parts.join(' ');
}
