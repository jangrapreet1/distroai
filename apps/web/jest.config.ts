import type { Config } from 'jest';
import nextJest from 'next/jest.js';

const createJestConfig = nextJest({
    dir: './',
});

const config = {
    coverageProvider: 'v8',
    testEnvironment: 'jsdom',
    setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
    testPathIgnorePatterns: ['<rootDir>/e2e/', '<rootDir>/node_modules/'],
    moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
        '^@distroai/types$': '<rootDir>/../../packages/types/src/index.ts',
        '^@distroai/types/(.*)$': '<rootDir>/../../packages/types/src/$1',
    },
} satisfies Config;

export default createJestConfig(config);
