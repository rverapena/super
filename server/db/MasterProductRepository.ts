import { BaseBigQueryRepository, BigQueryRepositoryError } from './BaseBigQueryRepository.ts';
import type { MasterProduct, NutritionInfo, ProductCategory, UnitOfMeasure } from '../../src/types.ts';

interface RawNutritionStruct {
  serving_size: string | null;
  calories: number | null;
  total_fat_g: number | null;
  saturated_fat_g: number | null;
  sugars_g: number | null;
  added_sugars_g: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  sodium_mg: number | null;
  notes: string | null;
}

interface RawMasterProductRow {
  id: string;
  name: string;
  category: string;
  format_quantity: number;
  unit: string;
  estimated_price: unknown;
  supermarket: string;
  nutrition: RawNutritionStruct | null;
  image_preview: string | null;
  updated_at: unknown;
}

export function toNutritionParams(nutrition: NutritionInfo | null) {
  return {
    hasNutrition: Boolean(nutrition),
    nutServingSize: nutrition?.servingSize || '100 g',
    nutCalories: Number(nutrition?.calories) || 0,
    nutTotalFatG: Number(nutrition?.totalFatG) || 0,
    nutSaturatedFatG: Number(nutrition?.saturatedFatG) || 0,
    nutSugarsG: Number(nutrition?.sugarsG) || 0,
    nutAddedSugarsG: Number(nutrition?.addedSugarsG) || 0,
    nutProteinG: Number(nutrition?.proteinG) || 0,
    nutCarbsG: Number(nutrition?.carbsG) || 0,
    nutSodiumMg: Number(nutrition?.sodiumMg) || 0,
    nutNotes: nutrition?.notes ?? '',
  };
}

export function fromNutritionStruct(raw: RawNutritionStruct | null): NutritionInfo | null {
  if (!raw) return null;
  return {
    servingSize: raw.serving_size ?? '100 g',
    calories: Number(raw.calories ?? 0),
    totalFatG: Number(raw.total_fat_g ?? 0),
    saturatedFatG: Number(raw.saturated_fat_g ?? 0),
    sugarsG: Number(raw.sugars_g ?? 0),
    addedSugarsG: Number(raw.added_sugars_g ?? 0),
    proteinG: Number(raw.protein_g ?? 0),
    carbsG: Number(raw.carbs_g ?? 0),
    sodiumMg: Number(raw.sodium_mg ?? 0),
    notes: raw.notes ?? '',
  };
}

