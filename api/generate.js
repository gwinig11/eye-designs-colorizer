import { createFalClient } from '@fal-ai/client';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '25mb'
    },
    responseLimit: false
  },
  maxDuration: 300
};

const IMAGE_MODEL = 'google/nano-banana-3/edit';
const RESOLUTION = '2K';

const SOURCE_INSTRUCTIONS = `Edit the first image in place. Preserve its exact projection, camera, crop, margins, linework, physical signs and title block. A flat 2D plan must stay flat with no new wall faces, bevels or perspective. A 3D view must retain its original depth and geometry. Return one opaque colorized image on a white page.`;

const REFERENCE_STYLE_INSTRUCTIONS = `Perform a surface colorization of Image 1 only. Image 1 is the original black-and-white drawing and the sole authority for all scene content. Images 2 and 3 are material/color samples only, never scene or object templates.
SOURCE PRESERVATION TAKES PRIORITY OVER STYLE MATCHING AND ANY CONFLICTING PROMPT DETAIL:
- Keep every original object, architectural element, line, opening, and physical sign in precisely its original position, shape, size, count, orientation, and perspective. Preserve the camera, crop, margins, wall thickness, room layout, furniture, displays, shelving, hardware, and empty spaces.
- Do not add, delete, move, replace, redesign, complete, or embellish anything in Image 1. Do not turn an existing chair, cabinet, or display into a similar object from a reference. A blank surface stays blank; a sparse display stays sparse; an opening stays open. Do not infer missing detail from the references.
- SIGNAGE IS PROTECTED: Preserve all physical signs, branding, logos, posters, artwork, and labels on objects exactly as they appear in Image 1, including their wording, spelling, numbers, font, letterforms, spacing, size, border, placement, and perspective. Do not regenerate, correct, restyle, recolor, blur, replace, or reword them. Apply wall finishes around the existing signage, without repainting the lettering or graphics. Never introduce a sign, logo, word, poster, or graphic from a reference, even on an existing display or sign surface. Preserve the entire source logo/title block and every character inside it.
- The only permitted content removal is overlaid architectural plan annotations, such as room labels, dimensions, material notes, and construction notes. This cleanup exception NEVER applies to physical signage, branding, object labels, posters, artwork, or the logo/title block. If unsure whether text is a plan annotation or a physical sign, preserve it.
REFERENCE USE IS LIMITED TO palette, material color, subtle surface grain, and finish on surfaces that already exist in Image 1, within their exact original outlines and following the written Aspen material rules. Never copy reference objects, product arrangements, eyewear, posters, people, shelving, cabinet fronts, handles, plants, rugs, lights, wallpaper motifs, scenery, or their placement. Material transfer must not introduce their silhouettes, edges, seams, or structural details. The only permitted new seams are the explicitly requested flat wood-board finish inside existing feature-wall faces.
When a reference detail would change an original object or line, omit that detail and use a simple color fill. Preserve the original drawing even if the style match is less exact.
Return only the colorized original Image 1 with its original composition, white page, and intact title block. Never recreate a reference scene or combine scenes.`;

const loadStyleReferences = async (styleId) => {
  if (styleId !== 'aspen-quick-ship') return [];

  return Promise.all(['showroom.png', 'display-detail.png'].map(async (filename) => {
    const image = await readFile(path.join(process.cwd(), 'public/style-references/aspen', filename));
    return `data:image/png;base64,${image.toString('base64')}`;
  }));
};

const timestamp = () => new Date().toISOString();

