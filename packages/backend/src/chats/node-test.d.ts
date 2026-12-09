// The backend is typed for Workers only. Tests run in Node, and the store tests
// use these two built-ins to run the real SQL (sqlite-d1.test-helper.ts); only
// the parts they call are declared.
declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
  export function readdirSync(path: URL): string[];
}

declare module "node:sqlite" {
  type Value = string | number | null;
  export class StatementSync {
    run(...params: Value[]): { changes: number | bigint };
    get(...params: Value[]): unknown;
    all(...params: Value[]): unknown[];
  }
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
  }
}
