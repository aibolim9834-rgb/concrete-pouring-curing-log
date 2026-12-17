import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: ['.next/**', '.next-qa/**', 'node_modules/**', 'out/**', 'next-env.d.ts', 'presentation/**', 'scripts/**', 'tools/**', 'playwright-report/**', 'test-results/**'],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // 현장 사진의 blob: 객체 URL과 소형 정적 로고에서 <img>를 직접 사용합니다.
      '@next/next/no-img-element': 'off',
      // 인터페이스 호환용 _ 접두사 인자와 객체 키 제외용 rest 구조분해는 허용합니다.
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
];

export default eslintConfig;
