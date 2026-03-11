import { Router, Request, Response } from 'express';
import { oiPriceService } from '../services/oi-price.service';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
    try {
        const data = await oiPriceService.getOIPriceData();
        res.json({ success: true, data });
    } catch (err: any) {
        console.error('获取OI/价格数据失败:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

export default router;
