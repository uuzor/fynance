const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:3001'

/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: ['work-1-dlxhicxjkadqhaym.prod-runtime.all-hands.dev'],
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiTarget}/api/:path*` }]
  },
  async redirects() {
    return [
      { source: '/today', destination: '/app/today', permanent: false },
      { source: '/close-day', destination: '/app/today?tab=close-day', permanent: false },
      { source: '/close-month', destination: '/app/today?tab=close-month', permanent: false },
      { source: '/inbox', destination: '/app/chats', permanent: false },
      { source: '/inbox/:thread', destination: '/app/chats/:thread', permanent: false },
      { source: '/jobs', destination: '/app/jobs', permanent: false },
      { source: '/jobs/:id', destination: '/app/jobs/:id', permanent: false },
      { source: '/workers', destination: '/app/workers', permanent: false },
      { source: '/notifications', destination: '/app/notifications', permanent: false },
      { source: '/connections', destination: '/app/connections', permanent: false },
      { source: '/owner', destination: '/app/owner', permanent: false },
    ]
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
}

export default nextConfig
