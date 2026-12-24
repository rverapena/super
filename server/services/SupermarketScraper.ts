import type {
  ProductCategory,
  ScannedProductDraft,
  SearchSource,
  UnitOfMeasure,
} from '../../src/types.ts';

export interface CatalogSearchResult {
  products: ScannedProductDraft[];
  sources: SearchSource[];
}

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'es-CL,es;q=0.9',
};

interface JsonLdItemList {
  '@type'?: string;
  itemListElement?: Array<{
    name?: string;
    url?: string;
    item?: {
      name?: string;
      url?: string;
      image?: string;
      brand?: { name?: string } | string;
      offers?: { price?: number | string };
    };
  }>;
}

export class SupermarketSearchService {
  async searchFastCatalog(query: string, maxResults = 8): Promise<CatalogSearchResult> {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return { products: [], sources: [] };
    }

    const [jumboRes, santaRes] = await Promise.allSettled([
      this.searchCencosudStreaming('jumbo', cleanQuery, 6),
      this.searchCencosudStreaming('santaisabel', cleanQuery, 4),
    ]);

    const jumboProducts = jumboRes.status === 'fulfilled' ? jumboRes.value.products : [];
    const santaProducts = santaRes.status === 'fulfilled' ? santaRes.value.products : [];
    const sources: SearchSource[] = [];
    if (jumboRes.status === 'fulfilled' && jumboProducts.length > 0) {
      sources.push(...jumboRes.value.sources);
    }
    if (santaRes.status === 'fulfilled' && santaProducts.length > 0) {
      sources.push(...santaRes.value.sources);
    }

    // Interleave results from both catalogs for variety while avoiding exact duplicates
    const combined: ScannedProductDraft[] = [];
    const seenKeys = new Set<string>();
    const maxLen = Math.max(jumboProducts.length, santaProducts.length);

    for (let i = 0; i < maxLen && combined.length < maxResults; i++) {
      for (const list of [jumboProducts, santaProducts]) {
        if (i >= list.length || combined.length >= maxResults) continue;
        const item = list[i];
        const dedupeKey = `${item.supermarket.toLowerCase()}|${item.name.toLowerCase()}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          combined.push(item);
        }
      }
    }

    return { products: combined, sources };
  }

  private async searchCencosudStreaming(
    site: 'jumbo' | 'santaisabel',
    query: string,
    limit: number
  ): Promise<CatalogSearchResult> {
    const domain = site === 'jumbo' ? 'www.jumbo.cl' : 'www.santaisabel.cl';
    const label = site === 'jumbo' ? 'Jumbo' : 'Santa Isabel';
    const searchUrl = `https://${domain}/busqueda?ft=${encodeURIComponent(query)}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    try {
      const resp = await fetch(searchUrl, {
        headers: BROWSER_HEADERS,
        signal: controller.signal,
      });
      if (!resp.ok || !resp.body) {
        return { products: [], sources: [] };
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let html = '';
      let extractedJson: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });

        // Stop downloading immediately once the JSON-LD ItemList script tag closes (~40 KB instead of ~650 KB)
        const itemListIdx = html.indexOf('"@type":"ItemList"');
        const altIdx = itemListIdx === -1 ? html.indexOf('"@type": "ItemList"') : itemListIdx;
        if (altIdx !== -1) {
          const scriptStart = html.lastIndexOf('<script', altIdx);
          const scriptClose = html.indexOf('</script>', altIdx);
          if (scriptStart !== -1 && scriptClose !== -1) {
            const tagEnd = html.indexOf('>', scriptStart);
            if (tagEnd !== -1 && tagEnd < scriptClose) {
              extractedJson = html.slice(tagEnd + 1, scriptClose);
              controller.abort();
              break;
            }
          }
        }

        // Safety cap at 220 KB if no ItemList appeared
        if (html.length > 220000) {
          controller.abort();
          break;
        }
      }

