export interface SupermarketCatalogItem {
  name: string;
  group: string;
  format: string;
}

export const SUPERMARKET_CATALOG: SupermarketCatalogItem[] = [
  { name: 'Lider', group: 'Walmart Chile', format: 'Hipermercado / Supermercado' },
  { name: 'Express de Lider', group: 'Walmart Chile', format: 'Supermercado de cercanía' },
  { name: 'SuperBodega aCuenta', group: 'Walmart Chile', format: 'Económico / Descuento' },
  { name: 'Central Mayorista', group: 'Walmart Chile', format: 'Mayorista' },
  { name: 'Jumbo', group: 'Cencosud', format: 'Hipermercado' },
  { name: 'Santa Isabel', group: 'Cencosud', format: 'Supermercado de cercanía' },
  { name: 'Don Salva', group: 'Cencosud', format: 'Económico / Descuento' },
  { name: 'Spid', group: 'Cencosud', format: 'Tienda de conveniencia' },
  { name: 'Unimarc', group: 'SMU', format: 'Supermercado tradicional' },
  { name: 'Super 10', group: 'SMU', format: 'Económico / Descuento' },
  { name: 'Alvi', group: 'SMU', format: 'Mayorista' },
  { name: 'Mayorista 10', group: 'SMU', format: 'Mayorista / Detalle' },
  { name: 'Tottus', group: 'Grupo Falabella', format: 'Hipermercado / Supermercado' },
  { name: 'Mass', group: 'Intercorp', format: 'Económico / Descuento' },
  { name: 'Cugat', group: 'Independiente', format: 'Regional (Zona centro-sur)' },
  { name: 'Eltit', group: 'Independiente', format: 'Regional (La Araucanía)' },
  { name: 'Oxxo', group: 'FEMSA', format: 'Tienda de conveniencia' },
];

export const SUPERMARKET_GROUPS: string[] = Array.from(
  new Set(SUPERMARKET_CATALOG.map((s) => s.group))
);

export function findSupermarketInfo(name?: string | null): SupermarketCatalogItem | undefined {
  const clean = name?.trim().toLowerCase();
  if (!clean) return undefined;
  return SUPERMARKET_CATALOG.find((s) => s.name.toLowerCase() === clean);
}
