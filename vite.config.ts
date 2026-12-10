import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig } from 'vite';
import pkg from './package.json';

export default defineConfig(({ mode }) => {
  const isAnalyze = mode === 'analyze';

  return {
    define: {
      __APP_VERSION__: JSON.stringify(process.env.VITE_APP_VERSION || pkg.version),
    },
    plugins: [
      tanstackRouter({ autoCodeSplitting: true }),
      react(),
      tailwindcss(),
      isAnalyze &&
        visualizer({
          open: true,
          filename: 'dist/stats.html',
          gzipSize: true,
          brotliSize: true,
        }),
    ].filter(Boolean),

    resolve: {
      tsconfigPaths: true, // ← native replacement for vite-tsconfig-paths plugin
    },

    build: {
      sourcemap: !isAnalyze,
      rollupOptions: {
        output: {
          manualChunks: id => {
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'react-vendor';
            }
            if (id.includes('node_modules/@tanstack/react-router')) {
              return 'tanstack';
            }
            if (
              id.includes('node_modules/@radix-ui/react-slot') ||
              id.includes('node_modules/class-variance-authority') ||
              id.includes('node_modules/clsx') ||
              id.includes('node_modules/tailwind-merge')
            ) {
              return 'ui-libs';
            }
          },
        },
      },
    },

    test: {
      environment: 'jsdom',
      execArgv: ['--no-experimental-webstorage'],
      // Local runs share the machine with Docker, the IDE and a browser. Uncapped, vitest starts
      // cores-1 workers, which pegs an 8-core/16 GB laptop for the whole run. CI runners are
      // dedicated, so they keep the default.
      maxWorkers: process.env.CI ? undefined : '50%',
      setupFiles: ['./src/test/setup.ts'],
      // Dummy values so src/lib/config.ts env validation passes under vitest. Feature flags are
      // pinned off: vitest also reads the developer's .env, and a flag left on there silently
      // changes the surface under test. Suites opt in via config.features.*, not the env.
      env: {
        VITE_API_URL: 'https://api.test.local',
        VITE_BETTER_AUTH_URL: 'https://auth.test.local',
        VITE_ENVIRONMENT: 'production',
        VITE_APP_INSIGHTS_CONNECTION_STRING: '',
        VITE_RTE_PERICOPE: 'false',
        VITE_USFM_IMPORT: 'false',
      },
    },
  };
});
