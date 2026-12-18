import { test as base } from '@playwright/test';

export { expect, type Page } from '@playwright/test';

/** Each test starts with an empty server: history and contacts live there now. */
export const test = base.extend<{ freshServer: undefined }>({
  freshServer: [
    async ({ request }, use) => {
      for (const kind of ['meals', 'contacts']) {
        const rows: { id: string }[] = await (await request.get(`/api/${kind}`)).json();
        for (const row of rows) await request.delete(`/api/${kind}/${encodeURIComponent(row.id)}`);
      }
      await use(undefined);
    },
    { auto: true },
  ],
});
