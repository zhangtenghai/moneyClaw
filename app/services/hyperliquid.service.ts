import { Hyperliquid } from 'hyperliquid';

export interface HyperFundingRate {
    coin: string;
    funding: string;      // 每小时费率
    fundingRate8h: number; // 换算成8h费率，方便与币安对比
    markPx: string;
    openInterest: string;
    oraclePx: string;
}

export class HyperliquidService {
    private sdk: Hyperliquid;

    constructor() {
        this.sdk = new Hyperliquid({ enableWs: false });
    }

    /**
     * 获取所有永续合约的当前费率
     * Hyperliquid 费率是每小时结算，返回时换算为8h费率以便与币安对比
     */
    async getAllFundingRates(): Promise<HyperFundingRate[]> {
        const [meta, assetCtxs] = await this.sdk.info.perpetuals.getMetaAndAssetCtxs();
        const results: HyperFundingRate[] = [];

        for (let i = 0; i < meta.universe.length; i++) {
            const coin = meta.universe[i].name;
            const ctx = assetCtxs[i];
            if (!ctx || !ctx.funding) continue;

            const hourlyRate = parseFloat(ctx.funding);
            // 币安是8h结算，Hyperliquid是1h结算，换算: 8h费率 = 1h费率 × 8
            const fundingRate8h = hourlyRate * 8;

            results.push({
                coin,
                funding: ctx.funding,
                fundingRate8h,
                markPx: ctx.markPx,
                openInterest: ctx.openInterest,
                oraclePx: ctx.oraclePx,
            });
        }

        return results;
    }
}

export const hyperliquidService = new HyperliquidService();
