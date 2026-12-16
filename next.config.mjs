/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${process.env.DOCNAIJA_API_ORIGIN || "http://127.0.0.1:8000"}/:path*` }];
  },
}

export default nextConfig
