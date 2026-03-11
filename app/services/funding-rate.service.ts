import axios, { AxiosInstance } from 'axios';
import { hyperliquidService, HyperFundingRate } from './hyperliquid.service';

// premiumIndex 响应数据
export interface PremiumIndexData {
    symbol: string;
    markPrice: string;
    indexPrice: string;
    lastFundingRate: string;
    nextFundingTime: number;
    interestRate: string;
    time: number;
}

// exchangeInfo 中的交易对信息
interface SymbolInfo {
    symbol: string;
    status: string;
    contractType: string;
    quoteAsset: string;
    underlyingType: string;
    underlyingSubType: string[];
}

// 套利建议
export interface ArbitrageSuggestion {
    symbol: string;
    direction: string;       // '做多' | '做空'
    fundingRate: number;
    annualizedReturn: number; // 年化收益率 (%)
    reason: string;
}

// 跨所费率对比
export interface CrossExchangeArb {
    coin: string;
    binanceSymbol: string;
    binanceRate: number;   // 币安8h费率
    hyperRate: number;     // Hyper8h费率(换算)
    rateDiff: number;      // 费率差 = binanceRate - hyperRate
    absDiff: number;       // 绝对差值(排序用)
    direction: string;     // 套利方向说明
}

// 分类后的费率数据
export interface CategorizedRates {
    fixed: PremiumIndexData[];
    tradFiTop5: PremiumIndexData[];
    topPositive5: PremiumIndexData[];
    topNegative5: PremiumIndexData[];
    arbitrage: ArbitrageSuggestion[];
    hyperPositive10: HyperFundingRate[];
    hyperNegative10: HyperFundingRate[];
    crossExchangeTop10: CrossExchangeArb[];
}

const FIXED_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'XAUUSDT', 'XAGUSDT'];

export class FundingRateService {
    private client: AxiosInstance;
    private baseURL = 'https://fapi.binance.com';

    // exchangeInfo 缓存
    private symbolInfoCache: Map<string, SymbolInfo> | null = null;
    private symbolInfoCacheTime = 0;
    private readonly CACHE_TTL = 30 * 60 * 1000; // 30分钟

    constructor() {
        const config: any = {
            baseURL: this.baseURL,
            timeout: 10000,
        };

        if (process.env.USE_PROXY === 'true') {
            config.proxy = {
                host: process.env.PROXY_HOST || '127.0.0.1',
                port: parseInt(process.env.PROXY_PORT || '7890'),
                protocol: process.env.PROXY_PROTOCOL || 'http',
            };
        }

        this.client = axios.create(config);
    }

    /**
     * 获取所有永续合约的 premiumIndex（含费率、标记价格等）
     */
    async getAllFundingRates(): Promise<PremiumIndexData[]> {
        const response = await this.client.get<PremiumIndexData[]>('/fapi/v1/premiumIndex');
        return response.data;
    }

    /**
     * 获取交易对信息（带缓存）
     */
    async getSymbolInfoMap(): Promise<Map<string, SymbolInfo>> {
        const now = Date.now();
        if (this.symbolInfoCache && (now - this.symbolInfoCacheTime) < this.CACHE_TTL) {
            return this.symbolInfoCache;
        }

        const response = await this.client.get('/fapi/v1/exchangeInfo');
        const map = new Map<string, SymbolInfo>();
        for (const s of response.data.symbols) {
            if (s.status === 'TRADING' &&
                (s.contractType === 'PERPETUAL' || s.contractType === 'TRADIFI_PERPETUAL')) {
                map.set(s.symbol, s);
            }
        }

        this.symbolInfoCache = map;
        this.symbolInfoCacheTime = now;
        console.log(`已缓存 ${map.size} 个永续合约信息`);
        return map;
    }

