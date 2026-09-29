// Какой API лежит в основном куске, решает сборка (alias @api-base в vite.config.ts):
// в рабочей — живой, а демо подгружается отдельно и только для превью «Глазами клиента».
export { liveApi as baseApi } from './live.js';
