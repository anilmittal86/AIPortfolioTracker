import { defineConfig } from '@neon/config/v1';

export default defineConfig({
  functions: {
    generatejob: {
      name: 'ai portfolio job worker',
      source: './functions/generatejob.ts',
      env: {
        WORKER_SHARED_SECRET: {
          value: process.env.WORKER_SHARED_SECRET,
          required: true,
        },
        GEMINI_API_KEY: {
          value: process.env.GEMINI_API_KEY,
          required: false,
          onUndefined: 'skip',
        },
        ANTHROPIC_API_KEY: {
          value: process.env.ANTHROPIC_API_KEY,
          required: false,
          onUndefined: 'skip',
        },
        OPENAI_API_KEY: {
          value: process.env.OPENAI_API_KEY,
          required: false,
          onUndefined: 'skip',
        },
        OPENROUTER_API_KEY: {
          value: process.env.OPENROUTER_API_KEY,
          required: false,
          onUndefined: 'skip',
        },
        OPENAI_BASE_URL: {
          value: process.env.OPENAI_BASE_URL,
          required: false,
          onUndefined: 'skip',
        },
      },
    },
  },
});
