import { BaseBigQueryRepository, BigQueryRepositoryError } from './BaseBigQueryRepository.ts';
import type { StorePreferences } from '../../src/types.ts';

export interface UserCredentialRecord {
  email: string;
  salt: string;
  hashHex: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserPreferencesRecord extends StorePreferences {
  theme: 'light' | 'dark';
}

interface RawUserRow {
  email: string;
  salt: string;
  hash_hex: string;
  created_at: unknown;
  updated_at: unknown;
}

interface RawPrefsRow {
  location: string;
  supermarket: string;
  currency: string;
  theme: string;
}

const DEFAULT_PREFERENCES: UserPreferencesRecord = {
  location: 'Santiago, Chile',
  supermarket: 'Lider, Jumbo, Unimarc',
  currency: 'CLP',
  theme: 'light',
};

export class UserRepository extends BaseBigQueryRepository {
  async hasAnyUser(): Promise<boolean> {
    try {
      const rows = await this.runQuery<{ total: number }>(
        `SELECT COUNT(1) AS total FROM ${this.table('users')}`
      );
      return Number(rows[0]?.total ?? 0) > 0;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo verificar si existen usuarios en BigQuery.', err);
    }
  }

  async findByEmail(email: string): Promise<UserCredentialRecord | null> {
    try {
      const rows = await this.runQuery<RawUserRow>(
        `SELECT email, salt, hash_hex, created_at, updated_at
         FROM ${this.table('users')}
         WHERE LOWER(email) = @email
         LIMIT 1`,
        { email: email.trim().toLowerCase() }
      );
      const row = rows[0];
      if (!row) return null;
      return {
        email: row.email,
        salt: row.salt,
        hashHex: row.hash_hex,
        createdAt: this.unwrapTimestamp(row.created_at),
        updatedAt: this.unwrapTimestamp(row.updated_at),
      };
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo consultar el usuario en BigQuery.', err);
    }
  }

  async createUser(email: string, salt: string, hashHex: string): Promise<UserCredentialRecord> {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const now = new Date().toISOString();
      await this.runQuery(
        `INSERT INTO ${this.table('users')} (email, salt, hash_hex, created_at, updated_at)
         VALUES (@email, @salt, @hashHex, TIMESTAMP(@now), TIMESTAMP(@now))`,
        { email: cleanEmail, salt, hashHex, now }
      );
      return {
        email: cleanEmail,
        salt,
        hashHex,
        createdAt: now,
        updatedAt: now,
      };
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo registrar el usuario en BigQuery.', err);
    }
  }

  async ensureEnvUserExists(email: string, salt: string, hashHex: string): Promise<void> {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const now = new Date().toISOString();
      await this.runQuery(
        `MERGE ${this.table('users')} T
         USING (SELECT @email AS email) S
         ON LOWER(T.email) = LOWER(S.email)
         WHEN NOT MATCHED THEN
           INSERT (email, salt, hash_hex, created_at, updated_at)
           VALUES (@email, @salt, @hashHex, TIMESTAMP(@now), TIMESTAMP(@now))`,
        { email: cleanEmail, salt, hashHex, now }
      );
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudo sincronizar el usuario en BigQuery.', err);
    }
  }

  async getPreferences(userEmail: string): Promise<UserPreferencesRecord> {
    try {
      const rows = await this.runQuery<RawPrefsRow>(
        `SELECT location, supermarket, currency, theme
         FROM ${this.table('user_preferences')}
         WHERE LOWER(user_email) = @userEmail
         LIMIT 1`,
        { userEmail: userEmail.trim().toLowerCase() }
      );
      const row = rows[0];
      if (!row) return { ...DEFAULT_PREFERENCES };
      return {
        location: row.location || DEFAULT_PREFERENCES.location,
        supermarket: row.supermarket || DEFAULT_PREFERENCES.supermarket,
        currency: row.currency || DEFAULT_PREFERENCES.currency,
        theme: row.theme === 'dark' ? 'dark' : 'light',
      };
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudieron cargar las preferencias desde BigQuery.', err);
    }
  }

  async upsertPreferences(
    userEmail: string,
    prefs: Partial<UserPreferencesRecord>
  ): Promise<UserPreferencesRecord> {
    try {
      const current = await this.getPreferences(userEmail);
      const merged: UserPreferencesRecord = {
        location: prefs.location?.trim() || current.location,
        supermarket: prefs.supermarket !== undefined ? prefs.supermarket.trim() : current.supermarket,
        currency: prefs.currency?.trim() || current.currency,
        theme: prefs.theme === 'dark' ? 'dark' : prefs.theme === 'light' ? 'light' : current.theme,
      };
      const now = new Date().toISOString();

      await this.runQuery(
        `MERGE ${this.table('user_preferences')} T
         USING (SELECT @userEmail AS user_email) S
         ON LOWER(T.user_email) = LOWER(S.user_email)
         WHEN MATCHED THEN
           UPDATE SET
             location = @location,
             supermarket = @supermarket,
             currency = @currency,
             theme = @theme,
             updated_at = TIMESTAMP(@now)
         WHEN NOT MATCHED THEN
           INSERT (user_email, location, supermarket, currency, theme, updated_at)
           VALUES (@userEmail, @location, @supermarket, @currency, @theme, TIMESTAMP(@now))`,
        {
          userEmail: userEmail.trim().toLowerCase(),
          location: merged.location,
          supermarket: merged.supermarket,
          currency: merged.currency,
          theme: merged.theme,
          now,
        }
      );

      return merged;
    } catch (err) {
      throw new BigQueryRepositoryError('No se pudieron guardar las preferencias en BigQuery.', err);
    }
  }
}
