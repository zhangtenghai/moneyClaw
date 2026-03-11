import { Router, Request, Response } from 'express';
import { fundingRateService } from '../services/funding-rate.service';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
    try {
        const data = await fundingRateService.getCategorizedRates();
        res.json({ success: true, data });
    } catch (error: any) {
        console.error('获取资金费率失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

export default router;
