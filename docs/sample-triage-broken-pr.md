## Test triage: feature/redesign-search-header @ `2fbba61`

**20 failure(s) need attention** before merging.

| Test | Verdict | Why | Error |
| --- | --- | --- | --- |
| **Autocomplete > clears recent searches**<br>`tests/search/autocomplete.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Autocomplete > hides suggestions on Escape**<br>`tests/search/autocomplete.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Autocomplete > highlights the matching text**<br>`tests/search/autocomplete.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Autocomplete > navigates suggestions with the keyboard**<br>`tests/search/autocomplete.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Autocomplete > shows recent searches**<br>`tests/search/autocomplete.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Autocomplete > suggests products after two characters**<br>`tests/search/autocomplete.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Filters > clears all filters**<br>`tests/search/filters.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Filters > combines two filters**<br>`tests/search/filters.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Filters > filters by brand**<br>`tests/search/filters.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Filters > filters by category**<br>`tests/search/filters.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Filters > filters by price range**<br>`tests/search/filters.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Filters > shows the number of results per filter**<br>`tests/search/filters.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > finds a product by name**<br>`tests/search/results.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > keeps the query in the URL**<br>`tests/search/results.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > loads more results on scroll**<br>`tests/search/results.spec.ts` | **New failure** | Known flaky, but this error is not one of its usual failures. Treat it as real. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > paginates results**<br>`tests/search/results.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > shows a no-results state**<br>`tests/search/results.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > shows suggestions while typing**<br>`tests/search/results.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > sorts by price**<br>`tests/search/results.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |
| **Search results > sorts by rating**<br>`tests/search/results.spec.ts` | **New failure** | Passed in all 102 recent main runs, so this change is the likely cause. | `Error: expect(locator).toBeVisible() failed \| Locator: getB…` |

<details><summary>Passed on retry (1)</summary>

- Users API > rate-limits repeated login attempts · `tests/api/users.spec.ts` (not known as flaky: worth a look)

</details>

<sub>Generated by flakewatch from the history of main.</sub>
