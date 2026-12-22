import { startShop, type ShopVariant } from './server.ts';

const variant: ShopVariant = process.argv[2] === 'fixed' ? 'fixed' : 'buggy';
const shop = await startShop({ variant, port: 4000 });
console.log(`${variant} shop running at ${shop.url} (Ctrl+C to stop)`);