// A PNG stores its width and height in the first eight bytes of the IHDR chunk.
function pngDimensions(url) {
  const prefix = 'data:image/png;base64,';
  const header = Buffer.from(url.slice(prefix.length, prefix.length + 32), 'base64');
  if (header.length !== 24 || header.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  return width && height ? `${width}x${height}` : null;
}

const LOCAL_EDIT_INSTRUCTIONS = `Edit only the requested feature within the masked area of Image 1, the current colorized result. Image 1 is the only canvas. Preserve everything else, including prior edits, even inside the mask.
Always preserve the original linework in Image 1, even inside the edited feature. Keep every outline, seam and fine detail in place with its existing weight, color and sharpness. Apply changes beneath the lines without covering, softening or redrawing them.
Match the surrounding rendering style in Image 1 so the edit blends in seamlessly. Follow the existing texture scale, lighting, shading and level of detail, with no visible mask edges or halos.
For a wall recolor, change only the wall finish. Keep its shadows, lettering, furniture in front of it and surrounding flooring intact. Return the complete edited Image 1 with the same framing, proportions and dimensions.`;

const DRAWING_REFERENCE_INSTRUCTIONS = `Always inspect Image 2, the original drawing, for the target's shape, position, proportions, boundaries, perspective, linework and physical lettering. Match these details exactly. For patterned surfaces, follow each drawn seam, tile size, spacing and hatch direction, including alternating carpet tiles. "Original" refers to Image 2. It may contain color. When asked to match its color, apply the visible hue of the corresponding fill or colored hatching to the requested surface in Image 1, preserving its rendered texture and lighting. Never paste drawing pixels, white paper, construction notes or dimension lines into the result. Keep all unrelated surfaces fully colorized.`;

const DETAIL_INSTRUCTIONS = `Always inspect Image 3, a close-up of the same area in Image 2. Match fine details and lettering character by character. Use the full drawing for scale and placement.`;

const SELECTION_INSTRUCTIONS = `The last image is a location guide. White marks the user's exact highlight. Locate the requested object or surface in Image 1. Complete any missed gaps and edges of that same object or surface within the mask, stopping at its actual outline. Leave neighboring objects, other instances and ambiguous areas untouched. Never reproduce the guide in the output.`;

const isImageDataUrl = value => typeof value === 'string' &&
  /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/]+=*$/i.test(value);

function buildSystemPrompt(mask, references, selectionGuide) {
  if (!mask) return references.length
    ? `${SOURCE_INSTRUCTIONS}\n${REFERENCE_STYLE_INSTRUCTIONS}`
    : SOURCE_INSTRUCTIONS;
  const instructions = [LOCAL_EDIT_INSTRUCTIONS, DRAWING_REFERENCE_INSTRUCTIONS];
  if (references[1]) instructions.push(DETAIL_INSTRUCTIONS);
  if (selectionGuide) instructions.push(SELECTION_INSTRUCTIONS);
  return instructions.join('\n');
}

const createEditInput = (prompt, image, references, mask, selectionGuide) => ({
  prompt: mask && references[1]
    ? prompt + '\nImage 3 shows the relevant part of the original drawing enlarged for clarity.'
    : prompt,
  system_prompt: buildSystemPrompt(mask, references, selectionGuide),
  image_urls: selectionGuide ? [image, ...references, selectionGuide] : [image, ...references],
  ...(mask ? { mask_url: mask } : {}),
  num_images: 1,
  limit_generations: true,
  aspect_ratio: 'auto',
  thinking_level: mask ? 'medium' : 'high',
  resolution: RESOLUTION,
  output_format: 'png',
  background: 'opaque',
  sync_mode: false
});

const pngBase64 = (dataUrl) => {
  const prefix = 'data:image/png;base64,';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix + 'iVBORw0KGgo')) {
    throw Object.assign(new Error('Missing PNG'), { status: 502 });
  }
  return dataUrl.slice(prefix.length);
};

