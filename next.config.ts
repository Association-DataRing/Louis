import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  output: "standalone",
  reactCompiler: true,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // pdfjs (extraction PDF→Markdown), @napi-rs/canvas (binaire natif fournissant
  // DOMMatrix à pdfjs + rastérisation pour l'OCR) et tesseract.js ne doivent pas
  // être bundlés : ils s'exécutent uniquement côté serveur (lib/pdf, lib/ocr).
  serverExternalPackages: [
    "pdfjs-dist",
    "@napi-rs/canvas",
    "tesseract.js",
    "libsodium-wrappers-sumo",
  ],
  // Le tracing du build standalone ne suit que les imports statiques : les
  // fichiers chargés à l'exécution (worker pdfjs `pdf.worker.mjs`, core WASM
  // de tesseract) manquaient dans l'image Docker → « Setting up fake worker
  // failed » à la première extraction PDF.
  outputFileTracingIncludes: {
    "/*": [
      "node_modules/pdfjs-dist/**/*",
      "node_modules/tesseract.js/**/*",
      "node_modules/tesseract.js-core/**/*",
    ],
  },
};

export default withNextIntl(nextConfig);
