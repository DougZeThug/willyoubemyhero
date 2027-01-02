import { defineConfig } from "nitro";

// Here and not in vite.config.ts because Lovable's `nitro` option there takes only a few settings.
//
// nitro 3.0.26 replaces the global Response with one made for Node. Lovable can build the app as its
// own single-file bundle too, which gets that Response, and Cloudflare's runtime then rejects every
// page. Off, the app uses the runtime's own Response whichever way it is built.
export default defineConfig({
  features: { fastResponse: false },
});
