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

const deleteImageRequestRecord = async (token, recordId) => {
  const response = await fetch(
    `${AIRTABLE_API_BASE}/${encodeURIComponent(AIRTABLE_TABLE_NAME)}/${encodeURIComponent(recordId)}`,
    {
      method: 'DELETE',
      headers: airtableHeaders(token)
    }
  );

  if (!response.ok) {
    throw new Error(await getAirtableErrorMessage(response));
  }

  return response.json();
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
    if (action === 'edit') {
      const { prompt, source, resultNumber, followUp, batchId } = req.body;
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000 ||
          !Number.isInteger(resultNumber) || resultNumber < 1 || resultNumber > 4 ||
          typeof followUp !== 'boolean' ||
          (batchId != null && (typeof batchId !== 'string' || !/^rec[a-zA-Z0-9]{14}$/.test(batchId))) ||
          typeof source !== 'string' || source.length > 4_300_000 ||
          !/^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(source)) {
        return res.status(400).json({ error: 'Invalid edit details or image.' });
      }
      const record = await createRecord(token, AIRTABLE_EDITS_TABLE, {
        Prompt: prompt.trim(),
        'Edited At': new Date().toISOString(),
        Type: followUp ? 'Follow-up' : 'Edit',
        'Result Number': resultNumber,
        ...(batchId ? { 'Image Request': [batchId] } : {})
      });
      // Keep the prompt for diagnosis if uploading the attachment fails.
      const ext = source.startsWith('data:image/png;') ? 'png' : 'jpg';
      await uploadAttachment({
        token, recordId: record.id, field: 'Result', source,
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
      const record = await createRecord(token, AIRTABLE_TABLE_NAME, {
        Style: style,
        'Special Instructions': specialInstructions,
        'Request Start Time': requestStartTime,
        'Request Completion Time': requestCompletionTime
      });
      return res.status(200).json({ recordId: record.id });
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

    if (action === 'delete') {
      const { recordId } = req.body || {};

      if (!recordId) {
        return res.status(400).json({ error: 'Missing Airtable record id.' });
      }

      await deleteImageRequestRecord(token, recordId);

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
