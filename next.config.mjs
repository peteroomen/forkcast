/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Receipt photos: the browser shrinks them to 4 MB before sending.
    serverActions: { bodySizeLimit: "4.5mb" },
    // Keep visited pages in the client router cache so switching tabs back and
    // forth is instant. `static` is how long a prefetched tab (see
    // TabPrefetcher) is shown without asking the server again. Saving anything
    // (server actions) clears both.
    staleTimes: { dynamic: 30, static: 120 },
  },
};
export default nextConfig;
