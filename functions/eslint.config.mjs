import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // Built files.
  { ignores: ['lib/**'] },
  js.configs.recommended,
  tseslint.configs.recommended
);
