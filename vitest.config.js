import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true, // cds.test registers its own before/after hooks on the global test API
    include: ['test/unit/**/*.test.{js,mjs,ts}'],
    testTimeout: 20000,
    // service tests must never touch the development database file, nor call the AI of the developer's .env (real
    // variables win over .env: srv/server.js); tests that need a provider register a fake one
    env: { CDS_REQUIRES_DB_CREDENTIALS_URL: ':memory:', TOURD_LLM_PROVIDER: 'rules', GEMINI_API_KEY: '', AICORE_SERVICE_KEY: '', AICORE_SERVICE_KEY_FILE: '' },
  },
})
