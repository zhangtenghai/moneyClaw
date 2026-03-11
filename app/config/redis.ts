import { createClient } from 'redis';

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

const redisClient = createClient({ url: redisUrl });

redisClient.on('error', (err) => {
    console.error('Redis连接错误:', err);
});

redisClient.on('connect', () => {
    console.log('Redis连接成功');
});

export default redisClient;
