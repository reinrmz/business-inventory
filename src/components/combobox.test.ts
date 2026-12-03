import { describe, expect, it } from "vitest";
import { filterOptions, type ComboboxOption } from "./combobox";

const options: ComboboxOption[] = [
  { value: "1", label: "Sauvage (50 ML)", detail: "₱300 · 4 in stock" },
  { value: "2", label: "Sauvage (10 ML)", detail: "₱100 · out of stock", disabled: true },
  { value: "3", label: "Bleu de Chanel (50 ML)", keywords: "BDC-50" },
  { value: "4", label: "Crème Brûlée (8 oz)" },
];

const values = (q: string) => filterOptions(options, q).map((o) => o.value);

describe("filterOptions", () => {
  it("returns everything for an empty query", () => {
    expect(values("  ")).toEqual(["1", "2", "3", "4"]);
  });

  it("matches every word anywhere, in any order", () => {
    expect(values("sau 50")).toEqual(["1"]);
    expect(values("50 sau")).toEqual(["1"]);
  });

  it("ignores case and accents", () => {
    expect(values("creme brulee")).toEqual(["4"]);
    expect(values("SAUVAGE")).toEqual(["1", "2"]);
  });

  it("searches hidden keywords such as SKU", () => {
    expect(values("bdc-50")).toEqual(["3"]);
  });

  it("keeps disabled options visible so out-of-stock items can be seen", () => {
    expect(values("10 ml")).toEqual(["2"]);
  });

  it("matches numbers whole, so 10 doesn't find 100", () => {
    const sizes: ComboboxOption[] = [
      { value: "a", label: "Aventus (10 ML)" },
      { value: "b", label: "Aventus (100 ML (type A))" },
      { value: "c", label: "Aventus (10 ML (LP))" },
    ];
    expect(filterOptions(sizes, "10 ml").map((o) => o.value)).toEqual(["a", "c"]);
    expect(filterOptions(sizes, "10 ").map((o) => o.value)).toEqual(["a", "c"]);
    expect(filterOptions(sizes, "100").map((o) => o.value)).toEqual(["b"]);
    // Still typing the number: "10" may become "100", so keep both.
    expect(filterOptions(sizes, "aventus 10").map((o) => o.value)).toEqual(["a", "b", "c"]);
  });

  it("matches at word starts, not inside words", () => {
    expect(values("vage")).toEqual([]);
    expect(values("chan")).toEqual(["3"]);
  });

  it("returns nothing when a word doesn't match", () => {
    expect(values("sauvage xyz")).toEqual([]);
  });
});
