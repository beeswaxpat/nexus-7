import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// Unit-test config for the NEXUS-7 renderer's pure/near-pure modules. The renderer
// is a plain TS web app, so we run tests in a DOM-like env (happy-dom) which also
// supplies WebCrypto (crypto.subtle) + TextEncoder/TextDecoder used by chat/crypto.
//
// `define: { global: 'globalThis' }` mirrors vite.config.ts so any dep referencing
// a bare `global` still resolves the same way it does in the app build. CSS imports
// (e.g. live-tv.ts does `import './live-tv.css'`) are turned into a no-op via
// `css: false` so importing those modules doesn't try to parse real stylesheets.
export default defineConfig({
  define: {
    global: 'globalThis',
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    // Make `import './x.css'` a no-op so modules that pull in stylesheets import
    // cleanly under the test runner (no real CSS processing in unit tests).
    css: false,
    include: ['tests/**/*.test.ts']
  }
});
