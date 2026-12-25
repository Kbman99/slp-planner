// A stand-in for D1 on node:sqlite, with the real migrations applied.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const DIR = new URL("../migrations/", import.meta.url);
const migrations = readdirSync(DIR).sort();

export function migrate(db: DatabaseSync, pick: (name: string) => boolean = () => true): void {
  for (const name of migrations.filter(pick)) db.exec(readFileSync(new URL(name, DIR), "utf8"));
}

export function d1(db: DatabaseSync) {
  const statement = (sql: string, args: any[] = []) => {
    const bindings = () =>
      /\?\d+/.test(sql)
        ? [Object.fromEntries(args.map((value, i) => [`?${i + 1}`, value]))]
        : args;
    const exec = () => {
      const s = db.prepare(sql);
      if (s.columns().length) return { results: s.all(...bindings()), meta: { changes: 0 } };
      return { results: [], meta: { changes: Number(s.run(...bindings()).changes) } };
    };
    return {
      bind: (...values: any[]) => statement(sql, values),
      exec,
      run: async () => exec(),
      all: async () => exec(),
      first: async () => exec().results[0] ?? null,
      raw: async () => {
        const s = db.prepare(sql);
        s.setReturnArrays(true);
        return s.all(...bindings());
      },
    };
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (list: ReturnType<typeof statement>[]) => {
      db.exec("BEGIN");
      try {
        const results = list.map((s) => s.exec());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as any;
}