// Fal stores the output for request history. Keep the existing browser
// response format and download only from Fal, without any credentials.
async function readPng(url) {
  if (typeof url !== 'string' || url.startsWith('data:')) return pngBase64(url);
  const file = new URL(url);
  if (!/^https:\/\/v[0-9]+[a-z]*\.fal\.media$/.test(file.origin) || !file.pathname.startsWith('/files/')) {
    throw new Error('Unexpected Fal media URL');
  }
  const response = await fetch(file.href, {
    redirect: 'error', signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error('Fal media download failed');
  const bytes = Buffer.from(await response.arrayBuffer());
  return pngBase64('data:image/png;base64,' + bytes.toString('base64'));
}

// Provider errors may echo input images or instructions. Only expose safe messages.
const generationError = (err) => {
  const detail = err.body?.detail ?? err.body?.message ?? '';
  const reason = Array.isArray(detail) ? detail[0]?.msg : detail;
  if (err.status === 402 || (err.status === 403 && /balance|credit|billing/i.test(reason))) {
    return { status: 402, error: 'The fal.ai account needs more API credits.' };
  }
  if (err.status === 401 || err.status === 403) {
    return { status: err.status, error: 'Check the fal.ai API key and its access to Nano Banana 3 Edit.' };
  }
  if (err.status === 413) {
    return { status: 413, error: 'The floorplan is too large. Try a smaller image.' };
  }
  if (err.status === 400 || err.status === 422) {
    return { status: err.status, error: 'Nano Banana 3 could not process this image. Check the floorplan and instructions.' };
  }
  if (err.status === 429) {
    return { status: 429, error: 'The fal.ai request limit was reached. Please try again shortly.' };
  }
  if (err.status === 504 || err.name === 'TimeoutError' || /timed out/i.test(err.message)) {
    return { status: 504, error: 'Colorization timed out. Please try again.' };
  }
  return { status: 502, error: 'Nano Banana 3 did not return a usable image. Please try again.' };
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const apiKey = process.env.FAL_KEY?.trim();
  if (!apiKey || apiKey === 'undefined' || apiKey === 'null') {
    return res.status(500).json({ error: 'Missing FAL_KEY server environment variable.' });
  }

  const { prompt, image, originalImage, drawingDetail, mask, selectionGuide, styleId, requestId, stream = false } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || !isImageDataUrl(image)) {
    return res.status(400).json({ error: 'A prompt and an uploaded floorplan image are required.' });
  }
  if (mask === undefined && [originalImage, drawingDetail, selectionGuide].some(value => value !== undefined)) {
    return res.status(400).json({ error: 'Drawing references and selection guides require a masked edit.' });
  }

  if (mask !== undefined) {
    if (!isImageDataUrl(originalImage)) {
      return res.status(400).json({ error: 'Each area edit requires its original drawing.' });
    }
    if (drawingDetail !== undefined && !isImageDataUrl(drawingDetail)) {
      return res.status(400).json({ error: 'A close-up requires a valid detail image.' });
    }
    if (typeof mask !== 'string' || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(mask)) {
      return res.status(400).json({ error: 'Select an area to edit using a PNG mask.' });
    }
    const dimensions = pngDimensions(mask);
    if (!dimensions || (/^data:image\/png;/i.test(image) && pngDimensions(image) !== dimensions)) {
      return res.status(400).json({ error: 'The mask must match the image dimensions.' });
    }
    if (selectionGuide !== undefined && (!isImageDataUrl(selectionGuide) ||
        !selectionGuide.startsWith('data:image/png;base64,') || pngDimensions(selectionGuide) !== dimensions)) {
      return res.status(400).json({ error: 'The selection guide must match the mask dimensions.' });
    }
  }

  const id = typeof requestId === 'string' && /^[\w-]{1,100}$/.test(requestId)
    ? requestId : crypto.randomUUID();
  const startedAt = Date.now();
  let responseId;
  const send = (type, fields = {}) => {
    if (stream && !res.destroyed) {
      res.write(JSON.stringify({ type, requestId: id, ...fields }) + '\n');
    }
  };

  res.setHeader('Cache-Control', 'no-store, no-transform');
  if (stream) {
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    send('started', { startedAt: timestamp() });
  }

  try {
    const references = mask ? [originalImage, drawingDetail].filter(Boolean) : await loadStyleReferences(styleId);
    const input = createEditInput(prompt, image, references, mask, selectionGuide);
    const fal = createFalClient({ credentials: apiKey });
    console.log('[generate] start', {
      requestId: id, model: IMAGE_MODEL, resolution: RESOLUTION, referenceCount: input.image_urls.length - 1, masked: Boolean(mask)
    });

    let lastStatus;
    const { data } = await fal.subscribe(IMAGE_MODEL, {
      input,
      pollInterval: 1500,
      timeout: 260_000,
      startTimeout: 120,
      onEnqueue(falId) {
        responseId = falId;
      },
      onQueueUpdate({ status }) {
        if (status === lastStatus) return;
        lastStatus = status;
        if (status === 'IN_QUEUE') send('queued');
        if (status === 'IN_PROGRESS') send('generating');
      }
    });

    const result = {
      image: await readPng(data?.images?.[0]?.url),
      requestId: id,
      responseId,
      completedAt: timestamp(),
      durationMs: Date.now() - startedAt
    };
    console.log('[generate] complete', {
      requestId: id, responseId, durationMs: result.durationMs
    });

    if (!stream) return res.status(200).json(result);
    send('completed', result);
  } catch (err) {
    const failure = {
      ...generationError(err),
      requestId: id,
      responseId: responseId || err.requestId,
      durationMs: Date.now() - startedAt
    };
    console.error('[generate] failed', failure);
    if (!stream) return res.status(failure.status).json(failure);
    send('error', failure);
  }
  return res.end();
}
