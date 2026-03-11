import axios, { AxiosInstance } from 'axios';

// ticker/24hr 响应
export interface TickerData {
    symbol: string;
    priceChange: string;
    priceChangePercent: string;
    lastPrice: string;
    highPrice: string;
    lowPrice: string;
    volume: string;
    quoteVolume: string;
}

// OI 快照
interface OISnapshot {
    oi: number;
    oiValue: number;
    time: number;
}

// 页面展示数据
export interface OIPriceItem {
    symbol: string;
    lastPrice: number;
    priceChange: number;
    priceChangePct: number;
    highPrice: number;
    lowPrice: number;
    volume: number;           // 币本位成交量
    quoteVolume: number;      // USDT成交量
    currentOI: number;        // 当前OI（币本位）
    currentOIValue: number;   // 当前OI（USDT）
    oiChange5m: number | null;   // 5分钟OI变化%
    oiChange15m: number | null;  // 15分钟OI变化%
    oiChange1h: number | null;   // 1小时OI变化%
}

export interface OIPriceResult {
    priceTopGainers: OIPriceItem[];    // 涨幅前20
    priceTopLosers: OIPriceItem[];     // 跌幅前20
    oiTopIncrease: OIPriceItem[];      // OI增长前20
    oiTopDecrease: OIPriceItem[];      // OI减少前20
    lastSnapshotTime: string | null;
    snapshotCount: number;
}

// 5分钟一个快照，保留最近1小时(12个)
const MAX_SNAPSHOTS = 13;
const SNAPSHOT_INTERVAL = 5 * 60 * 1000;

export class OIPriceService {
    private client: AxiosInstance;
    private baseURL = 'https://fapi.binance.com';

    // OI 快照存储: symbol -> snapshots[]
    private oiSnapshots: Map<string, OISnapshot[]> = new Map();
    private snapshotTimer: NodeJS.Timeout | null = null;
    private lastSnapshotTime: Date | null = null;
    private snapshotCount = 0;
    private isSnapshotting = false;

    // exchangeInfo 缓存
    private perpSymbols: string[] = [];
    private perpSymbolsCacheTime = 0;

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
     * 启动 OI 快照定时任务
     */
    startSnapshotScheduler() {
        console.log('[OI] 启动OI快照定时任务，间隔5分钟');
        // 立即拍一次快照
        this.takeSnapshot();
        this.snapshotTimer = setInterval(() => this.takeSnapshot(), SNAPSHOT_INTERVAL);
    }

    stopSnapshotScheduler() {
        if (this.snapshotTimer) {
            clearInterval(this.snapshotTimer);
            this.snapshotTimer = null;
        }
    }

