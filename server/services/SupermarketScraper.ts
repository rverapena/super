import type {
  ProductCategory,
  ScannedProductDraft,
  SearchSource,
  UnitOfMeasure,
} from '../../src/types.ts';

export type SupermarketSite = 'all' | 'lider' | 'jumbo' | 'santaisabel';

interface SiteSearchResult {
  products: ScannedProductDraft[];
  sources: SearchSource[];
  warning?: string;
}

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'es-CL,es;q=0.9',
};

export class SupermarketSearchService {
  async search(query: string, site: SupermarketSite = 'all'): Promise<SiteSearchResult> {
    try {
      const cleanQuery = query.trim();
      if (!cleanQuery) {
        return { products: [], sources: [] };
      }

      if (site === 'lider') {
        return await this.searchLider(cleanQuery, 8);
      }
      if (site === 'jumbo') {
        return await this.searchCencosud('jumbo', cleanQuery, 8);
      }
      if (site === 'santaisabel') {
        return await this.searchCencosud('santaisabel', cleanQuery, 8);
      }

      const settled = await Promise.allSettled([
        this.searchLider(cleanQuery, 3),
        this.searchCencosud('jumbo', cleanQuery, 3),
        this.searchCencosud('santaisabel', cleanQuery, 3),
      ]);

      const products: ScannedProductDraft[] = [];
      const sources: SearchSource[] = [];
      const warnings: string[] = [];

      for (const res of settled) {
        if (res.status === 'fulfilled') {
          products.push(...res.value.products);
          sources.push(...res.value.sources);
          if (res.value.warning) warnings.push(res.value.warning);
        }
      }

      return {
        products,
        sources,
        ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
      };
    } catch (err) {
      console.error('[SupermarketSearchService Error]', err);
      throw new Error('No se pudo consultar los sitios de supermercados.');
    }
  }

