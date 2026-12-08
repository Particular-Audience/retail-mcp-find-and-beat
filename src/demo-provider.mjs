import { randomUUID } from 'node:crypto';
import { AppError } from './errors.mjs';

// Fictional products and prices. No real retailer inventory or offers.
const catalogue = [
  { sku: 'SOUND-01', title: 'Studio wireless headphones', brand: 'FORM', category: 'headphones', price: 17900, offer: 14900, monitored: 15500, description: 'Over-ear comfort. A little less of the outside world.' },
  { sku: 'COFFEE-01', title: 'Morning ritual espresso machine', brand: 'DAILY', category: 'coffee', price: 32900, offer: 29900, monitored: 30900, description: 'A considered start to the day, one cup at a time.' },
  { sku: 'RUN-01', title: 'Everyday running trainers', brand: 'STRIDE', category: 'running', price: 12000, offer: 9900, monitored: 10500, description: 'Easy miles, weekend walks and everything between.' },
  { sku: 'CAMERA-01', title: 'Pocket digital camera', brand: 'FIELD', category: 'camera', price: 44900, offer: 41900, monitored: 42900, description: 'For moments that deserve more than a camera roll.' },
  { sku: 'SOUND-02', title: 'Pocket wireless earbuds', brand: 'FORM', category: 'headphones', price: 8900, offer: 7900, monitored: 8500, description: 'Small enough to go everywhere. Big on the details.' },
  { sku: 'COFFEE-02', title: 'Precision coffee grinder', brand: 'DAILY', category: 'coffee', price: 14900, offer: 14900, monitored: null, description: 'Find your favourite grind. No discount in this example.' },
  { sku: 'RUN-02', title: 'Lightweight trail trainers', brand: 'STRIDE', category: 'running', price: 14500, offer: 12900, monitored: 13500, description: 'A little more grip for the path less paved.' },
  { sku: 'CAMERA-02', title: 'Everyday camera shoulder bag', brand: 'FIELD', category: 'camera', price: 6900, offer: 5900, monitored: 6500, description: 'Keep the essentials close, and your hands free.' }
];

export function createDemoProvider(config) {
  const multiplier = 10 ** config.currencyDigits / 100;
  const items = catalogue.map(p => ({ ...p, price: Math.round(p.price * multiplier), offer: Math.round(p.offer * multiplier), monitored: p.monitored === null ? null : Math.round(p.monitored * multiplier) }));
  return {
    async createIdentity({ customerId } = {}) { return { customerId: customerId || `demo-${randomUUID()}`, sessionId: randomUUID(), durationMs: 1800000 }; },
    async search({ query }) {
      const tokens = query.toLowerCase().split(/\W+/).filter(t => t.length > 2);
      const ranked = items.map((p, index) => ({ p, index, score: tokens.reduce((sum, token) => sum + (`${p.title} ${p.category} ${p.brand}`.toLowerCase().includes(token) ? 1 : 0), 0) }));
      const matches = tokens.length ? ranked.filter(p => p.score > 0).sort((a, b) => b.score - a.score || a.index - b.index) : ranked;
      return { total: matches.length, items: matches.slice(0, config.maxResults).map(({ p }) => ({ sku: p.sku, title: p.title, brand: p.brand, priceMinor: p.price, currency: config.currency, url: `https://shop.example.invalid/products/${p.sku.toLowerCase()}`, imageUrl: '', availability: 'unknown', description: p.description })) };
    },
    async getOffer({ productUrl }) {
      const product = items.find(p => productUrl.endsWith(`/products/${p.sku.toLowerCase()}`));
      if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'This demo product is unavailable.');
      return { priceMinor: product.price, monitoredPriceMinor: product.monitored, discountedPriceMinor: product.offer };
    },
    async issueCoupon() { return { code: `DEMO-${randomUUID().slice(0, 8).toUpperCase()}` }; }
  };
}
