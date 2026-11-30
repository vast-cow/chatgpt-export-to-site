# ChatGPT Export Archive

Build a searchable static site from regular ChatGPT conversations. The site serves its search index and restored attachments locally.

## Build and view

1. Extract the ChatGPT export so that `archive/conversations-*.json` and the export’s attachment files are directly under `archive/`.
2. With Node.js 22 and npm, run:

   ```sh
   npm ci
   npm run build
   ```

3. Serve the generated site over local HTTP, for example with Python 3:

   ```sh
   python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
   ```

4. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/). The search field accepts Japanese and English terms.

Run `npm test` to verify the build logic with a synthetic export.
