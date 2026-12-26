import { defineConfig } from 'vite';

export default defineConfig({
  base: '/mind-graph/',
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
});
