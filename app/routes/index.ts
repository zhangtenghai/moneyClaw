import { Router } from 'express';
import fundingRateRoute from './funding-rate';
import oiPriceRoute from './oi-price';

const router = Router();

router.use('/api/funding-rate', fundingRateRoute);
router.use('/api/oi-price', oiPriceRoute);

export default router;
