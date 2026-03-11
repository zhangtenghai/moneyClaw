import { Spot } from '@binance/connector-typescript';
import { axiosProxyConfig } from './proxy';

const apiKey = process.env.BINANCE_API_KEY || '';
const apiSecret = process.env.BINANCE_API_SECRET || '';

const binanceClient = new Spot(apiKey, apiSecret, {
    baseURL: 'https://api.binance.com',
    ...axiosProxyConfig,
});

export default binanceClient;