    /**
     * 获取所有 USDT 永续合约的 symbol 列表（带缓存）
     */
    private async getPerpSymbols(): Promise<string[]> {
        const now = Date.now();
        if (this.perpSymbols.length > 0 && (now - this.perpSymbolsCacheTime) < 30 * 60 * 1000) {
            return this.perpSymbols;
        }

        const resp = await this.client.get('/fapi/v1/exchangeInfo');
        this.perpSymbols = resp.data.symbols
            .filter((s: any) => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT')
            .map((s: any) => s.symbol);
        this.perpSymbolsCacheTime = now;
        console.log(`[OI] 缓存 ${this.perpSymbols.length} 个USDT永续合约`);
        return this.perpSymbols;
    }

    /**
     * 拍摄一次OI快照：获取所有 USDT 永续合约的当前OI
     */
    private async takeSnapshot() {
        if (this.isSnapshotting) return;
        this.isSnapshotting = true;

        try {
            const symbols = await this.getPerpSymbols();
            const now = Date.now();

            // 分批并发请求 OI，每批20个
            const batchSize = 20;
            for (let i = 0; i < symbols.length; i += batchSize) {
                const batch = symbols.slice(i, i + batchSize);
                const results = await Promise.allSettled(
                    batch.map(symbol =>
                        this.client.get('/fapi/v1/openInterest', { params: { symbol } })
                    )
                );

                for (let j = 0; j < results.length; j++) {
                    const result = results[j];
                    if (result.status === 'fulfilled') {
                        const data = result.value.data;
                        const symbol = batch[j];
                        const oi = parseFloat(data.openInterest);

                        if (!this.oiSnapshots.has(symbol)) {
                            this.oiSnapshots.set(symbol, []);
                        }
                        const snapshots = this.oiSnapshots.get(symbol)!;

                        // 需要价格来计算 OI Value
                        snapshots.push({ oi, oiValue: 0, time: now });

                        // 保留最近 MAX_SNAPSHOTS 个
                        if (snapshots.length > MAX_SNAPSHOTS) {
                            snapshots.splice(0, snapshots.length - MAX_SNAPSHOTS);
                        }
                    }
                }
            }

            this.lastSnapshotTime = new Date();
            this.snapshotCount++;
            console.log(`[OI] 快照完成 #${this.snapshotCount}，共 ${this.oiSnapshots.size} 个合约，时间: ${this.lastSnapshotTime.toLocaleTimeString('zh-CN')}`);
        } catch (err: any) {
            console.error('[OI] 快照失败:', err.message);
        } finally {
            this.isSnapshotting = false;
        }
    }

    /**
     * 计算某个symbol在指定时间窗口内的OI变化百分比
     */
    private getOIChange(symbol: string, windowMs: number): number | null {
        const snapshots = this.oiSnapshots.get(symbol);
        if (!snapshots || snapshots.length < 2) return null;

        const latest = snapshots[snapshots.length - 1];
        const cutoff = latest.time - windowMs;

        // 找到最接近 cutoff 时间的快照
        let oldest = snapshots[0];
        for (const snap of snapshots) {
            if (snap.time <= cutoff) {
                oldest = snap;
            } else {
                break;
            }
        }

        // 如果最早快照也比cutoff新，说明数据不足
        if (oldest.time > cutoff + SNAPSHOT_INTERVAL) return null;
        if (oldest.oi === 0) return null;

        return (latest.oi - oldest.oi) / oldest.oi;
    }

    /**
     * 获取 OI 和价格变化的综合数据
     */
    async getOIPriceData(): Promise<OIPriceResult> {
        // 获取所有 ticker 数据（单次请求）
        const tickerResp = await this.client.get<TickerData[]>('/fapi/v1/ticker/24hr');
        const symbols = await this.getPerpSymbols();
        const perpSet = new Set(symbols);

        const items: OIPriceItem[] = [];

        for (const t of tickerResp.data) {
            if (!perpSet.has(t.symbol)) continue;
            if (!t.symbol.endsWith('USDT')) continue;

            const lastPrice = parseFloat(t.lastPrice);
            const currentSnapshots = this.oiSnapshots.get(t.symbol);
            const currentOI = currentSnapshots && currentSnapshots.length > 0
                ? currentSnapshots[currentSnapshots.length - 1].oi
                : 0;

            items.push({
                symbol: t.symbol,
                lastPrice,
                priceChange: parseFloat(t.priceChange),
                priceChangePct: parseFloat(t.priceChangePercent),
                highPrice: parseFloat(t.highPrice),
                lowPrice: parseFloat(t.lowPrice),
                volume: parseFloat(t.volume),
                quoteVolume: parseFloat(t.quoteVolume),
                currentOI,
                currentOIValue: currentOI * lastPrice,
                oiChange5m: this.getOIChange(t.symbol, 5 * 60 * 1000),
                oiChange15m: this.getOIChange(t.symbol, 15 * 60 * 1000),
                oiChange1h: this.getOIChange(t.symbol, 60 * 60 * 1000),
            });
        }

        // 价格涨幅前20
        const priceTopGainers = [...items]
            .sort((a, b) => b.priceChangePct - a.priceChangePct)
            .slice(0, 20);

        // 价格跌幅前20
        const priceTopLosers = [...items]
            .sort((a, b) => a.priceChangePct - b.priceChangePct)
            .slice(0, 20);

        // OI 增长前20（按5分钟变化排序，无数据的排最后）
        const oiTopIncrease = [...items]
            .filter(i => i.oiChange5m !== null)
            .sort((a, b) => (b.oiChange5m ?? 0) - (a.oiChange5m ?? 0))
            .slice(0, 20);

        // OI 减少前20
        const oiTopDecrease = [...items]
            .filter(i => i.oiChange5m !== null)
            .sort((a, b) => (a.oiChange5m ?? 0) - (b.oiChange5m ?? 0))
            .slice(0, 20);

        return {
            priceTopGainers,
            priceTopLosers,
            oiTopIncrease,
            oiTopDecrease,
            lastSnapshotTime: this.lastSnapshotTime?.toLocaleTimeString('zh-CN') ?? null,
            snapshotCount: this.snapshotCount,
        };
    }
}

export const oiPriceService = new OIPriceService();
