import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';

const __dirname = dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'src/components/bg/GradientASCII.tsx'] },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/app/api/**', 'src/lib/server/**'],
    rules: {
      // Only the Anvil trader key may reach client code (handoff §3).
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name=/KEY|SECRET|PRIVATE/]:not([property.name='NEXT_PUBLIC_DEMO_TRADER_KEY'])",
          message: 'Only NEXT_PUBLIC_DEMO_TRADER_KEY may be read in client code. Agent / signer keys stay in route handlers.',
        },
      ],
    },
  },
];

export default config;