export class MasterProductRepository extends BaseBigQueryRepository {
  async listByUser(_userEmail: string): Promise<MasterProduct[]> {
    try {
      const rows = await this.runQuery<RawMasterProductRow>(
        `SELECT id, name, category, format_quantity, unit, estimated_price, supermarket, nutrition, image_preview, updated_at
         FROM ${this.table('master_products')}
         WHERE LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
         ORDER BY LOWER(name) ASC`,
        {}
      );

      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category as ProductCategory,
        formatQuantity: Number(row.format_quantity) || 1,
        unit: row.unit as UnitOfMeasure,
        estimatedPrice: this.toNumericNumber(row.estimated_price),
        supermarket: row.supermarket,
        nutrition: fromNutritionStruct(row.nutrition),
        imagePreview: row.image_preview ?? undefined,
        updatedAt: this.unwrapTimestamp(row.updated_at),
      }));
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo obtener la lista de productos desde BigQuery.', err);
    }
  }

  async create(userEmail: string, product: MasterProduct): Promise<MasterProduct> {
    try {
      const now = product.updatedAt || new Date().toISOString();
      await this.runQuery(
        `INSERT INTO ${this.table('master_products')}
         (id, user_email, name, category, format_quantity, unit, estimated_price, supermarket, nutrition, image_preview, updated_at)
         VALUES
         (@id, @userEmail, @name, @category, @formatQuantity, @unit, CAST(@estimatedPrice AS NUMERIC), @supermarket,
          IF(@hasNutrition, STRUCT(
            @nutServingSize AS serving_size,
            @nutCalories AS calories,
            @nutTotalFatG AS total_fat_g,
            @nutSaturatedFatG AS saturated_fat_g,
            @nutSugarsG AS sugars_g,
            @nutAddedSugarsG AS added_sugars_g,
            @nutProteinG AS protein_g,
            @nutCarbsG AS carbs_g,
            @nutSodiumMg AS sodium_mg,
            @nutNotes AS notes
          ), NULL),
          NULLIF(@imagePreview, ''),
          TIMESTAMP(@updatedAt))`,
        {
          id: product.id,
          userEmail: userEmail.trim().toLowerCase(),
          name: product.name,
          category: product.category,
          formatQuantity: Number(product.formatQuantity) || 1,
          unit: product.unit,
          estimatedPrice: Number(product.estimatedPrice) || 0,
          supermarket: product.supermarket,
          ...toNutritionParams(product.nutrition),
          imagePreview: product.imagePreview ?? '',
          updatedAt: now,
        }
      );

      return { ...product, updatedAt: now };
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo crear el producto en BigQuery.', err);
    }
  }

  async update(
    userEmail: string,
    id: string,
    product: Omit<MasterProduct, 'id' | 'updatedAt'>
  ): Promise<MasterProduct | null> {
    try {
      const now = new Date().toISOString();
      const existing = await this.runQuery<{ id: string }>(
        `SELECT id FROM ${this.table('master_products')}
         WHERE id = @id AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
         LIMIT 1`,
        { id }
      );
      if (existing.length === 0) return null;

      await this.runQuery(
        `UPDATE ${this.table('master_products')}
         SET name = @name,
             category = @category,
             format_quantity = @formatQuantity,
             unit = @unit,
             estimated_price = CAST(@estimatedPrice AS NUMERIC),
             supermarket = @supermarket,
             nutrition = IF(@hasNutrition, STRUCT(
               @nutServingSize AS serving_size,
               @nutCalories AS calories,
               @nutTotalFatG AS total_fat_g,
               @nutSaturatedFatG AS saturated_fat_g,
               @nutSugarsG AS sugars_g,
               @nutAddedSugarsG AS added_sugars_g,
               @nutProteinG AS protein_g,
               @nutCarbsG AS carbs_g,
               @nutSodiumMg AS sodium_mg,
               @nutNotes AS notes
             ), NULL),
             image_preview = NULLIF(@imagePreview, ''),
             updated_at = TIMESTAMP(@updatedAt)
         WHERE id = @id AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')`,
        {
          id,
          name: product.name,
          category: product.category,
          formatQuantity: Number(product.formatQuantity) || 1,
          unit: product.unit,
          estimatedPrice: Number(product.estimatedPrice) || 0,
          supermarket: product.supermarket,
          ...toNutritionParams(product.nutrition),
          imagePreview: product.imagePreview ?? '',
          updatedAt: now,
        }
      );

      return { id, ...product, updatedAt: now };
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo actualizar el producto en BigQuery.', err);
    }
  }

  async updatePrice(_userEmail: string, id: string, estimatedPrice: number): Promise<boolean> {
    try {
      const now = new Date().toISOString();
      await this.runQuery(
        `UPDATE ${this.table('master_products')}
         SET estimated_price = CAST(@estimatedPrice AS NUMERIC),
             updated_at = TIMESTAMP(@updatedAt)
         WHERE id = @id AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')`,
        {
          id,
          estimatedPrice,
          updatedAt: now,
        },
        {
          id: 'STRING',
          estimatedPrice: 'FLOAT64',
          updatedAt: 'STRING',
        }
      );
      return true;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo actualizar el precio del producto en BigQuery.', err);
    }
  }

  async delete(_userEmail: string, id: string): Promise<boolean> {
    try {
      const existing = await this.runQuery<{ id: string }>(
        `SELECT id FROM ${this.table('master_products')}
         WHERE id = @id AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
         LIMIT 1`,
        { id }
      );
      if (existing.length === 0) return false;

      await this.runQuery(
        `DELETE FROM ${this.table('master_products')}
         WHERE id = @id AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')`,
        { id }
      );
      return true;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo eliminar el producto en BigQuery.', err);
    }
  }
}
