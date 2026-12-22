import { createHmac, timingSafeEqual } from 'node:crypto';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '25mb'
    }
  },
  maxDuration: 300
};

const AIRTABLE_BASE_ID = 'appoSB8HxwIvhIXs2';
const AIRTABLE_TABLE_NAME = 'Image Requests';
const AIRTABLE_EDITS_TABLE = 'Image Edits';
// The former Result field keeps its ID when renamed to After.
const EDIT_FIELDS = { before: 'fldWwhRnCgO2bVZ0e', after: 'fldWMhjU2vCPH5C1s' };
const AIRTABLE_GALLERY_FIELD = 'Gallery';
const AIRTABLE_API_BASE = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}`;
const AIRTABLE_CONTENT_BASE = `https://content.airtable.com/v0/${AIRTABLE_BASE_ID}`;

const normalizeEnvValue = (value) => (
  value && value !== 'undefined' && value !== 'null' ? value : undefined
);

const getAirtableToken = () => (
  normalizeEnvValue(process.env.AIRTABLE_API_KEY)
  || normalizeEnvValue(process.env.AIRTABLE_PAT)
  || normalizeEnvValue(process.env.AIRTABLE_TOKEN)
);

const airtableHeaders = (token) => ({
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json'
});

const isRecordId = value => typeof value === 'string' && /^rec[a-zA-Z0-9]{14}$/.test(value);
const isEditImage = value => typeof value === 'string' && value.length <= 4_300_000 &&
  /^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(value);

// Limit both uploads to the row just created, without exposing the Airtable token.
function editUploadKey(token, recordId, expires = Date.now() + 10 * 60_000) {
  const signature = createHmac('sha256', token).update(`image-edit:${recordId}:${expires}`).digest('hex');
  return `${expires}.${signature}`;
}

function validUploadKey(token, recordId, key) {
  if (typeof key !== 'string' || !/^\d{13}\.[a-f0-9]{64}$/.test(key)) return false;
  const expires = Number(key.split('.')[0]);
  return expires > Date.now() && timingSafeEqual(Buffer.from(key), Buffer.from(editUploadKey(token, recordId, expires)));
}

const parseDataUrl = (dataUrl) => {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl || '');

  if (!match || !match[2]) {
    throw new Error('Expected a base64 data URL attachment.');
  }

  return {
    contentType: match[1] || 'image/png',
    base64: match[3]
  };
};

const remoteUrlToAttachmentFile = async (url) => {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to download attachment URL: ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || 'image/png';
  const arrayBuffer = await response.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString('base64');

  return { contentType, base64 };
};

const sourceToAttachmentFile = async (source) => {
  if (typeof source !== 'string' || source.trim() === '') {
    throw new Error('Missing attachment source.');
  }

  if (/^https?:\/\//i.test(source)) {
    return remoteUrlToAttachmentFile(source);
  }

  return parseDataUrl(source);
};

const getAirtableErrorMessage = async (response) => {
  const body = await response.json().catch(() => null);
  return body?.error?.message || body?.error || `Airtable request failed with status ${response.status}`;
};

const createRecord = async (token, table, fields) => {
  const response = await fetch(`${AIRTABLE_API_BASE}/${encodeURIComponent(table)}`, {
    method: 'POST',
    headers: airtableHeaders(token),
    body: JSON.stringify({
      records: [
        {
          fields
        }
      ]
    })
  });

  if (!response.ok) {
    throw new Error(await getAirtableErrorMessage(response));
  }

  const body = await response.json();
  const record = body.records?.[0];

  if (!record?.id) {
    throw new Error('Airtable did not return a record id.');
  }

  return record;
};

