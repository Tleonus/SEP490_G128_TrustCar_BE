import { createHash } from 'node:crypto';

const afterWrite = { returnDocument: 'after', includeResultMetadata: false };
const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const conflict = () => Object.assign(new Error('Purchase proposal request reference conflict.'), {
  code: 'PURCHASE_PROPOSAL_REFERENCE_CONFLICT', statusCode: 409,
});

function toProposal(record) {
  if (!record) return null;
  const { _id, inputHash, ...snapshot } = record;
  return { ...snapshot, id: _id };
}

/**
 * Stores immutable proposal snapshots in a dedicated native MongoDB collection.
 * The collection's built-in _id index arbitrates retries; this adapter creates no
 * index, collection, migration, or update path.
 */
export function createPurchaseProposalRepository({ proposals }) {
  if (!proposals || typeof proposals.findOneAndUpdate !== 'function') {
    throw new TypeError('A purchase proposal collection is required.');
  }

  return {
    async createIfAbsent({ actorId, requestId, input, snapshot }) {
      if (!isId(actorId) || !isId(requestId) || !input || !snapshot) {
        throw new TypeError('Invalid purchase proposal snapshot.');
      }
      const id = createHash('sha256').update(JSON.stringify([actorId, requestId])).digest('hex');
      const inputHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const record = { _id: id, inputHash, actorId, requestId, ...snapshot };
      let saved;
      try {
        saved = await proposals.findOneAndUpdate(
          { _id: id }, { $setOnInsert: record }, { ...afterWrite, upsert: true },
        );
      } catch (error) {
        if (error?.code !== 11000) throw error;
        saved = await proposals.findOne({ _id: id });
        if (!saved) throw error;
      }
      if (!saved) throw new Error('Purchase proposal could not be stored.');
      if (saved.inputHash !== inputHash) throw conflict();
      return toProposal(saved);
    },
  };
}
