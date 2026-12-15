import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

/** @type {import('eslint').Linter.RulesRecord} */
const untypedValues = {
  '@typescript-eslint/no-unsafe-argument': 'off',
  '@typescript-eslint/no-unsafe-assignment': 'off',
  '@typescript-eslint/no-unsafe-call': 'off',
  '@typescript-eslint/no-unsafe-member-access': 'off',
  '@typescript-eslint/no-unsafe-return': 'off',
}

export default defineConfig(
  globalIgnores(['dist/', 'src/data/', 'counter-service/.wrangler/']),
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  {
    name: 'puff-buddy/typescript',
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // Each directory's tsconfig.json supplies the types. vite.config.ts sits
        // beside the app's tsconfig, which does not include it.
        projectService: { allowDefaultProject: ['vite.config.ts'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Like tsc's noUnusedParameters, a leading underscore marks an intentional gap.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/prefer-promise-reject-errors': ['error', { allowThrowingUnknown: true }],
      // Store actions and the analytics API are closure-based objects whose
      // methods never read `this` and are passed around on their own.
      '@typescript-eslint/unbound-method': 'off',
      // Firestore transactions and test doubles must return a promise even when
      // they have nothing to await.
      '@typescript-eslint/require-await': 'off',
    },
  },
  {
    name: 'puff-buddy/react',
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.tsx'],
    extends: [reactHooks.configs.flat['recommended-latest']],
    rules: {
      'react-hooks/exhaustive-deps': 'error',
      // Existing components still break these three Rules of React (11, 5 and 1
      // places when this config was added). Fix them before adopting the React
      // Compiler, then delete these lines.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/purity': 'off',
    },
  },
  {
    // Firestore documents reach these modules as `any`. Give the repository
    // typed converters, then delete this block.
    name: 'puff-buddy/untyped-firestore-documents',
    files: ['src/cloud/noteVault.ts', 'src/cloud/repository.ts'],
    rules: untypedValues,
  },
  {
    name: 'puff-buddy/tests',
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      // The runner awaits the promise that node:test's test() returns.
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['test', 'describe', 'it', 'suite'] },
          ],
        },
      ],
      // Test doubles and parsed fixtures are deliberately loose.
      ...untypedValues,
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    name: 'puff-buddy/node-scripts',
    files: ['**/*.{js,mjs}'],
    ignores: ['src/sw/**'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    name: 'puff-buddy/service-worker',
    files: ['src/sw/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      sourceType: 'script',
      // tools/offline-shell.ts prepends offlineBuild at build time.
      globals: { ...globals.serviceworker, offlineBuild: 'readonly' },
    },
  },
)
