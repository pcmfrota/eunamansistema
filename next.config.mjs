// Obs.: havia aqui um "Mojibake Fixer" que regravava app/captacao/CaptacaoClient.tsx a cada
// dev/build (efeito colateral escondido no config). O arquivo já está em UTF-8 correto; removido.

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  // Otimização de imagens (compressão automática)
  images: {
    formats: ["image/avif", "image/webp"],
  },
  // Compressão gzip/brotli das respostas HTTP
  compress: true,
  experimental: {
    // Otimiza Server Actions (reduz roundtrips)
    serverActions: {
      bodySizeLimit: "20mb",
    },
  },
  // Headers para Digital Asset Links (TWA/Android verificação)
  async headers() {
    return [
      {
        // Cabeçalhos de segurança básicos em todas as respostas
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" },
        ],
      },
      {
        source: "/.well-known/assetlinks.json",
        headers: [
          {
            key: "Content-Type",
            value: "application/json",
          },
          {
            key: "Cache-Control",
            value: "public, max-age=3600",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
