import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Rozet, sol alttaki Ollama kartının ya da sağ alttaki "Taramayı Başlat"ın üstüne biniyor.
  devIndicators: false,
};

export default nextConfig;
