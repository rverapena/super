import { BaseBigQueryRepository, BigQueryRepositoryError } from './BaseBigQueryRepository.ts';
import {
  fromNutritionStruct,
  toNutritionParams,
} from './MasterProductRepository.ts';
import type {
  ProductCategory,
  ReplacementDetails,
  ShoppingItemStatus,
  ShoppingListItem,
  ShoppingTrip,
  UnitOfMeasure,
} from '../../src/types.ts';

interface RawTripRow {
  id: string;
  title: string;
  planned_date: unknown;
  supermarket: string;
  created_at: unknown;
  completed_at: unknown;
  imagen_boleta_b64?: string | null;
}

function base64ToDataUrl(base64Value: unknown): string | undefined {
  if (!base64Value || typeof base64Value !== 'string') return undefined;
  const clean = base64Value.trim();
  if (!clean) return undefined;
  if (clean.startsWith('data:image/')) return clean;
  const isPng = clean.startsWith('iVBORw0KGgo');
  const mimeType = isPng ? 'image/png' : 'image/jpeg';
  return `data:${mimeType};base64,${clean}`;
}

function dataUrlToBase64(dataUrl?: string | null): string {
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  const trimmed = dataUrl.trim();
  if (!trimmed) return '';
  const base64 = trimmed.includes(',') ? trimmed.split(',')[1] : trimmed;
  return base64 ? base64.trim() : '';
}

interface RawReplacementStruct {
  name: string | null;
  format_quantity: number | null;
  unit: string | null;
  master_product_id: string | null;
  reason: string | null;
}

interface RawTripItemRow {
  id: string;
  trip_id: string;
  master_product_id: string | null;
  name: string;
  category: string;
  format_quantity: number;
  unit: string;
  quantity_to_buy: number;
  unit_price: unknown;
  estimated_price: unknown;
  supermarket: string;
  status: string;
  replacement: RawReplacementStruct | null;
  nutrition: Parameters<typeof fromNutritionStruct>[0];
  sort_order: number;
}

function toReplacementParams(rep?: ReplacementDetails) {
  return {
    hasReplacement: Boolean(rep),
    repName: rep?.name ?? '',
    repFormatQuantity: Number(rep?.formatQuantity) || 1,
    repUnit: rep?.unit ?? 'un',
    repMasterProductId: rep?.masterProductId ?? '',
    repReason: rep?.reason ?? '',
  };
}

function fromReplacementStruct(raw: RawReplacementStruct | null): ReplacementDetails | undefined {
  if (!raw || !raw.name) return undefined;
  return {
    name: raw.name,
    formatQuantity: Number(raw.format_quantity ?? 1),
    unit: (raw.unit ?? 'un') as UnitOfMeasure,
    masterProductId: raw.master_product_id ?? undefined,
    reason: raw.reason ?? undefined,
  };
}

export class ShoppingTripRepository extends BaseBigQueryRepository {
  async listByUser(_userEmail: string): Promise<ShoppingTrip[]> {
    try {
      const [tripRows, itemRows] = await Promise.all([
        this.runQuery<RawTripRow>(
          `SELECT id, title, planned_date, supermarket, created_at, completed_at,
                  TO_BASE64(imagen_boleta) AS imagen_boleta_b64
           FROM ${this.table('shopping_trips')}
           WHERE LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
           ORDER BY planned_date DESC, created_at DESC`
        ),
        this.runQuery<RawTripItemRow>(
          `SELECT id, trip_id, master_product_id, name, category, format_quantity, unit,
                  quantity_to_buy, unit_price, estimated_price, supermarket, status,
                  replacement, nutrition, sort_order
           FROM ${this.table('shopping_trip_items')}
           WHERE LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
           ORDER BY sort_order ASC, LOWER(name) ASC`
        ),
      ]);

      const itemsByTrip = new Map<string, ShoppingListItem[]>();
      for (const row of itemRows) {
        const list = itemsByTrip.get(row.trip_id) ?? [];
        list.push({
          id: row.id,
          masterProductId: row.master_product_id ?? null,
          name: row.name,
          category: row.category as ProductCategory,
          formatQuantity: Number(row.format_quantity) || 1,
          unit: row.unit as UnitOfMeasure,
          quantityToBuy: Number(row.quantity_to_buy) || 1,
          unitPrice: this.toNumericNumber(row.unit_price),
          estimatedPrice: this.toNumericNumber(row.estimated_price),
          supermarket: row.supermarket,
          status: row.status as ShoppingItemStatus,
          replacement: fromReplacementStruct(row.replacement),
          nutrition: fromNutritionStruct(row.nutrition),
        });
        itemsByTrip.set(row.trip_id, list);
      }

      return tripRows.map((row) => ({
        id: row.id,
        title: row.title,
        plannedDate: this.unwrapDate(row.planned_date),
        supermarket: row.supermarket,
        createdAt: this.unwrapTimestamp(row.created_at),
        completedAt: this.unwrapOptionalTimestamp(row.completed_at),
        receiptImage: base64ToDataUrl(row.imagen_boleta_b64),
        items: itemsByTrip.get(row.id) ?? [],
      }));
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudieron cargar las compras desde BigQuery.', err);
    }
  }

