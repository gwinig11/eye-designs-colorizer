# Eye Designs Colorizer

The app colorizes an image or the first page of a PDF with [Nano Banana 3 Edit on fal.ai](https://fal.ai/models/google/nano-banana-3/edit/api). Each Colorize click submits four separate 2K edits. Each finished PNG appears in its own card. Aspen Quick Ship also sends the two bundled material references, after the original image.

## Local setup

1. Use Node.js 22.13+ or 24 and run `npm ci`.
2. Add `FAL_KEY` to the Git-ignored `.env.local` file. Give the key model request submit, read and cancel permissions for `google/nano-banana-3/edit`. The fal account needs API credits.
3. Set `AIRTABLE_API_KEY` only if you need to log successful four-image batches to the Image Requests table.
4. Run `npm run dev`. Restart the server after changing credentials.

Keep both keys on the server. Never give them a `VITE_` prefix. The Vite development server runs the same API handlers used by Vercel. Set the server secrets in each Vercel environment that needs them and redeploy after changing them.

## Checks

Run `npm test`, `npm run lint` and `npm run build`. The automated API tests mock fal network calls and use no credits. Running Colorize in the app uses real credits and, when configured, logs all four results and the original to Airtable.
