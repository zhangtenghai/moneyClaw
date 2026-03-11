import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import path from 'path';
import sequelize from './app/config/database';
import redisClient from './app/config/redis';
import routes from './app/routes';
import { oiPriceService } from './app/services/oi-price.service';

const app = express();
const port = process.env.PORT || 3000;

// CORS中间件
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// JSON解析
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 静态页面
app.use(express.static(path.join(__dirname, 'views')));

// 路由
app.use(routes);

// 健康检查
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 404处理
app.use((req, res) => {
    res.status(404).json({ error: '接口不存在', path: req.path });
});

// 错误处理
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('服务器错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
});

// 启动服务器
async function start() {
    try {
        // 连接数据库
        await sequelize.authenticate();
        console.log('数据库连接成功');
        await sequelize.sync();
        console.log('数据库同步完成');

        // 连接Redis
        await redisClient.connect();

        // 启动OI快照定时任务
        oiPriceService.startSnapshotScheduler();

        // 启动HTTP服务
        app.listen(port, () => {
            console.log(`服务器启动成功: http://localhost:${port}`);
        });
    } catch (error) {
        console.error('启动失败:', error);
        process.exit(1);
    }
}

start();

export default app;
