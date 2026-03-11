import { HttpsProxyAgent } from 'https-proxy-agent';

const useProxy = process.env.USE_PROXY === 'true';
const proxyHost = process.env.PROXY_HOST || '127.0.0.1';
const proxyPort = process.env.PROXY_PORT || '7890';
const proxyProtocol = process.env.PROXY_PROTOCOL || 'http';

const proxyUrl = `${proxyProtocol}://${proxyHost}:${proxyPort}`;

export const proxyAgent = useProxy ? new HttpsProxyAgent(proxyUrl) : undefined;

export const axiosProxyConfig = useProxy
    ? {
          proxy: false as const,
          httpsAgent: proxyAgent,
          httpAgent: proxyAgent,
      }
    : {};

export { useProxy, proxyUrl };