  async createTrip(userEmail: string, trip: ShoppingTrip): Promise<ShoppingTrip> {
    try {
      const email = userEmail.trim().toLowerCase();
      const now = new Date().toISOString();
      const receiptBase64 = dataUrlToBase64(trip.receiptImage);

      await this.runQuery(
        `INSERT INTO ${this.table('shopping_trips')}
         (id, user_email, title, planned_date, supermarket, created_at, completed_at, updated_at, imagen_boleta)
         VALUES
         (@id, @userEmail, @title, DATE(@plannedDate), @supermarket, TIMESTAMP(@createdAt), IF(@completedAt = '', NULL, TIMESTAMP(@completedAt)), TIMESTAMP(@updatedAt), IF(@receiptBase64 = '', NULL, FROM_BASE64(@receiptBase64)))`,
        {
          id: trip.id,
          userEmail: email,
          title: trip.title,
          plannedDate: trip.plannedDate,
          supermarket: trip.supermarket,
          createdAt: trip.createdAt || now,
          completedAt: trip.completedAt ?? '',
          updatedAt: now,
          receiptBase64,
        }
      );

      if (trip.items.length > 0) {
        await this.replaceAllTripItems(email, trip.id, trip.items);
      }

      return trip;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo crear la compra en BigQuery.', err);
    }
  }

  async updateTripMeta(
    _userEmail: string,
    tripId: string,
    data: { title?: string; plannedDate?: string; supermarket?: string; completedAt?: string | null }
  ): Promise<boolean> {
    try {
      const rows = await this.runQuery<RawTripRow>(
        `SELECT id, title, planned_date, supermarket, created_at, completed_at
         FROM ${this.table('shopping_trips')}
         WHERE id = @tripId AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
         LIMIT 1`,
        { tripId }
      );
      const current = rows[0];
      if (!current) return false;

      const title = data.title !== undefined ? data.title : current.title;
      const plannedDate = data.plannedDate !== undefined ? data.plannedDate : this.unwrapDate(current.planned_date);
      const supermarket = data.supermarket !== undefined ? data.supermarket : current.supermarket;
      const completedAt =
        data.completedAt === null
          ? ''
          : data.completedAt !== undefined
            ? data.completedAt
            : this.unwrapOptionalTimestamp(current.completed_at) ?? '';
      const now = new Date().toISOString();

      await this.runQuery(
        `UPDATE ${this.table('shopping_trips')}
         SET title = @title,
             planned_date = DATE(@plannedDate),
             supermarket = @supermarket,
             completed_at = IF(@completedAt = '', NULL, TIMESTAMP(@completedAt)),
             updated_at = TIMESTAMP(@now)
         WHERE id = @tripId AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')`,
        {
          tripId,
          title,
          plannedDate,
          supermarket,
          completedAt,
          now,
        }
      );
      return true;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo actualizar la compra en BigQuery.', err);
    }
  }

  async updateTripReceipt(
    _userEmail: string,
    tripId: string,
    receiptImage: string | null
  ): Promise<boolean> {
    try {
      const existing = await this.runQuery<{ id: string }>(
        `SELECT id FROM ${this.table('shopping_trips')}
         WHERE id = @tripId AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
         LIMIT 1`,
        { tripId }
      );
      if (existing.length === 0) return false;

      const receiptBase64 = dataUrlToBase64(receiptImage);
      const now = new Date().toISOString();

      await this.runQuery(
        `UPDATE ${this.table('shopping_trips')}
         SET imagen_boleta = IF(@receiptBase64 = '', NULL, FROM_BASE64(@receiptBase64)),
             updated_at = TIMESTAMP(@now)
         WHERE id = @tripId AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')`,
        {
          tripId,
          receiptBase64,
          now,
        }
      );
      return true;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo guardar la boleta en BigQuery.', err);
    }
  }

