import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  // `__PUBLIC_CLOUD__` (#742): Vitest sets a define as a global, so `setPublicCloud` in `tests/helpers/publicCloud.ts` switches it; off by default
  // `__KANDO_NEXT__` (#953): off, like every build but Kan-do Next; `lib/kandoNext.ts` is tested through its functions
  // `__KANDO_NEXT_BUILD__` (#1037): no build info, like every build but Kan-do Next
  define: { __PUBLIC_CLOUD__: false, __KANDO_NEXT__: false, __KANDO_NEXT_BUILD__: null },
  resolve: {
    alias: {
      '@': resolve(__dirname, '.'),
      '~': resolve(__dirname, '.'),
      '#imports': resolve(__dirname, 'tests/mocks/nuxt-imports.ts'),
    },
  },
  test: {
    globals: true,
    // Several workers plus the gate push the machine load past 90; the 5 s default timed out copy-editor tests and blocked pushes.
    testTimeout: 15000,
    setupFiles: ['tests/setup/git-env.ts', 'tests/setup/e2e-coverage-env.ts', 'tests/setup/i18n.ts', 'tests/setup/live-time.ts'],
    environment: 'jsdom',
    // Server API tests opt into Node via a `// @vitest-environment node` docblock
    // (`environmentMatchGlobs` was removed in Vitest 4).
    exclude: [
      'tests/e2e/**',
      'node_modules/**',
      'dist/**',
      // Agent worktrees are full repo copies; their tests resolve against this checkout and fail.
      '.claude/**',
    ],
  },
})