    /**
     * 获取分类后的费率数据 + 套利建议
     */
    async getCategorizedRates(): Promise<CategorizedRates> {
        const [allRates, symbolInfoMap, hyperRates] = await Promise.all([
            this.getAllFundingRates(),
            this.getSymbolInfoMap(),
            hyperliquidService.getAllFundingRates().catch(err => {
                console.error('获取Hyperliquid费率失败:', err.message);
                return [] as HyperFundingRate[];
            }),
        ]);

        // 只保留活跃的永续合约
        const activeRates = allRates.filter(r => symbolInfoMap.has(r.symbol));

        // 1. 固定币种（BTC/ETH/XAU/XAG）
        const fixed = FIXED_SYMBOLS
            .map(s => activeRates.find(r => r.symbol === s))
            .filter((r): r is PremiumIndexData => !!r);

        // 2. tradFi 板块 — 按费率绝对值取前5
        const tradFiSymbols = new Set<string>();
        for (const [symbol, info] of symbolInfoMap) {
            if (info.underlyingSubType && info.underlyingSubType.some(
                t => t.toLowerCase().includes('tradfi') || t.toLowerCase().includes('stock')
            )) {
                tradFiSymbols.add(symbol);
            }
        }
        const tradFiTop5 = activeRates
            .filter(r => tradFiSymbols.has(r.symbol) && parseFloat(r.lastFundingRate) > 0)
            .sort((a, b) => parseFloat(b.lastFundingRate) - parseFloat(a.lastFundingRate))
            .slice(0, 5);

        // 3. 其他币种（排除固定币种和 tradFi），分正费率前5 和 负费率前5
        const excludeSet = new Set([...FIXED_SYMBOLS, ...tradFiSymbols]);
        const otherRates = activeRates.filter(r => !excludeSet.has(r.symbol));

        const topPositive5 = otherRates
            .filter(r => parseFloat(r.lastFundingRate) > 0)
            .sort((a, b) => parseFloat(b.lastFundingRate) - parseFloat(a.lastFundingRate))
            .slice(0, 5);

        const topNegative5 = otherRates
            .filter(r => parseFloat(r.lastFundingRate) < 0)
            .sort((a, b) => parseFloat(a.lastFundingRate) - parseFloat(b.lastFundingRate))
            .slice(0, 5);

        // 4. 套利建议
        const arbitrage = this.generateArbitrageSuggestions(activeRates);

        const hyperPositive10 = hyperRates
            .filter(r => r.fundingRate8h > 0)
            .sort((a, b) => b.fundingRate8h - a.fundingRate8h)
            .slice(0, 10);

        const hyperNegative10 = hyperRates
            .filter(r => r.fundingRate8h < 0)
            .sort((a, b) => a.fundingRate8h - b.fundingRate8h)
            .slice(0, 10);

        // 6. 跨所费率对比
        const crossExchangeTop10 = this.buildCrossExchangeArb(activeRates, hyperRates);

        return { fixed, tradFiTop5, topPositive5, topNegative5, arbitrage, hyperPositive10, hyperNegative10, crossExchangeTop10 };
    }

    /**
     * 跨所费率对比：找出币安与Hyperliquid同币种费率差最大的前10
     * 正差值 = 币安费率高于Hyper → 币安做空 + Hyper做多
     * 负差值 = Hyper费率高于币安 → Hyper做空 + 币安做多
     */
    private buildCrossExchangeArb(binanceRates: PremiumIndexData[], hyperRates: HyperFundingRate[]): CrossExchangeArb[] {
        // 建立 Hyper 费率映射: coin -> HyperFundingRate
        // SDK 返回的 coin 带 -PERP 后缀，需去除
        const hyperMap = new Map<string, HyperFundingRate>();
        for (const h of hyperRates) {
            const normalized = h.coin.replace(/-PERP$/i, '').toUpperCase();
            hyperMap.set(normalized, h);
        }

        const results: CrossExchangeArb[] = [];

        for (const b of binanceRates) {
            // 币安 symbol 去掉 USDT 后缀得到 coin
            if (!b.symbol.endsWith('USDT')) continue;
            const coin = b.symbol.replace('USDT', '');

            const hyper = hyperMap.get(coin);
            if (!hyper) continue;

            const binanceRate = parseFloat(b.lastFundingRate);
            const hyperRate = hyper.fundingRate8h;
            const rateDiff = binanceRate - hyperRate;
            const absDiff = Math.abs(rateDiff);

            let direction: string;
            if (rateDiff > 0) {
                // 币安费率更高，币安做空吃费率 + Hyper做多对冲
                direction = `币安做空 / Hyper做多`;
            } else {
                // Hyper费率更高，Hyper做空吃费率 + 币安做多对冲
                direction = `Hyper做空 / 币安做多`;
            }

            results.push({ coin, binanceSymbol: b.symbol, binanceRate, hyperRate, rateDiff, absDiff, direction });
        }

        return results
            .sort((a, b) => b.absDiff - a.absDiff)
            .slice(0, 10);
    }

    /**
     * 生成套利建议
     */
    private generateArbitrageSuggestions(rates: PremiumIndexData[]): ArbitrageSuggestion[] {
        const suggestions: ArbitrageSuggestion[] = [];
        const threshold = 0.001; // 费率超过 +0.1% 才推荐

        const sorted = [...rates]
            .filter(r => parseFloat(r.lastFundingRate) > threshold)
            .sort((a, b) => parseFloat(b.lastFundingRate) - parseFloat(a.lastFundingRate));

        for (const item of sorted) {
            const rate = parseFloat(item.lastFundingRate);
            if (suggestions.length >= 10) break;

            const annualized = rate * 3 * 365 * 100;

            suggestions.push({
                symbol: item.symbol,
                direction: '做空',
                fundingRate: rate,
                annualizedReturn: annualized,
                reason: `正费率 +${(rate * 100).toFixed(4)}%，做空吃费率`,
            });
        }

        return suggestions;
    }
}

export const fundingRateService = new FundingRateService();
