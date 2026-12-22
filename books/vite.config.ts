import { defineConfig, type Plugin } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * Privacy guard for the published site.
 * connect-src allows one address only: the Claude API, used when you press
 * "Send to Claude" on a PDF or photo. The page cannot send anything anywhere
 * else: no other fetch, no XHR, no websockets. Your figures stay in your browser.
 * Only added to the production build, because the dev server needs a websocket.
 */
function privacyGuard(): Plugin {
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'connect-src https://api.anthropic.com',
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'privacy-guard',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [viteSingleFile(), privacyGuard()],
  // Fonts and the logo are embedded in the page, so the site is one self-contained file.
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 1_000_000 },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
