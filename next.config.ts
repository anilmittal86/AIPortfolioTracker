import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['yahoo-finance2', 'postgres', 'exceljs'],
};

export default nextConfig;
