import type {
  MasterProduct,
  ShoppingListItem,
  ShoppingTrip,
  StorePreferences,
} from '../types';
import { authFetch } from './api';

export interface BootstrapPayload {
  preferences: StorePreferences & { theme?: 'light' | 'dark' };
  masterProducts: MasterProduct[];
  trips: ShoppingTrip[];
}

export class DespensaApiClient {
  private async requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
    try {
      const res = await authFetch(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init.headers ?? {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string' && data.error
            ? data.error
            : 'No se pudo completar la operación en el servidor.'
        );
      }
      return data as T;
    } catch (err) {
      if (err instanceof Error) throw err;
      throw new Error('Error de conexión con el servidor.');
    }
  }

  async fetchBootstrap(): Promise<BootstrapPayload> {
    try {
      return await this.requestJson<BootstrapPayload>('/api/bootstrap', { method: 'GET' });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudieron cargar los datos.');
    }
  }

  async savePreferences(
    prefs: Partial<StorePreferences> & { theme?: 'light' | 'dark' }
  ): Promise<{ preferences: StorePreferences & { theme: 'light' | 'dark' }; message: string }> {
    try {
      return await this.requestJson('/api/preferences', {
        method: 'PUT',
        body: JSON.stringify(prefs),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudieron guardar las preferencias.');
    }
  }

  async createMasterProduct(
    product: MasterProduct
  ): Promise<{ product: MasterProduct; message: string }> {
    try {
      return await this.requestJson('/api/master-products', {
        method: 'POST',
        body: JSON.stringify(product),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo crear el producto.');
    }
  }

  async updateMasterProduct(
    id: string,
    product: Omit<MasterProduct, 'id' | 'updatedAt'>
  ): Promise<{ product: MasterProduct; message: string }> {
    try {
      return await this.requestJson(`/api/master-products/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(product),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo actualizar el producto.');
    }
  }

  async updateMasterProductPrice(
    id: string,
    estimatedPrice: number
  ): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(`/api/master-products/${encodeURIComponent(id)}/price`, {
        method: 'PATCH',
        body: JSON.stringify({ estimatedPrice }),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo actualizar el precio maestro.');
    }
  }

  async deleteMasterProduct(id: string): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(`/api/master-products/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo eliminar el producto.');
    }
  }

  async createTrip(trip: ShoppingTrip): Promise<{ trip: ShoppingTrip; message: string }> {
    try {
      return await this.requestJson('/api/trips', {
        method: 'POST',
        body: JSON.stringify(trip),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo crear la compra.');
    }
  }

  async updateTripMeta(
    tripId: string,
    data: { title?: string; plannedDate?: string; supermarket?: string; completedAt?: string | null }
  ): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(`/api/trips/${encodeURIComponent(tripId)}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo actualizar la compra.');
    }
  }

  async saveTripReceipt(
    tripId: string,
    receiptImage: string | null
  ): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(`/api/trips/${encodeURIComponent(tripId)}/receipt`, {
        method: 'PUT',
        body: JSON.stringify({ receiptImage }),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo guardar la boleta.');
    }
  }

  async deleteTrip(tripId: string): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(`/api/trips/${encodeURIComponent(tripId)}`, {
        method: 'DELETE',
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo eliminar la compra.');
    }
  }

  async upsertTripItem(
    tripId: string,
    item: ShoppingListItem,
    sortOrder = 0
  ): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(
        `/api/trips/${encodeURIComponent(tripId)}/items/${encodeURIComponent(item.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ item, sortOrder }),
        }
      );
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo guardar el artículo.');
    }
  }

  async deleteTripItem(tripId: string, itemId: string): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(
        `/api/trips/${encodeURIComponent(tripId)}/items/${encodeURIComponent(itemId)}`,
        {
          method: 'DELETE',
        }
      );
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo eliminar el artículo.');
    }
  }

  async replaceTripItems(
    tripId: string,
    items: ShoppingListItem[]
  ): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.requestJson(`/api/trips/${encodeURIComponent(tripId)}/items`, {
        method: 'PUT',
        body: JSON.stringify({ items }),
      });
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo sincronizar la lista.');
    }
  }
}

export const despensaApi = new DespensaApiClient();
