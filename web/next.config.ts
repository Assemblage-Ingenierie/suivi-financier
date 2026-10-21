import type { NextConfig } from "next";

// Les pages affichent des données financières propres à l'utilisateur connecté : elles sont
// calculées à chaque requête, sans mise en cache (cacheComponents non activé).
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
