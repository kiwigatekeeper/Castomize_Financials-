import { defineConfig, type Plugin } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { claudeVariant, pdfFiles } from './claude-build';

/**
 * Privacy guard for the published site.
 * connect-src allows three addresses only: the site itself, to load its own PDF
 * reader; OpenRouter, for the free AI; and the Claude API. The last two are used
 * only when you connect them and press a button that says so. The page cannot
 * send anything anywhere else: no other fetch, no XHR, no websockets.
 * Your figures stay in your browser.
 * Only added to the production build, because the dev server needs a websocket.
 */
function privacyGuard(): Plugin {
  const csp = [
    "default-src 'none'",
    // 'self' is the PDF reader in pdf/, next to the page.
    "script-src 'self' 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    "connect-src 'self' https://openrouter.ai https://api.anthropic.com",
    "worker-src 'self'",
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

export default defineConfig(({ mode }) => ({
  base: './',
  // "--mode claude" makes the copy that runs inside Claude, which sets its own rules for the page.
  plugins: mode === 'claude' ? [claudeVariant(), pdfFiles(), viteSingleFile()] : [pdfFiles(), viteSingleFile(), privacyGuard()],
  // Fonts and the logo are embedded in the page, so the site is one self-contained file.
  build: { target: 'es2022', outDir: mode === 'claude' ? 'dist-claude' : 'dist', emptyOutDir: true, assetsInlineLimit: 1_000_000 },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
}));