  async deleteTrip(_userEmail: string, tripId: string): Promise<boolean> {
    try {
      const existing = await this.runQuery<{ id: string }>(
        `SELECT id FROM ${this.table('shopping_trips')}
         WHERE id = @tripId AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')
         LIMIT 1`,
        { tripId }
      );
      if (existing.length === 0) return false;

      await Promise.all([
        this.runQuery(
          `DELETE FROM ${this.table('shopping_trip_items')}
           WHERE trip_id = @tripId AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')`,
          { tripId }
        ),
        this.runQuery(
          `DELETE FROM ${this.table('shopping_trips')}
           WHERE id = @tripId AND LOWER(user_email) IN ('rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com')`,
          { tripId }
        ),
      ]);
      return true;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo eliminar la compra en BigQuery.', err);
    }
  }

  async upsertItem(
    userEmail: string,
    tripId: string,
    item: ShoppingListItem,
    sortOrder = 0
  ): Promise<void> {
    try {
      const email = userEmail.trim().toLowerCase();
      const now = new Date().toISOString();
      await this.runQuery(
        `MERGE ${this.table('shopping_trip_items')} T
         USING (SELECT @id AS id, @tripId AS trip_id) S
         ON T.id = S.id AND T.trip_id = S.trip_id
         WHEN MATCHED THEN
           UPDATE SET
             master_product_id = NULLIF(@masterProductId, ''),
             name = @name,
             category = @category,
             format_quantity = @formatQuantity,
             unit = @unit,
             quantity_to_buy = @quantityToBuy,
             unit_price = CAST(@unitPrice AS NUMERIC),
             estimated_price = CAST(@estimatedPrice AS NUMERIC),
             supermarket = @supermarket,
             status = @status,
             replacement = IF(@hasReplacement, STRUCT(
               @repName AS name,
               @repFormatQuantity AS format_quantity,
               @repUnit AS unit,
               NULLIF(@repMasterProductId, '') AS master_product_id,
               NULLIF(@repReason, '') AS reason
             ), NULL),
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
             updated_at = TIMESTAMP(@now)
         WHEN NOT MATCHED THEN
           INSERT (id, trip_id, user_email, master_product_id, name, category, format_quantity, unit,
                   quantity_to_buy, unit_price, estimated_price, supermarket, status, replacement, nutrition, sort_order, updated_at)
           VALUES (@id, @tripId, @userEmail, NULLIF(@masterProductId, ''), @name, @category, @formatQuantity, @unit,
                   @quantityToBuy, CAST(@unitPrice AS NUMERIC), CAST(@estimatedPrice AS NUMERIC), @supermarket, @status,
                   IF(@hasReplacement, STRUCT(
                     @repName AS name,
                     @repFormatQuantity AS format_quantity,
                     @repUnit AS unit,
                     NULLIF(@repMasterProductId, '') AS master_product_id,
                     NULLIF(@repReason, '') AS reason
                   ), NULL),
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
                   @sortOrder, TIMESTAMP(@now))`,
        {
          id: item.id,
          tripId,
          userEmail: email,
          masterProductId: item.masterProductId ?? '',
          name: item.name,
          category: item.category,
          formatQuantity: Number(item.formatQuantity) || 1,
          unit: item.unit,
          quantityToBuy: Number(item.quantityToBuy) || 1,
          unitPrice: Number(item.unitPrice) || 0,
          estimatedPrice: Number(item.estimatedPrice) || 0,
          supermarket: item.supermarket,
          status: item.status,
          ...toReplacementParams(item.replacement),
          ...toNutritionParams(item.nutrition),
          sortOrder,
          now,
        }
      );
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo guardar el artículo en BigQuery.', err);
    }
  }

  async deleteItem(_userEmail: string, tripId: string, itemId: string): Promise<void> {
    try {
      await this.runQuery(
        `DELETE FROM ${this.table('shopping_trip_items')}
         WHERE id = @itemId AND trip_id = @tripId`,
        {
          itemId,
          tripId,
        }
      );
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo eliminar el artículo en BigQuery.', err);
    }
  }

