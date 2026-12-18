import type { NextConfig } from 'next';

const isProd = process.env.NODE_ENV === 'production';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  turbopack: { root: __dirname },
  trailingSlash: false,
  images: {
    unoptimized: true,
  },
  ...(isProd
    ? { output: 'export' }
    : {
        async rewrites() {
          return [
            {
              source: '/api/:path*',
              destination: 'http://localhost:8080/api/:path*',
            },
          ];
        },
      }),
};

export default nextConfig;
