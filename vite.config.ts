/// <reference types="vitest/config" />

import { execSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';

import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { quasar, transformAssetUrls } from '@quasar/vite-plugin';

// Which commit this build was made from, to tell what is deployed.
function currentCommit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync('git rev-parse HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}
const buildCommit = currentCommit().slice(0, 7);
const buildTime = new Date().toISOString();

// Also put it in index.html so that it can be checked without signing in:
//   curl -s https://<host>/ | grep 'name="build"'
function buildInfoMeta(): Plugin {
  return {
    name: 'build-info-meta',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { name: 'build', content: `${buildCommit} ${buildTime}` },
        injectTo: 'head',
      },
    ],
  };
}

export default defineConfig({
  plugins: [
    vue({
      template: { transformAssetUrls },
    }),
    quasar({
      sassVariables: fileURLToPath(
        new URL('./src/css/quasar-variables.sass', import.meta.url)
      ),
    }),
    buildInfoMeta(),
  ],
  define: {
    __BUILD_COMMIT__: JSON.stringify(buildCommit),
    __BUILD_TIME__: JSON.stringify(buildTime),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    // e2e/ holds Playwright tests.
    include: ['src/**/*.{test,spec}.ts'],
  },
});