  async replaceAllTripItems(
    userEmail: string,
    tripId: string,
    items: ShoppingListItem[]
  ): Promise<void> {
    try {
      const email = userEmail.trim().toLowerCase();
      const now = new Date().toISOString();
      const tableName = this.table('shopping_trip_items');

      if (items.length === 0) {
        await this.runQuery(
          `DELETE FROM ${tableName} WHERE trip_id = @tripId`,
          { tripId }
        );
        return;
      }

      const params: Record<string, unknown> = {
        tripId,
        userEmail: email,
        now,
      };
      const valueClauses: string[] = [];

      items.forEach((item, idx) => {
        const rep = toReplacementParams(item.replacement);
        const nut = toNutritionParams(item.nutrition);

        params[`id_${idx}`] = item.id;
        params[`masterProductId_${idx}`] = item.masterProductId ?? '';
        params[`name_${idx}`] = item.name;
        params[`category_${idx}`] = item.category;
        params[`formatQuantity_${idx}`] = Number(item.formatQuantity) || 1;
        params[`unit_${idx}`] = item.unit;
        params[`quantityToBuy_${idx}`] = Number(item.quantityToBuy) || 1;
        params[`unitPrice_${idx}`] = Number(item.unitPrice) || 0;
        params[`estimatedPrice_${idx}`] = Number(item.estimatedPrice) || 0;
        params[`supermarket_${idx}`] = item.supermarket;
        params[`status_${idx}`] = item.status;
        params[`sortOrder_${idx}`] = idx;

        params[`hasReplacement_${idx}`] = rep.hasReplacement;
        params[`repName_${idx}`] = rep.repName;
        params[`repFormatQuantity_${idx}`] = rep.repFormatQuantity;
        params[`repUnit_${idx}`] = rep.repUnit;
        params[`repMasterProductId_${idx}`] = rep.repMasterProductId;
        params[`repReason_${idx}`] = rep.repReason;

        params[`hasNutrition_${idx}`] = nut.hasNutrition;
        params[`nutServingSize_${idx}`] = nut.nutServingSize;
        params[`nutCalories_${idx}`] = nut.nutCalories;
        params[`nutTotalFatG_${idx}`] = nut.nutTotalFatG;
        params[`nutSaturatedFatG_${idx}`] = nut.nutSaturatedFatG;
        params[`nutSugarsG_${idx}`] = nut.nutSugarsG;
        params[`nutAddedSugarsG_${idx}`] = nut.nutAddedSugarsG;
        params[`nutProteinG_${idx}`] = nut.nutProteinG;
        params[`nutCarbsG_${idx}`] = nut.nutCarbsG;
        params[`nutSodiumMg_${idx}`] = nut.nutSodiumMg;
        params[`nutNotes_${idx}`] = nut.nutNotes;

        valueClauses.push(
          `(@id_${idx}, @tripId, @userEmail, NULLIF(@masterProductId_${idx}, ''), @name_${idx}, @category_${idx}, @formatQuantity_${idx}, @unit_${idx},
            @quantityToBuy_${idx}, CAST(@unitPrice_${idx} AS NUMERIC), CAST(@estimatedPrice_${idx} AS NUMERIC), @supermarket_${idx}, @status_${idx},
            IF(@hasReplacement_${idx}, STRUCT(
              @repName_${idx} AS name,
              @repFormatQuantity_${idx} AS format_quantity,
              @repUnit_${idx} AS unit,
              NULLIF(@repMasterProductId_${idx}, '') AS master_product_id,
              NULLIF(@repReason_${idx}, '') AS reason
            ), NULL),
            IF(@hasNutrition_${idx}, STRUCT(
              @nutServingSize_${idx} AS serving_size,
              @nutCalories_${idx} AS calories,
              @nutTotalFatG_${idx} AS total_fat_g,
              @nutSaturatedFatG_${idx} AS saturated_fat_g,
              @nutSugarsG_${idx} AS sugars_g,
              @nutAddedSugarsG_${idx} AS added_sugars_g,
              @nutProteinG_${idx} AS protein_g,
              @nutCarbsG_${idx} AS carbs_g,
              @nutSodiumMg_${idx} AS sodium_mg,
              @nutNotes_${idx} AS notes
            ), NULL),
            @sortOrder_${idx}, TIMESTAMP(@now))`
        );
      });

      const script = `
        BEGIN TRANSACTION;
        DELETE FROM ${tableName} WHERE trip_id = @tripId;
        INSERT INTO ${tableName} (
          id, trip_id, user_email, master_product_id, name, category, format_quantity, unit,
          quantity_to_buy, unit_price, estimated_price, supermarket, status, replacement, nutrition, sort_order, updated_at
        )
        VALUES
          ${valueClauses.join(',\n          ')};
        COMMIT TRANSACTION;
      `;

      await this.runQuery(script, params);
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudieron actualizar los artículos de la compra en BigQuery.', err);
    }
  }
}
