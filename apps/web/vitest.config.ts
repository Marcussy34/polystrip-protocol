import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src'), '@shared': path.resolve(__dirname, 'src/lib/shared-draft') } },
  test: { include: ['src/**/*.test.ts'] },
});