const uploadAttachment = async ({ token, recordId, field, source, filename }) => {
  const { contentType, base64 } = await sourceToAttachmentFile(source);
  const response = await fetch(
    `${AIRTABLE_CONTENT_BASE}/${encodeURIComponent(recordId)}/${encodeURIComponent(field)}/uploadAttachment`,
    {
      method: 'POST',
      headers: airtableHeaders(token),
      body: JSON.stringify({
        contentType,
        file: base64,
        filename
      })
    }
  );

  if (!response.ok) {
    throw new Error(await getAirtableErrorMessage(response));
  }

  return response.json();
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const token = getAirtableToken();

  if (!token) {
    return res.status(500).json({ error: 'Missing AIRTABLE_API_KEY server environment variable.' });
  }

  const { action } = req.body || {};

  try {
    if (action === 'editImage') {
      const { recordId, uploadKey, side, source } = req.body;
      if (!isRecordId(recordId) || !validUploadKey(token, recordId, uploadKey)) {
        return res.status(403).json({ error: 'Invalid or expired edit upload.' });
      }
      if ((side !== 'before' && side !== 'after') || !isEditImage(source)) {
        return res.status(400).json({ error: 'Invalid edit image.' });
      }
      const ext = source.startsWith('data:image/png;') ? 'png' : 'jpg';
      await uploadAttachment({ token, recordId, field: EDIT_FIELDS[side], source, filename: `${side}.${ext}` });
      return res.status(200).json({ ok: true, recordId });
    }

    if (action === 'createEdit' || action === 'edit') {
      const { prompt, source, resultNumber, followUp, batchId } = req.body;
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000 ||
          !Number.isInteger(resultNumber) || resultNumber < 1 || resultNumber > 4 ||
          typeof followUp !== 'boolean' ||
          ((action === 'createEdit' || batchId != null) && !isRecordId(batchId)) ||
          (action === 'edit' && !isEditImage(source))) {
        return res.status(400).json({ error: 'Invalid edit details or image.' });
      }
      const record = await createRecord(token, AIRTABLE_EDITS_TABLE, {
        Prompt: prompt.trim(),
        'Edited At': new Date().toISOString(),
        Type: followUp ? 'Follow-up' : 'Edit',
        'Result Number': resultNumber,
        ...(batchId ? { 'Image Request': [batchId] } : {})
      });
      if (action === 'createEdit') {
        return res.status(200).json({ recordId: record.id, uploadKey: editUploadKey(token, record.id) });
      }
      // Tabs opened before the update still send only the edited image.
      const ext = source.startsWith('data:image/png;') ? 'png' : 'jpg';
      await uploadAttachment({
        token, recordId: record.id, field: EDIT_FIELDS.after, source,
        filename: `edited-result-${resultNumber}.${ext}`
      });
      return res.status(200).json({ ok: true, recordId: record.id });
    }

    if (action === 'create') {
      const {
        style = '',
        specialInstructions = '',
        requestStartTime = '',
        requestCompletionTime = ''
      } = req.body || {};
      if (req.body.recover) {
        if (typeof requestStartTime !== 'string' || !Number.isFinite(Date.parse(requestStartTime)) ||
            new Date(requestStartTime).toISOString() !== requestStartTime) {
          return res.status(400).json({ error: 'Invalid request start time.' });
        }
        const query = new URLSearchParams({
          filterByFormula: `IS_SAME({Request Start Time}, DATETIME_PARSE('${requestStartTime}'), 'second')`
        });
        for (const field of ['Request Start Time', 'Style', 'Special Instructions']) query.append('fields[]', field);
        const response = await fetch(`${AIRTABLE_API_BASE}/${encodeURIComponent(AIRTABLE_TABLE_NAME)}?${query}`, {
          headers: airtableHeaders(token)
        });
        if (!response.ok) throw new Error(await getAirtableErrorMessage(response));
        const { records } = await response.json();
        const matches = records.filter(({ fields }) =>
          fields['Request Start Time'] === requestStartTime &&
          (fields.Style || '') === style && (fields['Special Instructions'] || '') === specialInstructions);
        if (matches.length > 1) return res.status(409).json({ error: 'Ambiguous image request.' });
        // A recovered link does not grant permission to change an existing row.
        if (matches.length) return res.status(200).json({ recordId: matches[0].id });
      }
      const record = await createRecord(token, AIRTABLE_TABLE_NAME, {
        Style: style,
        'Special Instructions': specialInstructions,
        'Request Start Time': requestStartTime,
        ...(requestCompletionTime && { 'Request Completion Time': requestCompletionTime })
      });
      return res.status(200).json({
        recordId: record.id, finishKey: editUploadKey(token, 'request-' + record.id)
      });
    }

    if (action === 'finish') {
      const { recordId, finishKey, requestCompletionTime } = req.body;
      if (!isRecordId(recordId) || !validUploadKey(token, 'request-' + recordId, finishKey)) {
        return res.status(403).json({ error: 'Invalid or expired request.' });
      }
      if (!Number.isFinite(Date.parse(requestCompletionTime))) {
        return res.status(400).json({ error: 'Invalid completion time.' });
      }
      const response = await fetch(
        `${AIRTABLE_API_BASE}/${encodeURIComponent(AIRTABLE_TABLE_NAME)}/${recordId}`,
        {
          method: 'PATCH', headers: airtableHeaders(token),
          body: JSON.stringify({ fields: { 'Request Completion Time': requestCompletionTime } })
        }
      );
      if (!response.ok) throw new Error(await getAirtableErrorMessage(response));
      return res.status(200).json({ ok: true });
    }

    if (action === 'upload') {
      const { recordId, source, filename = 'image.png' } = req.body || {};

      if (!recordId) {
        return res.status(400).json({ error: 'Missing Airtable record id.' });
      }

      await uploadAttachment({
        token,
        field: AIRTABLE_GALLERY_FIELD,
        recordId,
        source,
        filename
      });

      return res.status(200).json({ ok: true, recordId });
    }

    return res.status(400).json({ error: 'Unknown Airtable log action.' });
  } catch (err) {
    console.error('[airtable-log] failed', {
      action,
      message: err.message
    });

    return res.status(502).json({ error: err.message || 'Failed to log images to Airtable.' });
  }
}