  private async searchLider(query: string, limit: number): Promise<SiteSearchResult> {
    const searchUrl = `https://www.lider.cl/search?q=${encodeURIComponent(query)}`;
    try {
      const resp = await fetch(searchUrl, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        if (resp.status === 412 || resp.status === 403 || resp.status === 429) {
          return {
            products: [],
            sources: [{ title: 'Abrir búsqueda en Lider (lider.cl)', uri: searchUrl }],
            warning: `Lider (lider.cl) bloquea consultas automáticas desde servidor (HTTP ${resp.status}). Abre el enlace directo o selecciona Jumbo / Santa Isabel.`,
          };
        }
        throw new Error(`Lider respondió con estado ${resp.status}`);
      }
      const html = await resp.text();
      const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
      if (!match) {
        return { products: [], sources: [{ title: 'Lider — Búsqueda', uri: searchUrl }] };
      }

      const data = JSON.parse(match[1]) as {
        props?: {
          pageProps?: {
            initialData?: {
              searchResult?: {
                itemStacks?: Array<{ items?: Array<Record<string, unknown>> }>;
              };
            };
          };
        };
      };

      const rawItems = data?.props?.pageProps?.initialData?.searchResult?.itemStacks?.[0]?.items ?? [];
      const products: ScannedProductDraft[] = [];

      for (const item of rawItems) {
        if (products.length >= limit) break;
        const name = typeof item.name === 'string' ? item.name.trim() : '';
        if (!name) continue;

        const brand = typeof item.brand === 'string' ? item.brand.trim() : '';
        const fullName =
          brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} ${brand}` : name;

        const rawPrice =
          typeof item.price === 'number'
            ? item.price
            : typeof (item.priceInfo as Record<string, unknown> | undefined)?.linePrice === 'string'
              ? Number(
                  String((item.priceInfo as Record<string, unknown>).linePrice).replace(/[^\d]/g, '')
                )
              : 0;

        const { formatQuantity, unit } = this.inferFormatFromName(fullName);
        const imagePreview = typeof item.image === 'string' ? item.image : undefined;

        products.push({
          name: fullName,
          category: this.inferCategoryFromName(fullName),
          formatQuantity,
          unit,
          estimatedPrice: Math.max(0, Math.round(Number(rawPrice) || 0)),
          supermarket: 'Lider',
          nutrition: null,
          imagePreview,
        });
      }

      return {
        products,
        sources: [{ title: 'Lider (lider.cl)', uri: searchUrl }],
      };
    } catch (err) {
      console.error('[Lider Search Error]', err);
      return { products: [], sources: [] };
    }
  }

  private async searchCencosud(
    site: 'jumbo' | 'santaisabel',
    query: string,
    limit: number
  ): Promise<SiteSearchResult> {
    const domain = site === 'jumbo' ? 'www.jumbo.cl' : 'www.santaisabel.cl';
    const label = site === 'jumbo' ? 'Jumbo' : 'Santa Isabel';
    const searchUrl = `https://${domain}/busqueda?ft=${encodeURIComponent(query)}`;

    try {
      const resp = await fetch(searchUrl, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        throw new Error(`${label} respondió con estado ${resp.status}`);
      }
      const html = await resp.text();
      const ldMatches = html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi);

      const products: ScannedProductDraft[] = [];
      for (const m of ldMatches) {
        try {
          const parsed = JSON.parse(m[1]) as {
            '@type'?: string;
            itemListElement?: Array<{
              name?: string;
              item?: {
                name?: string;
                image?: string;
                brand?: { name?: string };
                offers?: { price?: number | string };
              };
            }>;
          };
          if (parsed['@type'] !== 'ItemList' || !Array.isArray(parsed.itemListElement)) continue;

          for (const entry of parsed.itemListElement) {
            if (products.length >= limit) break;
            const prod = entry.item;
            const name = (prod?.name || entry.name || '').trim();
            if (!name) continue;

            const priceRaw = prod?.offers?.price;
            const price =
              typeof priceRaw === 'number'
                ? priceRaw
                : typeof priceRaw === 'string'
                  ? Number(priceRaw.replace(/[^\d.]/g, ''))
                  : 0;

            const { formatQuantity, unit } = this.inferFormatFromName(name);
            products.push({
              name,
              category: this.inferCategoryFromName(name),
              formatQuantity,
              unit,
              estimatedPrice: Math.max(0, Math.round(Number(price) || 0)),
              supermarket: label,
              nutrition: null,
              imagePreview: typeof prod?.image === 'string' ? prod.image : undefined,
            });
          }
        } catch {
          // Ignore malformed JSON-LD block
        }
      }

      return {
        products,
        sources: [{ title: `${label} (${domain})`, uri: searchUrl }],
      };
    } catch (err) {
      console.error(`[${label} Search Error]`, err);
      return { products: [], sources: [] };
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
    if (/leche|yogur|queso|mantequilla|crema|kefir|postre/.test(lower)) return 'Lácteos';
    if (/manzana|plátano|platano|palta|tomate|cebolla|lechuga|papa|limón|limon|fruta|verdura/.test(lower))
      return 'Frutas y Verduras';
    if (/pollo|vacuno|cerdo|carne|salmón|salmon|atún|atun|huevo|jamón|jamon|pavo/.test(lower))
      return 'Carnes y Proteínas';
    if (/pan |marraqueta|hallulla|molde|tortilla|croissant|queque/.test(lower)) return 'Panadería';
    if (/agua|jugo|bebida|néctar|nectar|té |te |café|cafe|cerveza|vino/.test(lower)) return 'Bebidas';
    if (/congelad|helado|nugget|pizza|papas fritas/.test(lower)) return 'Congelados';
    if (/detergente|cloro|lavaloza|confort|papel higiénico|toalla|limpia|shampoo|jabón|jabon/.test(lower))
      return 'Limpieza y Hogar';
    return 'Despensa';
  }
}
