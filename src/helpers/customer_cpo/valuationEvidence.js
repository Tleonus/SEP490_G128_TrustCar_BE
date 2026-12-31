import { randomUUID } from 'node:crypto';
import { QuestionType } from '../inspections/domain/formDefinition.js';
import { PHOTO_WIDTHS } from '../../utils/photoSize.js';

const imageTypes = { jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const failure = (code, statusCode) => Object.assign(new Error(code), { code, statusCode });

function detectedFormat(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function createCloudinaryValuationMedia({
  cloudinary, timeoutMs, folder = 'trustcar/customer-assessments', fetchImpl = globalThis.fetch,
}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) {
    throw new TypeError('Invalid customer evidence timeout.');
  }

  function cdnUrl(publicId, format, width) {
    return cloudinary.url(publicId, {
      resource_type: 'image', type: 'authenticated', sign_url: true, secure: true, format,
      ...(width ? { transformation: [{ width, crop: 'limit', quality: 'auto' }] } : {}),
    });
  }

  async function download(url, format, signal) {
    const response = await fetchImpl(url, { signal, redirect: 'error' });
    if (!response.ok) throw failure('ASSESSMENT_MEDIA_UNAVAILABLE', 503);
    const length = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(length) && length > MAX_IMAGE_BYTES) throw failure('ASSESSMENT_MEDIA_UNAVAILABLE', 503);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!imageTypes[format] || bytes.length > MAX_IMAGE_BYTES || detectedFormat(bytes) !== format) {
      throw failure('ASSESSMENT_MEDIA_UNAVAILABLE', 503);
    }
    return { bytes, contentType: imageTypes[format] };
  }

  return {
    async put(id, bytes) {
      if (!Buffer.isBuffer(bytes) || !imageTypes[detectedFormat(bytes)]) throw failure('VALIDATION_ERROR', 422);
      return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
          resource_type: 'image', type: 'authenticated', public_id: `${folder}/${id}`,
          allowed_formats: Object.keys(imageTypes), overwrite: false, timeout: timeoutMs,
        }, (error, asset) => {
          if (error || asset?.type !== 'authenticated' || !imageTypes[asset.format] ||
              asset.public_id !== `${folder}/${id}`) {
            reject(failure('ASSESSMENT_MEDIA_UNAVAILABLE', 503));
            return;
          }
          resolve({ publicId: asset.public_id, format: asset.format === 'jpg' ? 'jpeg' : asset.format });
        });
        stream.end(bytes);
      });
    },
    /**
     * Reads through the storage CDN. The signed address stays on this server and is never sent to
     * the browser. If the CDN cannot answer, the original is read through the slower download API.
     * @param {{ publicId: string, format: string }} item
     * @param {'thumb'|'view'} [size] Leave out for the original photo.
     */
    async read({ publicId, format }, size) {
      const width = PHOTO_WIDTHS[size];
      const cdnFormat = width ? 'webp' : format;
      // Half the time each, so a silent CDN still leaves room for the second way.
      const patience = Math.ceil(timeoutMs / 2);
      try {
        return await download(cdnUrl(publicId, cdnFormat, width), cdnFormat, AbortSignal.timeout(patience));
      } catch {
        const signed = cloudinary.utils.private_download_url(publicId, format, {
          resource_type: 'image', type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 60,
        });
        return download(signed, format, AbortSignal.timeout(patience));
      }
    },
    async remove({ publicId }) {
      await cloudinary.uploader.destroy(publicId, { resource_type: 'image', type: 'authenticated', invalidate: true });
    },
  };
}

/** The owning draft holds scoped evidence references. Public asset URLs never enter the DTO. */
export function createValuationEvidence({ assessments, drafts, templates, policies, media, makeId = randomUUID }) {
  async function readOwned(id, ownerId) {
    const draft = await drafts.findByOwner(id, ownerId);
    if (!draft || draft.ownerId !== ownerId || draft.id !== id) throw failure('ASSESSMENT_NOT_FOUND', 404);
    return draft;
  }

  return {
    /** With `fieldId`, the photo must also have been uploaded for that question. */
    async belongsToDraft({ draftId, ownerId, evidenceId, fieldId }) {
      const draft = await drafts.findByOwner(draftId, ownerId);
      return draft?.ownerId === ownerId && draft.id === draftId && draft.evidence?.some(item => (
        item.id === evidenceId && (fieldId === undefined || item.fieldId === fieldId)
      )) === true;
    },
    async upload({ assessmentId, ownerId, fieldId, file }) {
      const draft = await readOwned(assessmentId, ownerId);
      const submitted = draft.status === 'SUBMITTED';
      const fields = submitted
        ? (await policies.findApprovedForRevision(draft.templateKey, draft.revision))?.fields
        : (await templates.findRevision(draft.templateKey, draft.revision))?.fields;
      const field = fields?.find(item => item.id === fieldId && item.type === QuestionType.IMAGE);
      if (!field || !file?.buffer?.length) throw failure('VALIDATION_ERROR', 422);

      const phase = submitted ? 'valuation' : 'assessment';
      const current = draft.evidence?.filter(item => item.fieldId === fieldId && item.phase === phase) ?? [];
      if (current.length >= field.config.maxCount) throw failure('ASSESSMENT_EVIDENCE_LIMIT', 409);
      const id = makeId();
      const asset = await media.put(id, file.buffer);
      const record = { id, fieldId, phase, ...asset };
      const outcome = await assessments.updateOne(
        { _id: assessmentId, ownerId, status: draft.status, version: draft.version },
        { $push: { evidence: record }, $inc: { version: 1 } },
      );
      if (outcome.matchedCount !== 1) {
        await media.remove(record).catch(() => undefined);
        throw failure('ASSESSMENT_DRAFT_CONFLICT', 409);
      }
      return { id, fieldId };
    },
    /**
     * Takes a photo off a draft, then deletes the stored file. The draft is written first, so a
     * storage failure can only leave an unused file behind, never a draft pointing to nothing.
     * A photo taken over from a sent request is still used there, so its file stays.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-044
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-167
     */
    async remove({ assessmentId, ownerId, evidenceId }) {
      const draft = await readOwned(assessmentId, ownerId);
      const item = draft.evidence?.find(asset => asset.id === evidenceId);
      if (!item) throw failure('ASSESSMENT_EVIDENCE_NOT_FOUND', 404);
      if (draft.status !== 'DRAFT') throw failure('ASSESSMENT_DRAFT_LOCKED', 409);
      const answered = Array.isArray(draft.answers?.[item.fieldId]);
      const outcome = await assessments.updateOne(
        { _id: assessmentId, ownerId, status: 'DRAFT', version: draft.version },
        {
          $pull: { evidence: { id: evidenceId }, ...(answered ? { [`answers.${item.fieldId}`]: evidenceId } : {}) },
          $inc: { version: 1 },
        },
      );
      if (outcome.matchedCount !== 1) throw failure('ASSESSMENT_DRAFT_CONFLICT', 409);
      if (!item.shared) await media.remove(item).catch(() => console.error(`Customer photo ${evidenceId} was not deleted from storage.`));
      return { id: evidenceId, fieldId: item.fieldId };
    },
    async read({ assessmentId, ownerId, evidenceId, size }) {
      const draft = await readOwned(assessmentId, ownerId);
      const item = draft.evidence?.find(asset => asset.id === evidenceId);
      if (!item) throw failure('ASSESSMENT_EVIDENCE_NOT_FOUND', 404);
      return media.read(item, size);
    },
  };
}
