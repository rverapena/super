import { BigQuery } from '@google-cloud/bigquery';
import type { Query } from '@google-cloud/bigquery';

export interface BigQueryConfig {
  projectId?: string;
  datasetId: string;
  location: string;
}

export class BigQueryRepositoryError extends Error {
  public readonly causeError?: unknown;

  constructor(message: string, causeError?: unknown) {
    super(message);
    this.name = 'BigQueryRepositoryError';
    this.causeError = causeError;
  }
}

export abstract class BaseBigQueryRepository {
  private static sharedClient: BigQuery | null = null;
  protected readonly datasetId: string;
  protected readonly location: string;

  constructor(config?: Partial<BigQueryConfig>) {
    this.datasetId = (config?.datasetId ?? process.env.BIGQUERY_DATASET ?? 'super').trim();
    this.location = (config?.location ?? process.env.BIGQUERY_LOCATION ?? 'southamerica-west1').trim();
  }

  protected getClient(): BigQuery {
    try {
      if (!BaseBigQueryRepository.sharedClient) {
        const projectId = process.env.GCP_PROJECT_ID?.trim() || undefined;
        BaseBigQueryRepository.sharedClient = new BigQuery(
          projectId ? { projectId } : undefined
        );
      }
      return BaseBigQueryRepository.sharedClient;
    } catch (err) {
      throw new BigQueryRepositoryError(
        'No se pudo inicializar el cliente de BigQuery.',
        err
      );
    }
  }

  protected table(tableName: string): string {
    if (!/^[a-zA-Z0-9_]+$/.test(this.datasetId) || !/^[a-zA-Z0-9_]+$/.test(tableName)) {
      throw new BigQueryRepositoryError('Nombre de dataset o tabla inválido.');
    }
    return `\`${this.datasetId}.${tableName}\``;
  }

  protected async runQuery<T = Record<string, unknown>>(
    query: string,
    params?: Record<string, unknown>,
    types?: Query['types']
  ): Promise<T[]> {
    try {
      const client = this.getClient();
      const options: Query = {
        query,
        location: this.location,
        useLegacySql: false,
      };
      if (params) {
        options.params = params;
      }
      if (types) {
        options.types = types;
      }
      const [rows] = await client.query(options);
      return rows as T[];
    } catch (err) {
      console.error('[BigQuery Query Error]', err);
      throw new BigQueryRepositoryError(
        'Error al ejecutar la operación en BigQuery.',
        err
      );
    }
  }

  protected unwrapTimestamp(value: unknown): string {
    if (!value) return new Date().toISOString();
    if (typeof value === 'string') return value;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'object' && 'value' in value) {
      return String((value as { value: unknown }).value);
    }
    return String(value);
  }

  protected unwrapOptionalTimestamp(value: unknown): string | undefined {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'string') return value || undefined;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'object' && 'value' in value) {
      const inner = (value as { value: unknown }).value;
      return inner ? String(inner) : undefined;
    }
    return String(value);
  }

  protected unwrapDate(value: unknown): string {
    if (!value) return '';
    if (typeof value === 'string') return value.slice(0, 10);
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === 'object' && 'value' in value) {
      return String((value as { value: unknown }).value).slice(0, 10);
    }
    return String(value).slice(0, 10);
  }

  protected toNumericNumber(value: unknown): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (value && typeof value === 'object' && 'toString' in value) {
      const parsed = Number(String(value));
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }
}
