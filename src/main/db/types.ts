import type BetterSqlite3 from 'better-sqlite3'

/** Alias único para o tipo de conexão, isolando a forma dos @types. */
export type Db = BetterSqlite3.Database
