/**
 * @file repositories/requestDocuments.js
 * @description What the sell-request and purchase-request collections have in common: how an id
 * and a code are made, and how a page is read.
 */

import { createHash, randomInt } from 'node:crypto';

export const afterWrite = { returnDocument: 'after', includeResultMetadata: false };
export const readBudgetMs = 2000;
const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
export const hashJson = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Random, so a code never tells how many requests the showroom receives. */
export const randomCode = prefix => (
  `${prefix}-${Array.from({ length: 8 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('')}`
);

/** The same owner and reference always give the same id, so a repeated submission meets itself. */
export function requestId({ ownerId, requestRef }) {
  if (!isId(ownerId) || !isId(requestRef)) throw new TypeError('Invalid request scope.');
  return hashJson([ownerId, requestRef]);
}

export async function findPage(requests, filter, { page, limit }, sort, toRequest) {
  const [rows, total] = await Promise.all([
    requests.find(filter, { sort, skip: (page - 1) * limit, limit, maxTimeMS: readBudgetMs }).toArray(),
    requests.countDocuments(filter, { maxTimeMS: readBudgetMs }),
  ]);
  return { items: rows.map(toRequest), total };
}
