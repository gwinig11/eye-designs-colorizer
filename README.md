# Eye Designs Colorizer

The app colorizes an image or the first page of a PDF with [Nano Banana 3 Edit on fal.ai](https://fal.ai/models/google/nano-banana-3/edit/api). Each Colorize click submits four separate 2K requests with high reasoning. Targeted AI edits and refinements use medium reasoning at the same resolution. Each finished PNG appears in its own card. Aspen Quick Ship also sends the two bundled material references, after the original image.

## Fal request history

The app uses Fal's default request history and hosted PNG outputs for new generations and AI edits. Fal may retain prompts, floorplans and reference images. Anyone with a generated file URL can view it until expiration. The server downloads the PNG for the browser. Airtable stores its own copies separately. Local wall color changes do not call Fal.

## Edit a result

Choose **Edit area** below a result or in Compare. Use Brush to mark one or more regions. The brush starts at 60 pixels. Erase, Undo and Clear adjust the selection. Drag the zoom slider from 1× to 4× and use Pan for small details. Double-click the slider to fit the image.

Enter the change and choose **Apply edit**. For example, “Make the carpet gray.” Each edit sends one masked request to fal with the current colorized result and the original black-and-white drawing for that batch. The model is instructed to match the drawing's geometry, lettering and patterns on every edit. The same drawing stays attached across edits, even if you rotate or replace the upload. Large images may be compressed for the request.

For small selections, the app also sends a close-up of the corresponding part of the drawing when it fits in the request. Check lettering and fine details before keeping an edit.

Brush over most of the object you want to change. The model uses the original drawing to follow its outline and complete small missed spots automatically. Erased areas stay protected. Mark each separate object you want to change.

Use **Single** to switch images or **Split view** to drag a divider across the edit. **Original** shows the uploaded drawing, **Before** shows the image just before this edit, and **After** shows the proposed change. Zoom and drag to inspect details. With the image focused, Space switches between the result and the selected reference.

The dotted outline shows the selected area during review. To fine-tune that area, type a follow-up such as “A little lighter, with less blue” and choose **Refine area** or press Cmd/Ctrl + Enter. Each refinement uses up to one generation. It starts from the selected **After** image and reuses the same highlight, erasures, original drawing and relevant prompt history. The arrows switch between the six most recent previews for free. **Before** shows the version used for that particular change.

Choose **Save edit** to update the result and its downloads. **Compare** on an edited card also offers **Unedited**, the first colorized version. Comparing images uses no generation credits. To restore that version, reopen the editor, choose **Preview original result**, then **Save edit**.

To continue a saved edit, choose **Edit area** and then **Refine last edit**. The editor restores that result's selection. You can adjust it with Brush and Erase before submitting. Clear the selection to start a separate edit.

Your editable session lasts until a refresh or a new batch. Download the result to keep a copy.

## Airtable monitoring

With Airtable configured, **Image Requests** gets a row when Colorize starts. Gallery stores the original once and each successful result in completion order. Filenames identify the variation number. Large gallery copies are compressed to JPEG with a maximum long edge of 2048 pixels. The app records the completion time when all variations have finished or failed. A missing attachment leaves the row intact. **Image Edits** records each successful edit preview, including follow-ups, local wall color matches and previews the user discards. Comparing, keeping or restoring a version adds no rows.

Each row shows the latest user prompt alongside **Before** (the selected version used as input) and **After** (the finished preview). A follow-up uses the specific version being refined, even when the user goes back to an earlier preview. Each row also includes the time, edit type, result number and a link to the original Image Request. If the original save failed, the app checks for the exact start timestamp, style and instructions before retrying creation. If the request cannot be resolved, the app logs an error in the browser console and skips the edit row to avoid an unlinked record.

The app saves the linked edit row before preparing either image. The two images are then prepared and uploaded independently in the background. A failed upload or closing the tab before logging completes can leave an attachment missing. Large PNGs may be converted to JPEG for Airtable only. The user's download stays in PNG format.

## Local setup

1. Use Node.js 22.13+ or 24 and run `npm ci`.
2. Add `FAL_KEY` to the Git-ignored `.env.local` file. Give the key model request submit, read and cancel permissions for `google/nano-banana-3/edit`. The fal account needs API credits.
3. Set `AIRTABLE_API_KEY` to enable logging for both Image Requests and Image Edits.
4. Run `npm run dev`. Restart the server after changing credentials.

Keep both keys on the server. Never give them a `VITE_` prefix. The Vite development server runs the same API handlers used by Vercel. Set the server secrets in each Vercel environment that needs them and redeploy after changing them.

## Checks

Run `npm test`, `npm run lint` and `npm run build`. The automated API tests mock fal network calls and use no credits. Running Colorize in the app uses real credits and, when configured, logs all four results and the original to Airtable.
