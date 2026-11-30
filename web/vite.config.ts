import { HttpsProxyAgent } from 'https-proxy-agent';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// api-testnet has no CORS, so the dev server proxies it. The sandbox routes
// outbound traffic through an egress proxy (HTTPS_PROXY env); the Vite proxy
// does not honour that env var on its own, so pass an agent when one is set.
// The env value is read at runtime only — never written to any file.
const egressProxy = process.env.HTTPS_PROXY || process.env.https_proxy || '';
const proxyAgent = egressProxy ? new HttpsProxyAgent(egressProxy) : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    host: '127.0.0.1',
    proxy: {
      // api-testnet has no CORS; proxy it in dev only. Production falls back to snapshot.json.
      '/qore-rest': {
        target: 'https://api-testnet.qore.host',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/qore-rest/, ''),
        ...(proxyAgent ? { agent: proxyAgent } : {}),
      },
      // Same-origin proxy for the Diana EVM node, so eth_call reads work in
      // browsers that cannot reach evm-testnet.qore.host directly (and in
      // sandboxed test browsers). Production mirrors it in web/vercel.json.
      '/qore-evm': {
        target: 'https://evm-testnet.qore.host',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/qore-evm/, '') || '/',
        ...(proxyAgent ? { agent: proxyAgent } : {}),
      },
      // Same-origin proxy for the Diana Cosmos RPC (Tendermint), for the
      // same reason: the page's Pattern C registration broadcasts Cosmos
      // txs through StargateClient, and rpc-testnet sends no CORS headers.
      '/qore-rpc': {
        target: 'https://rpc-testnet.qore.host',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/qore-rpc/, '') || '/',
        ...(proxyAgent ? { agent: proxyAgent } : {}),
      },
    },
  },
  // `vite preview` (what the Playwright suite serves) has no proxy by
  // default, so the /app live reads failed there while the deployed site
  // worked. Preview mirrors the dev proxies, so e2e tests read the chain
  // exactly like production (via the Vercel rewrites).
  preview: {
    port: 5180,
    host: '127.0.0.1',
    proxy: {
      '/qore-rest': {
        target: 'https://api-testnet.qore.host',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/qore-rest/, ''),
        ...(proxyAgent ? { agent: proxyAgent } : {}),
      },
      '/qore-evm': {
        target: 'https://evm-testnet.qore.host',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/qore-evm/, '') || '/',
        ...(proxyAgent ? { agent: proxyAgent } : {}),
      },
      '/qore-rpc': {
        target: 'https://rpc-testnet.qore.host',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/qore-rpc/, '') || '/',
        ...(proxyAgent ? { agent: proxyAgent } : {}),
      },
    },
  },
});