      const jsonBlocks: string[] = [];
      if (extractedJson) {
        jsonBlocks.push(extractedJson);
      } else {
        for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
          jsonBlocks.push(m[1]);
        }
      }

      const products: ScannedProductDraft[] = [];
      for (const rawBlock of jsonBlocks) {
        try {
          const parsed = JSON.parse(rawBlock) as JsonLdItemList;
          if (parsed['@type'] !== 'ItemList' || !Array.isArray(parsed.itemListElement)) continue;

          for (const entry of parsed.itemListElement) {
            if (products.length >= limit) break;
            const prod = entry.item;
            const baseName = (prod?.name || entry.name || '').trim();
            if (!baseName) continue;

            const brandName =
              typeof prod?.brand === 'string'
                ? prod.brand.trim()
                : typeof prod?.brand?.name === 'string'
                  ? prod.brand.name.trim()
                  : '';
            const fullName =
              brandName && !baseName.toLowerCase().includes(brandName.toLowerCase())
                ? `${brandName} ${baseName}`
                : baseName;

            const priceRaw = prod?.offers?.price;
            const price =
              typeof priceRaw === 'number'
                ? priceRaw
                : typeof priceRaw === 'string'
                  ? Number(priceRaw.replace(/[^\d.]/g, ''))
                  : 0;
            if (!price || price <= 0) continue;

            const { formatQuantity, unit } = this.inferFormatFromName(fullName);
            const productUrl =
              typeof prod?.url === 'string' && /^https?:\/\//i.test(prod.url)
                ? prod.url
                : typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url)
                  ? entry.url
                  : undefined;
            const imagePreview =
              typeof prod?.image === 'string' && /^https?:\/\//i.test(prod.image)
                ? prod.image
                : undefined;

            products.push({
              name: fullName,
              category: this.inferCategoryFromName(fullName),
              formatQuantity,
              unit,
              estimatedPrice: Math.max(0, Math.round(Number(price) || 0)),
              supermarket: label,
              nutrition: null,
              imagePreview,
              productUrl,
            });
          }
        } catch {
          // Ignore malformed JSON-LD block
        }
      }

      return {
        products,
        sources: products.length > 0 ? [{ title: `${label} (${domain})`, uri: searchUrl }] : [],
      };
    } catch {
      return { products: [], sources: [] };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private inferFormatFromName(name: string): { formatQuantity: number; unit: UnitOfMeasure } {
    const match = name.match(
      /(\d+(?:[.,]\d+)?)\s*(kg|kilos?|grs?|g|ml|cc|lt|lts|litros?|l|un|u|unidades?|pack|doc)\b/i
    );
    if (!match) return { formatQuantity: 1, unit: 'un' };

    const qty = parseFloat(match[1].replace(',', '.'));
    const rawUnit = match[2].toLowerCase();
    let unit: UnitOfMeasure = 'un';

    if (rawUnit.startsWith('kg') || rawUnit.startsWith('kilo')) unit = 'kg';
    else if (rawUnit === 'g' || rawUnit.startsWith('gr')) unit = 'g';
    else if (rawUnit === 'ml' || rawUnit === 'cc') unit = 'ml';
    else if (rawUnit === 'l' || rawUnit.startsWith('lt') || rawUnit.startsWith('litro')) unit = 'L';
    else if (rawUnit === 'pack') unit = 'pack';
    else if (rawUnit === 'doc') unit = 'doc';

    return {
      formatQuantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
      unit,
    };
  }

  private inferCategoryFromName(name: string): ProductCategory {
    const lower = name.toLowerCase();
    if (/jam[oó]n|salame|salami|mortadela|cecina|vienesa|salchicha|chorizo|longaniza|pat[eé]|fiambre|tocino|pastrami|peperoni|pepperoni|arrollado/.test(lower)) {
      return 'Fiambrería';
    }
    if (/leche|yogur|queso|mantequilla|crema|kefir|postre/.test(lower)) return 'Lácteos';
    if (/pollo|vacuno|cerdo|carne|salm[oó]n|pavo|lomito|posta|pulpa|chuleta|costillar|molida|pechuga/.test(lower)) {
      return 'Carnes';
    }
    if (/pan |marraqueta|hallulla|molde|tortilla|croissant|queque|brioche|panader/.test(lower)) {
      return 'Panadería';
    }
    if (/agua|jugo|bebida|n[eé]ctar|t[eé] |caf[eé]|cerveza|vino|coca|soda|gaseosa/.test(lower)) {
      return 'Bebidas';
    }
    if (/detergente|cloro|lavaloza|confort|papel higi[eé]nico|toalla|limpia|shampoo|jab[oó]n|esponja|bolsa|suavizante|desinfectante/.test(lower)) {
      return 'Aseo del hogar';
    }
    if (/arroz|fideo|pasta|aceite|az[uú]car|sal |harina|at[uú]n|conserva|salsa|galleta|cereal|legumbre|lenteja|poroto|garbanzo|mermelada|aceituna|mayonesa|ketchup|mostaza/.test(lower)) {
      return 'Abarrotes';
    }
    if (/manzana|pl[aá]tano|palta|tomate|cebolla|lechuga|papa|lim[oó]n|fruta|verdura|acelga|durazno|apio|zanahoria|choclo|piment[oó]n|ajo|cilantro|perejil|naranja|pera|uva|frutilla|ar[aá]ndano|espinaca|br[oó]coli|pepino|zapallo/.test(lower)) {
      return 'Frutas y verduras';
    }
    if (/congelad|helado|nugget|pizza/.test(lower)) {
      return 'Otros';
    }
    return 'Abarrotes';
  }
}
