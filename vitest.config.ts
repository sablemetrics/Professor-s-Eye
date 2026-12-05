import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{shared,server,web,app}/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    // Tests never touch the real shared save folder or its choices (server/src/dataFolder.ts): a throwaway one.
    env: {
      SABLEMETRICS_DATA_ROOT: path.join(os.tmpdir(), 'profeye-test-data'),
      SABLEMETRICS_CONFIG_DIR: path.join(os.tmpdir(), 'profeye-test-config'),
    },
  },
});
