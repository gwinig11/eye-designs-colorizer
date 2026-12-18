# Eye Designs Colorizer

The app colorizes an image or the first page of a PDF with [Nano Banana 3 Edit on fal.ai](https://fal.ai/models/google/nano-banana-3/edit/api). Each Colorize click submits four separate 2K edits. Each finished PNG appears in its own card. Aspen Quick Ship also sends the two bundled material references, after the original image.

## Edit a result

Choose **Edit area** below a result or in Compare. Use Brush or Rectangle to mark one or more regions. Erase, Undo and Clear adjust the selection. Zoom in and use Pan for small details.

Enter the change and choose **Apply edit**. You can write “Restore the lettering from the original drawing and keep the wall blue.” Each edit sends one masked request to fal with the current colorized result and the original black-and-white drawing for that batch. The same drawing stays attached across edits, even if you rotate or replace the upload. Large images may be compressed for the request.

For small selections, the app also sends a close-up of the corresponding part of the drawing when it fits in the request. Check lettering and fine details before keeping an edit.

The browser copies only selected pixels from the response. Use **Single** to switch images or **Split view** to drag a divider across the edit. **Original** shows the uploaded drawing, **Before** shows the image just before this edit, and **After** shows the proposed change. Zoom and drag to inspect details. With the image focused, Space switches between the result and the selected reference.

Choose **Keep edit** to update the result and its downloads. **Compare** on an edited card also offers **Unedited**, the first colorized version. Comparing images uses no generation credits. To restore that version, reopen the editor, choose **Preview original result**, then **Keep edit**.

Edits stay in the current tab until a refresh or a new batch. Download them to keep a copy. The Airtable log of the initial batch stays unchanged.

## Local setup

1. Use Node.js 22.13+ or 24 and run `npm ci`.
2. Add `FAL_KEY` to the Git-ignored `.env.local` file. Give the key model request submit, read and cancel permissions for `google/nano-banana-3/edit`. The fal account needs API credits.
3. Set `AIRTABLE_API_KEY` only if you need to log successful four-image batches to the Image Requests table.
4. Run `npm run dev`. Restart the server after changing credentials.

Keep both keys on the server. Never give them a `VITE_` prefix. The Vite development server runs the same API handlers used by Vercel. Set the server secrets in each Vercel environment that needs them and redeploy after changing them.

## Checks

Run `npm test`, `npm run lint` and `npm run build`. The automated API tests mock fal network calls and use no credits. Running Colorize in the app uses real credits and, when configured, logs all four results and the original to Airtable.
