import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'

// ESLint for the LifeSync backend (flat config).
//   npm run lint    check everything
export default defineConfig([
  globalIgnores(['coverage/**']), // node_modules is ignored by default
  {
    files: ['**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      // Names starting with "_" are deliberately unused (Express error handlers need all four arguments).
      // ignoreRestSiblings allows `const { field, ...rest } = value` to leave a field out.
      'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
    },
  },
])
