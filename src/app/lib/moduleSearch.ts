/**
 * THE COMMAND CENTRE'S SEARCH, ACROSS THE WHOLE COMMAND CENTRE.
 *
 * Eric, 2026-12-13: *"when i try and serch hr in the unified dash it dosent
 * find anything?"*.
 *
 * HR was there the whole time — `HR Dashboard`, `Payroll`, `Employee
 * Directory`, all on `/hr-employee-hub`, all under the **People** tab. The
 * search filtered `activeCategory.modules`: the tab you happened to be
 * standing on, and nothing else. From Operations, searching "hr" said "No
 * modules found" about a module two tabs away, which reads exactly like a
 * feature that does not exist.
 *
 * A box at the top of a dashboard of eleven tabs is a way of saying "I do not
 * know which tab it is on". Searching only the open tab answers the one
 * question nobody is asking.
 *
 * WHAT IS MATCHED, AND WHY THE PATH IS IN IT
 *
 * The label, the description, the route and the tab the module lives under.
 * The route matters because this is how an abbreviation is found: "hr" is not
 * in "Employee Directory" or "Team roster", but it is in `/hr-employee-hub`.
 * The same goes for crm, seo and cad — the words people actually type.
 *
 * Every word in the query must match something, so "hr payroll" narrows
 * instead of widening, and the order does not matter.
 *
 * ONE COPY. The desktop command centre and the mobile one each had their own
 * `getFilteredModules`, identical and separately wrong. They both call this.
 */

export interface SearchableModule {
  label: string;
  path: string;
  tab?: string;
  description?: string;
}

export interface SearchableCategory<M extends SearchableModule> {
  label: string;
  modules: M[];
}

/** A module found by a search, and the tab it will be found under. */
export type ModuleHit<M extends SearchableModule> = M & { foundIn: string };

/** Everything about a module a person might type at it. */
const haystack = (module: SearchableModule, category: string): string => [
  module.label,
  module.description || '',
  /* The route, with its separators opened out: `/hr-employee-hub` becomes
     `hr employee hub`, so "employee hub" matches as readily as "hr". */
  String(module.path || '').replace(/[/_-]+/g, ' '),
  String(module.tab || '').replace(/[/_-]+/g, ' '),
  category,
].join(' ').toLowerCase();

/**
 * Every module in every category that matches, in the order the tabs are in.
 *
 * An empty query returns nothing rather than everything: the caller shows the
 * open tab in that case, which is the dashboard's resting state and not a
 * search result.
 */
export function searchModules<M extends SearchableModule>(
  categories: Array<SearchableCategory<M>>,
  query: string,
): Array<ModuleHit<M>> {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  const hits: Array<ModuleHit<M>> = [];
  const seen = new Set<string>();
  for (const category of categories || []) {
    for (const module of category?.modules || []) {
      if (!module?.label) continue;
      const text = haystack(module, category.label || '');
      if (!words.every((word) => text.includes(word))) continue;
      /* The same destination appears under more than one tab in places. One
         card per destination, named after the first tab it is reached by. */
      const key = `${module.path}::${module.tab || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ ...module, foundIn: category.label || '' });
    }
  }
  return hits;
}
